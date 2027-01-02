import AVFoundation

/// A file faster or slower, for the editor: as a WAV with decimals, so nothing louder than a file can be gets cut off.
/// `EditMixer` plays from that, like from any other file. What was at second `t` is at `t / speed` in it.
enum EditSpeed {
  private static let block: AVAudioFrameCount = 16_384

  static func make(_ from: URL, to dest: URL, rate: Double, speed: Double, keepPitch: Bool) throws {
    do {
      let source = try AVAudioFile(forReading: from)
      let length = AVAudioFramePosition((Double(source.length) / source.processingFormat.sampleRate / speed * rate).rounded())
      guard length > 0 else { throw EditFailure("There's no sound in this file.") }
      if keepPitch { try stretched(source, to: dest, rate: rate, speed: speed, length: length) } else { try tape(source, to: dest, rate: rate, speed: speed, length: length) }
    } catch {
      try? FileManager.default.removeItem(at: dest)
      throw error
    }
  }

  private static func file(_ dest: URL, rate: Double, channels: AVAudioChannelCount) throws -> AVAudioFile {
    let settings: [String: Any] = [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: rate, AVNumberOfChannelsKey: channels, AVLinearPCMBitDepthKey: 32, AVLinearPCMIsFloatKey: true, AVLinearPCMIsBigEndianKey: false]
    return try AVAudioFile(forWriting: dest, settings: settings, commonFormat: .pcmFormatFloat32, interleaved: false)
  }

  /// The pitch goes along: the samples are read as if there were more, or fewer, of them in a second.
  private static func tape(_ source: AVAudioFile, to dest: URL, rate: Double, speed: Double, length: AVAudioFramePosition) throws {
    let format = source.processingFormat
    guard let played = AVAudioFormat(standardFormatWithSampleRate: format.sampleRate * speed, channels: format.channelCount),
          let wanted = AVAudioFormat(standardFormatWithSampleRate: rate, channels: format.channelCount),
          let turn = AVAudioConverter(from: played, to: wanted)
    else { throw EditFailure("This kind of sound can't be sped up or slowed down here.") }
    turn.sampleRateConverterQuality = AVAudioQuality.max.rawValue
    let out = try file(dest, rate: rate, channels: format.channelCount)
    var left = length
    var done = false
    while !done, left > 0 {
      try autoreleasepool {
        let to = AVAudioPCMBuffer(pcmFormat: wanted, frameCapacity: block)!
        var problem: NSError?
        let state = turn.convert(to: to, error: &problem) { _, status in
          let buf = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: block)!
          guard source.framePosition < source.length, (try? source.read(into: buf)) != nil, buf.frameLength > 0,
                let as_ = AVAudioPCMBuffer(pcmFormat: played, frameCapacity: buf.frameLength) else { status.pointee = .endOfStream; return nil }
          as_.frameLength = buf.frameLength
          for c in 0..<Int(format.channelCount) { as_.floatChannelData![c].update(from: buf.floatChannelData![c], count: Int(buf.frameLength)) }
          status.pointee = .haveData
          return as_
        }
        if let problem { throw problem }
        to.frameLength = AVAudioFrameCount(min(left, AVAudioFramePosition(to.frameLength)))
        if to.frameLength > 0 { try out.write(from: to) }
        left -= AVAudioFramePosition(to.frameLength)
        done = state == .endOfStream || state == .error
      }
    }
  }

  /// The pitch stays: the same unit the player uses, run as fast as it goes.
  private static func stretched(_ source: AVAudioFile, to dest: URL, rate: Double, speed: Double, length: AVAudioFramePosition) throws {
    let format = source.processingFormat
    guard let wanted = AVAudioFormat(standardFormatWithSampleRate: rate, channels: format.channelCount) else { throw EditFailure("This kind of sound can't be sped up or slowed down here.") }
    let engine = AVAudioEngine()
    let node = AVAudioPlayerNode()
    let unit = AVAudioUnitTimePitch()
    unit.rate = Float(speed)
    try engine.enableManualRenderingMode(.offline, format: wanted, maximumFrameCount: block)
    engine.attach(node)
    engine.attach(unit)
    engine.connect(node, to: unit, format: format)
    engine.connect(unit, to: engine.mainMixerNode, format: format)
    node.scheduleFile(source, at: nil)
    try engine.start()
    node.play()
    defer { engine.stop() }
    let out = try file(dest, rate: rate, channels: format.channelCount)
    let buf = AVAudioPCMBuffer(pcmFormat: engine.manualRenderingFormat, frameCapacity: block)!
    var left = length
    while left > 0 {
      try autoreleasepool {
        let state = try engine.renderOffline(AVAudioFrameCount(min(left, AVAudioFramePosition(block))), to: buf)
        guard state == .success, buf.frameLength > 0 else { throw EditFailure("The speed couldn't be changed.") }
        try out.write(from: buf)
        left -= AVAudioFramePosition(buf.frameLength)
      }
    }
  }
}
