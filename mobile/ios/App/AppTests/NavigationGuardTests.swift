import XCTest
@testable import App

final class NavigationGuardTests: XCTestCase {
    func testCancelledNavigationsAreNoErrors() {
        XCTAssertTrue(NavigationGuard.isCancellation(NSError(domain: NSURLErrorDomain, code: NSURLErrorCancelled)))
        XCTAssertTrue(NavigationGuard.isCancellation(NSError(domain: "WebKitErrorDomain", code: 102)))
        XCTAssertFalse(
            NavigationGuard.isCancellation(NSError(domain: NSURLErrorDomain, code: NSURLErrorNotConnectedToInternet))
        )
    }

    func testOnlyOwnHostsStayInTheApp() {
        let hosts = ["app.example.org", "auth.example.org"]
        func belongs(_ url: String) -> Bool { NavigationGuard.belongsToApp(URL(string: url)!, hosts: hosts) }
        XCTAssertTrue(belongs("https://app.example.org/datenschutz"))
        XCTAssertTrue(belongs("https://auth.example.org/realms/x"))
        XCTAssertFalse(belongs("http://app.example.org/"))
        XCTAssertFalse(belongs("https://app.example.org.evil.test/"))
        XCTAssertFalse(belongs("https://app.example.org@evil.test/"))
        XCTAssertFalse(belongs("mailto:info@example.org"))
    }
}
