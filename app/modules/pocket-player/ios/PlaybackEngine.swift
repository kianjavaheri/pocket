import AVFoundation

/// Plays one local audio file through AVAudioEngine with instant seeks and a gapless loop.
///
/// The file is streamed from disk by AVAudioPlayerNode (no full decode into memory), so seeking is
/// just "stop, schedule from frame N, play": a few milliseconds. For a loop, the stretch up to the
/// loop end is scheduled from the file and the loop region follows as one PCM buffer marked
/// `.loops`, so the wrap is sample-accurate and never waits on a timer or a seek.
///
/// Pure AVFoundation (no Expo) so it can be tested offline; see scripts/test-playback-engine.
final class PlaybackEngine {
  let engine: AVAudioEngine
  private let node = AVAudioPlayerNode()
  private var file: AVAudioFile?
  private var url: URL?
  private var rate: Double = 44_100
  private var length: AVAudioFramePosition = 0
  private var format: AVAudioFormat?

  /// What's between the song and the speakers: nothing, or what makes it faster or slower. Nothing at all at its own
  /// speed, so that stays exactly the sound of the file.
  private enum Through { case nothing, tape, pitchKept }
  private var through = Through.nothing
  private lazy var tape = AVAudioUnitVarispeed()
  private lazy var stretch = AVAudioUnitTimePitch()
  /// Seconds of the song per second, and whether its pitch stays the same then.
  private(set) var speed = 1.0
  private var keepsPitch = false
  /// Seconds of the song that have gone in before any come out, when the pitch is kept (measured; the unit says 0).
  private var ahead: Double { through == .pitchKept ? 0.043 + 0.048 * speed : 0 }
  /// The node's clock when it was told to play: until it moves on, nothing new has been heard.
  private var before: AVAudioFramePosition?
  /// With something behind it that takes more or less sound than comes out, a node that's told to play while the engine
  /// runs is wrong about when that was. By this much.
  private var skew: AVAudioFramePosition = 0
  /// Paused in the middle of what was scheduled.
  private var halfway = false

  private typealias Range = (start: AVAudioFramePosition, end: AVAudioFramePosition)
  private var loop: Range?
  private var loopBuffer: (range: Range, buffer: AVAudioPCMBuffer)?

  /// File frame at node sample time 0 for the current schedule.
  private var anchor: AVAudioFramePosition = 0
  /// Frames scheduled from the file before the looping buffer starts (or to the end, unlooped).
  private var leadIn: AVAudioFramePosition = 0
  private var looping = false
  private var pausedAt: AVAudioFramePosition = 0
  /// Last position read while playing. After the audio route changes the engine stops and the node
  /// forgets its render time; this is where it was.
  private var lastKnown: AVAudioFramePosition = 0
  private var generation = 0

  private(set) var isPlaying = false
  /// Played to the end (not looping). Called on the main queue.
  var onEnded: (() -> Void)?
  /// About to wake the speakers.
  var onWake: (() -> Void)?

  init(engine: AVAudioEngine = AVAudioEngine()) {
    self.engine = engine
    engine.attach(node)
  }

  var duration: Double { Double(length) / rate }
  var position: Double { Double(currentFrame) / rate }
  var volume: Float {
    get { node.volume }
    set { node.volume = newValue }
  }

  /// Opens `url`, positioned at `seconds` (paused). `loop` is in seconds.
  func load(_ url: URL, at seconds: Double, loop range: (Double, Double)?) throws {
    let f = try AVAudioFile(forReading: url)
    generation += 1
    node.stop()
    isPlaying = false
    file = f
    self.url = url
    rate = f.processingFormat.sampleRate
    length = f.length
    loopBuffer = nil
    if format?.sampleRate != f.processingFormat.sampleRate || format?.channelCount != f.processingFormat.channelCount {
      format = f.processingFormat
      connect()
    }
    loop = frames(range)
    pausedAt = entry(frame(seconds))
    schedule(from: pausedAt)
  }

