import Foundation

/// Who a call is with, as the system shows it and gives it back from its list of calls (`CallTargets`).
struct CallLine: Equatable {
  var name: String
  var handle: String
}

/// Why a call the person didn't hang up is over: what the server says of a ring, or that the call couldn't be.
enum CallEnding: String {
  case answered, declined, missed, ended, failed
}

/// What the system says to a call that begins here. `early`: it takes one only of an app in sight, and hears that this
/// one is up to a second after the app does, which is when one asked of Siri or pressed in the phone's own list comes.
enum CallTaken { case taken, early, refused }

/// What the phone's system is asked for this app's calls: CallKit (`CallKitSystem`). `then` says whether it was done.
protocol CallSystem: AnyObject {
  var now: Date { get }
  func after(_ seconds: TimeInterval, _ work: @escaping () -> Void)
  /// The phone rings. Not for a call it knows, nor where a Focus or a blocked caller keeps it quiet.
  func ring(_ id: UUID, _ line: CallLine, then: @escaping (Bool) -> Void)
  /// What the person would do on the system's own screens, done in the app: the desk hears of it as from there.
  func begin(_ id: UUID, _ line: CallLine, then: @escaping (CallTaken) -> Void)
  func answer(_ id: UUID, then: @escaping (Bool) -> Void)
  func hangUp(_ id: UUID, then: @escaping (Bool) -> Void)
  func mute(_ id: UUID, _ on: Bool)
  func resume(_ id: UUID)
  /// What only the app knows of the call.
  func rename(_ id: UUID, _ line: CallLine)
  func connected(_ id: UUID, at: Date)
  func over(_ id: UUID, _ why: CallEnding)
  /// The app goes on at work behind the lock for so long, or until the system is about to stop it (`CallDesk.stops`).
  func stayAwake(_ seconds: TimeInterval)
}

/// This app's calls as the phone's system has them (ADR 0355). It rings the phone for a push before any of the app's own
/// code runs, tells that code what the person did on the system's screens, in order and from when it listens, and tells
/// the system what they did in the app. On the main thread.
final class CallDesk {
  enum Stage { case rings, answered, began }

  struct Call {
    /// What the system knows it by: its ring's own id, so a ring heard twice is one call.
    let id: UUID
    /// Empty for one placed on the system's screens (`place`), until the app's code called.
    var callId: String
    /// Its ring as it was pushed, which the app's code answers or declines it with.
    let push: String?
    var target: CallTarget?
    var line: CallLine
    var stage: Stage
    /// The app's own code answers it or hangs it up, and needs no telling.
    var byApp = false
    var muted = false
    var held = false
    var connected = false
  }

  /// How long the server rings somebody.
  static let ringSeconds: TimeInterval = 45
  /// What a request needs to reach the server once nothing else keeps the app at work.
  static let sendSeconds: TimeInterval = 20
  /// How long a call is asked for again where the system takes none yet, and how soon after each refusal.
  static let earlySeconds: TimeInterval = 4
  static let againSeconds: TimeInterval = 0.1
  /// A refusal comes within this: an asking that has no answer by then is being taken.
  static let refusalSeconds: TimeInterval = 0.3

  private(set) var calls: [Call] = [] {
    didSet { if Self.on(oldValue) != Self.on(calls) { changed() } }
  }
  /// Whom the phone calls or is on a call with, as `on` has it, is another one now.
  var changed: () -> Void = {}
  private(set) var targets: CallTargets
  private let system: CallSystem
  /// Starts the app's code where none runs: the system wakes the app for a ring with no window to start it.
  private let wake: () -> Void
  private let keep: (CallTargets) -> Void
  private var hear: (([String: Any]) -> Void)?
  private var unheard: [[String: Any]] = []
  /// Rings that ended here a moment ago: one of them pushed late ends the same way.
  private var past: [UUID: (at: Date, why: CallEnding)] = [:]
  private var others = 0

  init(
    system: CallSystem, targets: CallTargets = CallTargets(), keep: @escaping (CallTargets) -> Void = { _ in },
    wake: @escaping () -> Void
  ) {
    self.system = system
    self.targets = targets
    self.keep = keep
    self.wake = wake
  }

