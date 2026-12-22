import UIKit
import WebKit

/// Bewahrt die Anmeldung auf, wenn iOS die Cookies der WebView verwirft.
///
/// iOS löscht Website-Daten einer App bei wenig Speicher oder nach längerer Pause.
/// Die Session-Cookies liegen deshalb zusätzlich im Schlüsselbund dieses Geräts.
/// Wie lange eine Anmeldung gilt, bestimmt weiter allein der Server.
///
/// Fehlen die Cookies, unterscheidet das Merkmal `vereint.signed-out`, warum: Der
/// Server setzt es beim Beenden der Sitzung (webservice, `cookie.service.ts`). Steht
/// es da, wird die Sicherung gelöscht, sonst beim nächsten Start zurückgespielt.
@MainActor
final class SessionVault: NSObject, WKHTTPCookieStoreObserver {
    static let defaultKeychain = KeychainStore(service: "session")
    private static let account = "cookies"
    private static let installedKey = "vereint.installed"

    private let cookies: WKHTTPCookieStore
    private let host: String
    private let keychain: KeychainStore
    private let defaults: UserDefaults
    private var pendingSave: Task<Void, Never>?
    private var backgroundObserver: NSObjectProtocol?

    init(cookies: WKHTTPCookieStore, host: String, keychain: KeychainStore, defaults: UserDefaults = .standard) {
        self.cookies = cookies
        self.host = host
        self.keychain = keychain
        self.defaults = defaults
    }

    deinit {
        if let backgroundObserver { NotificationCenter.default.removeObserver(backgroundObserver) }
    }

    /// Beim Wechsel des Servers: Eine Sicherung darf nie auf einem anderen Server landen.
    static func forgetAll() {
        defaultKeychain.delete(account)
    }

    /// Beendet die Sicherung. Der Cookie-Speicher hält seine Beobachter nicht fest.
    func stop() {
        pendingSave?.cancel()
        cookies.remove(self)
        if let backgroundObserver { NotificationCenter.default.removeObserver(backgroundObserver) }
        backgroundObserver = nil
    }

    /// Spielt eine verlorene Anmeldung zurück und sichert ab dann jede Änderung.
    func start() async {
        // Der Schlüsselbund überlebt das Löschen der App. Nach einer Neuinstallation
        // soll niemand ungefragt angemeldet sein.
        if !defaults.bool(forKey: Self.installedKey) {
            keychain.delete(Self.account)
            defaults.set(true, forKey: Self.installedKey)
        }
        await restoreIfLost()
        cookies.add(self)
        backgroundObserver = NotificationCenter.default.addObserver(
            forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main
        ) { [weak self] _ in
            Task { @MainActor in await self?.save() }
        }
    }

    nonisolated func cookiesDidChange(in cookieStore: WKHTTPCookieStore) {
        Task { @MainActor in scheduleSave() }
    }

    /// Eine Antwort ändert oft mehrere Cookies (die Session ist geteilt); kurz warten,
    /// damit nie ein halber Stand gesichert wird.
    private func scheduleSave() {
        pendingSave?.cancel()
        pendingSave = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 300_000_000)
            guard !Task.isCancelled else { return }
            await self?.save()
        }
    }

    func restoreIfLost() async {
        let state = await currentState()
        guard state.session.isEmpty, !state.signedOut else {
            store(state)
            return
        }
        guard let data = keychain.read(Self.account),
              let saved = try? JSONDecoder().decode([SavedCookie].self, from: data)
        else { return }
        for cookie in saved.compactMap({ $0.httpCookie(host: host) }) {
            await cookies.setCookie(cookie)
        }
    }

    func save() async {
        store(await currentState())
    }

    private func store(_ state: State) {
        if !state.session.isEmpty {
            guard let data = try? JSONEncoder().encode(state.session.map(SavedCookie.init)) else { return }
            keychain.write(data, for: Self.account)
        } else if state.signedOut {
            keychain.delete(Self.account)
        }
    }

    private struct State {
        let session: [HTTPCookie]
        let signedOut: Bool
    }

    private func currentState() async -> State {
        let all = await cookies.allCookies().filter { $0.domain == host }
        return State(
            session: all.filter { SavedCookie.isSession($0.name) }.sorted { $0.name < $1.name },
            signedOut: all.contains { $0.name == "vereint.signed-out" }
        )
    }
}

struct SavedCookie: Codable, Equatable {
    let name: String
    let value: String
    let expires: Date?

    init(_ cookie: HTTPCookie) {
        name = cookie.name
        value = cookie.value
        expires = cookie.expiresDate
    }

    /// `__Host-vereint_session`, lokal ohne Präfix; lange Werte zusätzlich als `….1`, `….2`.
    static func isSession(_ name: String) -> Bool {
        name.hasPrefix("__Host-vereint_session") || name.hasPrefix("vereint_session")
    }

    /// Über den Text einer Server-Antwort, weil sich `HttpOnly` und „nur dieser Host“
    /// an einem `HTTPCookie` nicht einzeln setzen lassen.
    func httpCookie(host: String, now: Date = Date()) -> HTTPCookie? {
        guard let url = URL(string: "https://\(host)/") else { return nil }
        var header = "\(name)=\(value); Path=/; Secure; HttpOnly; SameSite=Lax"
        if let expires {
            let seconds = Int(expires.timeIntervalSince(now))
            guard seconds > 0 else { return nil }
            header += "; Max-Age=\(seconds)"
        }
        return HTTPCookie.cookies(withResponseHeaderFields: ["Set-Cookie": header], for: url).first
    }
}
