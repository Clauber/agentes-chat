import Foundation

// This app's calls on an iPhone, with no iPhone: Tests/run.sh, on any system with Swift. CI runs it with the phone's.

var failed = 0

func test(_ name: String, _ body: () -> Void) {
  let before = failed
  body()
  print(failed == before ? "ok    \(name)" : "FAIL  \(name)")
}

func expect<T: Equatable>(_ got: T, _ want: T, line: Int = #line) {
  if got == want { return }
  failed += 1
  print("  line \(line): got  \(got)\n           want \(want)")
}

/// The phone's system, which does what it is asked at once, as CallKit does a moment later.
final class Phone: CallSystem {
  var now = Date(timeIntervalSince1970: 1_800_000_000)
  /// What it was asked for, but for what only keeps the app awake.
  var log: [String] = []
  /// A Focus is on: nothing rings.
  var quiet = false
  /// It takes no call of ours now.
  var refuses = false
  /// Nor yet, until then.
  var opens = Date.distantPast
  weak var desk: CallDesk?
  /// What the system knows of, over or not.
  var known: Set<UUID> = []
  /// It does what it is asked only once this is called.
  var slow: (() -> Void)?
  var isSlow = false
  private var timers: [(at: Date, work: () -> Void)] = []

  func after(_ seconds: TimeInterval, _ work: @escaping () -> Void) {
    timers.append((now.addingTimeInterval(seconds), work))
  }

  func pass(_ seconds: TimeInterval) {
    now = now.addingTimeInterval(seconds)
    let due = timers.filter { $0.at <= now }
    timers.removeAll { $0.at <= now }
    due.forEach { $0.work() }
  }

  func ring(_ id: UUID, _ line: CallLine, then: @escaping (Bool) -> Void) {
    let answer = { [self] in
      if known.contains(id) {
        log.append("told again")
        return then(false)
      }
      if quiet { return then(false) }
      known.insert(id)
      log.append("rings \(line.name)")
      then(true)
    }
    if isSlow { slow = answer } else { answer() }
  }

  func begin(_ id: UUID, _ line: CallLine, then: @escaping (CallTaken) -> Void) {
    if refuses { return then(.refused) }
    if now < opens { return then(.early) }
    let take = { [self] in
      known.insert(id)
      log.append("calls \(line.name)")
      then(.taken)
    }
    if isSlow { slow = take } else { take() }
  }

  func answer(_ id: UUID, then: @escaping (Bool) -> Void) {
    if refuses { return then(false) }
    log.append("answers")
    desk?.answered(id)
    then(true)
  }

  func hangUp(_ id: UUID, then: @escaping (Bool) -> Void) {
    if refuses { return then(false) }
    log.append("hangs up")
    desk?.hungUp(id)
    then(true)
  }

  func mute(_ id: UUID, _ on: Bool) {
    if !known.contains(id) { return }
    log.append(on ? "mutes" : "unmutes")
    desk?.muted(id, on)
  }

  func resume(_ id: UUID) {
    log.append("resumes")
    desk?.held(id, false)
  }

  func rename(_ id: UUID, _ line: CallLine) { log.append("is \(line.name) as \(line.handle)") }
  func connected(_ id: UUID, at: Date) { log.append("picked up") }
  func over(_ id: UUID, _ why: CallEnding) { log.append("over: \(why.rawValue)") }
  func stayAwake(_ seconds: TimeInterval) {}
}

let ringId = "0b7f6a52-9f0a-4d1c-8a54-6a3c1a7d2e11"
let ring = UUID(uuidString: ringId)!

