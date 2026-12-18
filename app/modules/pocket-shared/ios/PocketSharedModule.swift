import ExpoModulesCore
import Security
import WidgetKit

/// Shared with targets/share and targets/widget. Keep in sync with their copies.
private let appGroup = "group.com.kianjavaheri.pocket"

/// Hands the app's state to Pocket's extensions through the App Group:
/// - the session token (Keychain, in the App Group's access group) for the share extension,
/// - a small JSON snapshot for the widget,
/// - and the action a Siri shortcut asked for ("playLatest"), picked up by JS once it's running.
public class PocketSharedModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PocketShared")

    Function("setSession") { (token: String?, apiUrl: String) in
      let defaults = UserDefaults(suiteName: appGroup)
      defaults?.set(apiUrl, forKey: "apiUrl")
      SharedKeychain.set(token)
    }

    /// Returns true if the snapshot changed (and the widget was asked to redraw).
    Function("setWidgetData") { (json: String) -> Bool in
      guard let defaults = UserDefaults(suiteName: appGroup) else { return false }
      if defaults.string(forKey: "widget") == json { return false }
      defaults.set(json, forKey: "widget")
      WidgetCenter.shared.reloadAllTimelines()
      return true
    }

    /// The pending shortcut action, if one was requested in the last minute. Clears it.
    Function("takePendingAction") { () -> String? in
      guard let defaults = UserDefaults(suiteName: appGroup),
            let pending = defaults.dictionary(forKey: "pendingAction") else { return nil }
      defaults.removeObject(forKey: "pendingAction")
      let at = pending["at"] as? Double ?? 0
      guard Date().timeIntervalSince1970 - at < 60 else { return nil }
      return pending["action"] as? String
    }
  }
}

enum SharedKeychain {
  static let base: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "pocket",
    kSecAttrAccount as String: "session",
    kSecAttrAccessGroup as String: appGroup,
  ]

  static func set(_ token: String?) {
    SecItemDelete(base as CFDictionary)
    guard let token, let data = token.data(using: .utf8) else { return }
    var item = base
    item[kSecValueData as String] = data
    item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
    SecItemAdd(item as CFDictionary, nil)
  }
}
