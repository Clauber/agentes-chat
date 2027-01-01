import Expo
import ExpoModulesCore
import PushKit
import React
import UIKit

/// The app's calls in the iPhone's system, from the app's launch on: the desk, the system behind it, and the pushes that
/// ring the phone with the app closed.
final class SystemCalls: NSObject, PKPushRegistryDelegate {
  /// Nil where calls are the app's alone: a build with no VoIP pushes, a Mac, and a phone set up for mainland China, whose
  /// App Store takes no app that uses CallKit there.
  static let shared: SystemCalls? = {
    let modes = Bundle.main.object(forInfoDictionaryKey: "UIBackgroundModes") as? [String] ?? []
    // The Simulator gets no such push, and ends every call half a second in.
    #if targetEnvironment(simulator)
      return nil
    #else
      let mac = ProcessInfo.processInfo.isiOSAppOnMac
      return modes.contains("voip") && !mac && Locale.current.region?.identifier != "CN" ? SystemCalls() : nil
    #endif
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
