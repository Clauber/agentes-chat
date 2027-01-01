import CarPlay
import UIKit

/// The car's two lists: the agents, under the calls going on, and the people. A tap calls.
@MainActor
final class CarHome {
  let template: CPTabBarTemplate

  private let agents: CPListTemplate
  private let people: CPListTemplate
  private let words: CarWords
  private let face: CarFace
  private let photo: (String) async -> Data?
  private let call: (CarRow) -> Void
  private var shown: CarSnapshot?
  /// The rows on the screen, kept while they are about the same thing: a list that is made again jumps under a finger.
  private var rows: [String: (row: CarRow, item: CPListItem)] = [:]
  private var photos: [String: UIImage] = [:]
  /// Whom this phone is calling, or on a call with.
  private var on: CarTarget?

  init(
    words: CarWords, scale: CGFloat, photo: @escaping (String) async -> Data?, call: @escaping (CarRow) -> Void
  ) {
    self.words = words
    self.photo = photo
    self.call = call
    let room = CPListItem.maximumImageSize
    face = CarFace(side: min(room.width, room.height), scale: scale)
    agents = Self.list(words("Agents"), "bubble.left.and.bubble.right.fill")
    people = Self.list(words("People"), "person.2.fill")
    template = CPTabBarTemplate(templates: [agents, people])
    // Said out loud, anybody is called with no list to look through, the ones it had no room for too.
    if CarParts.siri() {
      agents.assistantCellConfiguration = CPAssistantCellConfiguration(
        position: .top, visibility: .always, assistantAction: .startCall)
    }
  }

  private static func list(_ title: String, _ sign: String) -> CPListTemplate {
    let list = CPListTemplate(title: title, sections: [])
    list.tabTitle = title
    list.tabImage = UIImage(systemName: sign)
    wait(list, true)
    return list
  }

  /// An empty list turns while it is read, where the phone's iOS knows how.
  private static func wait(_ list: CPListTemplate, _ on: Bool) {
    if #available(iOS 18.4, *) { list.showsSpinnerWhileEmpty = on }
  }

  func show(_ snapshot: CarSnapshot) {
    if snapshot == shown { return }
    shown = snapshot
    let was = rows
    rows = [:]
    // Some cars take only twelve rows, whatever the list.
    let room = CPListTemplate.maximumItemCount
    let live = Array(snapshot.live.prefix(room))
    let team = Array(snapshot.agents.prefix(room - live.count))
    var sections: [CPListSection] = []
    if !live.isEmpty { sections.append(section(live, was, words("Calls in progress"))) }
    if !team.isEmpty { sections.append(section(team, was, live.isEmpty ? nil : words("Agents"))) }
    let off = snapshot.available ? nil : words("Calls aren't turned on")
    set(agents, sections, off ?? words("No agents yet"))
    let others = Array(snapshot.people.prefix(room))
    set(people, others.isEmpty ? [] : [section(others, was, nil)], off ?? words("Nobody else here yet"))
  }

  /// Nothing to list, and why. Lists already there stay: whoever is on them can still be called once back in range.
  func show(_ trouble: CarTrouble) {
    guard shown == nil || trouble == .signedOut else { return }
    shown = nil
    rows = [:]
    let why: String
    switch trouble {
    case .signedOut: why = "Not signed in"
    // One from before CarPlay: it answers, and knows of no car.
    case .server(404): why = "The server needs an update"
    case .offline, .server: why = "No connection"
    }
    for list in [agents, people] { set(list, [], words(why)) }
  }

  /// The phone calls them, is on a call with them, or with nobody.
  func show(on target: CarTarget?) {
    if target == on { return }
    on = target
    for (row, item) in rows.values { item.setDetailText(line(of: row)) }
  }

  private func set(_ list: CPListTemplate, _ sections: [CPListSection], _ empty: String) {
    Self.wait(list, false)
    list.emptyViewTitleVariants = [empty]
    list.emptyViewSubtitleVariants = []
    // The same rows in the same places: each took its new words as it was made.
    if !sections.isEmpty, list.sections.map(\.names) == sections.map(\.names) { return }
    list.updateSections(sections)
  }

  private func section(_ rows: [CarRow], _ was: [String: (row: CarRow, item: CPListItem)], _ title: String?)
    -> CPListSection
  {
    CPListSection(items: rows.map { item(for: $0, was[$0.id]) }, header: title, sectionIndexTitle: nil)
  }

  private func item(for row: CarRow, _ was: (row: CarRow, item: CPListItem)?) -> CPListItem {
    let item = was?.item ?? CPListItem(text: row.name, detailText: line(of: row), image: picture(of: row))
    if let was {
      if was.row.name != row.name { item.setText(row.name) }
      if was.row.line != row.line { item.setDetailText(line(of: row)) }
      if was.row.look != row.look || was.row.photo != row.photo { item.setImage(picture(of: row)) }
    }
    item.userInfo = row.id
    item.handler = { [call] _, done in
      call(row)
      done()
    }
    rows[row.id] = (row, item)
    return item
  }

  private func line(of row: CarRow) -> String {
    on.map(row.isWith) == true ? words("In a call") : row.line
  }

  private func picture(of row: CarRow) -> UIImage {
    switch row.kind {
    case .call: return face.call()
    case .agent: return face.agent(row.look ?? CarLook(color: "sky", eyes: "round", accessory: "none"))
    case .person:
      if let address = row.photo, photos[address] == nil { read(address) }
      return face.person(row.photo.flatMap { photos[$0] }, name: row.name)
    }
  }

  private func read(_ address: String) {
    Task { [weak self, photo] in
      guard let data = await photo(address), let picture = UIImage(data: data), let self else { return }
      photos[address] = picture
      for (row, item) in rows.values where row.photo == address { item.setImage(face.person(picture, name: row.name)) }
    }
  }
}

extension CPListSection {
  fileprivate var names: [String] { [header ?? ""] + items.map { ($0 as? CPListItem)?.userInfo as? String ?? "" } }
}
