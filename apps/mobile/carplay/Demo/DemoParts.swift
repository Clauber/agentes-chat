import UIKit

/// The server's part: a team, people, and a call going on.
struct DemoBackend: CarBackend {
  private static let org = "00000000-0000-4000-8000-0000000000aa"

  private static func agent(_ name: String, _ line: String, _ color: String, _ eyes: String, _ accessory: String)
    -> CarRow
  {
    CarRow(
      id: name, kind: .agent, orgId: org, channelId: "dm-\(name)", whoId: name, name: name, line: line,
      look: CarLook(color: color, eyes: eyes, accessory: accessory), photo: nil)
  }

  private static func person(_ name: String, _ line: String, photo: String? = nil) -> CarRow {
    CarRow(
      id: name, kind: .person, orgId: org, channelId: "dm-\(name)", whoId: name, name: name, line: line, look: nil,
      photo: photo)
  }

  func snapshot() async throws -> CarSnapshot {
    switch Demo.scene {
    case "offline": throw CarTrouble.offline
    case "old": throw CarTrouble.server(404)
    case "empty": return CarSnapshot(available: true, live: [], agents: [], people: [])
    case "off": return CarSnapshot(available: false, live: [], agents: [], people: [])
    default: break
    }
    let say = Demo.say
    let standup = CarRow(
      id: "standup", kind: .call, orgId: Self.org, channelId: "c-standup", whoId: nil, name: "#standup",
      line: say("3 people in the call", "3 pessoas na chamada"), look: nil, photo: nil)
    // There from the start, or begun while the person was on a call of their own.
    let goesOn = Demo.scene == "live" || (Demo.scene == "begins" && DemoCalls.ended)
    return CarSnapshot(
      available: true, live: goesOn ? [standup] : [],
      agents: [
        Self.agent("Iris", say("Fixing the login", "Corrigindo o login"), "violet", "round", "headphones"),
        Self.agent("Otto", say("Operations", "Operações"), "amber", "wide", "hat"),
        Self.agent("Nina", say("Answering 3 customers", "Respondendo 3 clientes"), "rose", "happy", "bow"),
        Self.agent("Bento", say("Sales", "Vendas"), "green", "round", "beanie"),
        Self.agent("Zoe", say("Research", "Pesquisa"), "indigo", "happy", "flower"),
        Self.agent("Teo", say("Finance", "Financeiro"), "graphite", "sleepy", "none"),
      ],
      people: [
        Self.person("Rita Alves", say("Online", "Online"), photo: "rita"),
        Self.person("João Prado", say("In a meeting", "Em reunião")),
        Self.person("Marta Lima", say("Away", "Ausente")),
        Self.person("Caio", ""),
      ])
  }

  func photo(_ address: String) async -> Data? {
    let side = CGSize(width: 240, height: 240)
    return UIGraphicsImageRenderer(size: side).pngData { ctx in
      UIColor(red: 0.98, green: 0.72, blue: 0.5, alpha: 1).setFill()
      ctx.fill(CGRect(origin: .zero, size: side))
      UIColor(red: 0.42, green: 0.22, blue: 0.3, alpha: 1).setFill()
      UIBezierPath(ovalIn: CGRect(x: 72, y: 44, width: 96, height: 104)).fill()
      UIBezierPath(ovalIn: CGRect(x: 26, y: 150, width: 188, height: 180)).fill()
    }
  }
}
