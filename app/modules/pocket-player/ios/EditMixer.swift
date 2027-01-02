import AVFoundation

/// One stretch of a file on the editor's track. Everything in samples at the track's rate, which is the file's too.
struct EditPiece {
  let url: URL
  /// First sample of the file it plays, how many, and where they go on the track.
  let from: Int64
  let frames: Int64
  let at: Int64
  let gain: Float
  let fadeIn: Double
  let fadeOut: Double

  var end: Int64 { at + frames }

  /// How loud it is this many samples in. The same as `levelAt` in shared/edit.ts.
  func level(_ i: Int64) -> Float {
    let up = fadeIn > 0 ? min(1, Double(i) / fadeIn) : 1
    let down = fadeOut > 0 ? min(1, Double(frames - i) / fadeOut) : 1
    return gain * Float(max(0, min(up, down)))
  }
}

struct EditFailure: LocalizedError {
  let errorDescription: String?
  init(_ message: String) { errorDescription = message }
}

/// The editor's track as sound, any part of it: what's played and what's written to a file both come
/// from here, so they're the same. Reads from disk as it goes. Not for two threads at once.
final class EditMixer {
  let format: AVAudioFormat
  let length: Int64
  private let pieces: [EditPiece]
  private var files: [URL: AVAudioFile] = [:]
  private var scratch: [AVAudioChannelCount: AVAudioPCMBuffer] = [:]
  private static let block: AVAudioFrameCount = 16_384

  init(_ pieces: [EditPiece], rate: Double, channels: Int) throws {
    let layout = channels > 2 ? AVAudioChannelLayout(layoutTag: kAudioChannelLayoutTag_DiscreteInOrder | UInt32(channels)) : nil
    guard let format = layout.map({ AVAudioFormat(standardFormatWithSampleRate: rate, channelLayout: $0) })
      ?? AVAudioFormat(standardFormatWithSampleRate: rate, channels: AVAudioChannelCount(max(1, channels)))
    else { throw EditFailure("This kind of sound can't be put together here.") }
    self.format = format
    self.pieces = pieces.sorted { $0.at < $1.at }
    length = pieces.map(\.end).max() ?? 0
  }

