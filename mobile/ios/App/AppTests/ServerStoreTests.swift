import XCTest
@testable import App

@MainActor
final class ServerStoreTests: XCTestCase {
    private var defaults: UserDefaults!

    override func setUp() async throws {
        defaults = UserDefaults(suiteName: "server-tests")
        defaults.removePersistentDomain(forName: "server-tests")
    }

    private func server(_ origin: String, authHost: String = "auth.example.org") -> ServerStore.Server? {
        ServerStore.Server(origin: origin, authHost: authHost)
    }

    func testAcceptsOnlySecureServers() {
        XCTAssertEqual(server("https://App.example.org/register#x")?.origin, "https://app.example.org")
        XCTAssertEqual(server("https://app.example.org:443")?.origin, "https://app.example.org")
        XCTAssertEqual(server("https://app.example.org:8443")?.origin, "https://app.example.org:8443")
        for origin in ["", "app.example.org", "http://app.example.org", "https://localhost", "javascript:alert(1)",
                       "https://app.example.org@evil.test", "capacitor://localhost"] {
            XCTAssertNil(server(origin), origin)
        }
        for authHost in ["", "localhost", "auth.example.org/x", "*.example.org"] {
            XCTAssertNil(server("https://app.example.org", authHost: authHost), authHost)
        }
    }

    func testRemembersTheServerAndOpensTheInvitationOnce() throws {
        let store = ServerStore(defaults: defaults)
        XCTAssertNil(store.active)
        store.connect(to: try XCTUnwrap(server("https://app.example.org")), path: "/register#token")
        XCTAssertEqual(store.takeStartURL()?.absoluteString, "https://app.example.org/register#token")
        XCTAssertNil(store.takeStartURL())
        XCTAssertEqual(ServerStore(defaults: defaults).active, server("https://app.example.org"))
    }

    func testLinksToAnotherServerOpenTheChoice() throws {
        let store = ServerStore(defaults: defaults)
        store.connect(to: try XCTUnwrap(server("https://app.example.org")), path: nil)
        XCTAssertFalse(store.openChoiceIfForeign(URL(string: "https://app.example.org/chat")))
        XCTAssertTrue(store.openChoiceIfForeign(URL(string: "https://b.example.org/register#token")))
        XCTAssertNil(store.active)
        XCTAssertEqual(store.link, "https://b.example.org/register#token")
        // Abbrechen führt zurück, der alte Server bleibt gespeichert.
        store.cancelChoice()
        XCTAssertEqual(store.active?.host, "app.example.org")
        XCTAssertNil(store.link)
    }
}
