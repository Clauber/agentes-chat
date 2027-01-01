import Intents

/// "Call Iris on agentes", said to Siri: with the phone in a pocket, through earphones, in a car (ADR 0356). Siri asks
/// this extension who that is, then opens the app with the answer, and the app calls (`PhoneCalls.take`): an extension
/// can't hold a call. It is also what makes a car list the app at all.
final class CallIntents: INExtension, INStartCallIntentHandling {
  func resolveContacts(
    for intent: INStartCallIntent, with completion: @escaping ([INStartCallContactResolutionResult]) -> Void
  ) {
    // Nobody to be found in: `confirm` says so.
    guard let names = CallNames.left() else { return completion([.notRequired()]) }
    guard let said = intent.contacts, let one = said.first else { return completion([.needsValue()]) }
    if said.count > 1 { return completion([.unsupported(forReason: .multipleContactsUnsupported)]) }
    // Picked among the ones this offered.
    if names.people.contains(where: { $0.id == one.customIdentifier }) { return completion([.success(with: one)]) }
    let (who, sure) = names.called(one.displayName.isEmpty ? one.spokenPhrase : one.displayName)
    let people = zip(who, CallNames.titles(who)).map { Self.person($0, $1) }
    switch people.count {
    case 0: completion([.unsupported(forReason: .noContactFound)])
    case 1: completion([sure ? .success(with: people[0]) : .confirmationRequired(with: people[0])])
    default: completion([.disambiguation(with: people)])
    }
  }

  private static func person(_ someone: CallNames.Someone, _ title: String) -> INPerson {
    INPerson(
      personHandle: INPersonHandle(value: title, type: .unknown), nameComponents: nil, displayName: title, image: nil,
      contactIdentifier: nil, customIdentifier: someone.id)
  }

  func confirm(intent: INStartCallIntent, completion: @escaping (INStartCallIntentResponse) -> Void) {
    let code: INStartCallIntentResponseCode = CallNames.left() == nil ? .failureAppConfigurationRequired : .ready
    completion(INStartCallIntentResponse(code: code, userActivity: nil))
  }

  func handle(intent: INStartCallIntent, completion: @escaping (INStartCallIntentResponse) -> Void) {
    let id = intent.contacts?.first?.customIdentifier
    guard let someone = CallNames.left()?.people.first(where: { $0.id == id }) else {
      return completion(INStartCallIntentResponse(code: .failureContactNotSupportedByApp, userActivity: nil))
    }
    let activity = NSUserActivity(activityType: "INStartCallIntent")
    activity.userInfo = ["target": someone.target, "name": someone.name]
    completion(INStartCallIntentResponse(code: .continueInApp, userActivity: activity))
  }
}
