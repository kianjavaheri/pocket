import AVFoundation
import ExpoModulesCore

/// Waveform peaks + duration for an audio file, decoded with AVAudioFile off the main thread.
/// Mirrors computePeaks() in src/lib/source.web.ts so phones and desktops draw identical waveforms.
public class PocketAnalysisModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PocketAnalysis")

    /// `uri` may be a file:// URL or an http(s) URL (downloaded to a temp file first).
    /// `ext` is the file extension, so the decoder knows the format of extension-less URLs.
    AsyncFunction("analyze") { (uri: String, ext: String, count: Int) async throws -> [String: Any] in
      guard let url = URL(string: uri) else { throw AnalysisError.badURL }
      var fileURL = url
      var temp: URL?
      if !url.isFileURL {
        let (downloaded, _) = try await URLSession.shared.download(from: url)
        let dest = FileManager.default.temporaryDirectory
          .appendingPathComponent(UUID().uuidString)
          .appendingPathExtension(ext.isEmpty ? "audio" : ext)
        try FileManager.default.moveItem(at: downloaded, to: dest)
        fileURL = dest
        temp = dest
      }
      defer {
        if let temp { try? FileManager.default.removeItem(at: temp) }
      }
      let target = fileURL
      let result = try await Task.detached(priority: .utility) {
        try PocketAnalysisModule.analyze(target, count: max(1, count))
      }.value
      return ["durationMs": result.durationMs, "peaks": result.peaks]
    }
  }

  static func analyze(_ url: URL, count: Int) throws -> (durationMs: Int, peaks: [Double]) {
    let file = try AVAudioFile(forReading: url)
    let format = file.processingFormat // Float32, deinterleaved
    let total = Int(file.length)
    guard total > 0, format.sampleRate > 0 else { throw AnalysisError.empty }
    let channels = min(Int(format.channelCount), 2)
    let bucket = max(1, total / count)
    // Sample within each bucket; an exact max isn't needed for a 200-bar overview.
    let stride = max(1, bucket / 2000)
    let chunk: AVAudioFrameCount = 1 << 16
    guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: chunk) else { throw AnalysisError.empty }

    var peaks = [Float](repeating: 0, count: count)
    var pos = 0
    while file.framePosition < file.length {
      try file.read(into: buffer, frameCount: chunk)
      let n = Int(buffer.frameLength)
      if n == 0 { break }
      if let data = buffer.floatChannelData {
        for c in 0..<channels {
          let samples = data[c]
          var i = 0
          while i < n {
            let b = min(count - 1, (pos + i) / bucket)
            let v = abs(samples[i])
            if v > peaks[b] { peaks[b] = v }
            i += stride
          }
        }
      }
      pos += n
    }

    let top = max(peaks.max() ?? 0, 1e-6)
    return (
      Int((Double(total) / format.sampleRate * 1000).rounded()),
      peaks.map { (Double($0 / top) * 100).rounded() / 100 }
    )
  }
}

enum AnalysisError: Error {
  case badURL
  case empty
}
