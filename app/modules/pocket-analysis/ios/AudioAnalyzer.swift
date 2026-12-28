import Accelerate
import AVFoundation
import Foundation

/// Waveform, duration, tempo, key and loudness for an audio file, decoded with AVAudioFile.
/// Mirrors src/lib/source.web.ts (peaks) and src/lib/audioFeatures.ts (everything else) step for
/// step, so phones and desktops report the same numbers for the same file.
///
/// Pure Swift (no Expo/React): compiled into the PocketAnalysis module and, via a symlink, into
/// the share extension (targets/share).
enum AudioAnalyzer {
  struct Result {
    var durationMs: Int
    var peaks: [Double]
    var sampleRate: Double
    var channels: Int
    var peak: Float
    var lufs: Double?
    var bpm: Int?
    var key: String?
  }

  static func analyze(_ url: URL, count: Int) throws -> Result {
    let file = try AVAudioFile(forReading: url)
    let format = file.processingFormat // Float32, deinterleaved
    let total = Int(file.length)
    let fs = format.sampleRate
    guard total > 0, fs > 0 else { throw AnalysisError.empty }
    let channels = min(Int(format.channelCount), 2)
    let bucket = max(1, total / count)
    // Sample within each bucket; an exact max isn't needed for a 200-bar overview.
    let stride = max(1, bucket / 2000)
    let chunk: AVAudioFrameCount = 1 << 16
    guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: chunk) else { throw AnalysisError.empty }

    var peaks = [Float](repeating: 0, count: count)
    var samplePeak: Float = 0
    let loudness = LoudnessMeter(sampleRate: fs, channels: channels, totalFrames: total)
    let mono = MonoWindow(sampleRate: fs, totalFrames: total, channels: channels)

    var pos = 0
    while file.framePosition < file.length {
      try file.read(into: buffer, frameCount: chunk)
      let n = Int(buffer.frameLength)
      if n == 0 { break }
      guard let data = buffer.floatChannelData else { break }
      for c in 0..<channels {
        let samples = data[c]
        var i = 0
        while i < n {
          let b = min(count - 1, (pos + i) / bucket)
          let v = abs(samples[i])
          if v > peaks[b] { peaks[b] = v }
          i += stride
        }
        var m: Float = 0
        vDSP_maxmgv(samples, 1, &m, vDSP_Length(n))
        samplePeak = max(samplePeak, m)
      }
      loudness.add(data, frames: n)
      mono.add(data, frames: n, at: pos)
      pos += n
    }

    let top = max(peaks.max() ?? 0, 1e-6)
    let x = mono.samples
    return Result(
      durationMs: Int((Double(total) / fs * 1000).rounded()),
      peaks: peaks.map { (Double($0 / top) * 100).rounded() / 100 },
      sampleRate: fs,
      channels: Int(format.channelCount),
      peak: samplePeak,
      lufs: loudness.integrated(),
      bpm: Features.tempo(x, rate: mono.rate),
      key: Features.key(x, rate: mono.rate)
    )
  }
}

extension AudioAnalyzer.Result {
  /// JSON-ready shape shared by the JS module and the upload API (`durationMs`, `peaks`, `analysis`).
  var json: [String: Any] {
    var analysis: [String: Any] = ["sampleRate": sampleRate, "channels": channels]
    analysis["bpm"] = bpm ?? NSNull()
    analysis["key"] = key ?? NSNull()
    analysis["lufs"] = lufs.map { ($0 * 10).rounded() / 10 } ?? NSNull()
    analysis["peakDb"] = peak > 0 ? (20 * log10(Double(peak)) * 10).rounded() / 10 : NSNull()
    return ["durationMs": durationMs, "peaks": peaks, "analysis": analysis]
  }
}

enum AnalysisError: Error {
  case badURL
  case empty
}

// MARK: - Loudness (ITU-R BS.1770-4)

/// Streams K-weighted energy into 100 ms steps; blocks are 4 steps (400 ms, 75% overlap).
final class LoudnessMeter {
  let step: Int
  let channels: Int
  var energy: [Double]
  var setups: [vDSP_biquad_Setup] = []
  var delays: [[Float]] = []
  var scratch = [Float](repeating: 0, count: 1 << 16)
  var pos = 0

