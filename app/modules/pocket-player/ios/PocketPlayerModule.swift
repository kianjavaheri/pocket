import AVFoundation
import AVKit
import ExpoModulesCore
import MediaPlayer

/// JS bridge for PlaybackEngine, plus the parts of being a music player that live outside it:
/// the audio session, lock screen / Control Center, headphones unplugged, calls and Siri ducking.
/// Everything runs on the main queue.
public class PocketPlayerModule: Module {
  private lazy var player = makePlayer()
  private func makePlayer() -> PlaybackEngine {
    let p = PlaybackEngine()
    p.onEnded = { [weak self] in
      self?.publishElapsed()
      self?.restSoon()
      self?.sendEvent("onEnded")
    }
    p.onWake = { [weak self] in self?.watch?.woke() }
    return p
  }
  private var watch: SoundWatch?
  /// One for all the little ticks: making a new one each time means starting it up each time.
  private lazy var ticker = UISelectionFeedbackGenerator()
  private lazy var editor = makeEditor()
  private func makeEditor() -> EditPlayer {
    let e = EditPlayer()
    e.onEnded = { [weak self] in
      self?.restEditorSoon()
      self?.sendEvent("onEditStop", ["position": self?.editor.position ?? 0, "ended": true])
    }
    editorObserver = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: e.engine, queue: .main) { [weak e] _ in
      e?.recover()
    }
    return e
  }
  private var editorObserver: NSObjectProtocol? {
    didSet { if let oldValue { NotificationCenter.default.removeObserver(oldValue) } }
  }
  private var editorRest: DispatchWorkItem?
  private var configObserver: NSObjectProtocol?
  /// What's loaded, to open it again if iOS resets its audio system.
  private var loadedURL: URL?
  private var loopRange: (Double, Double)?
  private var speed = (1.0, false)
  private var restTimer: DispatchWorkItem?
  private var observers: [NSObjectProtocol] = []
  private var sessionReady = false
  private var remoteReady = false
  private var info: [String: Any] = [:]
  private var artworkURL: String?
  private var resumeAfterInterruption = false
  private var lastPosition: Double = 0

  public func definition() -> ModuleDefinition {
    Name("PocketPlayer")
    Events("onEnded", "onRemote", "onState", "onRoute", "onEditStop")

    OnCreate {
      DispatchQueue.main.async { self.observe() }
      // The system's list of speakers is a lot to load. Better now than under a song, when the devices menu opens.
      DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) {
        if !self.player.isPlaying { _ = AVRoutePickerView(frame: .zero) }
      }
    }

    OnDestroy {
      self.observers.forEach { NotificationCenter.default.removeObserver($0) }
      if let o = self.configObserver { NotificationCenter.default.removeObserver(o) }
      if let o = self.editorObserver { NotificationCenter.default.removeObserver(o) }
    }

    /// Opens a local file (file:// URI), paused at `at`. Returns its duration in seconds.
    AsyncFunction("load") { (uri: String, at: Double, loopStart: Double?, loopEnd: Double?) throws -> Double in
      guard let url = URL(string: uri), url.isFileURL else { throw Exception(name: "BadURL", description: "Not a local file: \(uri)") }
      let loop = Self.range(loopStart, loopEnd)
      try self.player.load(url, at: at, loop: loop)
      self.loadedURL = url
      self.loopRange = loop
      self.lastPosition = at
      return self.player.duration
    }.runOnQueue(.main)

    AsyncFunction("play") {
      try self.activateSession()
      if self.watch == nil { self.watch = SoundWatch(self.player.engine) }
      try self.player.play()
      self.publishElapsed()
    }.runOnQueue(.main)

    AsyncFunction("tick") {
      self.ticker.selectionChanged()
      self.ticker.prepare()
    }.runOnQueue(.main)

    AsyncFunction("pause") {
      self.player.pause()
      self.publishElapsed()
      self.restSoon()
    }.runOnQueue(.main)

    AsyncFunction("seek") { (seconds: Double) in
      self.player.seek(to: seconds)
      self.lastPosition = self.player.position
      self.publishElapsed()
    }.runOnQueue(.main)

    AsyncFunction("setLoop") { (start: Double?, end: Double?) in
      self.loopRange = Self.range(start, end)
      self.player.setLoop(self.loopRange)
    }.runOnQueue(.main)

    AsyncFunction("setVolume") { (volume: Double) in
      self.player.volume = Float(max(0, min(1, volume)))
    }.runOnQueue(.main)

    /// 1 is as it is. With `keepPitch` only the tempo changes, without it the pitch goes along like on a tape.
    AsyncFunction("setSpeed") { (speed: Double, keepPitch: Bool) in
      self.speed = (speed, keepPitch)
      self.player.setSpeed(speed, keepPitch: keepPitch)
      self.publishElapsed()
    }.runOnQueue(.main)

    AsyncFunction("stop") {
      self.player.stop()
      self.player.rest()
      self.loadedURL = nil
      self.loopRange = nil
      MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
      self.info = [:]
      self.artworkURL = nil // so playing the same song again fetches its cover again
    }.runOnQueue(.main)

    AsyncFunction("status") { () -> [String: Any] in
      let position = self.player.position
      // The loop wrapped: tell the lock screen, which otherwise counts on past the loop end.
      if self.player.isPlaying && position + 0.05 < self.lastPosition { self.publishElapsed() }
      self.lastPosition = position
      self.reportLost()
      return ["position": position, "duration": self.player.duration, "playing": self.player.isPlaying]
    }.runOnQueue(.main)

    // The editor's track (EditMixer.swift). It comes along every time: it's only a list of what plays when.

    /// With `loop` (start and end, in seconds) it goes round there. Resolves once it can be heard, with where
    /// it is then: waking the speakers takes a moment, and the line on screen has to wait for that.
    AsyncFunction("editPlay") { (pieces: [EditPieceRecord], rate: Double, at: Double, loop: [Double]?, promise: Promise) in
      do {
        self.editorRest?.cancel()
        // Always two sides: AVAudioEngine plays a single channel quieter than it is.
        let mixer = try EditMixer(pieces.map { try $0.piece() }, rate: rate, channels: 2)
        try self.activateSession()
        var around: ClosedRange<Double>?
        if let loop, loop.count == 2, loop[0] < loop[1] { around = loop[0]...loop[1] }
        try self.editor.play(mixer, from: at, loop: around)
        self.whenHeard(promise, until: Date().addingTimeInterval(1.5))
      } catch {
        promise.reject(error)
      }
    }.runOnQueue(.main)

    /// Resolves with where it stopped, in seconds.
    AsyncFunction("editPause") { () -> Double in
      self.editor.pause()
      self.restEditorSoon()
      return self.editor.position
    }.runOnQueue(.main)

    AsyncFunction("editStatus") { () -> [String: Any] in
      ["position": self.editor.position, "playing": self.editor.isPlaying]
    }.runOnQueue(.main)

    /// Writes it as a WAV at `dest` (a file:// URI).
    AsyncFunction("editWrite") { (pieces: [EditPieceRecord], rate: Double, channels: Int, bits: Int, float: Bool, dest: String) async throws in
      guard let to = URL(string: dest), to.isFileURL else { throw EditFailure("Not a local file: \(dest)") }
      let parts = try pieces.map { try $0.piece() }
      try await Task.detached(priority: .userInitiated) {
        try EditMixer(parts, rate: rate, channels: channels).write(to: to, bits: bits, float: float)
      }.value
    }

    /// A file faster or slower, as a WAV.
    AsyncFunction("editSpeed") { (from: String, rate: Double, speed: Double, keepPitch: Bool, dest: String) async throws in
      guard let file = URL(string: from), file.isFileURL, let to = URL(string: dest), to.isFileURL else { throw EditFailure("Not a local file: \(dest)") }
      try await Task.detached(priority: .userInitiated) { try EditSpeed.make(file, to: to, rate: rate, speed: speed, keepPitch: keepPitch) }.value
    }

    AsyncFunction("compress") { (from: String, dest: String) async throws in
      guard let wav = URL(string: from), wav.isFileURL, let to = URL(string: dest), to.isFileURL else { throw EditFailure("Not a local file: \(dest)") }
      try await Task.detached(priority: .userInitiated) { try EditMixer.compress(wav, to: to) }.value
    }

    /// Where the sound comes out: a name for headphones, a speaker or a car, empty for the phone itself.
    AsyncFunction("route") { () -> [String: String] in Self.route() }.runOnQueue(.main)

    /// The system's Bluetooth & AirPlay button, see-through: it's laid over a button of our own.
    View(PocketRouteButton.self) {}

    /// Lock screen / Control Center metadata and which skip buttons to show.
    AsyncFunction("setNowPlaying") { (meta: [String: String], canNext: Bool, canPrevious: Bool) in
      self.setupRemote()
      let center = MPRemoteCommandCenter.shared()
      center.nextTrackCommand.isEnabled = canNext
      center.previousTrackCommand.isEnabled = canPrevious
      var next: [String: Any] = [
        MPMediaItemPropertyTitle: meta["title"] ?? "Pocket",
        MPMediaItemPropertyArtist: meta["artist"] ?? "",
        MPMediaItemPropertyAlbumTitle: meta["album"] ?? "",
      ]
      if self.artworkURL == meta["artworkUrl"], let art = self.info[MPMediaItemPropertyArtwork] { next[MPMediaItemPropertyArtwork] = art }
      self.info = next
      self.publishElapsed()
      self.loadArtwork(meta["artworkUrl"])
    }.runOnQueue(.main)
  }

  private func reportLost() {
    let session = AVAudioSession.sharedInstance()
    guard let news = watch?.news(rate: session.sampleRate) else { return }
    let out = session.currentRoute.outputs.first?.portType.rawValue ?? "none"
    NSLog("[Pocket sound] %@, buffer: %.0f of %.0f ms, out: %@", news, session.ioBufferDuration * 1000, session.preferredIOBufferDuration * 1000, out)
  }

  private static func route() -> [String: String] {
    guard let out = AVAudioSession.sharedInstance().currentRoute.outputs.first,
          out.portType != .builtInSpeaker, out.portType != .builtInReceiver else { return ["name": ""] }
    return ["name": out.portName]
  }

  private static func range(_ start: Double?, _ end: Double?) -> (Double, Double)? {
    guard let start, let end, end > start else { return nil }
    return (start, end)
  }

  /// Half a minute after pausing, let the audio engine sleep. Not at once: pausing and resuming within
  /// a few seconds is common, and should stay instant.
  private func restSoon() {
    restTimer?.cancel()
    let work = DispatchWorkItem { [weak self] in self?.player.rest() }
    restTimer = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 30, execute: work)
  }

  private func restEditorSoon() {
    editorRest?.cancel()
    let work = DispatchWorkItem { [weak self] in self?.editor.rest() }
    editorRest = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 30, execute: work)
  }

  private func whenHeard(_ promise: Promise, until: Date) {
    // Stopped again meanwhile, over already, or no sign of life: then too, nobody's left waiting.
    if editor.isSounding || !editor.isPlaying || Date() > until { return promise.resolve(editor.position) }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.008) { [weak self] in
      guard let self else { return promise.resolve(0) }
      self.whenHeard(promise, until: until)
    }
  }

  /// A call, or headphones pulled out.
  private func pauseEditor() {
    guard editor.isPlaying else { return }
    editor.pause()
    restEditorSoon()
    sendEvent("onEditStop", ["position": editor.position, "ended": false])
  }

  // MARK: - Session

  /// Seconds of sound handed over at a time.
  private static let piece = 0.085

  private func activateSession() throws {
    let session = AVAudioSession.sharedInstance()
    if !sessionReady {
      try session.setCategory(.playback, mode: .default)
      // Hand the hardware more sound at a time. By default it gets about 0.02 s, so when the phone is
      // busy (taking a screenshot, a heavy screen) the next piece came late and playback crackled.
      // iOS may pick a nearby size; not getting it is no reason not to play.
      try? session.setPreferredIOBufferDuration(Self.piece)
      sessionReady = true
    }
    try session.setActive(true)
  }

  private func observe() {
    let nc = NotificationCenter.default
    observers.append(nc.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
      guard let self, let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
            let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
      if type == .began {
        self.pauseEditor()
        self.resumeAfterInterruption = self.player.isPlaying
        self.player.pause()
        self.restSoon()
        self.stateChanged()
      } else if self.resumeAfterInterruption,
                let opts = note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt,
                AVAudioSession.InterruptionOptions(rawValue: opts).contains(.shouldResume) {
        self.resumeAfterInterruption = false
        try? self.activateSession()
        try? self.player.play()
        self.stateChanged()
      }
    })
    observers.append(nc.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] note in
      guard let self else { return }
      self.sendEvent("onRoute", Self.route())
      // Another way out can come with its own, smaller size.
      let session = AVAudioSession.sharedInstance()
      if self.sessionReady && session.ioBufferDuration < Self.piece / 2 { try? session.setPreferredIOBufferDuration(Self.piece) }
      // Headphones unplugged / Bluetooth gone: pause rather than blast the speaker.
      guard let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
            AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable else { return }
      self.pauseEditor()
      guard self.player.isPlaying else { return }
      self.player.pause()
      self.restSoon()
      self.stateChanged()
    })
    // Rare: iOS restarted its audio system, so every engine made before is dead. Make a new one, paused
    // where the old one was.
    observers.append(nc.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main) { [weak self] _ in
      guard let self else { return }
      let volume = self.player.volume
      self.sessionReady = false
      self.pauseEditor()
      self.editor = self.makeEditor()
      self.watch = nil
      self.player = self.makePlayer()
      self.player.volume = volume
      self.player.setSpeed(self.speed.0, keepPitch: self.speed.1)
      self.watchConfig()
      if let url = self.loadedURL { try? self.player.load(url, at: self.lastPosition, loop: self.loopRange) }
      self.stateChanged()
    })
    watchConfig()
  }

  private func watchConfig() {
    let nc = NotificationCenter.default
    if let old = configObserver { nc.removeObserver(old) }
    configObserver = nc.addObserver(forName: .AVAudioEngineConfigurationChange, object: player.engine, queue: .main) { [weak self] _ in
      self?.player.recover()
    }
  }

  private func stateChanged() {
    publishElapsed()
    sendEvent("onState", ["playing": player.isPlaying, "position": player.position])
  }

  // MARK: - Lock screen

  private func publishElapsed() {
    guard !info.isEmpty else { return }
    info[MPMediaItemPropertyPlaybackDuration] = player.duration
    info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = player.position
    info[MPNowPlayingInfoPropertyPlaybackRate] = player.isPlaying ? player.speed : 0.0
    MPNowPlayingInfoCenter.default().nowPlayingInfo = info
  }

  private func loadArtwork(_ url: String?) {
    guard url != artworkURL else { return }
    artworkURL = url
    info[MPMediaItemPropertyArtwork] = nil
    guard let url, let u = URL(string: url) else { return }
    URLSession.shared.dataTask(with: u) { [weak self] data, _, _ in
      let image = data.flatMap { UIImage(data: $0) }
      DispatchQueue.main.async {
        guard let self, self.artworkURL == url else { return }
        // Offline or a bad reply: forget it, so the next update tries again.
        guard let image else { self.artworkURL = nil; return }
        guard !self.info.isEmpty else { return }
        self.info[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = self.info
      }
    }.resume()
  }

  private func setupRemote() {
    guard !remoteReady else { return }
    remoteReady = true
    let center = MPRemoteCommandCenter.shared()
    let send = { [weak self] (command: String, extra: [String: Any]) -> MPRemoteCommandHandlerStatus in
      // From the lock screen after a long pause the app may only just have woken: ask for time to act on it.
      var task = UIBackgroundTaskIdentifier.invalid
      let finish = {
        guard task != .invalid else { return }
        UIApplication.shared.endBackgroundTask(task)
        task = .invalid
      }
      task = UIApplication.shared.beginBackgroundTask(expirationHandler: finish)
      DispatchQueue.main.asyncAfter(deadline: .now() + 15, execute: finish)
      self?.sendEvent("onRemote", extra.merging(["command": command]) { $1 })
      return .success
    }
    center.playCommand.addTarget { _ in send("play", [:]) }
    center.pauseCommand.addTarget { _ in send("pause", [:]) }
    center.togglePlayPauseCommand.addTarget { _ in send("toggle", [:]) }
    center.nextTrackCommand.addTarget { _ in send("next", [:]) }
    center.previousTrackCommand.addTarget { _ in send("previous", [:]) }
    center.changePlaybackPositionCommand.addTarget { event in
      guard let e = event as? MPChangePlaybackPositionCommandEvent else { return .commandFailed }
      return send("seek", ["position": e.positionTime])
    }
  }
}

/// A piece as the app sends it. Fades in samples too.
struct EditPieceRecord: Record {
  @Field var uri: String = ""
  @Field var from: Double = 0
  @Field var frames: Double = 0
  @Field var at: Double = 0
  @Field var gain: Double = 1
  @Field var fadeIn: Double = 0
  @Field var fadeOut: Double = 0

  func piece() throws -> EditPiece {
    guard let url = URL(string: uri), url.isFileURL else { throw EditFailure("Not a local file: \(uri)") }
    return EditPiece(url: url, from: Int64(from), frames: Int64(frames), at: Int64(at), gain: Float(gain), fadeIn: fadeIn, fadeOut: fadeOut)
  }
}

/// Only this view can open the system's list of speakers, and only when it's really tapped.
final class PocketRouteButton: ExpoView {
  private let picker = AVRoutePickerView()

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    picker.tintColor = .clear
    picker.activeTintColor = .clear
    picker.prioritizesVideoDevices = false
    isAccessibilityElement = false
    addSubview(picker)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    picker.frame = bounds
  }

  /// Its own button may be smaller than the space it's given: all of it counts.
  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    guard bounds.contains(point) else { return nil }
    return picker.subviews.first { $0 is UIButton } ?? super.hitTest(point, with: event)
  }
}
