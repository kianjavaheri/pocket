import AVFoundation

let dir = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : FileManager.default.currentDirectoryPath

// Offline test of PlaybackEngine: render faster than real time and compare every output sample
// with the expected stream (lead-in, then the loop region repeated / the seek target onwards).

func fullDecode(_ url: URL) -> [[Float]] {
  let f = try! AVAudioFile(forReading: url)
  let buf = AVAudioPCMBuffer(pcmFormat: f.processingFormat, frameCapacity: AVAudioFrameCount(f.length))!
  try! f.read(into: buf)
  return (0..<Int(f.processingFormat.channelCount)).map { c in Array(UnsafeBufferPointer(start: buf.floatChannelData![c], count: Int(buf.frameLength))) }
}

func makeWav() -> URL {
  let url = URL(fileURLWithPath: dir + "/ramp.wav")
  let fmt = AVAudioFormat(standardFormatWithSampleRate: 44100, channels: 2)!
  let f = try! AVAudioFile(forWriting: url, settings: [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 2, AVLinearPCMBitDepthKey: 32, AVLinearPCMIsFloatKey: true, AVLinearPCMIsNonInterleaved: false], commonFormat: .pcmFormatFloat32, interleaved: false)
  let n = 44100 * 4
  let buf = AVAudioPCMBuffer(pcmFormat: fmt, frameCapacity: AVAudioFrameCount(n))!
  buf.frameLength = AVAudioFrameCount(n)
  for i in 0..<n {
    let v = Float(i % 10007) / 10007 - 0.5
    buf.floatChannelData![0][i] = v
    buf.floatChannelData![1][i] = -v
  }
  try! f.write(from: buf)
  return url
}

final class Harness {
  let engine = AVAudioEngine()
  let player: PlaybackEngine
  let format: AVAudioFormat
  var out: [[Float]] = [[], []]

  init(rate: Double) {
    format = AVAudioFormat(standardFormatWithSampleRate: rate, channels: 2)!
    try! engine.enableManualRenderingMode(.offline, format: format, maximumFrameCount: 512)
    player = PlaybackEngine(engine: engine)
  }

  func render(_ seconds: Double) {
    let total = Int(seconds * format.sampleRate)
    let buf = AVAudioPCMBuffer(pcmFormat: engine.manualRenderingFormat, frameCapacity: 512)!
    var done = 0
    while done < total {
      let n = min(512, total - done)
      let status = try! engine.renderOffline(AVAudioFrameCount(n), to: buf)
      precondition(status == .success, "render status \(status.rawValue)")
      for c in 0..<2 { out[c].append(contentsOf: UnsafeBufferPointer(start: buf.floatChannelData![c], count: Int(buf.frameLength))) }
      done += Int(buf.frameLength)
    }
  }
}

func compare(_ name: String, _ got: [Float], _ want: [Float], tol: Float) -> Bool {
  let n = min(got.count, want.count)
  var worst: Float = 0
  var at = -1
  for i in 0..<n where abs(got[i] - want[i]) > worst { worst = abs(got[i] - want[i]); at = i }
  let ok = worst <= tol && got.count >= want.count
  let bad = (0..<n).filter { abs(got[$0] - want[$0]) > 1e-4 }
  print("\(ok ? "PASS" : "FAIL") \(name): \(n) samples, max diff \(worst)\(ok ? "" : " at \(at); \(bad.count) samples off by >1e-4, range \(bad.first ?? -1)...\(bad.last ?? -1)")")
  return ok
}

var allOk = true

func loopTest(_ url: URL, tol: Float) {
  let src = fullDecode(url)
  let rate = try! AVAudioFile(forReading: url).processingFormat.sampleRate
  let h = Harness(rate: rate)
  let fr = { (s: Double) in Int((s * rate).rounded()) }
  try! h.player.load(url, at: 0.8, loop: (1.0, 1.5))
  try! h.player.play()
  h.render(2.4)
  var want: [Float] = Array(src[0][fr(0.8)..<fr(1.5)])
  while want.count < h.out[0].count { want += src[0][fr(1.0)..<fr(1.5)] }
  want = Array(want.prefix(h.out[0].count))
  allOk = compare("\(url.lastPathComponent) lead-in + loop x4", h.out[0], want, tol: tol) && allOk
  // Position after 2.4 s rendered: 0.7 s lead-in, then (1.7 mod 0.5) into the loop.
  let expected = 1.0 + (2.4 - 0.7).truncatingRemainder(dividingBy: 0.5)
  let posOk = abs(h.player.position - expected) < 0.02
  print("\(posOk ? "PASS" : "FAIL") position \(String(format: "%.3f", h.player.position)) (want \(String(format: "%.3f", expected)))")
  allOk = posOk && allOk
}

