import Foundation

/// Whom Siri can call in the app, by name (ADR 0356). The app leaves them in the folder it shares with its Siri extension
/// (apps/mobile/call-intents), which answers without the app running.
struct CallNames: Codable, Equatable {
  struct Someone: Codable, Equatable {
    /// The agent or the person.
    let id: String
    let name: String
    /// Their workspace's name.
    let org: String
    let target: CallTarget
  }

  /// Whoever they talked to last comes first.
  var people: [Someone] = []

  /// Who `said` is: whoever is called just that; else whoever has it in their name, as "João" for João Prado, or their
  /// name in it, as "Iris from support". More than one: Siri asks which. None: whoever it sounds like, one letter off,
  /// who isn't `sure`: Siri asks first.
  func called(_ said: String) -> (who: [Someone], sure: Bool) {
    let words = Self.words(said)
    if words.isEmpty { return ([], true) }
    let named = people.map { (who: $0, words: Self.words($0.name)) }.filter { !$0.words.isEmpty }
    let ways: [([String]) -> Bool] = [
      { $0.joined() == words.joined() },
      { name in words.allSatisfy(name.contains) },
      { name in name.allSatisfy(words.contains) },
    ]
    for way in ways {
      let found = named.filter { way($0.words) }.map(\.who)
      if !found.isEmpty { return (found, true) }
    }
    let near = named.filter { name in words.allSatisfy { word in name.words.contains { Self.sounds($0, word) } } }
    return (near.map(\.who), false)
  }

  /// How Siri says each of these, for the person to pick one: by name, with the workspace where another has the same.
  static func titles(_ who: [Someone]) -> [String] {
    who.map { one in
      let same = who.filter { words($0.name) == words(one.name) }.count > 1
      return same && !one.org.isEmpty ? "\(one.name) (\(one.org))" : one.name
    }
  }

  private static func words(_ text: String) -> [String] {
    text.folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil)
      .split { !$0.isLetter && !$0.isNumber }.map(String.init)
  }

  /// One letter more, less or another. Words of three letters or fewer are too close to each other for that.
  private static func sounds(_ a: String, _ b: String) -> Bool {
    let (short, long) = a.count < b.count ? (Array(a), Array(b)) : (Array(b), Array(a))
    guard long.count > 3, long.count - short.count < 2 else { return a == b }
    let same = zip(short, long).prefix { $0 == $1 }.count
    let rest = short.count == long.count ? same + 1 : same
    return short.dropFirst(rest).elementsEqual(long.dropFirst(same + 1))
  }
}

#if canImport(Darwin)
  extension CallNames {
    /// Nil in a build whose app shares no folder.
    private static let file: URL? = (Bundle.main.object(forInfoDictionaryKey: "AgentesAppGroup") as? String)
      .flatMap { FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: $0) }?
      .appendingPathComponent("call-names.json")

    /// The ones the app left. Nil: nobody is signed in, or there is nobody to call.
    static func left() -> CallNames? {
      let data = file.flatMap { try? Data(contentsOf: $0) }
      let names = data.flatMap { try? JSONDecoder().decode(CallNames.self, from: $0) }
      return names?.people.isEmpty == false ? names : nil
    }

    /// Read behind the lock screen too, once the phone was unlocked since it started.
    func leave() {
      guard let file = Self.file else { return }
      if people.isEmpty {
        try? FileManager.default.removeItem(at: file)
      } else {
        let data = try? JSONEncoder().encode(self)
        try? data?.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      }
    }
  }
#endif
