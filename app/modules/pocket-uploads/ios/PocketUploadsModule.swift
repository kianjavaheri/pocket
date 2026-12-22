import ExpoModulesCore
import Security
import UIKit

/// Shared with modules/pocket-shared and targets/share. Keep in sync.
private let appGroup = "group.com.kianjavaheri.pocket"
private let sessionName = "com.kianjavaheri.pocket.uploads"

/// The signed-in session, where modules/pocket-shared leaves it.
private func sessionToken() -> String? {
  let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "pocket",
    kSecAttrAccount as String: "session",
    kSecAttrAccessGroup as String: appGroup,
    kSecReturnData as String: true,
    kSecMatchLimit as String: kSecMatchLimitOne,
  ]
  var out: AnyObject?
  guard SecItemCopyMatching(query as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
  return String(data: data, encoding: .utf8)
}

/// Asks iOS for a little more time after the app leaves the screen. Call the result when done.
private func stayAwake() -> () -> Void {
  let lock = NSLock()
  var id = UIBackgroundTaskIdentifier.invalid
  let end = {
    lock.lock()
    defer { lock.unlock() }
    guard id != .invalid else { return }
    UIApplication.shared.endBackgroundTask(id)
    id = .invalid
  }
  let got = UIApplication.shared.beginBackgroundTask(withName: "Finish uploads", expirationHandler: end)
  lock.lock()
  id = got
  lock.unlock()
  return end
}

extension BackgroundUploader {
  /// One for the whole app: iOS allows a single session per name.
  static let shared: BackgroundUploader = {
    let config = URLSessionConfiguration.background(withIdentifier: sessionName)
    config.isDiscretionary = false
    config.sessionSendsLaunchEvents = true
    config.httpMaximumConnectionsPerHost = 3
    let support = (try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)) ?? FileManager.default.temporaryDirectory
    let uploader = BackgroundUploader(directory: support.appendingPathComponent("uploads"), configuration: config, token: sessionToken)
    uploader.keepAwake = stayAwake
    return uploader
  }()
}

private func describe(_ job: BackgroundUploader.Job, _ sent: Int) -> [String: Any] {
  var out: [String: Any] = ["id": job.id, "versionId": job.versionId, "name": job.name, "size": job.size, "sent": sent, "state": job.state.rawValue, "meta": job.meta]
  if let error = job.error { out["error"] = error }
  if let result = job.result { out["result"] = result }
  return out
}

public class PocketUploadsModule: Module {
  private var awake: (() -> Void)?

  public func definition() -> ModuleDefinition {
    Name("PocketUploads")
    Events("onChange")

    OnCreate {
      BackgroundUploader.shared.onChange = { [weak self] job, sent in self?.sendEvent("onChange", describe(job, sent)) }
    }
    OnDestroy {
      BackgroundUploader.shared.onChange = nil
    }

    AsyncFunction("start") { (id: String, versionId: String, name: String, uri: String, partSize: Int, apiUrl: String, body: String, meta: String) in
      guard let file = URL(string: uri) else { throw BackgroundUploader.Failure.unreadable }
      try BackgroundUploader.shared.start(id: id, versionId: versionId, name: name, file: file, partSize: partSize, base: apiUrl, body: body, meta: meta)
    }
    AsyncFunction("jobs") { () -> [[String: Any]] in
      BackgroundUploader.shared.list().map { describe($0, $1) }
    }
    AsyncFunction("retry") { (id: String) in BackgroundUploader.shared.retry(id) }
    AsyncFunction("remove") { (id: String) in BackgroundUploader.shared.remove(id) }
    AsyncFunction("removeAll") { () in BackgroundUploader.shared.removeAll() }

    /// Keeps the app running a little longer while files are being handed over.
    Function("stayAwake") { (on: Bool) in
      self.awake?()
      self.awake = on ? stayAwake() : nil
    }
  }
}

public class PocketUploadsAppDelegate: ExpoAppDelegateSubscriber {
  public func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    // Picks up uploads from last time, also when iOS starts the app just for them.
    _ = BackgroundUploader.shared
    return true
  }

  public func application(_ application: UIApplication, handleEventsForBackgroundURLSession identifier: String, completionHandler: @escaping () -> Void) {
    guard identifier == sessionName else { return completionHandler() }
    BackgroundUploader.shared.woke(completionHandler)
  }
}
