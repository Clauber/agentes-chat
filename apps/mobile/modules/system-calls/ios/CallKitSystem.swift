import AVFoundation
import CallKit
import UIKit

/// The iPhone's own calls: what `CallDesk` asks is asked of CallKit, and what the person does on the system's screens
/// (the lock screen, a car's, the Phone app's list, their earphones) is told to it.
final class CallKitSystem: NSObject, CallSystem {
  weak var desk: CallDesk?
  private let provider: CXProvider
  private let controller = CXCallController(queue: .main)
  private let observer = CXCallObserver()
  private var task = UIBackgroundTaskIdentifier.invalid
  private var awakeUntil = Date.distantPast

  override init() {
    let looks = CXProviderConfiguration()
    looks.supportsVideo = false
    // One call at a time, as in the app: another that rings offers to end this one.
    looks.maximumCallGroups = 1
    looks.maximumCallsPerCallGroup = 1
    looks.supportedHandleTypes = [.generic]
    looks.includesCallsInRecents = true
    looks.iconTemplateImageData = UIImage(named: "CallMark")?.pngData()
    provider = CXProvider(configuration: looks)
    super.init()
    provider.setDelegate(self, queue: .main)
    observer.setDelegate(self, queue: .main)
  }

  var now: Date { Date() }

  func after(_ seconds: TimeInterval, _ work: @escaping () -> Void) {
    DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: work)
  }

  func ring(_ id: UUID, _ line: CallLine, then: @escaping (Bool) -> Void) {
    provider.reportNewIncomingCall(with: id, update: shown(line)) { error in
      DispatchQueue.main.async { then(error == nil) }
    }
  }

  func begin(_ id: UUID, _ line: CallLine, then: @escaping (CallTaken) -> Void) {
    let start = CXStartCallAction(call: id, handle: CXHandle(type: .generic, value: named(line.handle)))
    controller.request(CXTransaction(action: start)) { [weak self] error in
      // The words a call begun here shows, which its start has no place for.
      if error == nil { self?.rename(id, line) }
      let early = (error as? CXErrorCodeRequestTransactionError)?.code == .invalidAction
      then(error == nil ? .taken : early ? .early : .refused)
    }
  }

  func answer(_ id: UUID, then: @escaping (Bool) -> Void) { ask(CXAnswerCallAction(call: id), then) }

  func hangUp(_ id: UUID, then: @escaping (Bool) -> Void) { ask(CXEndCallAction(call: id), then) }

  func mute(_ id: UUID, _ on: Bool) { ask(CXSetMutedCallAction(call: id, muted: on)) }

  func resume(_ id: UUID) { ask(CXSetHeldCallAction(call: id, onHold: false)) }

  func rename(_ id: UUID, _ line: CallLine) { provider.reportCall(with: id, updated: shown(line)) }

  func connected(_ id: UUID, at: Date) { provider.reportOutgoingCall(with: id, connectedAt: at) }

  func over(_ id: UUID, _ why: CallEnding) {
    let reason: CXCallEndedReason
    switch why {
    case .answered: reason = .answeredElsewhere
    case .declined: reason = .declinedElsewhere
    case .missed: reason = .unanswered
    case .ended: reason = .remoteEnded
    case .failed: reason = .failed
    }
    provider.reportCall(with: id, endedAt: nil, reason: reason)
  }

  private func ask(_ action: CXAction, _ then: @escaping (Bool) -> Void = { _ in }) {
    controller.request(CXTransaction(action: action)) { error in then(error == nil) }
  }

  private func shown(_ line: CallLine) -> CXCallUpdate {
    let update = CXCallUpdate()
    update.remoteHandle = CXHandle(type: .generic, value: named(line.handle))
    update.localizedCallerName = named(line.name)
    update.hasVideo = false
    update.supportsHolding = true
    update.supportsGrouping = false
    update.supportsUngrouping = false
    update.supportsDTMF = false
    return update
  }

  /// A call nothing says the name of is from the app itself.
  private func named(_ name: String) -> String {
    if !name.isEmpty { return name }
    return Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String ?? ""
  }

  /// The system opens the audio for a call as the app has it set then, and only once the call is answered or begun. The
  /// call's own library sets the rest of it as the call connects (src/features/calls/audio-route.ts).
  private func readyAudio() {
    try? AVAudioSession.sharedInstance().setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetoothHFP])
  }

  func stayAwake(_ seconds: TimeInterval) {
    awakeUntil = max(awakeUntil, now.addingTimeInterval(seconds))
    if task == .invalid {
      task = UIApplication.shared.beginBackgroundTask(withName: "Call") { [weak self] in
        self?.desk?.stops()
        self?.sleep()
      }
    }
    after(seconds) { [weak self] in
      if let self, now >= awakeUntil { sleep() }
    }
  }

  private func sleep() {
    if task != .invalid { UIApplication.shared.endBackgroundTask(task) }
    task = .invalid
    awakeUntil = .distantPast
  }
}

extension CallKitSystem: CXProviderDelegate {
  func providerDidReset(_ provider: CXProvider) { desk?.reset() }

  func provider(_ provider: CXProvider, perform action: CXStartCallAction) {
    readyAudio()
    action.fulfill()
    provider.reportOutgoingCall(with: action.callUUID, startedConnectingAt: nil)
  }

  func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
    readyAudio()
    desk?.answered(action.callUUID)
    action.fulfill()
  }

  func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
    desk?.hungUp(action.callUUID)
    action.fulfill()
  }

  func provider(_ provider: CXProvider, perform action: CXSetMutedCallAction) {
    desk?.muted(action.callUUID, action.isMuted)
    action.fulfill()
  }

  func provider(_ provider: CXProvider, perform action: CXSetHeldCallAction) {
    desk?.held(action.callUUID, action.isOnHold)
    action.fulfill()
  }

  func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) { desk?.audio(true) }

  func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) { desk?.audio(false) }
}

extension CallKitSystem: CXCallObserverDelegate {
  func callObserver(_ observer: CXCallObserver, callChanged call: CXCall) {
    let ours = Set(desk?.calls.map(\.id) ?? [])
    desk?.others(observer.calls.filter { !$0.hasEnded && !ours.contains($0.uuid) }.count)
  }
}
