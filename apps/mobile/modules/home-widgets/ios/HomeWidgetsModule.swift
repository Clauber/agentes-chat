import ExpoModulesCore
import UIKit
import WidgetKit

/// The app writes small files for WidgetKit, in the same app group as the Live Activity (ADR 0307): the cards chosen for
/// this phone, and where the extension reads the person's agents by itself. The app's session never crosses into it.
public class HomeWidgetsModule: Module {
  private var leaving: NSObjectProtocol?

  private var folder: URL? {
    guard let group = Bundle.main.object(forInfoDictionaryKey: "ExpoWidgetsAppGroupIdentifier") as? String
    else { return nil }
    return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
  }

  private var cards: URL? { folder?.appendingPathComponent("HomeCards.json") }
  private var team: URL? { folder?.appendingPathComponent("HomeTeam.json") }

  private func write(_ json: String, to file: URL) throws {
    var file = file
    try Data(json.utf8).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try file.setResourceValues(values)
  }

  private func redraw() { WidgetCenter.shared.reloadTimelines(ofKind: "DashboardWidget") }

  /// Whoever just asked something of an agent goes back to a Home Screen that shows it at work.
  private func redrawOnLeaving() {
    leaving = NotificationCenter.default.addObserver(
      forName: UIApplication.willResignActiveNotification, object: nil, queue: .main
    ) { [weak self] _ in
      guard let self, let url = self.team, FileManager.default.fileExists(atPath: url.path) else { return }
      self.redraw()
    }
  }

  public func definition() -> ModuleDefinition {
    Name("HomeWidgets")

    Function("read") { () -> String? in
      guard let url = self.cards else { return nil }
      return try? String(contentsOf: url, encoding: .utf8)
    }

    Function("replace") { (json: String) -> Bool in
      guard let url = self.cards else { return false }
      do {
        if json == "[]" {
          if FileManager.default.fileExists(atPath: url.path) { try FileManager.default.removeItem(at: url) }
        } else {
          try self.write(json, to: url)
        }
        self.redraw()
        return true
      } catch {
        return false
      }
    }

    // Where the extension reads the person's agents (widgets/HomeTeam.swift). Null takes it away, with all it kept.
    Function("team") { (json: String?) -> Bool in
      guard let folder = self.folder, let url = self.team else { return false }
      do {
        if let json {
          if (try? String(contentsOf: url, encoding: .utf8)) == json { return true }
          try self.write(json, to: url)
        } else {
          guard FileManager.default.fileExists(atPath: url.path) else { return true }
          try FileManager.default.removeItem(at: url)
          for file in try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
          where file.lastPathComponent.hasPrefix("HomeTeam-") {
            try FileManager.default.removeItem(at: file)
          }
        }
        self.redraw()
        return true
      } catch {
        return false
      }
    }

    OnCreate { self.redrawOnLeaving() }

    OnDestroy {
      if let leaving = self.leaving { NotificationCenter.default.removeObserver(leaving) }
    }
  }
}