  /// Whom the phone calls or is on a call with; nil: nobody, or somebody a call back can't reach.
  var on: CallTarget? { Self.on(calls) }

  private static func on(_ calls: [Call]) -> CallTarget? { calls.first { $0.stage != .rings }?.target }

  /// The app's code listens from now on, starting with what it missed.
  func listen(_ hear: @escaping ([String: Any]) -> Void) {
    self.hear = hear
    let missed = unheard
    unheard = []
    missed.forEach(hear)
  }

  func stopListening() { hear = nil }

  /// The phone has another address for its calls. Nobody listens: the app's code asks for it as it starts.
  func addressChanged() { if hear != nil { tell("token") } }

  private func tell(_ what: String, _ more: [String: Any?] = [:]) {
    var said = more.compactMapValues { $0 }
    said["what"] = what
    if let hear { return hear(said) }
    unheard.append(said)
    wake()
  }

  // MARK: A ring

  /// A push says a call rings. An app that is sent one and rings nothing is closed by the system, so one that can't be
  /// read, or that is over here, rings too and stops at once.
  func pushed(_ payload: [AnyHashable: Any], then: @escaping () -> Void) {
    guard let ring = CallRingPush(payload) else { return stillborn(UUID(), "", .failed, then) }
    if let over = past[ring.id] { return stillborn(ring.id, ring.name, over.why, then) }
    // Joined from its conversation while the push was on its way.
    if isIn(ring.callId, but: ring.id) { return stillborn(ring.id, ring.name, .answered, then) }
    self.ring(ring) { _ in then() }
  }

  private func stillborn(_ id: UUID, _ name: String, _ why: CallEnding, _ then: @escaping () -> Void) {
    system.ring(id, CallLine(name: name, handle: name)) { [system] _ in
      system.over(id, why)
      then()
    }
  }

  private func isIn(_ callId: String, but ring: UUID) -> Bool {
    calls.contains { $0.callId == callId && $0.id != ring && $0.stage != .rings }
  }

  /// A call rings the phone: a push says so, or the open app, whichever comes first. `then`: whether it rings.
  func ring(_ ring: CallRingPush, then: @escaping (Bool) -> Void) {
    let line = CallLine(name: ring.name, handle: label(ring.target, ring.name))
    let rings = { [weak self] in self?.calls.contains { $0.id == ring.id && $0.stage == .rings } ?? false }
    if calls.contains(where: { $0.id == ring.id }) {
      // The system refuses it for being there already, and counts it as told.
      return system.ring(ring.id, line) { _ in then(rings()) }
    }
    if past[ring.id] != nil || isIn(ring.callId, but: ring.id) { return then(false) }
    calls.append(
      Call(id: ring.id, callId: ring.callId, push: ring.push, target: ring.target, line: line, stage: .rings))
    let left = ring.left(from: system.now)
    system.stayAwake(left + Self.sendSeconds)
    system.ring(ring.id, line) { [weak self] done in
      guard let self else { return then(false) }
      guard done else {
        drop(ring.id, .missed)
        return then(false)
      }
      // Over before the system had it.
      guard rings() else {
        system.over(ring.id, past[ring.id]?.why ?? .missed)
        return then(false)
      }
      system.after(left) { [weak self] in self?.over(ring.id.uuidString, .missed, onlyRinging: true) }
      tell("ring", ["id": ring.id.uuidString.lowercased(), "callId": ring.callId, "push": ring.push])
      then(true)
    }
  }

  // MARK: What the app does