  /// `count` samples of the track from `start` on, silent where there's nothing.
  func read(from start: Int64, count: Int) throws -> AVAudioPCMBuffer {
    guard let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(max(1, count))), let to = out.floatChannelData else {
      throw EditFailure("There's no room to work on this.")
    }
    out.frameLength = AVAudioFrameCount(count)
    let channels = Int(format.channelCount)
    for c in 0..<channels { to[c].update(repeating: 0, count: count) }
    let stop = start + Int64(count)
    for p in pieces where p.at < stop && p.end > start {
      let file = try open(p.url)
      var at = max(start, p.at)
      let end = min(stop, p.end)
      while at < end {
        let buf = try buffer(like: file.processingFormat)
        file.framePosition = min(file.length, p.from + at - p.at)
        let want = AVAudioFrameCount(min(Int64(Self.block), end - at))
        // Reading at the very end of a file throws instead of giving nothing.
        guard file.framePosition < file.length else { break }
        try file.read(into: buf, frameCount: want)
        let got = Int(buf.frameLength)
        guard got > 0, let from = buf.floatChannelData else { break }
        let has = Int(file.processingFormat.channelCount)
        let first = at - p.at
        let plain = p.gain == 1 && Double(first) >= p.fadeIn && Double(first + Int64(got)) <= Double(p.frames) - p.fadeOut
        for c in 0..<channels {
          // One channel goes to both sides.
          let source = from[min(c, has - 1)]
          let dest = to[c] + Int(at - start)
          // Added, not put: pieces on different layers play at the same time.
          if plain { for i in 0..<got { dest[i] += source[i] } } else {
            for i in 0..<got { dest[i] += source[i] * p.level(first + Int64(i)) }
          }
        }
        at += Int64(got)
      }
    }
    return out
  }

  private func open(_ url: URL) throws -> AVAudioFile {
    if let f = files[url] { return f }
    let f = try AVAudioFile(forReading: url)
    guard f.processingFormat.sampleRate == format.sampleRate else { throw EditFailure("One of the files has another sample rate.") }
    files[url] = f
    return f
  }

  private func buffer(like f: AVAudioFormat) throws -> AVAudioPCMBuffer {
    if let b = scratch[f.channelCount], b.format == f { return b }
    guard let b = AVAudioPCMBuffer(pcmFormat: f, frameCapacity: Self.block) else { throw EditFailure("There's no room to work on this.") }
    scratch[f.channelCount] = b
    return b
  }

  /// The whole track as a WAV.
  func write(to dest: URL, bits: Int, float: Bool) throws {
    guard length > 0 else { throw EditFailure("There's nothing on the track.") }
    let channels = Int(format.channelCount)
    let size = bits / 8
    let bytes = Int(length) * channels * size
    guard bytes < Int(UInt32.max) - 1024 else { throw EditFailure("That's too long for one WAV file.") }
    guard FileManager.default.createFile(atPath: dest.path, contents: nil) else { throw EditFailure("There's no room to save this.") }
    let file = try FileHandle(forWritingTo: dest)
    defer { try? file.close() }
    do {
      try file.write(contentsOf: Self.header(rate: Int(format.sampleRate), channels: channels, bits: bits, float: float, bytes: bytes))
      var at: Int64 = 0
      while at < length {
        try autoreleasepool {
          let n = Int(min(65_536, length - at))
          let buf = try read(from: at, count: n)
          try file.write(contentsOf: Self.encode(buf, channels: channels, bits: bits, float: float))
          at += Int64(n)
        }
      }
      if bytes % 2 == 1 { try file.write(contentsOf: Data([0])) }
    } catch {
      try? FileManager.default.removeItem(at: dest)
      throw error
    }
  }

  /// A WAV as a FLAC (the same sound) or an M4A at 256 kbps.
  static func compress(_ wav: URL, to dest: URL) throws {
    do {
      let source = try AVAudioFile(forReading: wav)
      let format = source.processingFormat
      // AAC has no higher rates than these.
      let high = format.sampleRate > 48_000 && dest.pathExtension != "flac"
      let rate: Double = !high ? format.sampleRate : format.sampleRate.truncatingRemainder(dividingBy: 48_000) == 0 ? 48_000 : 44_100
      var settings: [String: Any] = [AVSampleRateKey: rate, AVNumberOfChannelsKey: format.channelCount]
      if dest.pathExtension == "flac" {
        settings[AVFormatIDKey] = kAudioFormatFLAC
        settings[AVEncoderBitDepthHintKey] = min(24, source.fileFormat.streamDescription.pointee.mBitsPerChannel)
      } else {
        settings[AVFormatIDKey] = kAudioFormatMPEG4AAC
        settings[AVEncoderBitRateKey] = 128_000 * Int(min(2, format.channelCount))
      }
      let out = try AVAudioFile(forWriting: dest, settings: settings, commonFormat: .pcmFormatFloat32, interleaved: false)
      let turn = rate == format.sampleRate ? nil : AVAudioConverter(from: format, to: out.processingFormat)
      let size: AVAudioFrameCount = 65_536
      if let turn {
        var done = false
        while !done {
          try autoreleasepool {
            let to = AVAudioPCMBuffer(pcmFormat: out.processingFormat, frameCapacity: size)!
            var problem: NSError?
            let state = turn.convert(to: to, error: &problem) { _, status in
              let buf = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: size)!
              guard source.framePosition < source.length, (try? source.read(into: buf)) != nil, buf.frameLength > 0 else { status.pointee = .endOfStream; return nil }
              status.pointee = .haveData
              return buf
            }
            if let problem { throw problem }
            if to.frameLength > 0 { try out.write(from: to) }
            done = state == .endOfStream || state == .error
          }
        }
      } else {
        while source.framePosition < source.length {
          try autoreleasepool {
            let buf = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: size)!
            try source.read(into: buf)
            try out.write(from: buf)
          }
        }
      }
    } catch {
      try? FileManager.default.removeItem(at: dest)
      throw error
    }
  }

  private static func encode(_ buf: AVAudioPCMBuffer, channels: Int, bits: Int, float: Bool) -> Data {
    let n = Int(buf.frameLength)
    let from = buf.floatChannelData!
    let size = bits / 8
    var out = Data(count: n * channels * size)
    out.withUnsafeMutableBytes { raw in
      let base = raw.baseAddress!
      let top = pow(2.0, Double(bits - 1))
      for c in 0..<channels {
        let source = from[c]
        var at = c * size
        for i in 0..<n {
          if float {
            if bits == 64 { base.storeBytes(of: Double(source[i]).bitPattern.littleEndian, toByteOffset: at, as: UInt64.self) } else {
              base.storeBytes(of: source[i].bitPattern.littleEndian, toByteOffset: at, as: UInt32.self)
            }
          } else {
            let x = Int32(max(-top, min(top - 1, (Double(source[i]) * top).rounded())))
            switch bits {
            case 8: base.storeBytes(of: UInt8(x + 128), toByteOffset: at, as: UInt8.self)
            case 16: base.storeBytes(of: Int16(x).littleEndian, toByteOffset: at, as: Int16.self)
            case 24:
              base.storeBytes(of: UInt8(truncatingIfNeeded: x), toByteOffset: at, as: UInt8.self)
              base.storeBytes(of: UInt8(truncatingIfNeeded: x >> 8), toByteOffset: at + 1, as: UInt8.self)
              base.storeBytes(of: UInt8(truncatingIfNeeded: x >> 16), toByteOffset: at + 2, as: UInt8.self)
            default: base.storeBytes(of: x.littleEndian, toByteOffset: at, as: Int32.self)
            }
          }
          at += channels * size
        }
      }
    }
    return out
  }

  private static func header(rate: Int, channels: Int, bits: Int, float: Bool, bytes: Int) -> Data {
    var d = Data()
    func u32(_ n: Int) { withUnsafeBytes(of: UInt32(n).littleEndian) { d.append(contentsOf: $0) } }
    func u16(_ n: Int) { withUnsafeBytes(of: UInt16(n).littleEndian) { d.append(contentsOf: $0) } }
    let frame = channels * bits / 8
    d.append(contentsOf: Array("RIFF".utf8)); u32(36 + bytes + bytes % 2)
    d.append(contentsOf: Array("WAVEfmt ".utf8)); u32(16); u16(float ? 3 : 1); u16(channels)
    u32(rate); u32(rate * frame); u16(frame); u16(bits)
    d.append(contentsOf: Array("data".utf8)); u32(bytes)
    return d
  }
}

