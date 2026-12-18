import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// Principal class (Info.plist NSExtensionPrincipalClass). Hosts the SwiftUI sheet.
final class ShareViewController: UIViewController {
  private let model = ShareModel()

  override func viewDidLoad() {
    super.viewDidLoad()
    let host = UIHostingController(rootView: ShareView(model: model))
    addChild(host)
    host.view.frame = view.bounds
    host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    host.view.backgroundColor = .clear
    view.addSubview(host.view)
    host.didMove(toParent: self)

    model.close = { [weak self] in self?.extensionContext?.completeRequest(returningItems: nil) }
    model.start(providers: (extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] })
  }
}

@MainActor
final class ShareModel: ObservableObject {
  enum State: Equatable {
    case reading, uploading(Double), done(String), failed(String)
  }

  struct Item: Identifiable {
    let id = UUID()
    var name: String
    var state: State
  }

  @Published var items: [Item] = []
  @Published var problem: String?
  var close: () -> Void = {}
  private var task: Task<Void, Never>?
  private var providers: [NSItemProvider] = []

  var finished: Bool { problem != nil || (!items.isEmpty && items.allSatisfy { if case .done = $0.state { true } else if case .failed = $0.state { true } else { false } }) }
  var failed: Bool { items.contains { if case .failed = $0.state { true } else { false } } }

  func start(providers: [NSItemProvider]) {
    self.providers = providers.filter { candidateType(of: $0) != nil }
    run()
  }

  func retry() {
    problem = nil
    run()
  }

  func cancel() {
    task?.cancel()
    close()
  }

  private func run() {
    task?.cancel()
    items = []
    task = Task {
      guard let session = Session.load() else { problem = ShareError.signedOut.localizedDescription; return }
      guard !providers.isEmpty else { problem = "No audio to add."; return }
      let uploader = Uploader(session: session)
      for provider in providers {
        let index = items.count
        items.append(Item(name: provider.suggestedName ?? "Audio", state: .reading))
        do {
          let (file, name) = try await copy(provider)
          defer { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
          items[index].name = name
          items[index].state = .uploading(0)
          let result = try await uploader.upload(file, name: name) { p in
            Task { @MainActor in
              if case .uploading = self.items[index].state { self.items[index].state = .uploading(p) }
            }
          }
          items[index].state = .done(summary(result))
        } catch is CancellationError {
          return
        } catch {
          items[index].state = .failed(error.localizedDescription)
          if case ShareError.signedOut = error { problem = error.localizedDescription; return }
        }
      }
      if !failed {
        try? await Task.sleep(nanoseconds: 1_100_000_000)
        if !Task.isCancelled { close() }
      }
    }
  }

  private func summary(_ r: UploadResult) -> String {
    if let v = r.duplicateOf { return "Same audio as v\(v), skipped" }
    return r.isNewTrack ? "Added to your library" : "Added as v\(r.versionNumber) of \(r.title)"
  }

  private func audioType(of provider: NSItemProvider) -> String? {
    provider.registeredTypeIdentifiers.first { UTType($0)?.conforms(to: .audio) == true }
  }

  /// Audio, or a plain file that might be audio. Chat apps (Discord, Telegram, …) often hand over
  /// attachments untyped or without an extension; those get sniffed after copying.
  private func candidateType(of provider: NSItemProvider) -> String? {
    if let audio = audioType(of: provider) { return audio }
    let notAudio: [UTType] = [.url, .image, .movie, .text, .pdf, .archive, .compositeContent, .spreadsheet, .presentation]
    return provider.registeredTypeIdentifiers.first { id in
      guard let t = UTType(id) else { return false }
      if t == .fileURL { return true }
      return t.conforms(to: .data) && !notAudio.contains { t.conforms(to: $0) }
    }
  }

  /// The provider's file only lives inside the callback, so copy it somewhere we own. Files that
  /// arrive without an audio extension are named by their contents (WAV, AIFF, FLAC, Ogg, M4A, MP3…).
  private func copy(_ provider: NSItemProvider) async throws -> (URL, String) {
    guard let type = candidateType(of: provider) else { throw ShareError.unsupported("") }
    let suggested = provider.suggestedName ?? "Audio"
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let place = { (source: URL) throws -> (URL, String) in
      let copied = dir.appendingPathComponent(source.lastPathComponent.isEmpty ? "audio" : source.lastPathComponent)
      try FileManager.default.copyItem(at: source, to: copied)
      // Best name: the file's own if it's audio, else what the sharing app suggests, else by type.
      let extOf = { (n: String) in (n as NSString).pathExtension.lowercased() }
      let stem = { (n: String) in audioExtensions.contains(extOf(n)) || extOf(n).isEmpty ? (n as NSString).deletingPathExtension : n }
      var name: String
      if audioExtensions.contains(extOf(copied.lastPathComponent)) {
        name = copied.lastPathComponent
      } else if audioExtensions.contains(extOf(suggested)) {
        name = suggested
      } else if let ext = UTType(type)?.preferredFilenameExtension, UTType(type)?.conforms(to: .audio) == true, audioExtensions.contains(ext) {
        name = stem(suggested) + "." + ext
      } else if let sniffed = AudioSniffer.fileExtension(of: copied) {
        name = stem(suggested == "Audio" ? copied.lastPathComponent : suggested) + "." + sniffed
      } else {
        try? FileManager.default.removeItem(at: dir)
        throw ShareError.unsupported(extOf(copied.lastPathComponent))
      }
      if name.hasPrefix(".") { name = "Audio" + name }
      let dest = dir.appendingPathComponent(name)
      if dest != copied { try FileManager.default.moveItem(at: copied, to: dest) }
      return (dest, name)
    }
    return try await withCheckedThrowingContinuation { cont in
      if UTType(type) == .fileURL {
        // Only a file URL on offer: read the URL, then the file it points to.
        _ = provider.loadObject(ofClass: URL.self) { url, error in
          guard let url, url.isFileURL else { return cont.resume(throwing: error ?? ShareError.unsupported("")) }
          let scoped = url.startAccessingSecurityScopedResource()
          defer { if scoped { url.stopAccessingSecurityScopedResource() } }
          cont.resume(with: Result { try place(url) })
        }
      } else {
        _ = provider.loadFileRepresentation(forTypeIdentifier: type) { url, error in
          guard let url else { return cont.resume(throwing: error ?? ShareError.unsupported("")) }
          cont.resume(with: Result { try place(url) })
        }
      }
    }
  }
}

/// Recognises audio containers by their first bytes.
enum AudioSniffer {
  static func fileExtension(of url: URL) -> String? {
    guard let handle = try? FileHandle(forReadingFrom: url) else { return nil }
    defer { try? handle.close() }
    guard let data = try? handle.read(upToCount: 12), data.count >= 12 else { return nil }
    let b = [UInt8](data)
    let ascii = { (r: Range<Int>) in String(bytes: b[r], encoding: .ascii) ?? "" }
    switch (ascii(0..<4), ascii(8..<12)) {
    case ("RIFF", "WAVE"): return "wav"
    case ("FORM", "AIFF"), ("FORM", "AIFC"): return "aiff"
    default: break
    }
    if ascii(0..<4) == "fLaC" { return "flac" }
    if ascii(0..<4) == "OggS" { return "ogg" }
    if ascii(4..<8) == "ftyp" { return "m4a" }
    if ascii(0..<3) == "ID3" { return "mp3" }
    // MPEG frame sync: layer bits 00 = ADTS AAC, otherwise MP3.
    if b[0] == 0xFF, b[1] & 0xE0 == 0xE0 { return b[1] & 0x06 == 0 ? "aac" : "mp3" }
    return nil
  }
}

// MARK: - UI

private enum Palette {
  static let bg = Color(red: 0x0A / 255, green: 0x0A / 255, blue: 0x0B / 255)
  static let surface = Color(red: 0x16 / 255, green: 0x16 / 255, blue: 0x18 / 255)
  static let text = Color(red: 0xF4 / 255, green: 0xF2 / 255, blue: 0xEC / 255)
  static let dim = Color(red: 0x8E / 255, green: 0x8C / 255, blue: 0x88 / 255)
  static let accent = Color(red: 0xF2 / 255, green: 0xEF / 255, blue: 0xE6 / 255)
  static let ok = Color(red: 0x9F / 255, green: 0xD8 / 255, blue: 0xA4 / 255)
  static let danger = Color(red: 0xF0 / 255, green: 0x7A / 255, blue: 0x6E / 255)
}

struct ShareView: View {
  @ObservedObject var model: ShareModel

