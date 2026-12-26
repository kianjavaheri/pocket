import AVFoundation

/// Turns the sound of any audio or video file iOS can read into a WAV, a bit at a time, so a long
/// video doesn't have to fit in memory. Pure Swift: tested on a Mac by test/run.sh.
enum AudioConverter {
  struct Failure: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
  }

  static func toWav(_ source: URL, _ dest: URL, bits: Int) async throws {
    let asset = AVURLAsset(url: source, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
    let tracks: [AVAssetTrack]
    do {
      tracks = try await asset.loadTracks(withMediaType: .audio)
    } catch {
      throw Failure("This file couldn't be read.")
    }
    guard let track = tracks.first else { throw Failure("There's no sound in this file.") }
    let formats = try await track.load(.formatDescriptions)
    guard let format = formats.first, let asbd = CMAudioFormatDescriptionGetStreamBasicDescription(format)?.pointee, asbd.mSampleRate > 0 else {
      throw Failure("This file couldn't be read.")
    }
    let rate = Int(asbd.mSampleRate.rounded())
    let channels = max(1, min(2, Int(asbd.mChannelsPerFrame)))

    let reader = try AVAssetReader(asset: asset)
    let output = AVAssetReaderTrackOutput(track: track, outputSettings: [
      AVFormatIDKey: kAudioFormatLinearPCM,
      AVLinearPCMBitDepthKey: bits,
      AVLinearPCMIsFloatKey: false,
      AVLinearPCMIsBigEndianKey: false,
      AVLinearPCMIsNonInterleaved: false,
      AVSampleRateKey: rate,
      AVNumberOfChannelsKey: channels,
    ])
    output.alwaysCopiesSampleData = false
    guard reader.canAdd(output) else { throw Failure("This file couldn't be read.") }
    reader.add(output)
    guard reader.startReading() else { throw Failure("This file couldn't be read.") }

    guard FileManager.default.createFile(atPath: dest.path, contents: nil) else { throw Failure("There's no room to work on this file.") }
    let file = try FileHandle(forWritingTo: dest)
    defer { try? file.close() }
    do {
      try file.write(contentsOf: header(rate: rate, channels: channels, bits: bits, bytes: 0))
      var total = 0
      while let sample = output.copyNextSampleBuffer() {
        try Task.checkCancellation()
        try autoreleasepool {
          guard let block = CMSampleBufferGetDataBuffer(sample) else { return }
          var data = Data(count: CMBlockBufferGetDataLength(block))
          let status = data.withUnsafeMutableBytes { CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: $0.count, destination: $0.baseAddress!) }
          guard status == kCMBlockBufferNoErr else { throw Failure("This file couldn't be read to the end.") }
          total += data.count
          guard total < Int(UInt32.max) - 1024 else { throw Failure("That's too long for one WAV file.") }
          try file.write(contentsOf: data)
        }
      }
      guard reader.status == .completed else { throw Failure("This file couldn't be read to the end.") }
      guard total > 0 else { throw Failure("There's no sound in this file.") }
      if total % 2 == 1 { try file.write(contentsOf: Data([0])) }
      try file.seek(toOffset: 0)
      try file.write(contentsOf: header(rate: rate, channels: channels, bits: bits, bytes: total))
    } catch {
      reader.cancelReading()
      try? FileManager.default.removeItem(at: dest)
      throw error
    }
  }

  private static func header(rate: Int, channels: Int, bits: Int, bytes: Int) -> Data {
    var d = Data()
    func u32(_ n: Int) { withUnsafeBytes(of: UInt32(n).littleEndian) { d.append(contentsOf: $0) } }
    func u16(_ n: Int) { withUnsafeBytes(of: UInt16(n).littleEndian) { d.append(contentsOf: $0) } }
    let frame = channels * bits / 8
    d.append(contentsOf: Array("RIFF".utf8)); u32(36 + bytes + bytes % 2)
    d.append(contentsOf: Array("WAVEfmt ".utf8)); u32(16); u16(1); u16(channels)
    u32(rate); u32(rate * frame); u16(frame); u16(bits)
    d.append(contentsOf: Array("data".utf8)); u32(bytes)
    return d
  }
}
