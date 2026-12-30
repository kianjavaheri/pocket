import AVFoundation

struct Piece: Decodable { let path: String; let from: Double; let frames: Double; let at: Double; let gain: Double; let fadeIn: Double; let fadeOut: Double }
struct Case: Decodable { let name: String; let want: String?; let rate: Double; let channels: Int; let bits: Int; let float: Bool; let exact: Bool; let pieces: [Piece] }

let dir = URL(fileURLWithPath: CommandLine.arguments[1])
let cases = try! JSONDecoder().decode([Case].self, from: Data(contentsOf: dir.appendingPathComponent("cases.json")))
var passed = 0, failed = 0
func check(_ what: String, _ ok: Bool, _ info: String = "") { if ok { passed += 1 } else { failed += 1; print("FAIL", what, info) } }

/// `channels`: always two when it plays, like in the app.
func mixer(_ c: Case, channels: Int = 2) -> EditMixer {
  try! EditMixer(c.pieces.map { EditPiece(url: URL(fileURLWithPath: $0.path), from: Int64($0.from), frames: Int64($0.frames), at: Int64($0.at), gain: Float($0.gain), fadeIn: $0.fadeIn, fadeOut: $0.fadeOut) }, rate: c.rate, channels: channels)
}
func samples(_ url: URL) -> [[Float]] {
  let f = try! AVAudioFile(forReading: url)
  let b = AVAudioPCMBuffer(pcmFormat: f.processingFormat, frameCapacity: AVAudioFrameCount(f.length))!
  try! f.read(into: b)
  return (0..<Int(f.processingFormat.channelCount)).map { Array(UnsafeBufferPointer(start: b.floatChannelData![$0], count: Int(b.frameLength))) }
}

final class Speaker {
  let engine = AVAudioEngine()
  let player: EditPlayer
  let rate: Double
  var out: [Float] = []
  init(rate: Double) {
    self.rate = rate
    try! engine.enableManualRenderingMode(.offline, format: AVAudioFormat(standardFormatWithSampleRate: rate, channels: 2)!, maximumFrameCount: 512)
    player = EditPlayer(engine: engine)
  }
  /// Slow enough for the reading to keep up, as it easily does in real time.
  func render(_ seconds: Double) {
    let buf = AVAudioPCMBuffer(pcmFormat: engine.manualRenderingFormat, frameCapacity: 512)!
    var left = Int((seconds * rate).rounded())
    while left > 0 {
      _ = try! engine.renderOffline(AVAudioFrameCount(min(512, left)), to: buf)
      out += UnsafeBufferPointer(start: buf.floatChannelData![0], count: Int(buf.frameLength))
      left -= Int(buf.frameLength)
      usleep(700)
    }
  }
}
func worst(_ a: ArraySlice<Float>, _ b: ArraySlice<Float>) -> Float { zip(a, b).map { abs($0 - $1) }.max() ?? 9 }