  var body: some View {
    VStack(spacing: 0) {
      HStack {
        Text("Pocket").font(.system(size: 17, weight: .semibold)).foregroundStyle(Palette.text)
        Spacer()
        Button(model.finished ? "Done" : "Cancel") { model.cancel() }
          .font(.system(size: 16, weight: .medium))
          .foregroundStyle(Palette.dim)
      }
      .padding(.horizontal, 20)
      .padding(.vertical, 16)

      ScrollView {
        VStack(spacing: 10) {
          if let problem = model.problem {
            Text(problem)
              .font(.system(size: 15, weight: .medium))
              .foregroundStyle(Palette.text)
              .frame(maxWidth: .infinity, alignment: .leading)
              .padding(16)
              .background(Palette.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
          }
          ForEach(model.items) { ItemRow(item: $0) }
          if model.failed && model.problem == nil {
            Button("Try again") { model.retry() }
              .font(.system(size: 15, weight: .semibold))
              .foregroundStyle(Color(red: 0.07, green: 0.07, blue: 0.07))
              .padding(.horizontal, 18)
              .padding(.vertical, 10)
              .background(Palette.accent, in: Capsule())
              .padding(.top, 6)
          }
        }
        .padding(.horizontal, 16)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    .background(Palette.bg)
    .preferredColorScheme(.dark)
  }
}

private struct ItemRow: View {
  let item: ShareModel.Item

  var body: some View {
    HStack(spacing: 12) {
      icon.frame(width: 22)
      VStack(alignment: .leading, spacing: 6) {
        Text(item.name).font(.system(size: 15, weight: .semibold)).foregroundStyle(Palette.text).lineLimit(1)
        switch item.state {
        case .reading:
          Text("Preparing…").font(.system(size: 13)).foregroundStyle(Palette.dim)
        case .uploading(let p):
          ProgressView(value: p).tint(Palette.accent)
        case .done(let text):
          Text(text).font(.system(size: 13)).foregroundStyle(Palette.dim).lineLimit(2)
        case .failed(let text):
          Text(text).font(.system(size: 13)).foregroundStyle(Palette.danger).lineLimit(2)
        }
      }
    }
    .padding(14)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Palette.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
  }

  @ViewBuilder var icon: some View {
    switch item.state {
    case .done: Image(systemName: "checkmark.circle.fill").foregroundStyle(Palette.ok)
    case .failed: Image(systemName: "exclamationmark.circle.fill").foregroundStyle(Palette.danger)
    default: Image(systemName: "waveform").foregroundStyle(Palette.dim)
    }
  }
}