  /// The app joins a call: a new one for the system, the one that rings or was answered there, or the one `placed` there.
  /// `then`: whether the system has it.
  func begin(
    callId: String, name: String, target: CallTarget?, placed: String? = nil, then: @escaping (Bool) -> Void
  ) {
    if let id = placed.flatMap(UUID.init(uuidString:)) {
      let was = calls.first { $0.id == id }?.target
      // Their conversation may have been opened for it. It goes on saying whom it was placed to, which is all that a list
      // made before that knows them by.
      let now = target?.merging(was ?? [:]) { said, _ in said } ?? was
      change(id) {
        $0.callId = callId
        $0.target = now
      }
      if let was, let now, was != now {
        targets.move(was, to: now)
        keep(targets)
      }
      let call = calls.first { $0.id == id }
      then(call != nil)
      // Pressed while the app was still calling.
      if call?.muted == true { tell("mute", ["callId": callId, "on": true]) }
      return
    }
    if let call = calls.first(where: { $0.callId == callId }) {
      if call.stage != .rings { return then(true) }
      change(call.id) { $0.byApp = true }
      return system.answer(call.id) { [weak self] done in
        if !done { self?.change(call.id) { $0.byApp = false } }
        then(done)
      }
    }
    // Never named by its own id: joined, left and joined again, the system would take it for the one that is over.
    let id = UUID()
    let line = CallLine(name: name, handle: label(target, name))
    calls.append(Call(id: id, callId: callId, push: nil, target: target, line: line, stage: .began))
    askToBegin(id, until: system.now.addingTimeInterval(Self.earlySeconds)) { [weak self] done in
      guard let self else { return then(false) }
      let call = calls.first { $0.id == id }
      if !done { drop(id, .failed) }
      // Left before the system had it, or muted.
      if done, call == nil { system.over(id, .ended) }
      if done, call?.muted == true { system.mute(id, true) }
      then(done && call != nil)
    }
  }

  /// Asks the system for a call that begins here, and again where it takes none yet. Not once the person hung up.
  private func askToBegin(_ id: UUID, until end: Date, then: @escaping (Bool) -> Void) {
    guard let line = calls.first(where: { $0.id == id })?.line else { return then(false) }
    var waits = true
    system.begin(id, line) { [weak self] said in
      waits = false
      guard let self, said == .early, system.now < end else { return then(said == .taken) }
      system.after(Self.againSeconds) { [weak self] in self?.askToBegin(id, until: end, then: then) }
    }
    // The system takes about a second to take a call, and the app's code as long to start where it doesn't run: both at
    // once, then. Only when there is no other asking to come, as that code starts on the thread it would leave by.
    system.after(Self.refusalSeconds) { [weak self] in
      if let self, waits, hear == nil { wake() }
    }
  }

  /// Answer, pressed on the app's own page of a ring.
  func answer(_ name: String) {
    guard let call = find(name), call.stage == .rings else { return }
    system.answer(call.id) { _ in }
  }

  /// The call as the app has it. `since`: when somebody picked up, nil while it calls them. `mic`: nil where the person
  /// didn't allow it.
  func show(callId: String, name: String, since: Date?, mic: Bool?) {
    guard let call = calls.first(where: { $0.callId == callId }) else { return }
    if !name.isEmpty, name != call.line.name {
      let line = CallLine(name: name, handle: label(call.target, name))
      change(call.id) { $0.line = line }
      system.rename(call.id, line)
    }
    if let since, call.stage == .began, !call.connected {
      change(call.id) { $0.connected = true }
      system.connected(call.id, at: since)
    }
    if let mic, call.muted == mic {
      change(call.id) { $0.muted = !mic }
      system.mute(call.id, !mic)
    }
  }

  /// Hung up in the app.
  func hangUp(_ name: String) {
    guard let call = find(name) else { return }
    change(call.id) { $0.byApp = true }
    system.hangUp(call.id) { [weak self] done in if !done { self?.over(name, .ended) } }
  }

  /// It is over and nobody hung up here. `onlyRinging`: a ring stops, never the call it became.
  func over(_ name: String, _ why: CallEnding, onlyRinging: Bool = false) {
    guard let call = find(name), !onlyRinging || call.stage == .rings else { return }
    drop(call.id, why)
    system.over(call.id, why)
  }

  /// By the id the system knows it by, or by the call's own.
  private func find(_ name: String) -> Call? {
    let id = UUID(uuidString: name)
    return calls.first { $0.id == id } ?? calls.first { $0.callId == name && !name.isEmpty }
  }

  // MARK: What the person does on the system's screens