/// Plays an EditMixer's track, a little at a time so a long one starts at once. Main thread only.
final class EditPlayer {
  /// From one press of play to the next stop.
  private final class Run {
    let mixer: EditMixer
    let start: Int64
    /// What goes round and round, instead of playing to the end.
    let loop: Range<Int64>?
    /// How far it's been read. Only touched on `reading` once it's going.
    var read: Int64
    private var over = false
    private let lock = NSLock()

    init(_ mixer: EditMixer, start: Int64, loop: Range<Int64>?) {
      self.mixer = mixer
      self.start = start
      self.loop = loop
      read = start
    }
    func finish() {
      lock.lock()
      over = true
      lock.unlock()
    }
    /// Nothing of an old run may still reach the speakers once a new one began.
    func unlessOver(_ job: () -> Void) {
      lock.lock()
      if !over { job() }
      lock.unlock()
    }
  }

  let engine: AVAudioEngine
  private let node = AVAudioPlayerNode()
  private let reading = DispatchQueue(label: "pocket.edit", qos: .userInitiated)
  private var run: Run?
  private var connected: AVAudioFormat?
  private var pausedAt = 0.0
  private var lastKnown = 0.0
  /// Played to the end. Called on the main queue.
  var onEnded: (() -> Void)?

  private static let ahead = 4

  init(engine: AVAudioEngine = AVAudioEngine()) {
    self.engine = engine
    engine.attach(node)
  }

  var isPlaying: Bool { run != nil }

  /// How many samples have come out of the speakers since play was pressed; nil until the first one does.
  private var heard: Int64? {
    guard let run, let t = node.lastRenderTime, t.isSampleTimeValid || t.isHostTimeValid, let p = node.playerTime(forNodeTime: t), p.isSampleTimeValid else { return nil }
    let rate = run.mixer.format.sampleRate
    var n = Double(p.sampleTime)
    // The engine works in pieces of almost a tenth of a second, and what it hands over takes a moment to
    // be heard (long with wireless headphones). Without this it would go in steps, and be ahead.
    if !engine.isInManualRenderingMode, t.isHostTimeValid {
      let since = AVAudioTime.seconds(forHostTime: mach_absolute_time()) - AVAudioTime.seconds(forHostTime: t.hostTime)
      n += (max(-0.5, min(0.5, since)) - Self.latency(engine)) * rate
    }
    return n > 0 ? Int64(n) : nil
  }

  private static func latency(_ engine: AVAudioEngine) -> Double {
    #if os(iOS)
    return AVAudioSession.sharedInstance().outputLatency
    #else
    return engine.outputNode.presentationLatency
    #endif
  }

  /// It can be heard: from here on `position` moves.
  var isSounding: Bool { heard != nil }

  /// Seconds.
  var position: Double {
    guard let run else { return pausedAt }
    guard let n = heard else { return lastKnown }
    var at = run.start + n
    if let l = run.loop, at >= l.upperBound { at = l.lowerBound + (at - l.lowerBound) % Int64(l.count) }
    lastKnown = Double(min(run.mixer.length, at)) / run.mixer.format.sampleRate
    return lastKnown
  }