  init(sampleRate fs: Double, channels: Int, totalFrames: Int) {
    step = Int((fs * 0.1).rounded())
    self.channels = channels
    energy = [Double](repeating: 0, count: totalFrames / max(1, step) + 1)
    let coeffs = LoudnessMeter.kWeighting(fs)
    for _ in 0..<channels {
      if let s = vDSP_biquad_CreateSetup(coeffs, 2) { setups.append(s) }
      delays.append([Float](repeating: 0, count: 2 * 2 + 2))
    }
  }

  deinit { setups.forEach { vDSP_biquad_DestroySetup($0) } }

  /// Two cascaded sections [b0, b1, b2, a1, a2] (same derivation as libebur128).
  static func kWeighting(_ fs: Double) -> [Double] {
    var K = tan(Double.pi * 1681.974450955533 / fs)
    let Vh = pow(10, 3.999843853973347 / 20)
    let Vb = pow(Vh, 0.4996667741545416)
    var Q = 0.7071752369554196
    var a0 = 1 + K / Q + K * K
    let shelf = [(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0,
                 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0]
    K = tan(Double.pi * 38.13547087602444 / fs)
    Q = 0.5003270373238773
    a0 = 1 + K / Q + K * K
    let highpass = [1, -2, 1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0]
    return shelf + highpass
  }

  func add(_ data: UnsafePointer<UnsafeMutablePointer<Float>>, frames n: Int) {
    guard setups.count == channels, step > 0 else { return }
    if scratch.count < n { scratch = [Float](repeating: 0, count: n) }
    for c in 0..<channels {
      scratch.withUnsafeMutableBufferPointer { y in
        delays[c].withUnsafeMutableBufferPointer { d in
          vDSP_biquad(setups[c], d.baseAddress!, data[c], 1, y.baseAddress!, 1, vDSP_Length(n))
        }
        // Σ y² per 100 ms step (a chunk can straddle step boundaries).
        var i = 0
        while i < n {
          let s = (pos + i) / step
          let end = min(n, (s + 1) * step - pos)
          var acc: Float = 0
          vDSP_svesq(y.baseAddress! + i, 1, &acc, vDSP_Length(end - i))
          if s < energy.count { energy[s] += Double(acc) }
          i = end
        }
      }
    }
    pos += n
  }

  func integrated() -> Double? {
    let steps = pos / max(1, step) // only complete steps
    guard steps >= 4 else { return nil }
    var blocks: [Double] = []
    for b in 0...(steps - 4) {
      blocks.append((energy[b] + energy[b + 1] + energy[b + 2] + energy[b + 3]) / Double(4 * step))
    }
    func loud(_ z: Double) -> Double { -0.691 + 10 * log10(z) }
    let abs = blocks.filter { $0 > 0 && loud($0) > -70 }
    guard !abs.isEmpty else { return nil }
    let rel = loud(abs.reduce(0, +) / Double(abs.count)) - 10
    let gated = abs.filter { loud($0) > rel }
    return gated.isEmpty ? nil : loud(gated.reduce(0, +) / Double(gated.count))
  }
}

// MARK: - Tempo + key input

/// Mono mix of the middle two minutes, box-filtered down to ~11 kHz (as decimatedMono in TS).
final class MonoWindow {
  let start: Int
  let d: Int
  let rate: Double
  var samples: [Float]
  let scale: Float
  let channels: Int

  init(sampleRate fs: Double, totalFrames n: Int, channels: Int) {
    let span = min(n, Int((120 * fs).rounded()))
    start = (n - span) / 2
    d = max(1, Int((fs / 11025).rounded()))
    rate = fs / Double(d)
    samples = [Float](repeating: 0, count: span / d)
    self.channels = channels
    scale = 1 / Float(d * channels)
  }

  func add(_ data: UnsafePointer<UnsafeMutablePointer<Float>>, frames n: Int, at pos: Int) {
    let count = samples.count
    samples.withUnsafeMutableBufferPointer { out in
      for c in 0..<channels {
        let src = data[c]
        for i in 0..<n {
          let o = (pos + i - start) / d
          if pos + i < start || o >= count { continue }
          out[o] += src[i] * scale
        }
      }
    }
  }
}

enum Features {
  static let keyNames = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]
  static let major: [Double] = [0.238, 0.006, 0.111, 0.006, 0.137, 0.094, 0.016, 0.214, 0.009, 0.08, 0.008, 0.081]
  static let minor: [Double] = [0.22, 0.006, 0.104, 0.123, 0.019, 0.103, 0.012, 0.214, 0.062, 0.022, 0.061, 0.052]

