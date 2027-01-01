import Foundation

/// Where a call goes: its conversation, on the server and as the account it was made with.
typealias CallTarget = [String: String]

/// Who the calls in the phone's own list were with. The list gives back only the words it shows, so each of them stands
/// for one conversation: two by the same name are told apart.
struct CallTargets: Codable, Equatable {
  struct Kept: Codable, Equatable {
    let label: String
    let target: CallTarget
  }

  /// The newest last.
  private(set) var kept: [Kept] = []
  /// More than the phone's list shows.
  static let most = 200

  static func read(_ data: [String: Any]) -> CallTarget? {
    let said = data.filter { ["server", "user", "orgId", "channelId"].contains($0.key) }.compactMapValues { $0 as? String }
    return said["channelId"] == nil || said["orgId"] == nil ? nil : said
  }

  /// Whether both are one conversation, or whom it is with where one of them was placed before there was any.
  static func same(_ one: CallTarget, _ other: CallTarget) -> Bool {
    if let channel = one["channelId"], let another = other["channelId"] { return channel == another }
    return one["orgId"] == other["orgId"] && ["agentId", "userId"].contains { one[$0] != nil && one[$0] == other[$0] }
  }

  func target(of label: String) -> CallTarget? { kept.last { $0.label == label }?.target }

  mutating func forget(server: String, user: String) {
    kept.removeAll { $0.target["server"] == server && $0.target["user"] == user }
  }

  /// Somebody called before they had a conversation has one now.
  mutating func move(_ from: CallTarget, to: CallTarget) {
    kept = kept.map { $0.target == from ? Kept(label: $0.label, target: to) : $0 }
  }

  /// The words the list shows for a conversation called `name`.
  mutating func label(for target: CallTarget, name: String) -> String {
    var label = name
    var n = 1
    while let other = self.target(of: label), !Self.same(other, target) {
      n += 1
      label = "\(name) (\(n))"
    }
    kept.removeAll { $0.label == label }
    kept.append(Kept(label: label, target: target))
    if kept.count > Self.most { kept.removeFirst(kept.count - Self.most) }
    return label
  }
}
