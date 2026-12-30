import SwiftUI
import UIKit
import WidgetKit

// What the widget shows with no dashboard widget on it: the person's agents, worded and drawn by their server for the
// day ahead (ADR 0307, addendum of 2026-12-30). The system wakes this extension with the app closed, so it reads by
// itself, with a key that opens this one answer and ends with the app's sign-in.

/// A file the app and its extensions share.
func sharedFile(_ name: String) -> URL? {
  guard let group = Bundle.main.object(forInfoDictionaryKey: "ExpoWidgetsAppGroupIdentifier") as? String else { return nil }
  return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)?.appendingPathComponent(name)
}

/// Where the team is read and with what: the app leaves it in the app group (HomeWidgetsModule's `team`).
private struct Way: Decodable {
  let url, key, language: String

  static func read() -> Way? {
    guard let file = sharedFile("HomeTeam.json"), let data = try? Data(contentsOf: file) else { return nil }
    return try? JSONDecoder().decode(Way.self, from: data)
  }

  /// `kept`: what the phone has already, which the answer leaves out.
  func request(_ size: CGSize, kept: Team?) -> URLRequest? {
    guard var address = URLComponents(string: "\(url)/api/app/home-widget/team") else { return nil }
    let have = [kept?.scenes.keys.map { $0 }, kept?.faces.keys.map { $0 }].compactMap { $0 }.joined()
    address.queryItems = [
      URLQueryItem(name: "w", value: "\(Int(size.width.rounded()))"),
      URLQueryItem(name: "h", value: "\(Int(size.height.rounded()))"),
      URLQueryItem(name: "tz", value: TimeZone.current.identifier),
      URLQueryItem(name: "have", value: have.prefix(90).joined(separator: ",")),
      URLQueryItem(name: "night", value: "1"),
    ]
    guard let whole = address.url else { return nil }
    var request = URLRequest(url: whole, timeoutInterval: 10)
    request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
    request.setValue(language, forHTTPHeaderField: "Accept-Language")
    return request
  }
}

/// The server's answer (`HomeTeam`, packages/engine/src/home-team).
struct Team: Codable {
  struct Moment: Codable {
    /// From when it shows (ms since the epoch), until the next one.
    let from: Double
    let title, line, url, scene: String
    /// The same by night, when `scene` is of another light.
    let night: String?
    let lines: Int

    var pictures: [String] { [scene, night].compactMap { $0 } }
  }

  struct Scene: Codable {
    struct Face: Codable {
      let face: String
      let x, y, width, height: CGFloat
    }

    /// The picture, one pixel per drawn pixel, and how large it is, in points.
    let cells: Data
    let width, height: CGFloat
    let ink: String
    /// How wide the words may be.
    let room: CGFloat
    /// Who looks over its lower edge: a picture of `faces`, and where it goes. The last ones go over the others.
    let faces: [Face]
  }

  let at, next: Double
  let moments: [Moment]
  var scenes: [String: Scene]
  var faces: [String: Data]
  /// The key it was read with, in the phone's copy alone: nobody else is shown it.
  var key: String?

  /// One moment, with all it takes to draw it.
  struct Shown {
    let title, line: String
    var lines = 2
    var url = URL(string: "agenteschat://agents")
    let scene: Scene
    var night: Scene?
    var faces: [String: Data] = [:]
  }

  /// Until there is an answer: before the app was first opened, signed out, on a server from before this one, and in
  /// the gallery.
  static func still(_ family: WidgetFamily) -> Shown {
    let small = family == .systemSmall
    return Shown(
      title: String(localized: "Your team"),
      line: String(localized: "Open the app to see your agents"),
      scene: Scene(
        cells: small ? HomeTeamStill.small : HomeTeamStill.medium, width: small ? 170 : 364, height: 170,
        ink: "#ffffff", room: small ? 140 : 288, faces: []))
  }

  /// What the phone has already, for a glance (the gallery, a page turning).
  static func kept(_ context: TimelineProviderContext) -> Shown {
    let team = Way.read().flatMap { kept(file(context.displaySize), $0) }
    return team?.from(Date()).first?.shown ?? still(context.family)
  }

  /// What to show from now on, and when to ask again. With no answer it is the last one, whose words age by themselves.
  static func ahead(_ context: TimelineProviderContext) async -> (moments: [(at: Date, shown: Shown)], again: Date) {
    let team = await read(context.displaySize)
    let now = Date()
    let moments = team?.from(now) ?? []
    guard let team, !moments.isEmpty else { return ([(now, still(context.family))], now + 1_800) }
    return (moments, max(Date(timeIntervalSince1970: team.at / 1_000) + team.next, now + 900))
  }

  /// The moment that is on, then each one to come.
  private func from(_ now: Date) -> [(at: Date, shown: Shown)] {
    let starts = moments.map { Date(timeIntervalSince1970: $0.from / 1_000) }
    let on = starts.lastIndex { $0 <= now } ?? 0
    return moments.indices.dropFirst(on).compactMap { i in
      let moment = moments[i]
      guard let scene = scenes[moment.scene] else { return nil }
      // Its links are the app's own.
      let url = URL(string: moment.url).flatMap { $0.scheme == "agenteschat" ? $0 : nil }
      let shown = Shown(
        title: moment.title, line: moment.line, lines: moment.lines, url: url, scene: scene,
        night: moment.night.flatMap { scenes[$0] }, faces: faces)
      return (at: i == on ? now : starts[i], shown: shown)
    }
  }

  private static let session = URLSession(configuration: .ephemeral)

