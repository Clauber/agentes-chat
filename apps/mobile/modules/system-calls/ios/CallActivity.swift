import Intents

extension CallDesk {
  /// What the system opens the app with, where that is a call. One asked of Siri: its extension says who it is with
  /// (apps/mobile/call-intents). One pressed in the Phone app's list: that gives only the words it shows.
  func take(_ activity: NSUserActivity) -> Bool {
    if let target = activity.userInfo?["target"] as? CallTarget, let name = activity.userInfo?["name"] as? String {
      place(target, name: name)
      return true
    }
    let call = activity.interaction?.intent as? INStartCallIntent
    guard let handle = call?.contacts?.first?.personHandle?.value else { return false }
    callBack(handle)
    return true
  }
}
