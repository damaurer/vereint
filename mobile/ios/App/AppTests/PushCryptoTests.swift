import CryptoKit
import XCTest
@testable import App

final class PushCryptoTests: XCTestCase {
    // Beispiel aus RFC 8291, Anhang A.
    private let privateKey = data("q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94")
    private let auth = data("BTBZMqHH6r4Tts7J_aSIgg")
    private let message = data(
        "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95"
            + "bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
    )

    func testDecryptsTheExampleOfTheStandard() throws {
        let plain = try PushCrypto.decrypt(message, privateKey: privateKey, auth: auth)
        XCTAssertEqual(String(decoding: plain, as: UTF8.self), "When I grow up, I want to be a watermelon")
    }

    func testRejectsChangedMessages() {
        var changed = message
        changed[changed.count - 1] ^= 1
        XCTAssertThrowsError(try PushCrypto.decrypt(changed, privateKey: privateKey, auth: auth))
        XCTAssertThrowsError(try PushCrypto.decrypt(message.prefix(40), privateKey: privateKey, auth: auth))
    }

    func testKeysSurviveInTheSharedKeychain() throws {
        PushKeys.delete()
        let created = try PushKeys.loadOrCreate()
        XCTAssertEqual(PushKeys.load()?.privateKey, created.privateKey)
        XCTAssertEqual(try created.publicPoint.count, 65)
        XCTAssertEqual(created.auth.count, 16)
        PushKeys.delete()
        XCTAssertNil(PushKeys.load())
    }

    private static func data(_ value: String) -> Data {
        var base64 = value.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while base64.count % 4 != 0 { base64 += "=" }
        return Data(base64Encoded: base64)!
    }
}