for c in cases {
  let dest = dir.appendingPathComponent("got.wav")
  try! mixer(c, channels: c.channels).write(to: dest, bits: c.bits, float: c.float)
  if let want = c.want {
    let a = [UInt8](try! Data(contentsOf: dest)), b = [UInt8](try! Data(contentsOf: URL(fileURLWithPath: want)))
    check("\(c.name): same length", a.count == b.count, "\(a.count) \(b.count)")
    let header = Array(a.prefix(44)) == Array(b.prefix(44))
    check("\(c.name): same header", header)
    let off = zip(a, b).filter { $0 != $1 }.count
    // Faded samples may round the other way in their last bit.
    let faded = c.pieces.reduce(0.0) { $0 + ($1.gain == 1 ? $1.fadeIn + $1.fadeOut : $1.frames) } * Double(c.channels)
    check("\(c.name): same bytes outside of fades", Double(off) <= faded * 2, "\(off) differ, \(faded) samples are faded")
    let x = samples(dest), y = samples(URL(fileURLWithPath: want))
    let d = (0..<x.count).map { worst(x[$0][...], y[$0][...]) }.max()!
    check("\(c.name): same sound", d <= 1.01 * Float(pow(2.0, -Double(min(c.bits, 24) - 1))), "\(d)")
  }
  guard c.bits != 8 else { continue }
  let file = samples(dest)
  let tol = c.bits == 16 ? Float(1.0 / 32768) : 2e-7
  let s = Speaker(rate: c.rate)
  let total = Double(file[0].count) / c.rate
  var ended = false
  s.player.onEnded = { ended = true }
  try! s.player.play(mixer(c), from: 0)
  s.render(total)
  check("\(c.name): plays what it writes", worst(s.out[...], file[0][...]) <= tol, "\(worst(s.out[...], file[0][...]))")
  s.render(0.2)
  RunLoop.main.run(until: Date().addingTimeInterval(0.1))
  check("\(c.name): says when it's over", ended && !s.player.isPlaying && abs(s.player.position - total) < 0.001)

  // From the middle, then somewhere else while playing, then paused.
  s.out = []
  try! s.player.play(mixer(c), from: 3.1)
  s.render(0.7)
  check("\(c.name): knows where it is", abs(s.player.position - 3.8) < 0.02, "\(s.player.position)")
  try! s.player.play(mixer(c), from: 1.25)
  s.render(0.9)
  let n = { (t: Double) in Int((t * c.rate).rounded()) }
  let soft = n(0.005)
  check("\(c.name): from the middle", worst(s.out[soft..<n(0.7)], file[0][(n(3.1) + soft)...]) <= tol)
  check("\(c.name): then elsewhere, nothing left over", worst(s.out[(n(0.7) + soft)..<n(1.6)], file[0][(n(1.25) + soft)...]) <= tol)
  s.player.pause()
  check("\(c.name): stays where it's paused", abs(s.player.position - 2.15) < 0.02 && !s.player.isPlaying, "\(s.player.position)")
  s.player.rest()
  s.out = []
  try! s.player.play(mixer(c), from: s.player.position)
  s.render(0.3)
  check("\(c.name): goes on after resting", s.out.contains { abs($0) > 0.001 })
  s.player.pause()

  // Round and round: a long stretch, one shorter than the pieces it's read in, and in from its middle.
  for (from, to, at) in [(1.5, 2.6, 1.5), (3.0, 3.09, 3.0), (2.0, 2.7, 2.4)] {
    s.out = []
    try! s.player.play(mixer(c), from: at, loop: from...to)
    s.render(2.9)
    let (a, b) = (n(from), n(to))
    let want = (0..<n(2.9)).map { file[0][a + (n(at) - a + $0) % (b - a)] }
    check("\(c.name): loops \(from) to \(to) without a gap", worst(s.out[soft...], want[soft...]) <= tol, "\(worst(s.out[soft...], want[soft...]))")
    let there = from + (at - from + 2.9).truncatingRemainder(dividingBy: to - from)
    let off = abs(s.player.position - there)
    check("\(c.name): knows where it is in the loop", min(off, to - from - off) < 0.02 && s.player.isPlaying, "\(s.player.position) \(there)")
    s.player.recover()
    s.render(0.4)
    check("\(c.name): still loops after the way out changed", s.player.position >= from - 0.001 && s.player.position <= to)
  }
  s.player.pause()
}
do {
  let c = cases[0]
  let wrong = try EditMixer(mixer(c).format.sampleRate == 0 ? [] : [EditPiece(url: URL(fileURLWithPath: c.pieces[0].path), from: 0, frames: 100, at: 0, gain: 1, fadeIn: 0, fadeOut: 0)], rate: 96000, channels: 2)
  _ = try wrong.read(from: 0, count: 10)
  check("another sample rate is refused", false)
} catch { check("another sample rate is refused", error is EditFailure) }
do {
  // The kinds of file that aren't WAVs.
  let wav = dir.appendingPathComponent("whole.wav")
  for (i, c) in cases.enumerated() where i < 4 {
    try! mixer(c, channels: c.channels).write(to: wav, bits: c.float ? 24 : c.bits, float: false)
    let a = samples(wav)
    let flac = dir.appendingPathComponent("a\(i).flac")
    try! EditMixer.compress(wav, to: flac)
    let b = samples(flac)
    check("\(c.name): FLAC is the same sound", a.count == b.count && a[0].count == b[0].count && (0..<a.count).allSatisfy { worst(a[$0][...], b[$0][...]) == 0 }, "\(a[0].count) \(b[0].count)")
    let m4a = dir.appendingPathComponent("a\(i).m4a")
    try! EditMixer.compress(wav, to: m4a)
    let f = try! AVAudioFile(forReading: m4a)
    check("\(c.name): M4A", f.fileFormat.streamDescription.pointee.mFormatID == kAudioFormatMPEG4AAC && abs(Double(f.length) / f.fileFormat.sampleRate - Double(a[0].count) / c.rate) < 0.1, "\(f.length) \(a[0].count)")
  }
  let high = dir.appendingPathComponent("high.m4a")
  try! EditMixer.compress(dir.appendingPathComponent("high.wav"), to: high)
  let f = try! AVAudioFile(forReading: high)
  check("96 kHz as an M4A", f.fileFormat.sampleRate == 48000 && abs(Double(f.length) / 48000 - 3) < 0.1, "\(f.fileFormat.sampleRate) \(f.length)")
}
print("editor sound: \(passed) passed" + (failed > 0 ? ", \(failed) FAILED" : ""))
exit(failed > 0 ? 1 : 0)