  func play() throws {
    guard file != nil else { return }
    if pausedAt >= length && loop == nil {
      pausedAt = 0
      schedule(from: 0)
    }
    let running = engine.isRunning
    if !running {
      onWake?()
      engine.prepare()
      try engine.start()
      // The node's clock doesn't survive the engine stopping, so line it up again.
      schedule(from: pausedAt)
    }
    // (Only from a fresh start is it known how far off its clock is.)
    if halfway && through != .nothing { schedule(from: pausedAt) }
    let last = node.lastRenderTime.flatMap { $0.isSampleTimeValid ? $0 : nil }
    node.play()
    before = last?.sampleTime
    skew = 0
    if running && through != .nothing, let last, let p = node.playerTime(forNodeTime: last) {
      skew = p.sampleTime + AVAudioFramePosition(Self.block * speed * rate)
    }
    isPlaying = true
  }

  /// Seconds the speakers take at a time.
  private static var block: Double {
    #if os(iOS)
    return AVAudioSession.sharedInstance().ioBufferDuration
    #else
    return 0
    #endif
  }

  func pause() {
    guard isPlaying else { return }
    pausedAt = currentFrame
    node.pause()
    halfway = true
    isPlaying = false
  }

  /// Let the audio hardware sleep while paused (a running engine keeps the app awake and drains the
  /// battery even when silent). `play()` starts it again.
  func rest() {
    guard !isPlaying else { return }
    engine.pause()
  }

  func seek(to seconds: Double) {
    guard file != nil else { return }
    let was = isPlaying
    pausedAt = entry(frame(seconds))
    // Dragged to the very end while playing: leave a sliver to play, or it would never report ending.
    if was && loop == nil { pausedAt = min(pausedAt, max(0, length - AVAudioFramePosition(rate * 0.02))) }
    schedule(from: pausedAt)
    if was { resume() }
  }

  /// 1 is as it is. Positions stay in the song's own seconds.
  func setSpeed(_ to: Double, keepPitch: Bool) {
    guard to != speed || keepPitch != keepsPitch else { return }
    let at = currentFrame
    speed = max(0.25, min(4, to))
    keepsPitch = keepPitch
    let next: Through = speed == 1 ? .nothing : keepPitch ? .pitchKept : .tape
    tape.rate = Float(speed)
    stretch.rate = Float(speed)
    guard next != through else { return }
    let was = isPlaying
    generation += 1
    isPlaying = false
    // All of it stands still for a moment: with something else behind it, a running node loses track of where it is.
    node.stop()
    engine.stop()
    through = next
    if format != nil { connect() }
    guard file != nil else { return }
    pausedAt = entry(at)
    schedule(from: pausedAt)
    if was { resume() }
  }

  /// nil clears it. Re-schedules from the current spot (only while editing, so a tiny hiccup is fine).
  func setLoop(_ range: (Double, Double)?) {
    let next = frames(range)
    if next?.start == loop?.start && next?.end == loop?.end { return }
    let at = currentFrame
    loop = next
    guard file != nil else { return }
    let was = isPlaying
    pausedAt = entry(at)
    schedule(from: pausedAt)
    if was { resume() }
  }

  /// Carry on after re-scheduling. A call or route change can have stopped the engine just before.
  private func resume() {
    isPlaying = false
    try? play()
  }

  func stop() {
    generation += 1
    node.stop()
    isPlaying = false
    file = nil
    url = nil
    loopBuffer = nil
    pausedAt = 0
  }

  /// After an engine reset (route / config change): pick up where we were.
  func recover() {
    guard file != nil else { return }
    // Still going: starting over would only be heard.
    if engine.isRunning && node.isPlaying && isPlaying { return }
    let was = isPlaying
    let at = entry(currentFrame)
    isPlaying = false
    pausedAt = at
    schedule(from: at)
    if was { try? play() }
  }

  // MARK: - Internals