/// AAC can't start exactly mid-packet: the first few ms after a jump differ slightly from a
/// straight decode (decoder pre-roll). Allow that window, nothing else.
func seekTest(_ url: URL, tol: Float, preroll: Float = 0) {
  let src = fullDecode(url)
  let rate = try! AVAudioFile(forReading: url).processingFormat.sampleRate
  let h = Harness(rate: rate)
  let fr = { (s: Double) in Int((s * rate).rounded()) }
  try! h.player.load(url, at: 0, loop: nil)
  try! h.player.play()
  h.render(0.25)
  h.player.seek(to: 2.0)
  h.render(0.25)
  h.player.seek(to: 0.5)
  h.render(0.25)
  let want = Array(src[0][0..<fr(0.25)]) + Array(src[0][fr(2.0)..<fr(2.25)]) + Array(src[0][fr(0.5)..<fr(0.75)])
  var got = h.out[0]
  if preroll > 0 {
    // Blank out 20 ms after each jump if within the pre-roll tolerance, then demand exactness elsewhere.
    for j in [fr(0.25), 2 * fr(0.25)] {
      for i in j..<min(got.count, j + fr(0.02)) where abs(got[i] - want[i]) <= preroll { got[i] = want[i] }
    }
  }
  allOk = compare("\(url.lastPathComponent) seek lands on the next sample", got, want, tol: tol) && allOk
}

func editLoopTest(_ url: URL, tol: Float) {
  let src = fullDecode(url)
  let rate = try! AVAudioFile(forReading: url).processingFormat.sampleRate
  let h = Harness(rate: rate)
  let fr = { (s: Double) in Int((s * rate).rounded()) }
  try! h.player.load(url, at: 1.0, loop: nil)
  try! h.player.play()
  h.render(0.3) // now at 1.3
  h.player.setLoop((1.0, 1.6)) // inside: keep going, wrap at 1.6
  h.render(0.8) // 1.3 → 1.6, then 1.0 → 1.5
  h.player.setLoop(nil) // continue from 1.5 straight on
  h.render(0.2)
  let want = Array(src[0][fr(1.0)..<fr(1.6)]) + Array(src[0][fr(1.0)..<fr(1.5)]) + Array(src[0][fr(1.5)..<fr(1.7)])
  allOk = compare("\(url.lastPathComponent) set/clear loop while playing", h.out[0], want, tol: tol) && allOk
}

/// What a loop-handle drag does on release: move the loop after it has already wrapped, then pull the
/// end in behind the playhead (jumps to the loop start), then edit it while paused.
func dragLoopTest(_ url: URL, tol: Float) {
  let src = fullDecode(url)
  let rate = try! AVAudioFile(forReading: url).processingFormat.sampleRate
  let h = Harness(rate: rate)
  let fr = { (s: Double) in Int((s * rate).rounded()) }
  try! h.player.load(url, at: 1.0, loop: (1.0, 1.5))
  try! h.player.play()
  h.render(0.9) // 1.0 → 1.5, then 1.0 → 1.4
  h.player.setLoop((1.2, 1.8)) // playhead inside the new loop: carry on to 1.8, wrap to 1.2
  h.render(0.6) // 1.4 → 1.8, 1.2 → 1.4
  h.player.setLoop((1.0, 1.3)) // end now behind the playhead: back to the start
  h.render(0.4) // 1.0 → 1.3, 1.0 → 1.1
  h.player.pause()
  h.player.setLoop((2.0, 2.4)) // paused before the new loop: plays up to it, then loops
  try! h.player.play()
  h.render(0.3)
  var want = Array(src[0][fr(1.0)..<fr(1.5)]) + Array(src[0][fr(1.0)..<fr(1.4)])
  want += Array(src[0][fr(1.4)..<fr(1.8)]) + Array(src[0][fr(1.2)..<fr(1.4)])
  want += Array(src[0][fr(1.0)..<fr(1.3)]) + Array(src[0][fr(1.0)..<fr(1.1)])
  want += Array(src[0][fr(1.1)..<fr(1.4)])
  let n = min(h.out[0].count, want.count)
  allOk = compare("\(url.lastPathComponent) loop edits after a wrap / behind the playhead / paused", Array(h.out[0].prefix(n)), Array(want.prefix(n)), tol: tol) && allOk
  let posOk = abs(h.player.position - 1.4) < 0.02
  print("\(posOk ? "PASS" : "FAIL") position after edits \(String(format: "%.3f", h.player.position)) (want 1.400)")
  allOk = posOk && allOk
}

