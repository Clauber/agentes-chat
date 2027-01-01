import ExpoModulesCore
import Intents

/// This app's calls as calls of the iPhone itself (ADR 0355), for src/features/calls/system-call.ts: `CallDesk` says what
/// each of these does. `on` is false in a build without them, which has none of the rest.
public class SystemCallsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SystemCalls")

    #if SYSTEM_CALLS
      Constant("on") { SystemCalls.shared != nil }

      Events("onCall")

      OnStartObserving("onCall") {
        DispatchQueue.main.async { [weak self] in
          SystemCalls.shared?.desk.listen { self?.sendEvent("onCall", $0) }
        }
      }

      OnStopObserving("onCall") {
        DispatchQueue.main.async { SystemCalls.shared?.desk.stopListening() }
      }

      AsyncFunction("token") { () -> String? in
        SystemCalls.shared?.token
      }.runOnQueue(.main)

      AsyncFunction("ring") { (push: String, promise: Promise) in
        guard let desk = SystemCalls.shared?.desk, let ring = CallRingPush(json: push) else {
          return promise.resolve(false)
        }
        desk.ring(ring) { promise.resolve($0) }
      }.runOnQueue(.main)

      AsyncFunction("begin") {
        (callId: String, name: String, target: [String: String]?, placed: String?, promise: Promise) in
        guard let desk = SystemCalls.shared?.desk else { return promise.resolve(false) }
        desk.begin(callId: callId, name: name, target: target, placed: placed) { promise.resolve($0) }
      }.runOnQueue(.main)

      AsyncFunction("show") { (callId: String, name: String, since: Double?, mic: Bool?) in
        SystemCalls.shared?.desk.show(
          callId: callId, name: name, since: since.map { Date(timeIntervalSince1970: $0 / 1000) }, mic: mic)
      }.runOnQueue(.main)

      AsyncFunction("answer") { (ringId: String) in
        SystemCalls.shared?.desk.answer(ringId)
      }.runOnQueue(.main)

      AsyncFunction("hangUp") { (call: String) in
        SystemCalls.shared?.desk.hangUp(call)
      }.runOnQueue(.main)

      AsyncFunction("over") { (call: String, why: String, onlyRinging: Bool) in
        SystemCalls.shared?.desk.over(call, CallEnding(rawValue: why) ?? .ended, onlyRinging: onlyRinging)
      }.runOnQueue(.main)

      AsyncFunction("forget") { (server: String, user: String) in
        SystemCalls.shared?.desk.forget(server: server, user: user)
      }.runOnQueue(.main)

      // Whether the person lets Siri use the app; nil: they weren't asked yet.
      Function("siri") { () -> Bool? in
        let said = INPreferences.siriAuthorizationStatus()
        return said == .notDetermined ? nil : said == .authorized
      }

      AsyncFunction("askSiri") { (promise: Promise) in
        INPreferences.requestSiriAuthorization { promise.resolve($0 == .authorized) }
      }.runOnQueue(.main)

      // Whom Siri can call by name, whoever they talk to most first: it may learn to hear only the first ones.
      AsyncFunction("names") { (people: [CallName]) in
        let names = CallNames(people: people.map { .init(id: $0.id, name: $0.name, org: $0.org, target: $0.target) })
        names.leave()
        INVocabulary.shared().setVocabularyStrings(NSOrderedSet(array: names.people.map(\.name)), of: .contactName)
      }
    #else
      Constant("on") { false }
    #endif
  }
}

#if SYSTEM_CALLS
  struct CallName: Record {
    @Field var id = ""
    @Field var name = ""
    @Field var org = ""
    @Field var target: [String: String] = [:]
  }
#endif

/// Made as the app launches: the system closes an app that a call was pushed to and that doesn't take it at once.
public class SystemCallsAppDelegate: ExpoAppDelegateSubscriber {
  #if SYSTEM_CALLS
    public func application(
      _ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
      _ = SystemCalls.shared
      return true
    }

    public func application(
      _ application: UIApplication, continue userActivity: NSUserActivity,
      restorationHandler: @escaping ([any UIUserActivityRestoring]?) -> Void
    ) -> Bool {
      PhoneCalls.take(userActivity)
    }
  #endif
}
