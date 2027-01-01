import UIKit

// Stands in for the phone's own screen of a call, which the iOS Simulator lacks: as a call begins the system opens
// `facetime://?…`, and it ends the call when nothing answers to that. With this app there, the Simulator keeps the
// system's calls (CallKit) as a phone does, on its CarPlay screen too. It shows nothing: only its address counts.

@main
final class PhoneScreenApp: UIResponder, UIApplicationDelegate {}

final class PhoneScreenWindow: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
    guard let scene = scene as? UIWindowScene else { return }
    let window = UIWindow(windowScene: scene)
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
    self.window = window
  }
}