func push(
  id: String = ringId, call: String = "c1", name: String = "Nora", channel: String? = "ch1", ends: TimeInterval? = 45,
  workspace: String? = nil, at now: Date = Date(timeIntervalSince1970: 1_800_000_000)
) -> [AnyHashable: Any] {
  let time = ISO8601DateFormatter()
  time.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
  var data: [String: Any] = ["kind": "call_incoming", "notificationId": id, "callId": call, "orgId": "o1"]
  data["channelId"] = channel
  data["endsAt"] = ends.map { time.string(from: now.addingTimeInterval($0)) }
  var alert: [String: Any] = ["title": name, "body": "Calling you"]
  alert["subtitle"] = workspace
  return ["aps": ["alert": alert], "body": data, "from": ["id": "p1", "kind": "person", "name": name]]
}

/// A phone, its desk, and what the app's code was told; `open`: that code runs.
final class Setup {
  let phone = Phone()
  let desk: CallDesk
  var told: [String] = []
  var woken = 0
  /// What the phone keeps of whom it called, for its next start.
  var kept = CallTargets()

  init(open: Bool = true) {
    var wake: () -> Void = {}
    var keep: (CallTargets) -> Void = { _ in }
    desk = CallDesk(system: phone, keep: { keep($0) }) { wake() }
    phone.desk = desk
    wake = { [weak self] in self?.woken += 1 }
    keep = { [weak self] in self?.kept = $0 }
    if open { listen() }
  }

  func listen() {
    desk.listen { [weak self] said in
      let on = (said["on"] as? Bool).map { $0 ? " on" : " off" } ?? ""
      let whose = (said["callId"] as? String).map { " \($0)" } ?? ""
      self?.told.append("\(said["what"] ?? "")\(whose)\(on)")
    }
  }

  func pushed(_ payload: [AnyHashable: Any]) -> Bool {
    var done = false
    desk.pushed(payload) { done = true }
    return done
  }
}

// MARK: A ring

test("a push rings the phone and starts the app's code, which hears of all that happened before it ran") {
  let s = Setup(open: false)
  expect(s.pushed(push()), true)
  s.desk.answered(ring)
  s.desk.audio(true)
  expect(s.phone.log, ["rings Nora"])
  expect(s.told, [])
  expect(s.woken > 0, true)
  s.listen()
  expect(s.told, ["ring c1", "answer c1", "audio on"])
}

test("what the app's code answers or declines with is the ring as it was pushed") {
  let s = Setup(open: false)
  _ = s.pushed(push())
  var answer: [String: Any] = [:]
  s.desk.answered(ring)
  s.desk.listen { answer = $0 }
  let data = CallRingPush(json: answer["push"] as? String ?? "")
  expect(data?.callId, "c1")
  expect(data?.target, ["orgId": "o1", "channelId": "ch1"])
}

test("the workspace is said with the name where the push says it") {
  let s = Setup()
  _ = s.pushed(push(workspace: "Acme"))
  expect(s.phone.log, ["rings Nora · Acme"])
}

test("every push rings, also one that can't be read: it stops at once") {
  let s = Setup()
  expect(s.pushed(["aps": [String: Any]()]), true)
  expect(s.phone.log, ["rings ", "over: failed"])
  expect(s.told, [])
}

test("the open app told of it first: the push is the same ring") {
  let s = Setup()
  var rings = false
  s.desk.ring(CallRingPush(push())!) { rings = $0 }
  expect(rings, true)
  expect(s.pushed(push()), true)
  expect(s.phone.log, ["rings Nora", "told again"])
  expect(s.told, ["ring c1"])
  s.desk.answered(ring)
  s.desk.ring(CallRingPush(push())!) { rings = $0 }
  expect(rings, false)
}

test("a push that comes once its ring is over here ends the same way, and never as a missed call") {
  let s = Setup()
  s.desk.ring(CallRingPush(push())!) { _ in }
  s.desk.over(ringId, .answered)
  s.phone.known = []
  _ = s.pushed(push())
  expect(s.phone.log, ["rings Nora", "over: answered", "rings Nora", "over: answered"])
  expect(s.told, ["ring c1"])
}

test("a push of the call this phone joined meanwhile doesn't ring over it") {
  let s = Setup()
  s.desk.begin(callId: "c1", name: "Nora", target: nil) { _ in }
  _ = s.pushed(push())
  expect(s.phone.log, ["calls Nora", "rings Nora", "over: answered"])
  expect(s.told, [])
}