  func answered(_ id: UUID) {
    guard let call = calls.first(where: { $0.id == id }), call.stage == .rings else { return }
    change(id) {
      $0.stage = .answered
      $0.byApp = false
    }
    system.stayAwake(Self.ringSeconds)
    if !call.byApp { tell("answer", ["id": id.uuidString.lowercased(), "callId": call.callId, "push": call.push]) }
  }

  /// Declined as it rang, or hung up.
  func hungUp(_ id: UUID) {
    guard let call = calls.first(where: { $0.id == id }) else { return }
    drop(id, .declined)
    system.stayAwake(Self.sendSeconds)
    if !call.byApp { tell("end", ["id": id.uuidString.lowercased(), "callId": call.callId, "push": call.push]) }
  }

  func muted(_ id: UUID, _ on: Bool) {
    guard let call = calls.first(where: { $0.id == id }), call.muted != on else { return }
    change(id) { $0.muted = on }
    tell("mute", ["callId": call.callId, "on": on])
  }

  func held(_ id: UUID, _ on: Bool) {
    guard let call = calls.first(where: { $0.id == id }), call.held != on else { return }
    change(id) { $0.held = on }
    tell("hold", ["callId": call.callId, "on": on])
  }

  /// The system opened the audio for the call, or took it back.
  func audio(_ on: Bool) { tell("audio", ["on": on]) }

  /// How many calls that aren't this app's the phone is on. The one on hold comes back once the last of them ends: the
  /// system brings it back by itself only where the person hung that one up.
  func others(_ count: Int) {
    let ended = others > 0 && count == 0
    others = count
    if ended { calls.filter(\.held).forEach { system.resume($0.id) } }
  }

  /// The system lost every call it had.
  func reset() { calls.map(\.id).forEach(hungUp) }

  /// The app is about to be stopped: a ring nobody could end later ends now.
  func stops() { calls.filter { $0.stage == .rings }.forEach { over($0.id.uuidString, .missed) } }

  /// A call in the phone's own list, pressed there: `handle` is all the list has of it.
  func callBack(_ handle: String) {
    if let target = targets.target(of: handle) { place(target, name: handle) }
  }

  /// Somebody is called from the system's screens: the phone calls at once, and the app's code after it. The app is in
  /// one call at a time, so the one it is in goes first.
  func place(_ target: CallTarget, name: String) {
    if let on = calls.first(where: { $0.stage != .rings }) {
      if let with = on.target, CallTargets.same(with, target) { return }
      return system.hangUp(on.id) { [weak self] done in
        if !done { self?.over(on.id.uuidString, .ended) }
        self?.place(target, name: name)
      }
    }
    let id = UUID()
    let line = CallLine(name: name, handle: label(target, name))
    calls.append(Call(id: id, callId: "", push: nil, target: target, line: line, stage: .began))
    askToBegin(id, until: system.now.addingTimeInterval(Self.earlySeconds)) { [weak self] done in
      guard let self else { return }
      let here = calls.contains { $0.id == id }
      if done, here { return tell("call", ["id": id.uuidString.lowercased(), "target": target, "name": name]) }
      // Hung up before the system had it.
      if done { return system.over(id, .ended) }
      drop(id, .failed)
      // The system takes none now: the app calls without it.
      if here { tell("call", ["target": target, "name": name]) }
    }
  }

  /// That account signed out of this phone: whom it called is forgotten, and the phone's list leads to none of them.
  func forget(server: String, user: String) {
    targets.forget(server: server, user: user)
    keep(targets)
  }

  // MARK: The book

  private func change(_ id: UUID, _ edit: (inout Call) -> Void) {
    if let i = calls.firstIndex(where: { $0.id == id }) { edit(&calls[i]) }
  }

  private func drop(_ id: UUID, _ why: CallEnding) {
    calls.removeAll { $0.id == id }
    past = past.filter { system.now.timeIntervalSince($0.value.at) < Self.ringSeconds * 2 }
    past[id] = (system.now, why)
  }

  private func label(_ target: CallTarget?, _ name: String) -> String {
    guard let target, !name.isEmpty else { return name }
    let label = targets.label(for: target, name: name)
    keep(targets)
    return label
  }
}