func endTest(_ url: URL) {
  let rate = try! AVAudioFile(forReading: url).processingFormat.sampleRate
  let h = Harness(rate: rate)
  var ended = false
  h.player.onEnded = { ended = true }
  try! h.player.load(url, at: h.player.duration > 0 ? 0 : 0, loop: nil)
  h.player.seek(to: (try! AVAudioFile(forReading: url)).duration - 0.2)
  try! h.player.play()
  for _ in 0..<10 { h.render(0.1); RunLoop.main.run(until: Date().addingTimeInterval(0.05)) }
  print("\(ended ? "PASS" : "FAIL") \(url.lastPathComponent) reports the end")
  allOk = ended && allOk
}

/// Dragging the playhead to the very end while playing still reports the end.
func seekToEndTest(_ url: URL) {
  let rate = try! AVAudioFile(forReading: url).processingFormat.sampleRate
  let h = Harness(rate: rate)
  var ended = false
  h.player.onEnded = { ended = true }
  try! h.player.load(url, at: 0, loop: nil)
  try! h.player.play()
  h.render(0.2)
  h.player.seek(to: (try! AVAudioFile(forReading: url)).duration)
  for _ in 0..<5 { h.render(0.1); RunLoop.main.run(until: Date().addingTimeInterval(0.05)) }
  print("\(ended ? "PASS" : "FAIL") \(url.lastPathComponent) reports the end after a seek to it")
  allOk = ended && allOk
}

/// Pause, let the hardware sleep, play: carries on from the same sample.
func restTest(_ url: URL, tol: Float) {
  let src = fullDecode(url)
  let rate = try! AVAudioFile(forReading: url).processingFormat.sampleRate
  let h = Harness(rate: rate)
  let fr = { (s: Double) in Int((s * rate).rounded()) }
  try! h.player.load(url, at: 0, loop: nil)
  try! h.player.play()
  h.render(0.5)
  h.player.pause()
  let at = h.player.position
  h.player.rest()
  let slept = !h.engine.isRunning
  try! h.player.play()
  h.render(0.3)
  let stayed = abs(at - 0.5) < 0.02
  print("\(slept && stayed ? "PASS" : "FAIL") \(url.lastPathComponent) rests at \(String(format: "%.3f", at)) (want 0.500), engine asleep: \(slept)")
  allOk = compare("\(url.lastPathComponent) resumes after resting", h.out[0], Array(src[0][0..<fr(0.8)]), tol: tol) && slept && stayed && allOk
}

