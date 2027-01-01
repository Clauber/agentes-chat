import CarPlay
import Intents
import SwiftUI
import UIKit

// The car's screens with an invented team and no server, and the phone's own calls behind them
// (modules/system-calls): what CI pictures on CarPlay's screen of the iOS Simulator (Demo/pictures.sh). An app of its
// own, never part of the phone's.

@main
final class DemoApp: UIResponder, UIApplicationDelegate {
  func application(
    _ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    let scene = Demo.scene
    CarParts.session = {
      scene == "signedOut"
        ? nil : CarSession(server: "https://example.com", cookie: "demo", user: "u1", locale: Demo.locale)
    }
    CarParts.backend = { _ in DemoBackend() }
    CarParts.microphone = { scene != "microphone" }
    CarParts.calls = { true }
    CarParts.call = { DemoCalls.shared.desk.place($0, name: $1) }
    CarParts.current = { DemoCalls.shared.desk.on }
    CarParts.busy = { !DemoCalls.shared.desk.calls.isEmpty }
    if let name = Demo.siri { Task { await DemoSiri.heard(name) } }
    return true
  }
}

/// The phone's own window: only a name, so the Simulator's phone isn't a black screen.
final class DemoWindow: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
    guard let scene = scene as? UIWindowScene else { return }
    let window = UIWindow(windowScene: scene)
    window.rootViewController = UIHostingController(rootView: Text(verbatim: "CarPlay"))
    window.makeKeyAndVisible()
    self.window = window
  }
}

enum Demo {
  /// Left by pictures.sh, a line each: the scene, its language, and the name Siri heard. The car opens the app, which
  /// takes nothing with it.
  private static let asked: [String] = {
    let file = try? String(contentsOf: URL.documentsDirectory.appending(path: "demo"), encoding: .utf8)
    return file?.split(separator: "\n").map(String.init) ?? []
  }()
  static var scene: String { asked.first ?? "list" }
  static var locale: String { asked.dropFirst().first ?? "en" }
  static var siri: String? { asked.dropFirst(2).first }
  /// The server's words here are in two languages: a scene in another one shows the app's own alone.
  static func say(_ en: String, _ ptBR: String) -> String { locale == "pt-BR" ? ptBR : en }
}

/// The app's side of a call, which its JavaScript is: whoever is called picks up after three seconds, and hangs up
/// twelve later. What the phone's system said is in the log.
final class DemoCalls {
  static let shared = DemoCalls()
  /// One placed here is over.
  private(set) static var ended = false

  let desk: CallDesk
  private let system = CallKitSystem()

  private init() {
    desk = CallDesk(system: system, wake: {})
    system.desk = desk
    desk.changed = { NotificationCenter.default.post(name: Notification.Name("chat.agentes.calls"), object: nil) }
    desk.listen { [weak self] said in self?.heard(said) }
  }

  private func heard(_ said: [String: Any]) {
    NSLog("AGENTES the system said %@", String(describing: said["what"] ?? ""))
    guard said["what"] as? String == "call", let id = said["id"] as? String else { return }
    let target = said["target"] as? CallTarget
    desk.begin(callId: id, name: "", target: target, placed: id) { NSLog("AGENTES the system has it: \($0)") }
    system.after(3) { [desk] in desk.show(callId: id, name: "", since: Date(), mic: true) }
    system.after(15) { [desk] in
      Self.ended = true
      desk.over(id, .ended)
    }
  }
}

/// What follows a name said to Siri, which the Simulator has none to say to: the names the app left, what the app's
/// extension answers Siri with, and the app opened with that.
@MainActor
enum DemoSiri {
  static func heard(_ name: String) async {
    guard let session = CarParts.session(), let team = try? await DemoBackend().snapshot() else { return }
    // Said once the car shows the app, for the call to be in the picture.
    while !UIApplication.shared.connectedScenes.contains(where: {
      $0 is CPTemplateApplicationScene && $0.activationState == .foregroundActive
    }) { try? await Task.sleep(nanoseconds: 500_000_000) }
    CallNames(
      people: (team.agents + team.people).map { .init(id: $0.id, name: $0.name, org: "", target: $0.target(session)) }
    ).leave()
    guard let who = CallNames.left()?.called(name).who.first else { return NSLog("AGENTES Siri knows no %@", name) }
    let person = INPerson(
      personHandle: INPersonHandle(value: who.name, type: .unknown), nameComponents: nil, displayName: who.name,
      image: nil, contactIdentifier: nil, customIdentifier: who.id)
    let intent = INStartCallIntent(
      callRecordFilter: nil, callRecordToCallBack: nil, audioRoute: .unknown, destinationType: .normal,
      contacts: [person], callCapability: .audioCall)
    CallIntents().handle(intent: intent) { response in
      NSLog("AGENTES Siri is answered %d", response.code.rawValue)
      if let activity = response.userActivity { _ = DemoCalls.shared.desk.take(activity) }
    }
  }
}