  /// `loop`: a stretch (seconds) that goes round and round without a gap. Starts inside of it.
  func play(_ mixer: EditMixer, from seconds: Double, loop: ClosedRange<Double>? = nil) throws {
    halt()
    let rate = mixer.format.sampleRate
    let sample = { (s: Double) in max(0, min(mixer.length, Int64((s * rate).rounded()))) }
    let around = loop.map { sample($0.lowerBound)..<sample($0.upperBound) }.flatMap { $0.count > Int(rate / 100) ? $0 : nil }
    var start = sample(seconds)
    if let around, !around.contains(start) { start = around.lowerBound }
    pausedAt = Double(start) / rate
    lastKnown = pausedAt
    guard start < mixer.length else { return }
    if connected != mixer.format {
      engine.disconnectNodeOutput(node)
      engine.connect(node, to: engine.mainMixerNode, format: mixer.format)
      connected = mixer.format
    }
    let run = Run(mixer, start: start, loop: around)
    // The first bit now, so it starts right away. In from nothing, or it would click.
    let first = try read(run)
    if start > 0, let data = first.floatChannelData {
      let soft = min(Int(first.frameLength), Int(rate * 0.004))
      for c in 0..<Int(mixer.format.channelCount) { for i in 0..<soft { data[c][i] *= Float(i) / Float(soft) } }
    }
    schedule(first, run)
    if !engine.isRunning {
      engine.prepare()
      try engine.start()
    }
    node.play()
    self.run = run
    for _ in 1..<Self.ahead { more(run) }
  }

  private func read(_ run: Run) throws -> AVAudioPCMBuffer {
    let m = run.mixer
    let piece = Int64(m.format.sampleRate / 4)
    guard let l = run.loop else {
      let buf = try m.read(from: run.read, count: Int(min(m.length - run.read, piece)))
      run.read += Int64(buf.frameLength)
      return buf
    }
    // Over the seam and on: a piece is always full, however short what goes round is.
    if l.upperBound - run.read >= piece {
      let buf = try m.read(from: run.read, count: Int(piece))
      run.read += piece
      if run.read == l.upperBound { run.read = l.lowerBound }
      return buf
    }
    guard let out = AVAudioPCMBuffer(pcmFormat: m.format, frameCapacity: AVAudioFrameCount(piece)), let to = out.floatChannelData else {
      throw EditFailure("There's no room to work on this.")
    }
    out.frameLength = AVAudioFrameCount(piece)
    var done = 0
    while done < Int(piece) {
      let n = Int(min(piece - Int64(done), l.upperBound - run.read))
      let part = try m.read(from: run.read, count: n)
      for c in 0..<Int(m.format.channelCount) { (to[c] + done).update(from: part.floatChannelData![c], count: n) }
      done += n
      run.read += Int64(n)
      if run.read == l.upperBound { run.read = l.lowerBound }
    }
    return out
  }

  private func more(_ run: Run) {
    reading.async { [weak self] in
      guard let self, run.loop != nil || run.read < run.mixer.length, let buf = try? self.read(run) else { return }
      run.unlessOver { self.schedule(buf, run) }
    }
  }

  private func schedule(_ buf: AVAudioPCMBuffer, _ run: Run) {
    let last = run.loop == nil && run.read >= run.mixer.length
    // "Played back" needs a real output device; rendering without one (tests) only reports "rendered".
    let when: AVAudioPlayerNodeCompletionCallbackType = !last ? .dataConsumed : engine.isInManualRenderingMode ? .dataRendered : .dataPlayedBack
    node.scheduleBuffer(buf, completionCallbackType: when) { [weak self] _ in
      guard let self else { return }
      if !last { return self.more(run) }
      DispatchQueue.main.async {
        guard self.run === run else { return }
        self.halt()
        self.pausedAt = Double(run.mixer.length) / run.mixer.format.sampleRate
        self.onEnded?()
      }
    }
  }

  private func halt() {
    guard let run else { return }
    run.finish()
    self.run = nil
    node.stop()
    // Whatever it was still reading is done with the files.
    reading.sync {}
  }

  func pause() {
    guard isPlaying else { return }
    pausedAt = position
    halt()
  }

  /// Let the speakers sleep while nothing plays.
  func rest() {
    if !isPlaying { engine.pause() }
  }

  /// The way out changed (headphones, a speaker): go on from there.
  func recover() {
    guard let run else { return }
    let rate = run.mixer.format.sampleRate
    try? play(run.mixer, from: position, loop: run.loop.map { Double($0.lowerBound) / rate...Double($0.upperBound) / rate })
  }
}
