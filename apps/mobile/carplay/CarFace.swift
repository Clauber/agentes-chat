import SwiftUI
import UIKit

// Who can be called, as the car's lists show them: they take pictures only. An agent is the watch's drawing
// (watch/Shared/AgentFace.swift, the one engine's rules), standing in its own sky on a tile, so it reads over CarPlay's
// light and dark alike. A person is their photo, or their initials.

@MainActor
struct CarFace {
  /// A list's own size for a row's picture, and the car's screen's scale.
  let side: CGFloat
  let scale: CGFloat

  func agent(_ look: CarLook) -> UIImage {
    var pose = Pose()
    pose.turn = (0.22, -0.05)
    let drawn = AgentLook(color: look.color, eyes: look.eyes, accessory: look.accessory)
    return draw(
      Canvas { ctx, size in
        AgentEngine.drawFace(ctx, side: Double(size.width), look: drawn, pose: pose, framed: true, active: false)
      })
  }

  func person(_ photo: UIImage?, name: String) -> UIImage {
    draw(
      ZStack {
        if let photo {
          Image(uiImage: photo).resizable().scaledToFill()
        } else {
          Color(white: 0.42)
          Text(verbatim: Self.initials(name)).font(.system(size: side * 0.38, weight: .semibold)).foregroundColor(.white)
        }
      }
      .frame(width: side, height: side).clipShape(Circle()))
  }

  /// A call going on.
  func call() -> UIImage {
    draw(
      ZStack {
        RoundedRectangle(cornerRadius: side * 0.29, style: .continuous).fill(Color(red: 0.2, green: 0.7, blue: 0.36))
        Image(systemName: "phone.fill").font(.system(size: side * 0.42)).foregroundColor(.white)
      })
  }

  private func draw(_ picture: some View) -> UIImage {
    let renderer = ImageRenderer(content: picture.frame(width: side, height: side))
    renderer.scale = scale
    renderer.isOpaque = false
    return renderer.uiImage ?? UIImage()
  }

  /// The first letters of the first name and of the last.
  static func initials(_ name: String) -> String {
    let words = name.split(separator: " ")
    let ends = words.count > 1 ? [words.first, words.last] : [words.first]
    return ends.compactMap { $0?.first.map(String.init) }.joined().uppercased()
  }
}
