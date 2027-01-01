import ExpoModulesCore
import ExpoNotifications
import ObjectiveC
import UIKit
import UserNotifications

/// The phone's side of CarPlay (ADR 0356). The car's screens (apps/mobile/carplay) are native and run with none of the
/// app's JavaScript: the app leaves them the session here, and learns how the phone's own window is while a car shows the
/// app.
public class CarLinkModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CarLink")

    Events("onPhone")

    // The session for the car: `server`, `cookie`, `user`, `locale`. Only a build with the car's screens keeps it.
    Function("share") { (session: [String: String]) in
      CarKeep.save(CarKeep.hasCar ? session : nil)
    }

    // Signed out: the car lists nobody.
    Function("clear") {
      CarKeep.save(nil)
    }

    // How the phone's own window is while a car shows the app: "active", "inactive" or "background"; nil with no car.
    Function("phone") { () -> String? in
      PhoneWindow.shared.state
    }

    // Heard a moment after the app's code asked how it is, in which it may have changed: said once more.
    OnStartObserving("onPhone") { [weak self] in
      let tell: (String) -> Void = { state in self?.sendEvent("onPhone", ["state": state]) }
      DispatchQueue.main.async {
        PhoneWindow.shared.onChange = tell
        if let state = PhoneWindow.shared.state { tell(state) }
      }
    }

    OnStopObserving("onPhone") {
      DispatchQueue.main.async { PhoneWindow.shared.onChange = nil }
    }
  }
}

/// The session as the car finds it: an item of the app's keychain that opens after the phone's first unlock, so a
/// locked phone in a pocket still calls, and never leaves this phone.
enum CarKeep {
  static let name = "chat.agentes.car"

  /// Whether this build has the car's screens (plugins/with-carplay.js): its scene is in the Info.plist.
  static let hasCar: Bool = {
    let manifest = Bundle.main.object(forInfoDictionaryKey: "UIApplicationSceneManifest") as? [String: Any]
    let scenes = manifest?["UISceneConfigurations"] as? [String: Any]
    return scenes?[PhoneWindow.carRole] != nil
  }()

  private static let lock = NSLock()

  static func save(_ session: [String: String]?) {
    lock.lock()
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: name,
      kSecAttrAccount as String: "session",
    ]
    SecItemDelete(query as CFDictionary)
    if let session, let data = try? JSONEncoder().encode(session) {
      var item = query
      item[kSecValueData as String] = data
      item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
      SecItemAdd(item as CFDictionary, nil)
    }
    lock.unlock()
    NotificationCenter.default.post(name: Notification.Name("\(name).session"), object: nil)
  }
}

/// The phone's own window while a car shows the app. The app is in front for as long as the car's screen shows it, so
/// the system, and React Native after it, say "active" of a phone that lies locked in a pocket: an open conversation
/// would be marked read there, and its pushes hushed.
final class PhoneWindow {
  static let shared = PhoneWindow()
  static let carRole = "CPTemplateApplicationSceneSessionRoleApplication"

  /// On the main thread, where the window changes.
  var onChange: ((String) -> Void)?

  private let lock = NSLock()
  private var known: String?
  private var watching = false

  /// Read from JavaScript's own thread.
  var state: String? {
    lock.lock()
    defer { lock.unlock() }
    return known
  }

  /// The app is in front for the car alone: nothing of it is on the phone's screen, or the phone is locked.
  var carAlone: Bool { state != nil && state != "active" }

  @MainActor
  func watch() {
    guard !watching else { return }
    watching = true
    CarTimers.follow()
    for name in [
      UIScene.willConnectNotification, UIScene.willEnterForegroundNotification, UIScene.didActivateNotification,
      UIScene.willDeactivateNotification, UIScene.didEnterBackgroundNotification, UIScene.didDisconnectNotification,
    ] {
      NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) { [weak self] _ in
        MainActor.assumeIsolated { self?.read() }
        // Some say what is about to be: read again once it is.
        DispatchQueue.main.async { self?.read() }
      }
    }
    read()
  }

  @MainActor
  private func read() {
    let scenes = UIApplication.shared.connectedScenes
    let car = scenes.contains { $0.session.role.rawValue == Self.carRole }
    let windows = scenes.filter { $0.session.role == .windowApplication }.map(\.activationState)
    let next =
      !car
      ? nil
      : windows.contains(.foregroundActive) ? "active" : windows.contains(.foregroundInactive) ? "inactive" : "background"
    lock.lock()
    let changed = next != known
    known = next
    lock.unlock()
    if !changed { return }
    CarTimers.changed()
    if let next { onChange?(next) }
  }
}

/// React Native counts its timers by the phone's screen while the app is in front, and by a clock while it isn't. With
/// the app in front for the car alone the phone's screen may be off, and no timer of the app's would ever fire: a call
/// placed from the car would hang. There they go by the clock.
enum CarTimers {
  private typealias Do = @convention(c) (AnyObject, Selector) -> Void

  static func follow() {
    // All that puts them on the screen goes through the first of these.
    let start = NSSelectorFromString("startTimers")
    let toBack = NSSelectorFromString("appDidMoveToBackground")
    guard let timing = NSClassFromString("RCTTiming"), let starts = class_getInstanceMethod(timing, start),
      let goesBack = class_getInstanceMethod(timing, toBack)
    else { return }
    let byScreen = unsafeBitCast(method_getImplementation(starts), to: Do.self)
    let byClock = unsafeBitCast(method_getImplementation(goesBack), to: Do.self)
    let started: @convention(block) (AnyObject) -> Void = { timers in
      if PhoneWindow.shared.carAlone { byClock(timers, toBack) } else { byScreen(timers, start) }
    }
    method_setImplementation(starts, imp_implementationWithBlock(started))
  }

  /// They look at how the app is again when the phone leaves an ear, which nothing else of the app hears.
  static func changed() {
    NotificationCenter.default.post(name: UIDevice.proximityStateDidChangeNotification, object: UIDevice.current)
  }
}

/// A push that comes while the car shows the app and the phone's window is closed: the system takes the app for open and
/// asks it what to show, and with no JavaScript running nobody answers, which shows nothing. It shows as any push of a
/// closed app does.
final class CarPushes: NSObject, UNUserNotificationCenterDelegate {
  static let shared = CarPushes()

  /// Behind expo-notifications, which asks whoever was there before it when none of its own answers.
  func install() {
    UNUserNotificationCenter.current().delegate = self
    NotificationCenterManager.shared.installAsNotificationCenterDelegate()
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    completionHandler(PhoneWindow.shared.state == "background" ? [.banner, .list, .sound, .badge] : [])
  }
}

public class CarLinkAppDelegate: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    if CarKeep.hasCar {
      PhoneWindow.shared.watch()
      CarPushes.shared.install()
    }
    return true
  }
}