  /// Magnitude spectra of hopped, Hann-windowed frames.
  static func spectra(_ x: [Float], n: Int, hop: Int, _ each: (UnsafeBufferPointer<Float>, Int) -> Void) {
    guard x.count >= n, let setup = vDSP_DFT_zop_CreateSetup(nil, vDSP_Length(n), .FORWARD) else { return }
    defer { vDSP_DFT_DestroySetup(setup) }
    let hann = (0..<n).map { Float(0.5 - 0.5 * cos(2 * Double.pi * Double($0) / Double(n))) }
    var inR = [Float](repeating: 0, count: n), inI = [Float](repeating: 0, count: n)
    var outR = [Float](repeating: 0, count: n), outI = [Float](repeating: 0, count: n)
    var mag = [Float](repeating: 0, count: n / 2)
    let frames = (x.count - n) / hop + 1
    x.withUnsafeBufferPointer { xp in
      for f in 0..<frames {
        vDSP_vmul(xp.baseAddress! + f * hop, 1, hann, 1, &inR, 1, vDSP_Length(n))
        vDSP_DFT_Execute(setup, inR, inI, &outR, &outI)
        outR.withUnsafeMutableBufferPointer { r in
          outI.withUnsafeMutableBufferPointer { i in
            var split = DSPSplitComplex(realp: r.baseAddress!, imagp: i.baseAddress!)
            vDSP_zvabs(&split, 1, &mag, 1, vDSP_Length(n / 2))
          }
        }
        mag.withUnsafeBufferPointer { each($0, f) }
      }
    }
  }

  static func tempo(_ x: [Float], rate: Double) -> Int? {
    let n = 1024, hop = 128
    let fps = rate / Double(hop)
    guard Double(x.count) >= rate * 8 else { return nil }
    let frames = (x.count - n) / hop + 1
    var flux = [Float](repeating: 0, count: frames)
    var prev = [Float](repeating: 0, count: n / 2)
    spectra(x, n: n, hop: hop) { mag, f in
      var s: Float = 0
      for k in 1..<(n / 2) {
        let v = log1p(100 * mag[k])
        let d = v - prev[k]
        if d > 0 { s += d }
        prev[k] = v
      }
      flux[f] = f == 0 ? 0 : s
    }

    // Remove the slow trend (moving average over ~0.5 s) and keep only rises.
    let w = max(1, Int((fps * 0.25).rounded()))
    var prefix = [Float](repeating: 0, count: frames + 1)
    for i in 0..<frames { prefix[i + 1] = prefix[i] + flux[i] }
    var env = [Float](repeating: 0, count: frames)
    for c in 0..<frames {
      let lo = max(0, c - w), hi = min(frames - 1, c + w)
      env[c] = max(0, flux[c] - (prefix[hi + 1] - prefix[lo]) / Float(hi - lo + 1))
    }

    let maxLag = Int(ceil(fps * 60 / 50)) * 4 + 2
    guard frames > maxLag else { return nil }
    var acf = [Float](repeating: 0, count: maxLag + 1)
    env.withUnsafeBufferPointer { e in
      for l in 1...maxLag {
        var s: Float = 0
        vDSP_dotpr(e.baseAddress! + l, 1, e.baseAddress!, 1, &s, vDSP_Length(frames - l))
        acf[l] = s / Float(frames - l)
      }
    }
    func near(_ lag: Double) -> Double {
      let r = max(1, lag * 0.02)
      var m: Float = 0
      var l = Int(floor(lag - r))
      while l <= Int(ceil(lag + r)) {
        if l >= 1 && l <= maxLag { m = max(m, acf[l]) }
        l += 1
      }
      return Double(m)
    }
    var mean = 0.0
    for v in env { mean += Double(v) }
    mean /= Double(frames)
    func tempogram(_ bpm: Double, _ from: Int, _ to: Int) -> Double {
      let w = 2 * Double.pi * bpm / 60 / fps
      let cw = cos(w), sw = sin(w)
      var c = 1.0, s = 0.0, re = 0.0, im = 0.0
      for i in from..<to {
        let v = Double(env[i]) - mean
        re += v * c
        im -= v * s
        let nc = c * cw - s * sw
        s = s * cw + c * sw
        c = nc
      }
      return hypot(re, im) / Double(to - from)
    }
    /// The tempo near `bpm` to a few hundredths, in a part of the song.
    func exact(_ bpm: Double, _ from: Int, _ to: Int) -> Double {
      var at = bpm, most = 0.0
      for i in -40...40 {
        let b = bpm + Double(i) * 0.02
        let m = tempogram(b, from, to) + tempogram(2 * b, from, to) + tempogram(4 * b, from, to)
        if m > most {
          most = m
          at = b
        }
      }
      return at
    }
    /// 100 BPM often scores best at 200, so from 200 up it's the half. Songs are made at whole tempos
    /// though: one that holds 105.5 from start to end is really 211.
    func settle(_ found: Double) -> Double {
      let bpm = found >= 199.5 ? found / 2 : found
      if bpm < 100 || bpm > 110.5 || Double(frames) < fps * 30 { return bpm }
      let mid = frames / 2
      func onHalf(_ b: Double) -> Bool { abs(b - floor(b) - 0.5) < 0.12 }
      let a = exact(bpm, 0, mid), b = exact(bpm, mid, frames)
      return onHalf(a) && onHalf(b) && abs(a - b) < 0.12 ? (a + b).rounded() : bpm
    }

    var best = 0.0, bestScore = 0.0
    var bpm = 60.0
    while bpm <= 200 {
      let lag = 60 * fps / bpm
      let periodicity = near(lag) + 0.5 * near(2 * lag) + 0.5 * near(4 * lag)
      let pulse = tempogram(bpm, 0, frames) + 0.5 * tempogram(2 * bpm, 0, frames)
      let prior = exp(-0.5 * pow(log2(bpm / 125) / 0.6, 2))
      let score = periodicity * pulse * prior
      if score > bestScore {
        bestScore = score
        best = bpm
      }
      bpm += 0.5
    }
    return bestScore > 0 ? Int(settle(best).rounded()) : nil
  }

