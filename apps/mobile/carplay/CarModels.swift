import Foundation

// What the server says of the car (ADR 0356): `packages/engine/src/car-calls.ts`, over `/api/app/car`.

struct CarLook: Codable, Equatable {
  var color: String
  var eyes: String
  var accessory: String
}

/// Somebody to call, or a call going on to come into.
struct CarRow: Codable, Equatable {
  enum Kind: String, Codable { case call, agent, person }

  /// The same while the row is about the same thing.
  var id: String
  var kind: Kind
  var orgId: String
  /// The conversation the call is in; nil: they have none yet, and calling opens it.
  var channelId: String?
  /// Whom it calls; nil: a call going on.
  var whoId: String?
  var name: String
  /// Under the name: what they do, or who is in the call. Never what a message says.
  var line: String
  /// An agent's face.
  var look: CarLook?
  /// A person's photo, by its address.
  var photo: String?
}

struct CarSnapshot: Codable, Equatable {
  /// Calls are on in a workspace of theirs.
  var available: Bool
  var live: [CarRow]
  var agents: [CarRow]
  var people: [CarRow]
}

enum CarTrouble: Error, Equatable {
  /// No session, or the server refused it.
  case signedOut
  case offline
  case server(Int)
}
