import ExpoModulesCore
import UIKit

struct MenuEntry: Record {
  @Field var id: String = ""
  @Field var title: String = ""
  @Field var subtitle: String?
  @Field var symbol: String?
  /// A face in the symbol's place: a picture's address, a file's or its bytes (`data:`).
  @Field var image: String?
  /// The choice in use: the system's check.
  @Field var on: Bool = false
  @Field var destructive: Bool = false
  @Field var disabled: Bool = false
  /// The words over the group this entry opens: it and the ones after it stand together, a line before them.
  @Field var section: String?
}

struct MenuAsk: Record {
  @Field var entries: [MenuEntry] = []
  /// Where it grows from, in the window's points.
  @Field var x: Double = 0
  @Field var y: Double = 0
  @Field var width: Double = 1
  @Field var height: Double = 1
  /// Somebody is writing: the keyboard stays as it is.
  @Field var overKeys: Bool = false
}

/// The button UIKit opens the menu from: nothing to see or to press, there while its menu is.
private final class MenuAnchor: UIButton {
  private(set) var shown = false
  /// Its menu is on its way out.
  private(set) var leaving = false
  /// The window it was given, if any (`MenuWindow`): nothing else keeps one.
  var ground: MenuWindow?
  /// The entry picked, if any.
  var picked: String?
  /// Who waits for the answer; none once it was given.
  var promise: Promise?
  var onEnd: (() -> Void)?
  /// What opens once this menu is gone (`next` is UIKit's own word for a view's next responder).
  var follow: (() -> Void)?

  func answer() {
    promise?.resolve(picked)
    promise = nil
  }

  /// UIKit tells a menu's end over a second after it is out of sight. A finger there by then is on what is under it.
  override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
    !leaving && super.point(inside: point, with: event)
  }

  override func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    willDisplayMenuFor configuration: UIContextMenuConfiguration,
    animator: UIContextMenuInteractionAnimating?
  ) {
    super.contextMenuInteraction(interaction, willDisplayMenuFor: configuration, animator: animator)
    shown = true
  }

  override func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    willEndFor configuration: UIContextMenuConfiguration,
    animator: UIContextMenuInteractionAnimating?
  ) {
    super.contextMenuInteraction(interaction, willEndFor: configuration, animator: animator)
    leaving = true
    if let animator {
      animator.addCompletion { [weak self] in self?.onEnd?() }
    } else {
      onEnd?()
    }
  }
}

/// A window for the menu alone, clear and over the app's. The menu takes the first responder's place in its window: in
/// the app's own, a keyboard that is up is then nobody's, so it drops the words it suggests, and what stands on it moves
/// down and back. This one is never the key window, so the field and its keyboard hear of nothing.
private final class MenuWindow: UIWindow {
  /// Clear, and turned as the app's own is. What the menu leaves of the window: a finger on it closes the menu.
  private final class Stage: UIViewController {
    weak var app: UIViewController?
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
      app?.supportedInterfaceOrientations ?? super.supportedInterfaceOrientations
    }
    // The window on top is the one asked about the clock and the battery: they stay as the app has them.
    override var preferredStatusBarStyle: UIStatusBarStyle {
      app?.preferredStatusBarStyle ?? super.preferredStatusBarStyle
    }
    override var prefersStatusBarHidden: Bool { app?.prefersStatusBarHidden ?? super.prefersStatusBarHidden }
    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
      (view.window as? MenuWindow)?.anchor?.contextMenuInteraction?.dismissMenu()
    }
  }

  /// The button its menu opens from.
  weak var anchor: MenuAnchor?

  static func over(_ screen: UIViewController) -> MenuWindow? {
    guard let app = screen.view.window, let scene = app.windowScene else { return nil }
    let window = MenuWindow(windowScene: scene)
    window.frame = app.frame
    window.windowLevel = app.windowLevel + 1
    window.overrideUserInterfaceStyle = screen.traitCollection.userInterfaceStyle
    window.tintColor = app.tintColor
    let stage = Stage()
    stage.app = app.rootViewController
    window.rootViewController = stage
    window.isHidden = false
    window.layoutIfNeeded()
    return window
  }

  override var canBecomeKey: Bool { false }

  /// As in the app's own window, every finger is the menu's while it is up: one outside it closes it and presses
  /// nothing. Before it shows and on its way out, each goes to what is under this window.
  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    guard let anchor, anchor.shown, !anchor.leaving else { return nil }
    let hit = super.hitTest(point, with: event)
    return hit === anchor ? rootViewController?.view : hit
  }
}

/// The system's menu, opened by the app at the place a finger touched: a row, the value at its end, a button. SwiftUI's
/// and UIKit's own menus only open from the control they belong to, and the app's rows are React Native's.
public final class FingerMenuModule: Module {
  private static let faceSide: CGFloat = 28
  /// How long the system has to show a menu it was asked for (seconds).
  private static let patience = 0.5
  private var anchor: MenuAnchor?