test("the ring stops at its end by itself, and an answered call doesn't") {
  var s = Setup()
  _ = s.pushed(push(ends: 30))
  s.phone.pass(29)
  expect(s.phone.log, ["rings Nora"])
  s.phone.pass(1)
  expect(s.phone.log, ["rings Nora", "over: missed"])
  s = Setup()
  _ = s.pushed(push(ends: 30))
  s.desk.answered(ring)
  s.phone.pass(60)
  expect(s.phone.log, ["rings Nora"])
}

test("with the phone's clock ahead or behind, it rings as long as a ring lasts") {
  for off in [-600.0, 600] {
    let s = Setup()
    _ = s.pushed(push(ends: 45 + off))
    s.phone.pass(44)
    expect(s.desk.calls.count, 1)
    s.phone.pass(1)
    expect(s.desk.calls.count, 0)
  }
}

test("a Focus keeps it quiet: the app is told so, and has no call") {
  let s = Setup()
  s.phone.quiet = true
  var rings: Bool?
  s.desk.ring(CallRingPush(push())!) { rings = $0 }
  expect(rings, false)
  expect(s.told, [])
  expect(s.desk.calls.count, 0)
}

test("over before the system had it: it stops as it begins") {
  let s = Setup()
  s.phone.isSlow = true
  var rings: Bool?
  s.desk.ring(CallRingPush(push())!) { rings = $0 }
  s.desk.over(ringId, .ended)
  s.phone.slow?()
  expect(s.phone.log, ["over: ended", "rings Nora", "over: ended"])
  expect(rings, false)
  expect(s.told, [])
}

test("the app about to be stopped ends its ring, and leaves its call") {
  let s = Setup()
  s.desk.begin(callId: "c0", name: "Ana", target: nil) { _ in }
  _ = s.pushed(push())
  s.desk.stops()
  expect(s.phone.log, ["calls Ana", "rings Nora", "over: missed"])
  expect(s.desk.calls.map(\.callId), ["c0"])
}

// MARK: In the app and on the system's screens

test("answered on the app's own page, the app hears of it as from the system's") {
  let s = Setup()
  _ = s.pushed(push())
  s.desk.answer(ringId)
  expect(s.told, ["ring c1", "answer c1"])
}

test("the app joins the call that rings: the ring is answered, and nobody tells the app to") {
  let s = Setup()
  _ = s.pushed(push())
  var has: Bool?
  s.desk.begin(callId: "c1", name: "Nora", target: nil) { has = $0 }
  expect(has, true)
  expect(s.phone.log, ["rings Nora", "answers"])
  expect(s.told, ["ring c1"])
  s.desk.begin(callId: "c1", name: "Nora", target: nil) { has = $0 }
  expect(s.phone.log.count, 2)
}

test("a call the system doesn't take is the app's alone, and a later one is asked for again") {
  let s = Setup()
  s.phone.refuses = true
  var has: Bool?
  s.desk.begin(callId: "c1", name: "Nora", target: nil) { has = $0 }
  expect(has, false)
  expect(s.desk.calls.count, 0)
  s.phone.refuses = false
  s.desk.begin(callId: "c1", name: "Nora", target: nil) { has = $0 }
  expect(has, true)
}

test("hung up on the system's screen, the app hears of it; hung up in the app, it doesn't") {
  let s = Setup()
  s.desk.begin(callId: "c1", name: "Nora", target: nil) { _ in }
  s.desk.hungUp(s.desk.calls[0].id)
  expect(s.told, ["end c1"])
  s.desk.begin(callId: "c1", name: "Nora", target: nil) { _ in }
  s.desk.hangUp("c1")
  expect(s.told, ["end c1"])
  expect(s.desk.calls.count, 0)
}

