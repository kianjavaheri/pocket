import AVFoundation
import ExpoModulesCore
import MediaPlayer

/// JS bridge for PlaybackEngine, plus the parts of being a music player that live outside it:
/// the audio session, lock screen / Control Center, headphones unplugged, calls and Siri ducking.
/// Everything runs on the main queue.
public class PocketPlayerModule: Module {
  private lazy var player: PlaybackEngine = {
    let p = PlaybackEngine()
    p.onEnded = { [weak self] in
      self?.publishElapsed()
      self?.sendEvent("onEnded")
    }
    return p
  }()
  private var observers: [NSObjectProtocol] = []
  private var sessionReady = false
  private var remoteReady = false
  private var info: [String: Any] = [:]
  private var artworkURL: String?
  private var resumeAfterInterruption = false
  private var lastPosition: Double = 0

  public func definition() -> ModuleDefinition {
    Name("PocketPlayer")
    Events("onEnded", "onRemote", "onState")

    OnCreate {
      DispatchQueue.main.async { self.observe() }
    }

    OnDestroy {
      self.observers.forEach { NotificationCenter.default.removeObserver($0) }
    }

    /// Opens a local file (file:// URI), paused at `at`. Returns its duration in seconds.
    AsyncFunction("load") { (uri: String, at: Double, loopStart: Double?, loopEnd: Double?) throws -> Double in
      guard let url = URL(string: uri), url.isFileURL else { throw Exception(name: "BadURL", description: "Not a local file: \(uri)") }
      try self.player.load(url, at: at, loop: Self.range(loopStart, loopEnd))
      self.lastPosition = at
      return self.player.duration
    }.runOnQueue(.main)

    AsyncFunction("play") {
      try self.activateSession()
      try self.player.play()
      self.publishElapsed()
    }.runOnQueue(.main)

    AsyncFunction("pause") {
      self.player.pause()
      self.publishElapsed()
    }.runOnQueue(.main)

    AsyncFunction("seek") { (seconds: Double) in
      self.player.seek(to: seconds)
      self.lastPosition = self.player.position
      self.publishElapsed()
    }.runOnQueue(.main)

    AsyncFunction("setLoop") { (start: Double?, end: Double?) in
      self.player.setLoop(Self.range(start, end))
    }.runOnQueue(.main)

    AsyncFunction("setVolume") { (volume: Double) in
      self.player.volume = Float(max(0, min(1, volume)))
    }.runOnQueue(.main)

    AsyncFunction("stop") {
      self.player.stop()
      MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
      self.info = [:]
    }.runOnQueue(.main)

    AsyncFunction("status") { () -> [String: Any] in
      let position = self.player.position
      // The loop wrapped: tell the lock screen, which otherwise counts on past the loop end.
      if self.player.isPlaying && position + 0.05 < self.lastPosition { self.publishElapsed() }
      self.lastPosition = position
      return ["position": position, "duration": self.player.duration, "playing": self.player.isPlaying]
    }.runOnQueue(.main)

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

  private static func range(_ start: Double?, _ end: Double?) -> (Double, Double)? {
    guard let start, let end, end > start else { return nil }
    return (start, end)
  }

  // MARK: - Session

  private func activateSession() throws {
    let session = AVAudioSession.sharedInstance()
    if !sessionReady {
      try session.setCategory(.playback, mode: .default)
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
        self.resumeAfterInterruption = self.player.isPlaying
        self.player.pause()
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
      // Headphones unplugged / Bluetooth gone: pause rather than blast the speaker.
      guard let self, let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
            AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable, self.player.isPlaying else { return }
      self.player.pause()
      self.stateChanged()
    })
    observers.append(nc.addObserver(forName: .AVAudioEngineConfigurationChange, object: player.engine, queue: .main) { [weak self] _ in
      self?.player.recover()
    })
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
    info[MPNowPlayingInfoPropertyPlaybackRate] = player.isPlaying ? 1.0 : 0.0
    MPNowPlayingInfoCenter.default().nowPlayingInfo = info
  }

  private func loadArtwork(_ url: String?) {
    guard url != artworkURL else { return }
    artworkURL = url
    info[MPMediaItemPropertyArtwork] = nil
    guard let url, let u = URL(string: url) else { return }
    URLSession.shared.dataTask(with: u) { [weak self] data, _, _ in
      guard let data, let image = UIImage(data: data) else { return }
      DispatchQueue.main.async {
        guard let self, self.artworkURL == url, !self.info.isEmpty else { return }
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
