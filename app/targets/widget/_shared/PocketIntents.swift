import AppIntents
import Foundation
#if canImport(Expo)
import UIKit
#endif

/// Shared by the app, the widget and the share extension. Keep in sync with
/// modules/pocket-shared and targets/share.
enum PocketGroup {
  static let id = "group.com.kianjavaheri.pocket"
}

/// "Play my latest export": opens Pocket and plays the newest track.
///
/// Compiled into both the app and the widget (files in `_shared` are linked to both): the Control
/// Center button lives in the widget, but an intent that opens the app has to run in the app.
struct PlayLatestExportIntent: AppIntent {
  static let title: LocalizedStringResource = "Play Latest Export"
  static let description = IntentDescription("Opens Pocket and plays your newest track.")
  static let openAppWhenRun = true

  @MainActor
  func perform() async throws -> some IntentResult {
    // Cold launch: JS isn't running yet, so leave a note it picks up once it is.
    UserDefaults(suiteName: PocketGroup.id)?.set(
      ["action": "playLatest", "at": Date().timeIntervalSince1970], forKey: "pendingAction")
    #if canImport(Expo)
    // Already running: the deep link reaches JS right away. (App only; extensions can't open URLs.)
    if let url = URL(string: "pocket://play/latest") { await UIApplication.shared.open(url) }
    #endif
    return .result()
  }
}

#if canImport(Expo)
/// Siri and Shortcuts phrases. App only: the widget shouldn't declare its own set.
struct PocketShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: PlayLatestExportIntent(),
      phrases: [
        "Play my latest export in \(.applicationName)",
        "Play my latest \(.applicationName) export",
        "Play the latest export in \(.applicationName)",
        "Play my newest track in \(.applicationName)",
      ]
    )
  }
}
#endif