test("left before the system had it: it is over there too") {
  let s = Setup()
  s.phone.isSlow = true
  var has: Bool?
  s.desk.begin(callId: "c1", name: "Nora", target: nil) { has = $0 }
  s.phone.refuses = true
  s.desk.hangUp("c1")
  s.phone.slow?()
  expect(has, false)
  expect(s.phone.log.suffix(2), ["calls Nora", "over: ended"])
}

test("a hang up the system refuses leaves no call behind") {
  let s = Setup()
  s.desk.begin(callId: "c1", name: "Nora", target: nil) { _ in }
  s.phone.refuses = true
  s.desk.hangUp("c1")
  expect(s.desk.calls.count, 0)
  expect(s.phone.log.last, "over: ended")
}

test("muted on either side it is muted on both, said once to the other") {
  let s = Setup()
  s.desk.begin(callId: "c1", name: "Nora", target: nil) { _ in }
  s.desk.show(callId: "c1", name: "Nora", since: nil, mic: true)
  s.desk.show(callId: "c1", name: "Nora", since: nil, mic: false)
  expect(s.phone.log, ["calls Nora", "mutes"])
  expect(s.told, [])
  s.desk.muted(s.desk.calls[0].id, false)
  expect(s.told, ["mute c1 off"])
  s.desk.show(callId: "c1", name: "Nora", since: nil, mic: true)
  expect(s.phone.log, ["calls Nora", "mutes"])
}

test("the clock starts once somebody picks up, on a call begun here alone") {
  let s = Setup()
  s.desk.begin(callId: "c1", name: "Nora", target: nil) { _ in }
  s.desk.show(callId: "c1", name: "", since: nil, mic: nil)
  s.desk.show(callId: "c1", name: "", since: s.phone.now, mic: nil)
  s.desk.show(callId: "c1", name: "", since: s.phone.now, mic: nil)
  expect(s.phone.log, ["calls Nora", "picked up"])
  s.desk.over("c1", .ended)
  _ = s.pushed(push(call: "c2"))
  s.desk.answered(ring)
  s.desk.show(callId: "c2", name: "", since: s.phone.now, mic: nil)
  expect(s.phone.log.suffix(2), ["over: ended", "rings Nora"])
}

test("a ring's end never ends the call it became") {
  let s = Setup()
  _ = s.pushed(push())
  s.desk.answered(ring)
  s.desk.over(ringId, .answered, onlyRinging: true)
  expect(s.desk.calls.count, 1)
}

test("End and answer: the call that goes is told first") {
  let s = Setup()
  s.desk.begin(callId: "c0", name: "Ana", target: nil) { _ in }
  _ = s.pushed(push())
  s.desk.hungUp(s.desk.calls[0].id)
  s.desk.answered(ring)
  expect(s.told, ["ring c1", "end c0", "answer c1"])
}

test("on hold for another call, it comes back once that one ends, whoever ended it") {
  let s = Setup()
  s.desk.begin(callId: "c1", name: "Nora", target: nil) { _ in }
  s.desk.others(1)
  s.desk.held(s.desk.calls[0].id, true)
  s.desk.others(0)
  expect(s.phone.log, ["calls Nora", "resumes"])
  expect(s.told, ["hold c1 on", "hold c1 off"])
}

test("the system lost its calls: the app is told each is over") {
  let s = Setup()
  s.desk.begin(callId: "c1", name: "Nora", target: nil) { _ in }
  s.desk.reset()
  expect(s.told, ["end c1"])
}

// MARK: The phone's own list of calls

test("a call pressed in the phone's list goes back to its conversation, two by the same name told apart") {
  let s = Setup()
  _ = s.pushed(push())
  s.desk.hungUp(ring)
  s.desk.begin(callId: "c2", name: "Nora", target: ["orgId": "o2", "channelId": "ch2"]) { _ in }
  s.desk.hangUp("c2")
  var to: [CallTarget?] = []
  s.desk.listen { if let target = $0["target"] as? CallTarget { to.append(target) } }
  for name in ["Nora", "Nora (2)", "Somebody else"] {
    s.desk.callBack(name)
    s.desk.calls.forEach { s.desk.hungUp($0.id) }
  }
  expect(to, [["orgId": "o1", "channelId": "ch1"], ["orgId": "o2", "channelId": "ch2"]])
}

