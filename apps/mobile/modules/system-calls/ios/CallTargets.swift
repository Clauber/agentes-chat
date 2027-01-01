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

  func target(of label: String) -> CallTarget? { kept.last { $0.label == label }?.target }

  mutating func forget(server: String, user: String) {
    kept.removeAll { $0.target["server"] == server && $0.target["user"] == user }
  }

  /// The words the list shows for a conversation called `name`.
  mutating func label(for target: CallTarget, name: String) -> String {
    var label = name
    var n = 1
    while let other = self.target(of: label), other["channelId"] != target["channelId"] {
      n += 1
      label = "\(name) (\(n))"
    }
    kept.removeAll { $0.label == label }
    kept.append(Kept(label: label, target: target))
    if kept.count > Self.most { kept.removeFirst(kept.count - Self.most) }
    return label
  }
}
