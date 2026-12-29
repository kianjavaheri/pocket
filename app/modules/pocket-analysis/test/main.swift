import AVFoundation

let dir = URL(fileURLWithPath: CommandLine.arguments[1])
var passed = 0, failed = 0
func check(_ what: String, _ ok: Bool, _ info: String = "") { if ok { passed += 1 } else { failed += 1; print("FAIL", what, info) } }

for (name, bits, rate, channels) in [("a.mov", 16, 48000.0, 2), ("a.mp4", 16, 48000, 2), ("pcm.mov", 24, 48000, 2), ("a.mp3", 24, 48000, 2), ("a.flac", 24, 44100, 2), ("mono.wav", 16, 48000, 1)] {
  let out = dir.appendingPathComponent("out-\(name).wav")
  do {
    try await AudioConverter.toWav(dir.appendingPathComponent(name), out, bits: bits)
    let f = try AVAudioFile(forReading: out)
    let s = f.fileFormat.streamDescription.pointee
    check("\(name) format", s.mSampleRate == rate && Int(s.mChannelsPerFrame) == channels && Int(s.mBitsPerChannel) == bits)
    check("\(name) length \(Double(f.length) / rate)", abs(Double(f.length) / rate - 5) < 0.06)
    let b = AVAudioPCMBuffer(pcmFormat: f.processingFormat, frameCapacity: AVAudioFrameCount(f.length))!
    try f.read(into: b)
    var sum: Float = 0
    for i in 0..<Int(b.frameLength) { sum += b.floatChannelData![0][i] * b.floatChannelData![0][i] }
    let rms = (sum / Float(b.frameLength)).squareRoot()
    check("\(name) level \(rms)", channels == 1 ? rms > 0.2 : abs(rms - 0.354) < 0.01)
    let size = try FileManager.default.attributesOfItem(atPath: out.path)[.size] as! Int
    check("\(name) header", size == 44 + Int(f.length) * channels * bits / 8)
  } catch { check("\(name): \(error)", false) }
}
for name in ["mute.mp4", "junk.mp4", "missing.mp4"] {
  let out = dir.appendingPathComponent("no.wav")
  do {
    try await AudioConverter.toWav(dir.appendingPathComponent(name), out, bits: 16)
    check("\(name) should fail", false)
  } catch {
    check("\(name): says why (\(error.localizedDescription))", error is AudioConverter.Failure)
    check("\(name) leaves nothing behind", !FileManager.default.fileExists(atPath: out.path))
  }
}
do {
  // Another rate, and how loud it is over time.
  let out = dir.appendingPathComponent("other.wav")
  try await AudioConverter.toWav(dir.appendingPathComponent("a.flac"), out, bits: 24, rate: 48000)
  let f = try AVAudioFile(forReading: out)
  check("other rate", f.processingFormat.sampleRate == 48000 && abs(Double(f.length) / 48000 - 5) < 0.01)
  let loud = try AudioConverter.loudness(out, perSecond: 100)
  check("loudness length \(loud.count)", abs(loud.count - 500) <= 1)
  check("loudness of a steady tone", loud.dropFirst(2).dropLast(2).allSatisfy { $0 > 235 })
  let half = try AudioConverter.loudness(dir.appendingPathComponent("half.wav"), perSecond: 100)
  check("loud, then quiet", half[50] > 240 && half[150] < 40 && half[150] > 15, "\(half[50]) \(half[150])")
  let none = try AudioConverter.loudness(dir.appendingPathComponent("none.wav"), perSecond: 100)
  check("silent: all zeros", none.count == 100 && none.allSatisfy { $0 == 0 })
} catch { check("loudness: \(error)", false) }
print("converter: \(passed) passed" + (failed > 0 ? ", \(failed) FAILED" : ""))
exit(failed > 0 ? 1 : 0)