test("an account signed out of the phone leaves none of whom it called there, and another's stay") {
  let s = Setup()
  for user in ["u1", "u2"] {
    let target = ["server": "https://example.com", "user": user, "orgId": "o1", "channelId": "ch-\(user)"]
    s.desk.begin(callId: user, name: "Nora of \(user)", target: target) { _ in }
    s.desk.hangUp(user)
  }
  s.desk.forget(server: "https://example.com", user: "u1")
  expect(s.kept.kept.map(\.label), ["Nora of u2"])
}

test("called from the system's screens, the phone calls first and the app's code after it") {
  let s = Setup(open: false)
  s.desk.place(["orgId": "o1", "channelId": "ch1"], name: "Nora")
  expect(s.phone.log, ["calls Nora"])
  s.desk.audio(true)
  var id = ""
  var muted = ""
  s.desk.listen {
    if let said = $0["id"] as? String { id = said }
    if $0["what"] as? String == "mute" { muted = $0["callId"] as? String ?? "" }
  }
  s.desk.muted(s.desk.calls[0].id, true)
  var has: Bool?
  s.desk.begin(callId: "c1", name: "", target: nil, placed: id) { has = $0 }
  expect(has, true)
  expect(muted, "c1")
  s.desk.show(callId: "c1", name: "Nora", since: s.phone.now, mic: false)
  expect(s.phone.log, ["calls Nora", "picked up"])
}

test("called with the app closed, its code starts while the system makes up its mind, and hears of the call after") {
  let s = Setup(open: false)
  s.phone.isSlow = true
  s.desk.place(["orgId": "o1", "channelId": "ch1"], name: "Nora")
  expect(s.woken, 0)
  s.phone.pass(0.9)
  expect(s.woken, 1)
  var told: [String] = []
  s.desk.listen { told.append($0["what"] as? String ?? "") }
  expect(told, [])
  s.phone.slow?()
  expect(told, ["call"])
}

test("asked of Siri with the app closed, which the system refuses at first: its code holds back no asking after that") {
  let s = Setup(open: false)
  s.phone.isSlow = true
  s.phone.opens = s.phone.now.addingTimeInterval(0.6)
  s.desk.place(["orgId": "o1", "channelId": "ch1"], name: "Nora")
  for _ in 1...20 where s.woken == 0 { s.phone.pass(0.1) }
  expect(s.woken, 1)
  // The system has the one it takes.
  expect(s.phone.slow == nil, false)
}

test("hung up there before the app called, or nobody could be called: the app finds no call to join") {
  let s = Setup()
  s.desk.place(["orgId": "o1", "channelId": "ch1"], name: "Nora")
  let id = s.desk.calls[0].id
  s.desk.hungUp(id)
  expect(s.told, ["call", "end "])
  var has: Bool?
  s.desk.begin(callId: "c1", name: "Nora", target: nil, placed: id.uuidString) { has = $0 }
  expect(has, false)
  s.desk.place(["orgId": "o1", "channelId": "ch1"], name: "Nora")
  s.desk.over(s.desk.calls[0].id.uuidString, .failed)
  expect(s.phone.log.last, "over: failed")
  expect(s.desk.calls.count, 0)
}

test("the call going on ends for the one placed next, and goes on where it is the same one") {
  let s = Setup()
  s.desk.begin(callId: "c1", name: "Nora", target: ["orgId": "o1", "channelId": "ch1"]) { _ in }
  s.desk.place(["orgId": "o1", "channelId": "ch1"], name: "Nora")
  expect(s.phone.log, ["calls Nora"])
  s.desk.place(["orgId": "o1", "channelId": "ch2"], name: "Ana")
  expect(s.phone.log, ["calls Nora", "hangs up", "calls Ana"])
  expect(s.told, ["end c1", "call"])
}