/// Slower and faster: how high it sounds, where it says it is, how loud, round a loop, and back at 1 the very samples of the file.
func speedTest() {
  let url = URL(fileURLWithPath: dir + "/tone.wav")
  let fmt = AVAudioFormat(standardFormatWithSampleRate: 44100, channels: 2)!
  do {
    let f = try! AVAudioFile(forWriting: url, settings: [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 2, AVLinearPCMBitDepthKey: 32, AVLinearPCMIsFloatKey: true, AVLinearPCMIsNonInterleaved: false], commonFormat: .pcmFormatFloat32, interleaved: false)
    let n = 44100 * 8
    let buf = AVAudioPCMBuffer(pcmFormat: fmt, frameCapacity: AVAudioFrameCount(n))!
    buf.frameLength = AVAudioFrameCount(n)
    for c in 0..<2 { for i in 0..<n { buf.floatChannelData![c][i] = Float(0.5 * sin(2 * Double.pi * 441 * Double(i) / 44100)) } }
    try! f.write(from: buf)
  }
  func check(_ name: String, _ got: Double, _ want: Double, _ near: Double) {
    let ok = abs(got - want) <= near
    print("\(ok ? "PASS" : "FAIL") \(name): \(String(format: "%.3f", got)) (want \(String(format: "%.3f", want)))")
    allOk = ok && allOk
  }
  func pitch(_ x: ArraySlice<Float>) -> Double {
    var n = 0, first = 0, last = 0
    for i in x.indices.dropFirst() where x[i - 1] < 0 && x[i] >= 0 { if n == 0 { first = i }; last = i; n += 1 }
    return n < 2 ? 0 : Double(n - 1) / Double(last - first) * 44100
  }
  for (speed, keep) in [(0.5, false), (1.5, false), (0.8, true), (1.4, true)] {
    let name = "\(speed)x\(keep ? ", pitch kept" : "")"
    // What was on its way through the unit is still heard first.
    let late = keep ? 0.043 + 0.048 * speed : 0
    let h = Harness(rate: 44100)
    h.player.setSpeed(speed, keepPitch: keep)
    try! h.player.load(url, at: 1, loop: nil)
    h.player.volume = 0.5
    try! h.player.play()
    h.render(2)
    check("\(name) pitch", pitch(h.out[0][40_000...]), keep ? 441 : 441 * speed, 2)
    check("\(name) loudness", Double(h.out[0][40_000...].max()!), 0.25, 0.01)
    check("\(name) position", h.player.position, 1 + 2 * speed, 0.03)
    h.player.seek(to: 2)
    h.render(0.5)
    check("\(name) position after a seek", h.player.position, 2 + 0.5 * speed - late, 0.02)
    h.player.pause()
    h.render(0.3)
    let paused = h.player.position
    try! h.player.play()
    h.render(0.5)
    check("\(name) paused and on", h.player.position, paused + 0.5 * speed - late, 0.02)
    h.player.setLoop((3, 3.5))
    h.player.seek(to: 3)
    h.render(2)
    check("\(name) round a loop", abs(h.player.position - 3 - (2 * speed - late).truncatingRemainder(dividingBy: 0.5)), 0, 0.02)
    // While it plays: from one to the other, and back to as it is.
    h.player.setLoop(nil)
    h.player.seek(to: 1)
    h.render(0.5)
    h.player.setLoop(nil)
    h.player.setSpeed(speed, keepPitch: !keep)
    h.render(0.5)
    h.player.setSpeed(1, keepPitch: !keep)
    let at = h.player.position
    check("\(name) changed while playing", at, 1 + speed - late, 0.02)
    h.player.volume = 1
    let before = h.out[0].count
    h.render(0.5)
    let from = Int((at * 44100).rounded())
    allOk = compare("\(name) back at 1", Array(h.out[0][before...]), (from..<from + 22050).map { Float(0.5 * sin(2 * Double.pi * 441 * Double($0) / 44100)) }, tol: 2e-3) && allOk
  }
  // To the end.
  let h = Harness(rate: 44100)
  var ended = false
  h.player.onEnded = { ended = true }
  h.player.setSpeed(1.5, keepPitch: true)
  try! h.player.load(url, at: 7, loop: nil)
  try! h.player.play()
  for _ in 0..<12 { h.render(0.1); RunLoop.main.run(until: Date().addingTimeInterval(0.03)) }
  print("\(ended ? "PASS" : "FAIL") faster reports the end")
  allOk = ended && allOk
}

extension AVAudioFile {
  var duration: Double { Double(length) / processingFormat.sampleRate }
}

let wav = makeWav()
let mp3 = URL(fileURLWithPath: dir + "/test.mp3")
let m4a = URL(fileURLWithPath: dir + "/test.m4a")
for (url, tol) in [(wav, Float(0)), (mp3, Float(1e-5)), (m4a, Float(1e-5))] {
  loopTest(url, tol: tol)
  seekTest(url, tol: tol, preroll: url == m4a ? 0.02 : 0)
  editLoopTest(url, tol: tol)
  dragLoopTest(url, tol: tol)
  endTest(url)
  seekToEndTest(url)
}
restTest(wav, tol: 0)
speedTest()
print(allOk ? "ALL PASS" : "SOME FAILED")
exit(allOk ? 0 : 1)
