import ExpoModulesCore
import UIKit

public final class PocketTabBarModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PocketTabBar")

    // Install before the system tab bar first lays out. Only affects pills inside a UITabBar.
    OnCreate {
      DispatchQueue.main.async { TabBarStretcher.install() }
      LaunchScreenCache.clearIfStale()
    }

    /// Stretches the system (UIKit) tab bar's pill across to the prominent "+" tab.
    Function("configureSystemTabBar") {
      DispatchQueue.main.async {
        TabBarStretcher.install()
        TabBarStretcher.refresh()
      }
    }

    View(PocketTabBarView.self) {
      Events("onSelectTab", "onPressAdd")

      Prop("tabs") { (view: PocketTabBarView, tabs: [[String: String]]) in
        view.setTabs(tabs)
      }

      Prop("selectedIndex") { (view: PocketTabBarView, index: Int) in
        view.setSelectedIndex(index)
      }
    }
  }
}

private struct TabItem: Equatable {
  let label: String
  let icon: String
  let iconSelected: String
}

/// UISegmentedControl subclass stretched to full tab-bar height (62pt) with its milky default track
/// hidden so the real UIGlassEffect behind it matches the "+" circle identically, while preserving
/// Apple's native iOS 26/27 interactive Liquid Glass droplet lens (_UILiquidLensView).
private final class TallSegmentedControl: UISegmentedControl {
  var preferredHeight: CGFloat = 62

  /// UISegmentedControl only lets you scrub the selection bubble when the press starts on the
  /// already-selected segment. Apple's tab bar starts it under the finger on any tab, so move the
  /// selection to the pressed segment first, then let UIKit track the touch as usual.
  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
    if let touch = touches.first, numberOfSegments > 0, bounds.width > 0 {
      let x = touch.location(in: self).x
      let index = max(0, min(numberOfSegments - 1, Int(x / (bounds.width / CGFloat(numberOfSegments)))))
      if index != selectedSegmentIndex {
        selectedSegmentIndex = index
        sendActions(for: .valueChanged)
      }
    }
    super.touchesBegan(touches, with: event)
  }

  override var intrinsicContentSize: CGSize {
    CGSize(width: super.intrinsicContentSize.width, height: preferredHeight)
  }

  override func sizeThatFits(_ size: CGSize) -> CGSize {
    CGSize(width: size.width, height: preferredHeight)
  }

  private func isOrContainsProtectedView(_ view: UIView) -> Bool {
    let name = String(describing: type(of: view))
    if name == "UISegment" || name.contains("Lens") || name.contains("Selection") || name.contains("Indicator") {
      return true
    }
    return view.subviews.contains { isOrContainsProtectedView($0) }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    layer.cornerRadius = bounds.height / 2
    layer.cornerCurve = .continuous

    // Hide only the full-width default gray track fill so pillGlassView shines through cleanly;
    // segments and Apple's _UILiquidLensView are strictly protected.
    guard bounds.width > 0, bounds.height > 0 else { return }
    for subview in subviews {
      let isFullWidth = subview.frame.width >= bounds.width - 4 && subview.frame.height >= bounds.height - 4
      if isFullWidth && !isOrContainsProtectedView(subview) {
        subview.alpha = 0
      }
    }
  }
}

public final class PocketTabBarView: ExpoView {
  let onSelectTab = EventDispatcher()
  let onPressAdd = EventDispatcher()

  private let gap: CGFloat = 10
  private let containerEffectView = UIVisualEffectView()
  private let pillGlassView = UIVisualEffectView()
  private let addGlassView = UIVisualEffectView()
  private let segmentedControl = TallSegmentedControl()
  private let addButton = UIButton(type: .system)
  /// Black wash over the glass so it matches the system tab bar's darker material.
  private let pillShade = UIView()
  private let addShade = UIView()
  private static let shadeAlpha: CGFloat = 0.32