test("whoever shows whom the phone is on a call with hears each change of it, and nothing of who only rings") {
  let s = Setup()
  var on: [String?] = []
  s.desk.changed = { [unowned s] in on.append(s.desk.on?["channelId"] ?? s.desk.on?["agentId"]) }
  _ = s.pushed(push())
  expect(on, [])
  s.desk.answered(ring)
  s.desk.hungUp(ring)
  // Never talked to: their conversation is opened as the app calls.
  s.desk.place(["orgId": "o1", "agentId": "a1"], name: "Iris")
  let id = s.desk.calls[0].id.uuidString
  s.desk.begin(callId: "c1", name: "", target: ["orgId": "o1", "channelId": "ch7"], placed: id) { _ in }
  s.desk.over("c1", .ended)
  expect(on, ["ch1", nil, "a1", "ch7", nil])
  expect(s.desk.targets.target(of: "Iris")?["channelId"], "ch7")
}

test("pressed again on a list from before they had a conversation, the call goes on, and is still said to be with them") {
  let s = Setup()
  let iris = ["orgId": "o1", "agentId": "a1"]
  s.desk.place(iris, name: "Iris")
  let id = s.desk.calls[0].id.uuidString
  s.desk.begin(callId: "c1", name: "", target: ["orgId": "o1", "channelId": "ch7"], placed: id) { _ in }
  expect(s.desk.on, ["orgId": "o1", "channelId": "ch7", "agentId": "a1"])
  s.desk.place(iris, name: "Iris")
  expect(s.desk.calls.map(\.callId), ["c1"])
  // The same person in another workspace is another conversation.
  s.desk.place(["orgId": "o2", "agentId": "a1"], name: "Iris")
  expect(s.desk.calls.map(\.callId), [""])
}

test("in the phone's list somebody called again is still one, and two by the same name are two, conversation or not") {
  let s = Setup()
  let labels = { s.desk.targets.kept.map(\.label) }
  let iris = ["orgId": "o1", "agentId": "a1"]
  s.desk.place(iris, name: "Iris")
  let id = s.desk.calls[0].id.uuidString
  s.desk.begin(callId: "c1", name: "", target: ["orgId": "o1", "channelId": "ch7"], placed: id) { _ in }
  s.desk.hangUp("c1")
  s.desk.place(iris, name: "Iris")
  expect(labels(), ["Iris"])
  for org in ["o2", "o3"] { s.desk.place(["orgId": org, "agentId": "a-\(org)"], name: "Iris") }
  expect(labels(), ["Iris", "Iris (2)", "Iris (3)"])
}

test("where the system takes no call now, the app calls without it") {
  let s = Setup()
  s.phone.refuses = true
  s.desk.place(["orgId": "o1", "channelId": "ch1"], name: "Nora")
  expect(s.told, ["call"])
  expect(s.desk.calls.count, 0)
}

test("asked for as the system opens the app, when it takes none yet, a call waits for it and is then the phone's") {
  let s = Setup()
  let nora = ["orgId": "o1", "channelId": "ch1"]
  s.phone.opens = s.phone.now.addingTimeInterval(1.2)
  s.desk.place(nora, name: "Nora")
  s.phone.pass(0.5)
  s.phone.pass(0.5)
  expect(s.phone.log, [])
  expect(s.told, [])
  expect(s.desk.calls.count, 1)
  s.phone.pass(0.5)
  expect(s.phone.log, ["calls Nora"])
  expect(s.told, ["call"])
  s.phone.pass(5)
  expect(s.phone.log.count, 1)
}