  static func key(_ x: [Float], rate: Double) -> String? {
    let n = 8192, hop = 4096
    guard x.count >= n * 4 else { return nil }
    var binNote: [(k: Int, note: Int)] = []
    for k in 1..<(n / 2) {
      let f = Double(k) * rate / Double(n)
      if f < 55 || f > 1760 { continue }
      binNote.append((k, Int((69 + 12 * log2(f / 440)).rounded())))
    }
    var chroma = [Double](repeating: 0, count: 12)
    var notes = [Float](repeating: 0, count: 128)
    spectra(x, n: n, hop: hop) { mag, _ in
      for i in 0..<128 { notes[i] = 0 }
      for b in binNote { notes[b.note] = max(notes[b.note], mag[b.k]) }
      var frame = [Double](repeating: 0, count: 12)
      var total = 0.0
      for m in 0..<128 {
        frame[m % 12] += Double(notes[m])
        total += Double(notes[m])
      }
      guard total > 0 else { return }
      for c in 0..<12 { chroma[c] += frame[c] / total }
    }
    var best = -2.0
    var name: String?
    for root in 0..<12 {
      for (profile, mode) in [(major, "major"), (minor, "minor")] {
        let r = pearson(chroma) { profile[($0 - root + 12) % 12] }
        if r > best {
          best = r
          name = "\(keyNames[root]) \(mode)"
        }
      }
    }
    return best >= 0.3 ? name : nil
  }

  static func pearson(_ a: [Double], _ b: (Int) -> Double) -> Double {
    let bs = (0..<12).map(b)
    let ma = a.reduce(0, +) / 12, mb = bs.reduce(0, +) / 12
    var num = 0.0, da = 0.0, db = 0.0
    for i in 0..<12 {
      let x = a[i] - ma, y = bs[i] - mb
      num += x * y
      da += x * x
      db += y * y
    }
    return da > 0 && db > 0 ? num / sqrt(da * db) : -1
  }
}
