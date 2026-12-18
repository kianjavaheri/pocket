import ObjectiveC
import UIKit

/// Stretches the iOS 26+ Liquid Glass tab bar so the tab pill spans the whole width up to the
/// prominent "+" circle (like PayPal), instead of hugging its items.
///
/// UIKit sizes the floating pill (`_UITabBarItemPlatterView`) to its items' natural width and
/// left-aligns it. We hook three private points:
///   1. the pill's `sizeThatFits:` → take all the width UIKit offers it;
///   2. the pill's `layoutSubviews` → spread its tab buttons evenly across that width;
///   3. each tab button's `setFrame:` / `setCenter:` / `setBounds:` → put it in its widened slot,
///      whichever UIKit code path (layout, selection animation, relaunch) is positioning it;
///   4. the selection lens's `setCenter:` / `setBounds:` → remap UIKit's slot geometry onto ours,
///      so the highlight (and its drag/morph animations) land on the widened buttons.
/// Everything is matched by class name and guarded; if a future iOS renames these classes the
/// hooks simply don't install and the system layout is left untouched.
enum TabBarStretcher {
  private struct Slots {
    var firstCenter: CGFloat
    var pitch: CGFloat
    var width: CGFloat
  }

  private static var installed = false
  /// Per pill: UIKit's original slot geometry and our stretched one.
  private static var original: [ObjectIdentifier: Slots] = [:]
  private static var stretched: [ObjectIdentifier: Slots] = [:]
  private static let inset: CGFloat = 4

  static func install() {
    guard !installed else { return }
    installed = true
    guard
      let platter = NSClassFromString("UIKit._UITabBarItemPlatterView") ?? NSClassFromString("_TtC5UIKit24_UITabBarItemPlatterView"),
      let lens = NSClassFromString("_UILiquidLensView")
    else { return }
    hookSizeThatFits(platter)
    hookLayout(platter)
    hookLens(lens)
    if let button = NSClassFromString("_UITabButton") { hookButton(button) }
  }

  /// Ask every mounted tab bar to lay out again (after install, or when items change).
  static func refresh() {
    for scene in UIApplication.shared.connectedScenes {
      guard let ws = scene as? UIWindowScene else { continue }
      for window in ws.windows { relayout(window) }
    }
  }

  private static func relayout(_ view: UIView) {
    if view is UITabBar {
      view.setNeedsLayout()
      for s in view.subviews { s.setNeedsLayout() }
      return
    }
    for s in view.subviews { relayout(s) }
  }

  // MARK: Hooks

  /// The main pill sits directly in the UITabBar; the prominent "+" has its own pill inside an
  /// auxiliary view, which we leave alone.
  private static func isMainPill(_ view: UIView?) -> Bool {
    guard let view, view.superview is UITabBar else { return false }
    return String(cString: class_getName(type(of: view))).contains("ItemPlatterView")
  }

  private static func hookSizeThatFits(_ cls: AnyClass) {
    let sel = #selector(UIView.sizeThatFits(_:))
    guard let m = class_getInstanceMethod(cls, sel) else { return }
    typealias Fn = @convention(c) (UIView, Selector, CGSize) -> CGSize
    let orig = unsafeBitCast(method_getImplementation(m), to: Fn.self)
    let block: @convention(block) (UIView, CGSize) -> CGSize = { view, size in
      let natural = orig(view, sel, size)
      guard isMainPill(view), size.width.isFinite, size.width < 2000, size.width > natural.width else { return natural }
      return CGSize(width: size.width, height: natural.height)
    }
    method_setImplementation(m, imp_implementationWithBlock(block))
  }

  private static func hookLayout(_ cls: AnyClass) {
    let sel = #selector(UIView.layoutSubviews)
    guard let m = class_getInstanceMethod(cls, sel) else { return }
    typealias Fn = @convention(c) (UIView, Selector) -> Void
    let orig = unsafeBitCast(method_getImplementation(m), to: Fn.self)
    let block: @convention(block) (UIView) -> Void = { view in
      orig(view, sel)
      if isMainPill(view) { spread(view) }
    }
    method_setImplementation(m, imp_implementationWithBlock(block))
  }

  private static func hookLens(_ cls: AnyClass) {
    let centerSel = NSSelectorFromString("setCenter:")
    if let m = class_getInstanceMethod(cls, centerSel) {
      typealias Fn = @convention(c) (UIView, Selector, CGPoint) -> Void
      let orig = unsafeBitCast(method_getImplementation(m), to: Fn.self)
      let block: @convention(block) (UIView, CGPoint) -> Void = { view, p in
        guard let pill = view.superview, isMainPill(pill), let o = original[ObjectIdentifier(pill)], let n = stretched[ObjectIdentifier(pill)], o.pitch > 0 else {
          return orig(view, centerSel, p)
        }
        orig(view, centerSel, CGPoint(x: n.firstCenter + (p.x - o.firstCenter) / o.pitch * n.pitch, y: p.y))
      }
      method_setImplementation(m, imp_implementationWithBlock(block))
    }

    let boundsSel = NSSelectorFromString("setBounds:")
    if let m = class_getInstanceMethod(cls, boundsSel) {
      typealias Fn = @convention(c) (UIView, Selector, CGRect) -> Void
      let orig = unsafeBitCast(method_getImplementation(m), to: Fn.self)
      let block: @convention(block) (UIView, CGRect) -> Void = { view, r in
        guard let pill = view.superview, isMainPill(pill), let o = original[ObjectIdentifier(pill)], let n = stretched[ObjectIdentifier(pill)] else {
          return orig(view, boundsSel, r)
        }
        var rect = r
        rect.size.width = max(0, r.width + n.width - o.width)  // keeps UIKit's press/drag expansion
        orig(view, boundsSel, rect)
      }
      method_setImplementation(m, imp_implementationWithBlock(block))
    }
  }

