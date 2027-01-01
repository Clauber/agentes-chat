import Foundation
import Security

/// What the phone's app hands the car (modules/car-link), in the app's own keychain: the server, the session's cookie,
/// whose it is and their language. It opens after the phone's first unlock, so a locked phone in a pocket still calls.
struct CarSession: Codable, Equatable {
  var server: String
  var cookie: String
  var user: String
  var locale: String

  /// The same item modules/car-link writes.
  static var current: CarSession? {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "chat.agentes.car",
      kSecAttrAccount as String: "session",
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var found: AnyObject?
    guard SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess, let data = found as? Data else {
      return nil
    }
    return try? JSONDecoder().decode(CarSession.self, from: data)
  }
}

/// What the car asks of the other side: the server, or the pictures' made-up one.
protocol CarBackend {
  func snapshot() async throws -> CarSnapshot
  /// A person's photo; nil where there is none to have now.
  func photo(_ address: String) async -> Data?
}

/// The server, with the phone's session: the app's own headers (ADR 0035 §3), and nothing kept in a cookie jar.
struct CarServer: CarBackend {
  let session: CarSession

  private static let urls: URLSession = {
    let config = URLSessionConfiguration.ephemeral
    config.httpCookieStorage = nil
    config.httpShouldSetCookies = false
    config.timeoutIntervalForRequest = 12
    return URLSession(configuration: config)
  }()

  /// The session goes to its own server alone.
  private func request(_ url: URL) -> URLRequest {
    var request = URLRequest(url: url)
    guard let own = URL(string: session.server), url.scheme == own.scheme, url.host == own.host, url.port == own.port
    else { return request }
    request.setValue(session.cookie, forHTTPHeaderField: "Cookie")
    request.setValue("mobile", forHTTPHeaderField: "X-Agentes-Client")
    request.setValue(session.locale, forHTTPHeaderField: "Accept-Language")
    return request
  }

  func snapshot() async throws -> CarSnapshot {
    guard let url = URL(string: session.server + "/api/app/car") else { throw CarTrouble.server(0) }
    let answer: (Data, URLResponse)
    do {
      answer = try await Self.urls.data(for: request(url))
    } catch {
      throw CarTrouble.offline
    }
    let status = (answer.1 as? HTTPURLResponse)?.statusCode ?? 0
    if status == 401 { throw CarTrouble.signedOut }
    guard (200..<300).contains(status), let read = try? JSONDecoder().decode(CarSnapshot.self, from: answer.0) else {
      throw CarTrouble.server(status)
    }
    return read
  }

  func photo(_ address: String) async -> Data? {
    guard let url = URL(string: address, relativeTo: URL(string: session.server))?.absoluteURL,
      let answer = try? await Self.urls.data(for: request(url)), (answer.1 as? HTTPURLResponse)?.statusCode == 200
    else { return nil }
    return answer.0
  }
}
