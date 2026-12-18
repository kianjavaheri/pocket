import ExpoModulesCore

/// Waveform, duration, tempo, key and loudness for an audio file, decoded off the main thread.
/// The analysis itself lives in AudioAnalyzer.swift, shared with the share extension.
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
      let r = try await Task.detached(priority: .utility) {
        try AudioAnalyzer.analyze(target, count: max(1, count))
      }.value
      return r.json
    }
  }
}