  private func connect() {
    let volume = node.volume
    engine.disconnectNodeOutput(node)
    if let unit = through == .tape ? tape : through == .pitchKept ? stretch : nil as AVAudioUnit? {
      if unit.engine == nil { engine.attach(unit) }
      engine.disconnectNodeOutput(unit)
      engine.connect(node, to: unit, format: format)
      engine.connect(unit, to: engine.mainMixerNode, format: format)
    } else {
      engine.connect(node, to: engine.mainMixerNode, format: format)
    }
    node.volume = volume
  }

  private func frame(_ seconds: Double) -> AVAudioFramePosition {
    max(0, min(length, AVAudioFramePosition((seconds * rate).rounded())))
  }

  private func frames(_ range: (Double, Double)?) -> Range? {
    guard let range else { return nil }
    let start = frame(range.0)
    let end = frame(range.1)
    return end - start >= AVAudioFramePosition(rate * 0.05) ? (start, end) : nil
  }

  /// Where playback actually starts for a requested frame: past the loop end means the loop start.
  private func entry(_ f: AVAudioFramePosition) -> AVAudioFramePosition {
    if let loop, f >= loop.end { return loop.start }
    return f
  }

  private var currentFrame: AVAudioFramePosition {
    guard isPlaying else { return pausedAt }
    // (Asking with a time that isn't one, as a node gives before its first sound, would end the app.)
    guard let t = node.lastRenderTime, t.isSampleTimeValid || t.isHostTimeValid, t.sampleTime != before,
          let p = node.playerTime(forNodeTime: t) else { return lastKnown }
    let s = max(0, p.sampleTime - skew - AVAudioFramePosition(rate * ahead))
    let f: AVAudioFramePosition
    if looping, let loop {
      f = s < leadIn ? anchor + s : loop.start + (s - leadIn) % (loop.end - loop.start)
    } else {
      f = min(length, anchor + s)
    }
    lastKnown = f
    return f
  }

  private func buffer(for range: Range) -> AVAudioPCMBuffer? {
    if let cached = loopBuffer, cached.range == range { return cached.buffer }
    // A separate reader: the player node is reading `file` on its own thread.
    guard let url, let reader = try? AVAudioFile(forReading: url),
          let buf = AVAudioPCMBuffer(pcmFormat: reader.processingFormat, frameCapacity: AVAudioFrameCount(range.end - range.start))
    else { return nil }
    reader.framePosition = range.start
    do { try reader.read(into: buf, frameCount: AVAudioFrameCount(range.end - range.start)) } catch { return nil }
    guard buf.frameLength > 0 else { return nil }
    loopBuffer = (range, buf)
    return buf
  }

  private func schedule(from start: AVAudioFramePosition) {
    guard let file else { return }
    // Read the loop region BEFORE stopping the node: decoding a long loop takes a moment, and doing it
    // after stop() meant that moment of silence every time a loop was set or a handle let go.
    let loopBuffer = loop.flatMap { start < $0.end ? buffer(for: $0) : nil }
    generation += 1
    let gen = generation
    node.stop()
    halfway = false
    anchor = start
    lastKnown = start
    if let loop, let buf = loopBuffer {
      looping = true
      leadIn = loop.end - start
      node.scheduleSegment(file, startingFrame: start, frameCount: AVAudioFrameCount(leadIn), at: nil)
      node.scheduleBuffer(buf, at: nil, options: .loops)
      return
    }
    looping = false
    leadIn = length - start
    guard leadIn > 0 else { return }
    // "Played back" needs a real output device; offline rendering (tests) only reports "rendered".
    let when: AVAudioPlayerNodeCompletionCallbackType = engine.isInManualRenderingMode ? .dataRendered : .dataPlayedBack
    node.scheduleSegment(file, startingFrame: start, frameCount: AVAudioFrameCount(leadIn), at: nil, completionCallbackType: when) { [weak self] _ in
      DispatchQueue.main.async {
        guard let self, self.generation == gen, self.isPlaying else { return }
        self.isPlaying = false
        self.pausedAt = self.length
        self.onEnded?()
      }
    }
  }
}