  /// The pill a tab button belongs to (button → content container → pill), its slot index, and count.
  private static func slot(of button: UIView) -> (pill: UIView, index: Int, count: Int)? {
    guard let container = button.superview, let pill = container.superview, isMainPill(pill) else { return nil }
    let buttons = container.subviews.filter(isTabButton)
    guard buttons.count > 1, let index = buttons.firstIndex(where: { $0 === button }) else { return nil }
    return (pill, index, buttons.count)
  }

  private static func slotWidth(_ pill: UIView, _ count: Int) -> CGFloat {
    (pill.bounds.width - inset * 2) / CGFloat(count)
  }

  /// Remember UIKit's own slot geometry (from the frames it asks for) so the lens can be remapped.
  private static func learn(_ pill: UIView, index: Int, count: Int, uikitFrame f: CGRect) {
    let key = ObjectIdentifier(pill)
    let w = slotWidth(pill, count)
    guard abs(f.width - w) > 0.5, f.width > 0 else { return }  // already ours
    var o = original[key] ?? Slots(firstCenter: f.midX, pitch: 0, width: f.width)
    if index == 0 { o.firstCenter = f.midX; o.width = f.width }
    if index == 1 { o.pitch = f.midX - o.firstCenter }
    original[key] = o
    stretched[key] = Slots(firstCenter: inset + w / 2, pitch: w, width: w)
  }

  private static func hookButton(_ cls: AnyClass) {
    let frameSel = NSSelectorFromString("setFrame:")
    if let m = class_getInstanceMethod(cls, frameSel) {
      typealias Fn = @convention(c) (UIView, Selector, CGRect) -> Void
      let orig = unsafeBitCast(method_getImplementation(m), to: Fn.self)
      let block: @convention(block) (UIView, CGRect) -> Void = { view, f in
        guard let s = slot(of: view), s.pill.bounds.width > 0 else { return orig(view, frameSel, f) }
        learn(s.pill, index: s.index, count: s.count, uikitFrame: f)
        let w = slotWidth(s.pill, s.count)
        orig(view, frameSel, CGRect(x: inset + CGFloat(s.index) * w, y: f.minY, width: w, height: f.height))
      }
      method_setImplementation(m, imp_implementationWithBlock(block))
    }

    let centerSel = NSSelectorFromString("setCenter:")
    if let m = class_getInstanceMethod(cls, centerSel) {
      typealias Fn = @convention(c) (UIView, Selector, CGPoint) -> Void
      let orig = unsafeBitCast(method_getImplementation(m), to: Fn.self)
      let block: @convention(block) (UIView, CGPoint) -> Void = { view, p in
        guard let s = slot(of: view), s.pill.bounds.width > 0 else { return orig(view, centerSel, p) }
        let w = slotWidth(s.pill, s.count)
        orig(view, centerSel, CGPoint(x: inset + (CGFloat(s.index) + 0.5) * w, y: p.y))
      }
      method_setImplementation(m, imp_implementationWithBlock(block))
    }

    let boundsSel = NSSelectorFromString("setBounds:")
    if let m = class_getInstanceMethod(cls, boundsSel) {
      typealias Fn = @convention(c) (UIView, Selector, CGRect) -> Void
      let orig = unsafeBitCast(method_getImplementation(m), to: Fn.self)
      let block: @convention(block) (UIView, CGRect) -> Void = { view, r in
        guard let s = slot(of: view), s.pill.bounds.width > 0 else { return orig(view, boundsSel, r) }
        var rect = r
        rect.size.width = slotWidth(s.pill, s.count)
        orig(view, boundsSel, rect)
      }
      method_setImplementation(m, imp_implementationWithBlock(block))
    }
  }

  // MARK: Layout

  private static func isTabButton(_ v: UIView) -> Bool {
    String(cString: class_getName(type(of: v))) == "_UITabButton"
  }

  /// After the pill lays out (e.g. its width changed), re-seat every button through the
  /// frame hook, and pull the lens into our geometry if it was placed before we learned UIKit's.
  private static func spread(_ pill: UIView) {
    let key = ObjectIdentifier(pill)
    var lensView: UIView?
    for container in pill.subviews {
      if String(cString: class_getName(type(of: container))) == "_UILiquidLensView" { lensView = container; continue }
      for b in container.subviews where isTabButton(b) { b.frame = b.frame }
    }
    if let lens = lensView, let o = original[key], let n = stretched[key], abs(n.width - o.width) > 0.5,
       abs(lens.bounds.width - o.width) < 0.5 {
      lens.bounds = lens.bounds
      lens.center = lens.center
    }
  }
}
