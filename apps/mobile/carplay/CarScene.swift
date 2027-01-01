import CarPlay
import UIKit

/// CarPlay (ADR 0356): who can be called, on the car's screen. A tap calls, and from then on the call is the phone's own
/// (modules/system-calls): the system shows it in the car, with mute and hang up, as it does one that comes in. The
/// system makes this when the car connects, with the phone locked in a pocket as often as not, and with the app not
/// running: nothing here waits for the app's JavaScript. The session comes from the keychain, where the app leaves it
/// (modules/car-link).
@MainActor
final class CarSceneDelegate: UIResponder, CPTemplateApplicationSceneDelegate {
  /// How often the lists are read again while somebody may be looking at them.
  private static let every = 15.0

  private var controller: CPInterfaceController?
  private var home: CarHome?
  private var session: CarSession?
  private var backend: CarBackend?
  private var words = CarWords(locale: "en")
  private var reading: Task<Void, Never>?
  private var listening: [NSObjectProtocol] = []
  /// The car answered what it was given to show.
  private var taken = false

  // MARK: The car comes and goes

  func templateApplicationScene(_ scene: CPTemplateApplicationScene, didConnect controller: CPInterfaceController) {
    self.controller = controller
    listening = [
      hear(CarParts.sessionChanged) { [weak self] in
        if let self, CarParts.session() != session { start() }
      },
      hear(CarParts.callChanged) { [weak self] in
        guard let self else { return }
        home?.show(on: CarParts.current())
        // A channel's that ended with it isn't to be pressed: that would begin another. The server hears of it first.
        if CarParts.current() == nil, reading != nil { read(after: 2) }
      },
    ]
    taken = false
    start()
    // The system stops an app in the background whenever it likes: not before this is known.
    let awake = UIApplication.shared.beginBackgroundTask(withName: "Car")
    DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
      self?.leaveIfRefused(scene)
      UIApplication.shared.endBackgroundTask(awake)
    }
  }

  /// CarPlay opens an app that was closed in front of the driver again by itself, before it can take anything from it,
  /// and shows it empty from then on: going back and opening it again doesn't help, and nothing tells the app. Only one
  /// that starts anew is taken. So it leaves, and the next press on its icon starts it: only behind the car's own icons,
  /// and with no window on the phone nor a call, which is to say with nothing of it running but this.
  private func leaveIfRefused(_ scene: UIScene) {
    let seen = scene.activationState == .foregroundActive || scene.activationState == .foregroundInactive
    let phone = UIApplication.shared.connectedScenes.contains { $0.session.role == .windowApplication }
    if controller != nil, !taken, !seen, !phone, !CarParts.busy() { _exit(0) }
  }

  private func hear(_ name: Notification.Name, _ then: @escaping @MainActor () -> Void) -> NSObjectProtocol {
    NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { _ in
      MainActor.assumeIsolated { then() }
    }
  }

  func templateApplicationScene(
    _ scene: CPTemplateApplicationScene, didDisconnectInterfaceController controller: CPInterfaceController
  ) {
    stopReading()
    listening.forEach(NotificationCenter.default.removeObserver)
    listening = []
    self.controller = nil
    home = nil
  }

  /// A call asked of Siri comes to whichever of the app's scenes is there, with the phone locked in a pocket only this.
  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
    options.userActivities.forEach(CarParts.take)
  }

  func scene(_ scene: UIScene, continue activity: NSUserActivity) { CarParts.take(activity) }

  func sceneDidBecomeActive(_ scene: UIScene) {
    if reading == nil { read() }
  }

  func sceneDidEnterBackground(_ scene: UIScene) {
    stopReading()
    leaveIfRefused(scene)
  }

  // MARK: The lists

  private func start() {
    guard let controller else { return }
    session = CarParts.session()
    backend = session.map(CarParts.backend)
    words = CarWords(locale: session?.locale ?? Bundle.main.preferredLocalizations.first ?? "en")
    let home = CarHome(
      words: words, scale: controller.carTraitCollection.displayScale,
      photo: { [backend] in await backend?.photo($0) }, call: { [weak self] in self?.call($0) })
    home.show(on: CarParts.current())
    self.home = home
    controller.setRootTemplate(home.template, animated: false) { [weak self] _, _ in self?.taken = true }
    read()
  }

  private func read(after seconds: Double = 0) {
    stopReading()
    reading = Task { [weak self] in
      try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
      while !Task.isCancelled {
        await self?.readOnce()
        try? await Task.sleep(nanoseconds: UInt64(Self.every * 1_000_000_000))
      }
    }
  }

  private func stopReading() {
    reading?.cancel()
    reading = nil
  }

  private func readOnce() async {
    // Left by an app that was opened since: the phone may have been waiting to be unlocked for the first time.
    if session == nil, CarParts.session() != nil { return start() }
    guard let backend, let home else {
      home?.show(.signedOut)
      return
    }
    do {
      var snapshot = try await backend.snapshot()
      if !CarParts.calls() { snapshot.available = false }
      if !Task.isCancelled { home.show(snapshot) }
    } catch {
      if !Task.isCancelled { home.show(error as? CarTrouble ?? .offline) }
    }
  }

  // MARK: A call

  private func call(_ row: CarRow) {
    guard let session else { return }
    if !CarParts.calls() { return say("Calls aren't turned on") }
    if !CarParts.microphone() { return say("agentes isn't allowed to use the microphone") }
    CarParts.call(row.target(session), row.name)
  }

  /// A state of things, never something to do on the phone: they are driving.
  private func say(_ what: String) {
    let alert = CPAlertTemplate(
      titleVariants: [words(what)],
      actions: [
        CPAlertAction(title: words("OK"), style: .default) { [weak controller] _ in
          controller?.dismissTemplate(animated: true) { _, _ in }
        }
      ])
    controller?.presentTemplate(alert, animated: true) { _, _ in }
  }
}