test("hung up while the system takes none yet, a call never reaches it; where it goes on taking none, the app calls") {
  let s = Setup()
  let nora = ["orgId": "o1", "channelId": "ch1"]
  s.phone.opens = s.phone.now.addingTimeInterval(1)
  s.desk.place(nora, name: "Nora")
  s.desk.over(s.desk.calls[0].id.uuidString, .ended)
  for _ in 1...4 { s.phone.pass(0.5) }
  expect(s.phone.log, ["over: ended"])
  expect(s.told, [])
  s.phone.opens = .distantFuture
  s.desk.place(nora, name: "Nora")
  for _ in 1...10 { s.phone.pass(0.5) }
  expect(s.told, ["call"])
  expect(s.desk.calls.count, 0)
}

test("muted in the app while the system takes none yet, a call is muted there as it is taken") {
  let s = Setup()
  s.phone.opens = s.phone.now.addingTimeInterval(0.5)
  s.desk.begin(callId: "c1", name: "Nora", target: nil) { _ in }
  s.desk.show(callId: "c1", name: "Nora", since: nil, mic: false)
  s.phone.pass(0.5)
  expect(s.phone.log, ["calls Nora", "mutes"])
  s.desk.show(callId: "c1", name: "Nora", since: nil, mic: true)
  expect(s.phone.log.last, "unmutes")
}

test("a call that learns its name later is found by that name") {
  let s = Setup()
  s.desk.begin(callId: "c1", name: "", target: ["orgId": "o1", "channelId": "ch1"]) { _ in }
  s.desk.show(callId: "c1", name: "#standup", since: nil, mic: nil)
  expect(s.phone.log.last, "is #standup as #standup")
  expect(s.desk.targets.kept.map(\.label), ["#standup"])
  expect(s.desk.targets.target(of: "#standup")?["channelId"], "ch1")
}

test("the list of who was called keeps the newest, and no more than the phone shows") {
  var targets = CallTargets()
  for n in 0..<(CallTargets.most + 5) { _ = targets.label(for: ["orgId": "o", "channelId": "\(n)"], name: "Person \(n)") }
  expect(targets.kept.count, CallTargets.most)
  expect(targets.target(of: "Person 0"), nil)
  expect(targets.target(of: "Person \(CallTargets.most + 4)")?["channelId"], "\(CallTargets.most + 4)")
}

test("whom Siri is asked to call is found by all of a name, a part of it, or how it sounds") {
  let names = CallNames(
    people: ["Iris", "João Prado", "João Lima", "Bia", "Otto Kern", "田中 太郎"].map {
      CallNames.Someone(id: $0, name: $0, org: "Acme", target: ["orgId": "o1", "userId": $0])
    })
  let sure = { (said: String) in names.called(said).sure ? names.called(said).who.map(\.name) : [] }
  expect(sure("iris"), ["Iris"])
  expect(sure("Íris"), ["Iris"])
  expect(sure("joao prado"), ["João Prado"])
  // Two of them: Siri asks which.
  expect(sure("João"), ["João Prado", "João Lima"])
  expect(sure("a Iris do suporte"), ["Iris"])
  expect(sure("田中太郎"), ["田中 太郎"])
  expect(sure("Nora"), [])
  expect(sure("..."), [])
  // One letter off: Siri asks before it calls.
  let maybe = { (said: String) in names.called(said).sure ? [] : names.called(said).who.map(\.name) }
  expect(maybe("Iriz"), ["Iris"])
  expect(maybe("Oto Kern"), ["Otto Kern"])
  expect(maybe("Kernn"), ["Otto Kern"])
  // Bia, but any name of three letters is that close to another.
  expect(maybe("Mia"), [])
  expect(maybe("Aires"), [])
}

test("Siri tells two by the same name apart by where they work, and says anybody else by name alone") {
  let names = CallNames(
    people: [("Iris", "Acme"), ("iris", "Northwind"), ("Bia", "Acme")].enumerated().map { n, who in
      CallNames.Someone(id: "\(n)", name: who.0, org: who.1, target: [:])
    })
  expect(CallNames.titles(names.called("Iris").who), ["Iris (Acme)", "iris (Northwind)"])
  expect(CallNames.titles(names.called("Bia").who), ["Bia"])
}

if failed > 0 {
  print("\(failed) failed")
  exit(1)
}