  /// Each size has an answer of its own.
  private static func file(_ size: CGSize) -> URL? {
    sharedFile("HomeTeam-\(Int(size.width.rounded()))x\(Int(size.height.rounded())).json")
  }

  private static func kept(_ file: URL?, _ way: Way) -> Team? {
    guard let file, let data = try? Data(contentsOf: file),
      let team = try? JSONDecoder().decode(Team.self, from: data), team.key == way.key
    else { return nil }
    return team
  }

  private static func read(_ size: CGSize) async -> Team? {
    guard let way = Way.read() else { return nil }
    let place = file(size)
    let last = kept(place, way)
    guard let request = way.request(size, kept: last), let (data, answer) = try? await session.data(for: request),
      let status = (answer as? HTTPURLResponse)?.statusCode
    else { return last }
    if status == 401 {
      // The sign-in ended somewhere else: the app finds out as it opens.
      if let place { try? FileManager.default.removeItem(at: place) }
      return nil
    }
    guard status == 200, var team = try? JSONDecoder().decode(Team.self, from: data) else { return last }
    // Signed out, or someone else signed in, while it was on its way.
    guard Way.read()?.key == way.key else { return nil }
    team.key = way.key
    for name in team.moments.flatMap(\.pictures) where team.scenes[name] == nil {
      team.scenes[name] = last?.scenes[name]
    }
    for name in team.scenes.values.flatMap(\.faces).map(\.face) where team.faces[name] == nil {
      team.faces[name] = last?.faces[name]
    }
    if var place, let json = try? JSONEncoder().encode(team) {
      try? json.write(to: place, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try? place.setResourceValues(values)
    }
    return team
  }
}

/// The title and the line under it, in the picture's sky.
struct TeamWords: View {
  let shown: Team.Shown
  @Environment(\.widgetRenderingMode) private var mode

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Measured(words: shown.title, style: .headline, size: 17, least: 0.8)
      Measured(words: shown.line, style: .footnote, size: 13, lines: shown.lines).opacity(0.82)
    }
    // The picture leaves this much room, whatever the size the person reads at.
    .dynamicTypeSize(...DynamicTypeSize.xLarge)
    .foregroundStyle(mode == .fullColor ? hexColor(shown.scene.ink) : .white)
    .frame(maxWidth: shown.scene.room, alignment: .leading)
    .padding(.leading, 16).padding(.top, 15)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .accessibilityElement(children: .combine)
    .privacySensitive()
    .widgetURL(shown.url)
  }
}

/// Words the server measured at `size` points. Larger ones, where the person reads larger, go back to that before they
/// are cut, or to `least` of it.
private struct Measured: View {
  let words: String
  let style: Font.TextStyle
  let size, least: CGFloat
  let lines: Int
  @ScaledMetric private var read: CGFloat

  init(words: String, style: Font.TextStyle, size: CGFloat, least: CGFloat = 1, lines: Int = 1) {
    (self.words, self.style, self.size, self.least, self.lines) = (words, style, size, least, lines)
    _read = ScaledMetric(wrappedValue: size, relativeTo: style)
  }

  var body: some View {
    Text(verbatim: words).font(.system(style)).lineLimit(lines).minimumScaleFactor(min(1, least * size / read))
  }
}

struct TeamPicture: View {
  let shown: Team.Shown
  @Environment(\.widgetRenderingMode) private var mode

  var body: some View {
    let scene = mode == .fullColor ? shown.scene : shown.night ?? shown.scene
    GeometryReader { box in
      ZStack(alignment: .topLeading) {
        pixels(scene.cells, scene.width, scene.height)
        ForEach(scene.faces.indices, id: \.self) { i in
          let face = scene.faces[i]
          pixels(shown.faces[face.face], face.width, face.height).offset(x: face.x, y: face.y)
        }
      }
      .scaleEffect(fit(scene, box.size), anchor: .topLeading)
    }
    .clipped()
    .accessibilityHidden(true)
  }

  /// Drawn for this size it stays as it is, or its pixels would come out uneven; else it covers what there is.
  private func fit(_ scene: Team.Scene, _ size: CGSize) -> CGFloat {
    let cover = max(size.width / scene.width, size.height / scene.height)
    return abs(cover - 1) < 0.02 ? 1 : cover
  }

  @ViewBuilder private func pixels(_ png: Data?, _ width: CGFloat, _ height: CGFloat) -> some View {
    if let png, let image = UIImage(data: png) { WholePixels(image: image).frame(width: width, height: height) }
  }
}

/// A picture enlarged with its pixels whole. A clear or tinted Home Screen draws it in one colour, as solid as it is
/// light: left to itself it would be one flat shape.
struct WholePixels: View {
  let image: UIImage

  var body: some View {
    let whole = Image(uiImage: image).resizable().interpolation(.none)
    if #available(iOS 18.0, *) { whole.widgetAccentedRenderingMode(.desaturated) } else { whole }
  }
}

/// The words over the picture, which stays where the system takes a widget's ground away: StandBy, and a clear or
/// tinted Home Screen, which puts its glass there and still says the ground shows.
@available(iOS 17.0, *)
struct TeamView: View {
  let shown: Team.Shown
  @Environment(\.showsWidgetContainerBackground) private var grounded
  @Environment(\.widgetRenderingMode) private var mode

  var body: some View {
    TeamWords(shown: shown)
      .background { if !grounded || mode != .fullColor { TeamPicture(shown: shown) } }
      .containerBackground(for: .widget) { TeamPicture(shown: shown) }
  }
}
