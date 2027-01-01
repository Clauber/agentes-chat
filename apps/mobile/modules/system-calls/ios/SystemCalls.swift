import Expo
import ExpoModulesCore
import PushKit
import React
import UIKit

/// The app's calls for what of the app is native and compiled with it: a car's screens (apps/mobile/carplay). On the main
/// thread.
public enum PhoneCalls {
  /// The phone's system holds the app's calls: without it nobody can be called from there.
  public static var on: Bool { SystemCalls.shared != nil }

  /// Calls them: `target` as src/features/calls/system-call.ts has it, or with whom (`agentId`, `userId`) in place of a
  /// conversation nobody opened yet.
  public static func place(_ target: [String: String], name: String) {
    SystemCalls.shared?.desk.place(target, name: name)
  }

  /// Whom the phone calls or is on a call with. Each change of it is said as `chat.agentes.calls`.
  public static var current: [String: String]? { SystemCalls.shared?.desk.on }

  /// A call rings or goes on.
  public static var busy: Bool { SystemCalls.shared?.desk.calls.isEmpty == false }

  /// Calls whom the system opens the app for (`CallDesk.take`). False: it opens it for something else.
  @discardableResult
  public static func take(_ activity: NSUserActivity) -> Bool {
    guard let desk = SystemCalls.shared?.desk else { return false }
    return desk.take(activity)
  }
}

/// The app's calls in the iPhone's system, from the app's launch on: the desk, the system behind it, and the pushes that
/// ring the phone with the app closed.
final class SystemCalls: NSObject, PKPushRegistryDelegate {
  /// Nil where calls are the app's alone: a build with no VoIP pushes, a Mac, and a phone set up for mainland China, whose
  /// App Store takes no app that uses CallKit there.
  static let shared: SystemCalls? = {
    let modes = Bundle.main.object(forInfoDictionaryKey: "UIBackgroundModes") as? [String] ?? []
    // The Simulator has no call screen of the phone's and ends every call half a second in for lack of one: calls are the
    // app's alone there, unless something stands in for it (apps/mobile/carplay/Demo/PhoneScreen).
    #if targetEnvironment(simulator)
      guard let screen = URL(string: "facetime://"), UIApplication.shared.canOpenURL(screen) else { return nil }
    #endif
    let mac = ProcessInfo.processInfo.isiOSAppOnMac
    return modes.contains("voip") && !mac && Locale.current.region?.identifier != "CN" ? SystemCalls() : nil
  }()

  private static let targetsKey = "systemCalls.targets"

  let desk: CallDesk
  private let system = CallKitSystem()
  private let pushes = PKPushRegistry(queue: .main)
  /// Where this phone's calls are pushed to, in hex.
  private(set) var token: String?

  private override init() {
    let kept = UserDefaults.standard.data(forKey: Self.targetsKey)
    desk = CallDesk(
      system: system,
      targets: kept.flatMap { try? JSONDecoder().decode(CallTargets.self, from: $0) } ?? CallTargets(),
      keep: { UserDefaults.standard.set(try? JSONEncoder().encode($0), forKey: Self.targetsKey) },
      wake: Self.startApp)
    super.init()
    system.desk = desk
    desk.changed = { NotificationCenter.default.post(name: Notification.Name("chat.agentes.calls"), object: nil) }
    pushes.delegate = self
    pushes.desiredPushTypes = [.voIP]
    token = pushes.pushToken(for: .voIP).map(Self.hex)
  }

  private static func hex(_ data: Data) -> String { data.map { String(format: "%02x", $0) }.joined() }

  func pushRegistry(_ registry: PKPushRegistry, didUpdate credentials: PKPushCredentials, for type: PKPushType) {
    addressed(Self.hex(credentials.token))
  }

  func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) { addressed(nil) }

  private func addressed(_ next: String?) {
    if next == token { return }
    token = next
    desk.addressChanged()
  }

  func pushRegistry(
    _ registry: PKPushRegistry, didReceiveIncomingPushWith payload: PKPushPayload, for type: PKPushType,
    completion: @escaping () -> Void
  ) {
    desk.pushed(payload.dictionaryPayload, then: completion)
  }

  /// Runs the app's code where it doesn't run yet: the system woke the app with no window, which would have started it.
  /// The window that comes later finds it running.
  private static func startApp() {
    guard
      let app = UIApplication.shared.delegate as? ExpoReactNativeFactoryProvider, let factory = app.reactNativeFactory,
      // The host's type is C++, which Swift doesn't see.
      factory.rootViewFactory.value(forKey: "reactHost") == nil
    else { return }
    // A store build has no developer menu, and its `default()` is nil where React Native's header promises something: to
    // take that for something closes the app.
    let menu = factory.devMenuConfiguration ?? RCTDevMenuConfiguration.default() ?? RCTDevMenuConfiguration()
    factory.rootViewFactory.initializeReactHost(
      launchOptions: nil, bundleConfiguration: factory.bundleConfiguration, devMenuConfiguration: menu)
  }
}
