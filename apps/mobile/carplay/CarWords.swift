import Foundation

/// The car's own words, in the app's language, which may not be the phone's: assets/locales/*.json, whose English is
/// the key. All that is said of anybody comes worded by the server.
struct CarWords {
  private let bundle: Bundle

  init(locale: String) {
    bundle =
      Bundle.main.path(forResource: locale, ofType: "lproj").flatMap(Bundle.init(path:))
      ?? Bundle.main.path(forResource: "en", ofType: "lproj").flatMap(Bundle.init(path:)) ?? .main
  }

  func callAsFunction(_ english: String) -> String {
    bundle.localizedString(forKey: english, value: english, table: nil)
  }
}