  public func definition() -> ModuleDefinition {
    Name("FingerMenu")

    Constant("available") {
      if #available(iOS 17.4, *) { return true }
      return false
    }

    /// Where a React Native view stands in the window. React Native measures a view in a sheet from the sheet's corner.
    AsyncFunction("place") { (tag: Int) -> [String: Any]? in
      guard let view = self.appContext?.findView(withTag: tag, ofType: UIView.self), view.window != nil else {
        return nil
      }
      let at = view.convert(view.bounds, to: nil)
      return [
        "x": Double(at.minX), "y": Double(at.minY), "width": Double(at.width), "height": Double(at.height),
      ]
    }
    .runOnQueue(.main)

    AsyncFunction("show") { [weak self] (ask: MenuAsk, promise: Promise) -> Void in
      let open: () -> Void = { [weak self] in
        guard let self else {
          promise.resolve(nil)
          return
        }
        self.open(ask, promise)
      }
      // One at a time: the one still up, or still on its way out, goes first.
      if let last = self?.anchor, last.shown {
        last.follow = open
        last.contextMenuInteraction?.dismissMenu()
      } else {
        open()
      }
    }
    .runOnQueue(.main)

    AsyncFunction("close") { () -> Void in
      if let menu = self.anchor?.contextMenuInteraction { menu.dismissMenu() }
    }
    .runOnQueue(.main)
  }

  private func open(_ ask: MenuAsk, _ promise: Promise) {
    guard #available(iOS 17.4, *), let front = Self.front(), var host = front.view else {
      Self.refuse(promise)
      return
    }
    if let anchor { forget(anchor) }
    let button = MenuAnchor(type: .custom)
    button.promise = promise
    // VoiceOver goes into the menu from the app's own window.
    if ask.overKeys, !UIAccessibility.isVoiceOverRunning, let ground = MenuWindow.over(front),
      let stage = ground.rootViewController?.view
    {
      ground.anchor = button
      button.ground = ground
      host = stage
    }
    button.frame = host.convert(CGRect(x: ask.x, y: ask.y, width: ask.width, height: ask.height), from: nil)
    button.isAccessibilityElement = false
    button.preferredMenuElementOrder = .fixed
    // Answered as it is picked, while the menu leaves: UIKit tells its end only once its shape has settled, over a
    // second after it is out of sight, and whatever was picked would stand still until then.
    button.menu = Self.menu(of: ask) { [weak button] id in
      button?.picked = id
      button?.answer()
    }
    button.showsMenuAsPrimaryAction = true
    host.addSubview(button)
    anchor = button
    button.onEnd = { [weak self, weak button] in
      guard let button else { return }
      self?.forget(button)
      // The pick's own handler can come a turn later than the menu's end.
      DispatchQueue.main.async {
        button.answer()
        button.follow?()
      }
    }
    button.performPrimaryAction()
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.patience) { [weak self, weak button] in
      guard let button, !button.shown, button.promise != nil else { return }
      button.promise = nil
      self?.forget(button)
      Self.refuse(promise)
    }
  }

  private func forget(_ button: MenuAnchor) {
    button.removeFromSuperview()
    button.ground?.isHidden = true
    button.ground = nil
    if anchor === button { anchor = nil }
  }

  /// The system showed no menu: the app opens its own sheet.
  private static func refuse(_ promise: Promise) {
    promise.reject("ERR_NO_MENU", "The system showed no menu")
  }

  private static func menu(of ask: MenuAsk, pick: @escaping (String) -> Void) -> UIMenu {
    var groups: [[MenuEntry]] = []
    for entry in ask.entries {
      if groups.isEmpty || entry.section != nil {
        groups.append([entry])
      } else {
        groups[groups.count - 1].append(entry)
      }
    }
    let menus = groups.map { entries -> UIMenu in
      let actions = entries.map { entry -> UIAction in
        var attributes: UIMenuElement.Attributes = []
        if entry.destructive { attributes.insert(.destructive) }
        if entry.disabled { attributes.insert(.disabled) }
        return UIAction(
          title: entry.title,
          subtitle: entry.subtitle,
          image: face(entry.image) ?? entry.symbol.flatMap { UIImage(systemName: $0) },
          attributes: attributes,
          state: entry.on ? .on : .off
        ) { _ in pick(entry.id) }
      }
      return UIMenu(title: entries.first?.section ?? "", options: .displayInline, children: actions)
    }
    // One group with no words of its own is the menu itself.
    if menus.count == 1, menus[0].title.isEmpty { return UIMenu(children: menus[0].children) }
    return UIMenu(children: menus as [UIMenuElement])
  }

  /// A face as the app draws it in a list: square, its corners at 30%, in its own colours.
  private static func face(_ address: String?) -> UIImage? {
    guard let address, let url = URL(string: address), let data = try? Data(contentsOf: url),
      let picture = UIImage(data: data)
    else { return nil }
    let box = CGRect(x: 0, y: 0, width: faceSide, height: faceSide)
    return UIGraphicsImageRenderer(size: box.size).image { _ in
      UIBezierPath(roundedRect: box, cornerRadius: faceSide * 0.3).addClip()
      picture.draw(in: box)
    }.withRenderingMode(.alwaysOriginal)
  }

  /// The screen in front: the last one presented that isn't on its way out.
  private static func front() -> UIViewController? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
    var at = (scene?.windows.first { $0.isKeyWindow } ?? scene?.windows.first)?.rootViewController
    while let next = at?.presentedViewController, !next.isBeingDismissed { at = next }
    return at
  }
}
