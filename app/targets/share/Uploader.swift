import Foundation
import Security

/// Shared with modules/pocket-shared and targets/widget. Keep in sync.
private let appGroup = "group.com.kianjavaheri.pocket"

/// Audio formats the server accepts (shared/types.ts AUDIO_EXTENSIONS).
let audioExtensions: Set<String> = ["wav", "mp3", "m4a", "aac", "flac", "aif", "aiff", "ogg", "opus"]

enum ShareError: LocalizedError {
  case signedOut
  case unsupported(String)
  case server(String)

  var errorDescription: String? {
    switch self {
    case .signedOut: return "Open Pocket and sign in first."
    case .unsupported(let ext): return ext.isEmpty ? "Pocket can't read this file." : "Pocket doesn't take .\(ext) files."
    case .server(let message): return message
    }
  }
}

/// The signed-in session the app left in the App Group (modules/pocket-shared).
struct Session {
  let base: URL
  let token: String

  static func load() -> Session? {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "pocket",
      kSecAttrAccount as String: "session",
      kSecAttrAccessGroup as String: appGroup,
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var out: AnyObject?
    guard SecItemCopyMatching(query as CFDictionary, &out) == errSecSuccess,
          let data = out as? Data, let token = String(data: data, encoding: .utf8), !token.isEmpty,
          let raw = UserDefaults(suiteName: appGroup)?.string(forKey: "apiUrl"),
          let base = URL(string: raw) else { return nil }
    return Session(base: base, token: token)
  }
}

struct UploadResult {
  let title: String
  let versionNumber: Int
  let isNewTrack: Bool
  let duplicateOf: Int?
}

/// Same three steps as the app (src/stores/uploads.ts): create, PUT parts, complete with analysis.
struct Uploader {
  let session: Session

  func upload(_ file: URL, name: String, progress: @escaping @Sendable (Double) -> Void) async throws -> UploadResult {
    let ext = (name as NSString).pathExtension.lowercased()
    guard audioExtensions.contains(ext) else { throw ShareError.unsupported(ext) }
    let size = (try FileManager.default.attributesOfItem(atPath: file.path)[.size] as? NSNumber)?.intValue ?? 0
    guard size > 0 else { throw ShareError.unsupported(ext) }

    // Waveform, tempo, key and loudness while the bytes go up.
    let analysis = Task.detached(priority: .utility) { try? AudioAnalyzer.analyze(file, count: 200) }

    let initRes = try await json("POST", "/api/uploads", [
      "filename": name, "sizeBytes": size, "mime": mime(ext),
    ])
    guard let versionId = initRes["versionId"] as? String,
          let partSize = initRes["partSize"] as? Int,
          let partCount = initRes["partCount"] as? Int else { throw ShareError.server("Upload failed.") }

    do {
      let handle = try FileHandle(forReadingFrom: file)
      defer { try? handle.close() }
      var parts: [[String: Any]] = []
      for n in 1...partCount {
        try Task.checkCancellation()
        try handle.seek(toOffset: UInt64((n - 1) * partSize))
        let chunk = try handle.read(upToCount: partSize) ?? Data()
        parts.append(try await sturdy { try await send(chunk, to: "/api/uploads/\(versionId)/parts/\(n)") })
        progress(Double(min(size, n * partSize)) / Double(size))
      }

      var body: [String: Any] = ["parts": parts]
      if let a = await analysis.value { body.merge(a.json) { $1 } }
      // Safe to repeat: finishing twice gives the same answer.
      let track = try await sturdy { try await json("POST", "/api/uploads/\(versionId)/complete", body) }
      let current = track["currentVersion"] as? [String: Any]
      return UploadResult(
        title: track["title"] as? String ?? (name as NSString).deletingPathExtension,
        versionNumber: track["uploadedVersionNumber"] as? Int ?? initRes["versionNumber"] as? Int ?? current?["versionNumber"] as? Int ?? 1,
        isNewTrack: initRes["isNewTrack"] as? Bool ?? false,
        duplicateOf: track["duplicateOfVersion"] as? Int)
    } catch {
      analysis.cancel()
      // Detached: in a cancelled task the request would be cancelled too, before it's sent.
      await Task.detached { _ = try? await json("DELETE", "/api/uploads/\(versionId)", nil) }.value
      throw error
    }
  }

  /// Up to four tries, for connections that come and go.
  private func sturdy(_ work: () async throws -> [String: Any]) async throws -> [String: Any] {
    var attempt = 0
    while true {
      do {
        return try await work()
      } catch {
        attempt += 1
        if case ShareError.signedOut = error { throw error }
        if Task.isCancelled || attempt >= 4 { throw error }
        try await Task.sleep(nanoseconds: UInt64(1_000_000_000 * (1 << attempt)))
      }
    }
  }

  private func mime(_ ext: String) -> String {
    switch ext {
    case "mp3": return "audio/mpeg"
    case "m4a": return "audio/mp4"
    case "aif", "aiff": return "audio/aiff"
    default: return "audio/\(ext)"
    }
  }

  private func request(_ method: String, _ path: String) -> URLRequest {
    var req = URLRequest(url: session.base.appendingPathComponent(path))
    req.httpMethod = method
    req.setValue("Bearer \(session.token)", forHTTPHeaderField: "authorization")
    req.setValue("share-extension", forHTTPHeaderField: "x-pocket-client")
    return req
  }

  private func json(_ method: String, _ path: String, _ body: [String: Any]?) async throws -> [String: Any] {
    var req = request(method, path)
    if let body {
      req.setValue("application/json", forHTTPHeaderField: "content-type")
      req.httpBody = try JSONSerialization.data(withJSONObject: body)
    }
    let (data, res) = try await URLSession.shared.data(for: req)
    return try decode(data, res)
  }

  private func send(_ chunk: Data, to path: String) async throws -> [String: Any] {
    var req = request("PUT", path)
    req.setValue("application/octet-stream", forHTTPHeaderField: "content-type")
    let (data, res) = try await URLSession.shared.upload(for: req, from: chunk)
    return try decode(data, res)
  }

  private func decode(_ data: Data, _ res: URLResponse) throws -> [String: Any] {
    let status = (res as? HTTPURLResponse)?.statusCode ?? 0
    let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
    if status == 401 { throw ShareError.signedOut }
    guard (200..<300).contains(status) else {
      throw ShareError.server(obj["message"] as? String ?? "Upload failed (\(status)).")
    }
    return obj
  }
}