  private var tabs: [TabItem] = []
  private var selectedIndex: Int = 0
  private var glassInstalled = false

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)

    clipsToBounds = false
    overrideUserInterfaceStyle = .dark

    containerEffectView.clipsToBounds = false
    containerEffectView.contentView.clipsToBounds = false
    containerEffectView.overrideUserInterfaceStyle = .dark
    addSubview(containerEffectView)

    pillGlassView.overrideUserInterfaceStyle = .dark
    containerEffectView.contentView.addSubview(pillGlassView)

    addGlassView.overrideUserInterfaceStyle = .dark
    containerEffectView.contentView.addSubview(addGlassView)

    let plusConfig = UIImage.SymbolConfiguration(pointSize: 23, weight: .medium)
    addButton.setImage(UIImage(systemName: "plus", withConfiguration: plusConfig), for: .normal)
    addButton.tintColor = .white
    addButton.accessibilityLabel = "Add audio"
    addButton.addTarget(self, action: #selector(handleAddTap), for: .touchUpInside)
    for (shade, glass) in [(pillShade, pillGlassView), (addShade, addGlassView)] {
      shade.backgroundColor = UIColor(white: 0, alpha: PocketTabBarView.shadeAlpha)
      shade.isUserInteractionEnabled = false
      shade.layer.cornerCurve = .continuous
      glass.contentView.addSubview(shade)
    }
    addGlassView.contentView.addSubview(addButton)

    segmentedControl.clipsToBounds = false
    segmentedControl.overrideUserInterfaceStyle = .dark
    segmentedControl.backgroundColor = .clear
    segmentedControl.tintColor = .white
    // Match UITabBar's dark translucent resting selection pill on dark Liquid Glass
    // while keeping Apple's interactive _UILiquidLensView rainbow droplet on press/drag.
    segmentedControl.selectedSegmentTintColor = UIColor(white: 0.0, alpha: 0.68)
    segmentedControl.setTitleTextAttributes([.foregroundColor: UIColor.white], for: .normal)
    segmentedControl.setTitleTextAttributes([.foregroundColor: UIColor.white], for: .selected)
    segmentedControl.addTarget(self, action: #selector(handleSegmentChanged), for: .valueChanged)
    addSubview(segmentedControl)
  }

  public override func willMove(toWindow newWindow: UIWindow?) {
    super.willMove(toWindow: newWindow)
    if newWindow == nil {
      glassInstalled = false
      containerEffectView.effect = nil
      pillGlassView.effect = nil
      addGlassView.effect = nil
    }
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil {
      setNeedsLayout()
    }
  }

  public override func layoutSubviews() {
    super.layoutSubviews()

    let h = bounds.height
    let w = bounds.width
    guard h > 0, w > 0 else { return }

    let pillW = max(0, w - h - gap)
    let pillFrame = CGRect(x: 0, y: 0, width: pillW, height: h)
    let addFrame = CGRect(x: w - h, y: 0, width: h, height: h)

    containerEffectView.frame = bounds
    pillGlassView.frame = pillFrame
    addGlassView.frame = addFrame
    addButton.frame = addGlassView.bounds
    pillShade.frame = pillGlassView.bounds
    addShade.frame = addGlassView.bounds
    pillShade.layer.cornerRadius = h / 2
    addShade.layer.cornerRadius = h / 2

    segmentedControl.preferredHeight = h
    segmentedControl.frame = pillFrame

    if !glassInstalled && window != nil {
      installGlass()
    }
    updateCornerRadii(height: h)
  }

  private func installGlass() {
    glassInstalled = true
    #if compiler(>=6.2)
    if #available(iOS 26.0, *), NSClassFromString("UIGlassEffect") != nil {
      let container = UIGlassContainerEffect()
      container.spacing = gap
      containerEffectView.effect = container

      let pillGlass = UIGlassEffect(style: .regular)
      pillGlass.isInteractive = false
      pillGlassView.effect = pillGlass

      let addGlass = UIGlassEffect(style: .regular)
      addGlass.isInteractive = true
      addGlassView.effect = addGlass
      return
    }
    #endif

    // Fallback on iOS < 26
    let fallbackColor = UIColor(red: 28 / 255.0, green: 28 / 255.0, blue: 31 / 255.0, alpha: 0.96)
    pillGlassView.backgroundColor = fallbackColor
    addGlassView.backgroundColor = fallbackColor
  }

  private func updateCornerRadii(height: CGFloat) {
    let radius = height / 2
    #if compiler(>=6.2)
    if #available(iOS 26.0, *), NSClassFromString("UIGlassEffect") != nil {
      let corners = UICornerConfiguration.capsule()
      pillGlassView.cornerConfiguration = corners
      addGlassView.cornerConfiguration = corners
      return
    }
    #endif
    pillGlassView.layer.cornerRadius = radius
    pillGlassView.layer.cornerCurve = .continuous
    pillGlassView.clipsToBounds = true
    addGlassView.layer.cornerRadius = radius
    addGlassView.layer.cornerCurve = .continuous
    addGlassView.clipsToBounds = true
  }

  func setTabs(_ raw: [[String: String]]) {
    let next = raw.map {
      TabItem(
        label: $0["label"] ?? "",
        icon: $0["icon"] ?? "circle",
        iconSelected: $0["iconSelected"] ?? ($0["icon"] ?? "circle")
      )
    }
    guard next != tabs else { return }
    tabs = next
    rebuildSegments()
  }

  func setSelectedIndex(_ index: Int) {
    let clamped = tabs.isEmpty ? max(0, index) : max(0, min(tabs.count - 1, index))
    selectedIndex = clamped
    if segmentedControl.numberOfSegments > clamped && segmentedControl.selectedSegmentIndex != clamped {
      segmentedControl.selectedSegmentIndex = clamped
    }
    refreshSegmentImages()
  }

  private func rebuildSegments() {
    segmentedControl.removeAllSegments()
    for (i, tab) in tabs.enumerated() {
      let img = renderTabImage(tab: tab, selected: i == selectedIndex)
      segmentedControl.insertSegment(with: img, at: i, animated: false)
    }
    if !tabs.isEmpty {
      let clamped = max(0, min(tabs.count - 1, selectedIndex))
      selectedIndex = clamped
      segmentedControl.selectedSegmentIndex = clamped
    }
  }

  private func refreshSegmentImages() {
    guard segmentedControl.numberOfSegments == tabs.count else { return }
    for (i, tab) in tabs.enumerated() {
      let img = renderTabImage(tab: tab, selected: i == selectedIndex)
      segmentedControl.setImage(img, forSegmentAt: i)
    }
  }

  /// Renders stacked SF Symbol + label at native screen scale matching UITabBar's crisp white styling,
  /// living inside UISegmentedControl's segments so Apple's optical lens magnifies & refracts them.
  private func renderTabImage(tab: TabItem, selected: Bool) -> UIImage {
    let size = CGSize(width: 96, height: 46)
    let format = UIGraphicsImageRendererFormat.default()
    format.opaque = false
    let color = selected ? UIColor.white : UIColor(white: 1.0, alpha: 0.9)

    let renderer = UIGraphicsImageRenderer(size: size, format: format)
    let img = renderer.image { _ in
      let symName = selected ? tab.iconSelected : tab.icon
      let symCfg = UIImage.SymbolConfiguration(pointSize: 21.5, weight: .medium)
      if let rawSym = UIImage(systemName: symName, withConfiguration: symCfg) {
        let sym = rawSym.withTintColor(color, renderingMode: .alwaysOriginal)
        let s = sym.size
        let symRect = CGRect(
          x: (size.width - s.width) / 2,
          y: max(0, (28 - s.height) / 2),
          width: s.width,
          height: s.height
        )
        sym.draw(in: symRect)
      }

      let para = NSMutableParagraphStyle()
      para.alignment = .center
      let attrs: [NSAttributedString.Key: Any] = [
        .font: UIFont.systemFont(ofSize: 10.5, weight: .semibold),
        .foregroundColor: color,
        .paragraphStyle: para,
      ]
      let textRect = CGRect(x: 0, y: 30, width: size.width, height: 14)
      (tab.label as NSString).draw(in: textRect, withAttributes: attrs)
    }
    let out = img.withRenderingMode(.alwaysOriginal)
    out.accessibilityLabel = tab.label
    return out
  }

  @objc private func handleSegmentChanged() {
    let idx = segmentedControl.selectedSegmentIndex
    guard idx >= 0, idx < tabs.count else { return }
    selectedIndex = idx
    refreshSegmentImages()
    onSelectTab(["index": idx])
  }

  @objc private func handleAddTap() {
    onPressAdd([:])
  }
}

/// iOS snapshots the launch screen and keeps showing that snapshot even after an update changes
/// it, until the app is deleted. Dropping the snapshot folder once per launch-screen revision
/// makes the next launch show the current one. Bump `revision` whenever the splash changes.
enum LaunchScreenCache {
  static let revision = 2
  static let key = "pocket.launchScreenCacheRevision"

  static func clearIfStale() {
    let defaults = UserDefaults.standard
    guard defaults.integer(forKey: key) < revision else { return }
    let lib = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)[0]
    try? FileManager.default.removeItem(at: lib.appendingPathComponent("SplashBoard"))
    defaults.set(revision, forKey: key)
  }
}
