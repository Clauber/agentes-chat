import AVFoundation
import Foundation
import Intents

#if canImport(SystemCalls)
  // As Expo's own list of modules, in the same target, imports it: the compiler takes no two ways.
  internal import SystemCalls
#endif

/// Whom a call is with, as the phone's app takes it (src/features/calls/system-call.ts `CallTarget`).
typealias CarTarget = [String: String]

extension CarRow {
  func target(_ session: CarSession) -> CarTarget {
    var target = ["server": session.server, "user": session.user, "orgId": orgId]
    target["channelId"] = channelId
    if channelId == nil { target[kind == .agent ? "agentId" : "userId"] = whoId }
    return target
  }

  /// Whether a call to `target` is this row's.
  func isWith(_ target: CarTarget) -> Bool {
    if let channelId, target["channelId"] == channelId { return true }
    return whoId != nil && whoId == target[kind == .agent ? "agentId" : "userId"] && orgId == target["orgId"]
  }
}

/// Where the car's side gets its parts: the phone's own calls (modules/system-calls), and the server. The pictures
/// (Demo/) put made-up ones here.
@MainActor
enum CarParts {
  static var session: () -> CarSession? = { CarSession.current }
  static var backend: (CarSession) -> CarBackend = { CarServer(session: $0) }
  /// Behind a locked phone nobody can be asked for it.
  static var microphone: () -> Bool = { AVAudioSession.sharedInstance().recordPermission == .granted }
  static var siri: () -> Bool = { INPreferences.siriAuthorizationStatus() == .authorized }

  #if canImport(SystemCalls)
    static var calls: () -> Bool = { PhoneCalls.on }
    static var call: (CarTarget, String) -> Void = { PhoneCalls.place($0, name: $1) }
    static var current: () -> CarTarget? = { PhoneCalls.current }
    static var busy: () -> Bool = { PhoneCalls.busy }
    static func take(_ activity: NSUserActivity) { PhoneCalls.take(activity) }
  #else
    static var calls: () -> Bool = { false }
    static var call: (CarTarget, String) -> Void = { _, _ in }
    static var current: () -> CarTarget? = { nil }
    static var busy: () -> Bool = { false }
    static func take(_ activity: NSUserActivity) {}
  #endif

  /// Said by the phone's app: another session (modules/car-link), or a call that began or ended (modules/system-calls).
  static let sessionChanged = Notification.Name("chat.agentes.car.session")
  static let callChanged = Notification.Name("chat.agentes.calls")
}
