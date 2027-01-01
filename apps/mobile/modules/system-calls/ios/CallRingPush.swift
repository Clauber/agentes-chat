import Foundation

/// A call that rings, as the server pushes it (`apnsRequest` in packages/adapters/src/push-apns.ts), or as the open app
/// heard of it, in the same words.
struct CallRingPush {
  let id: UUID
  let callId: String
  let name: String
  let endsAt: Date?
  /// All of it, as JSON.
  let push: String
  /// Where to call back; nil where the ring doesn't say its conversation, as a guest's doesn't.
  let target: CallTarget?

  init?(_ payload: [AnyHashable: Any]) {
    let all = [String: Any](uniqueKeysWithValues: payload.compactMap { key, value in (key as? String).map { ($0, value) } })
    guard
      let data = all["body"] as? [String: Any],
      let id = (data["notificationId"] as? String).flatMap(UUID.init(uuidString:)),
      let callId = data["callId"] as? String, !callId.isEmpty,
      JSONSerialization.isValidJSONObject(all),
      let json = try? JSONSerialization.data(withJSONObject: all, options: [.sortedKeys]),
      let push = String(data: json, encoding: .utf8)
    else { return nil }
    self.id = id
    self.callId = callId
    self.push = push
    let from = all["from"] as? [String: Any]
    let alert = (all["aps"] as? [String: Any])?["alert"] as? [String: Any]
    // The workspace too, where the phone hears more than one.
    let words = [from?["name"] ?? alert?["title"], alert?["subtitle"]].compactMap { $0 as? String }
    name = words.filter { !$0.isEmpty }.joined(separator: " · ")
    endsAt = (data["endsAt"] as? String).flatMap(Self.date)
    target = CallTargets.read(data)
  }

  init?(json: String) {
    guard let read = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any] else { return nil }
    self.init(read)
  }

  /// How long it still rings. Apple delivers none past its end, so a time the phone reads as past, or as too far, is
  /// the phone's own clock being off: then it is the longest a ring lasts.
  func left(from now: Date) -> TimeInterval {
    let left = endsAt?.timeIntervalSince(now) ?? 0
    return left > 0 && left < CallDesk.ringSeconds ? left : CallDesk.ringSeconds
  }

  /// As JavaScript writes a time.
  private static func date(_ text: String) -> Date? {
    let format = ISO8601DateFormatter()
    format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return format.date(from: text) ?? ISO8601DateFormatter().date(from: text)
  }
}
