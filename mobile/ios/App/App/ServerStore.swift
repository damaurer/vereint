import Foundation

/// Der gewählte Server und ob die App gerade die Auswahl zeigt.
@MainActor
final class ServerStore: ObservableObject {
    struct Server: Equatable {
        let origin: String
        let authHost: String

        var host: String { URL(string: origin)?.host ?? "" }

        /// Prüft, was von der Auswahlseite kommt; `nil`, wenn es keine sichere Web-Adresse ist.
        init?(origin: String, authHost: String) {
            guard let origin = Server.origin(of: URL(string: origin)), Server.isHost(authHost) else { return nil }
            self.origin = origin
            self.authHost = authHost
        }

        /// `https://host[:port]` einer Adresse.
        static func origin(of url: URL?) -> String? {
            guard let url, url.scheme?.lowercased() == "https", url.user == nil, url.password == nil,
                  let host = url.host?.lowercased(), isHost(host)
            else { return nil }
            guard let port = url.port, port != 443 else { return "https://\(host)" }
            return "https://\(host):\(port)"
        }

        static func isHost(_ host: String) -> Bool {
            host.count <= 253 && host.range(
                of: #"^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$"#,
                options: .regularExpression
            ) != nil
        }
    }

    static let shared = ServerStore()

    private static let originKey = "vereint.server.origin"
    private static let authHostKey = "vereint.server.authHost"

    private let defaults: UserDefaults

    /// Jede Änderung baut die WebView neu auf (`App.swift`); Capacitor legt den Server nur beim Start fest.
    @Published private(set) var generation = 0
    /// Auswahl trotz gespeichertem Server zeigen. Nur im Speicher: Nach einem Neustart gilt wieder der Server.
    private(set) var isChoosing = false
    /// Link von außen, der zu einem anderen Server gehört.
    private(set) var link: String?
    private var startPath: String?

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    var current: Server? {
        guard let origin = defaults.string(forKey: Self.originKey),
              let authHost = defaults.string(forKey: Self.authHostKey)
        else { return nil }
        return Server(origin: origin, authHost: authHost)
    }

    /// Server, dessen Web-App geladen werden soll; `nil` zeigt die Auswahl (`www/index.html`).
    var active: Server? { isChoosing ? nil : current }

    func openChoice(link: String? = nil) {
        isChoosing = true
        self.link = link
        generation += 1
    }

    func cancelChoice() {
        isChoosing = false
        link = nil
        generation += 1
    }

    func connect(to server: Server, path: String?) {
        defaults.set(server.origin, forKey: Self.originKey)
        defaults.set(server.authHost, forKey: Self.authHostKey)
        startPath = path.flatMap { $0.hasPrefix("/") && !$0.hasPrefix("//") ? $0 : nil }
        cancelChoice()
    }

    /// Seite, die ein Einladungslink meinte; gilt für einen Start.
    func takeStartURL() -> URL? {
        defer { startPath = nil }
        guard let startPath, let active else { return nil }
        return URL(string: active.origin + startPath)
    }

    /// Ein Link zu einem anderen Server als dem gewählten: Die Auswahl öffnet sich
    /// mit diesem Link, statt dass er ins Leere führt.
    func openChoiceIfForeign(_ url: URL?) -> Bool {
        guard let url, let origin = Server.origin(of: url), origin != current?.origin else { return false }
        openChoice(link: url.absoluteString)
        return true
    }
}
