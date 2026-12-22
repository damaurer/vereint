import WebKit
import XCTest
@testable import App

@MainActor
final class SessionVaultTests: XCTestCase {
    private let host = "app.example.org"
    private let keychain = KeychainStore(service: "session-tests")
    private var defaults: UserDefaults!
    private var dataStore: WKWebsiteDataStore!
    private var webView: WKWebView!

    override func setUp() async throws {
        keychain.delete("cookies")
        defaults = UserDefaults(suiteName: "session-tests")
        defaults.removePersistentDomain(forName: "session-tests")
        defaults.set(true, forKey: "vereint.installed")
        forgetWebsiteData()
    }

    override func tearDown() async throws {
        keychain.delete("cookies")
    }

    /// Neuer, leerer Speicher: so sieht es aus, wenn iOS die Website-Daten gelöscht hat.
    private func forgetWebsiteData() {
        dataStore = .nonPersistent()
        // Ohne WebView startet der Netzwerkprozess nicht, der die Cookies hält.
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = dataStore
        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.loadHTMLString("", baseURL: nil)
    }

    private func makeVault() -> SessionVault {
        SessionVault(cookies: dataStore.httpCookieStore, host: host, keychain: keychain, defaults: defaults)
    }

    private func setCookie(_ name: String, _ value: String, maxAge: Int = 3600) async {
        let header = "\(name)=\(value); Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=\(maxAge)"
        let url = URL(string: "https://\(host)/")!
        let cookie = HTTPCookie.cookies(withResponseHeaderFields: ["Set-Cookie": header], for: url)[0]
        await dataStore.httpCookieStore.setCookie(cookie)
    }

    private func cookies() async -> [String: HTTPCookie] {
        Dictionary(uniqueKeysWithValues: await dataStore.httpCookieStore.allCookies().map { ($0.name, $0) })
    }

    func testRestoresAllPartsOfALostSession() async {
        await setCookie("__Host-vereint_session", "teil-0")
        await setCookie("__Host-vereint_session.1", "teil-1")
        await setCookie("anderes", "x")
        await makeVault().save()

        forgetWebsiteData()
        await makeVault().start()

        let restored = await cookies()
        XCTAssertEqual(restored["__Host-vereint_session"]?.value, "teil-0")
        XCTAssertEqual(restored["__Host-vereint_session.1"]?.value, "teil-1")
        XCTAssertNil(restored["anderes"])
        let cookie = restored["__Host-vereint_session"]
        XCTAssertEqual(cookie?.isHTTPOnly, true)
        XCTAssertEqual(cookie?.isSecure, true)
        XCTAssertEqual(cookie?.domain, host)
        XCTAssertEqual(cookie?.expiresDate?.timeIntervalSinceNow ?? 0, 3600, accuracy: 60)
    }

    func testStaysSignedOutAfterSigningOut() async {
        await setCookie("__Host-vereint_session", "alt")
        await makeVault().save()

        forgetWebsiteData()
        await setCookie("vereint.signed-out", "1")
        await makeVault().start()

        let remaining = await cookies()
        XCTAssertNil(remaining["__Host-vereint_session"])
        XCTAssertNil(keychain.read("cookies"))
    }

    func testDoesNotOverwriteANewerSession() async {
        await setCookie("__Host-vereint_session", "alt")
        await makeVault().save()
        await setCookie("__Host-vereint_session", "neu")

        await makeVault().start()

        let current = await cookies()
        XCTAssertEqual(current["__Host-vereint_session"]?.value, "neu")
    }

    func testForgetsTheBackupAfterReinstalling() async {
        await setCookie("__Host-vereint_session", "alt")
        await makeVault().save()

        forgetWebsiteData()
        defaults.removeObject(forKey: "vereint.installed")
        await makeVault().start()

        let remaining = await cookies()
        XCTAssertTrue(remaining.isEmpty)
    }

    func testDropsExpiredCookies() {
        let cookie = HTTPCookie(properties: [
            .name: "vereint_session", .value: "x", .domain: host, .path: "/",
            .expires: Date(timeIntervalSinceNow: 60)
        ])!
        let saved = SavedCookie(cookie)
        XCTAssertNotNil(saved.httpCookie(host: host))
        XCTAssertNil(saved.httpCookie(host: host, now: Date(timeIntervalSinceNow: 120)))
    }
}
