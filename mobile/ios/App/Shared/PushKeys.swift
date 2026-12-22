import CryptoKit
import Foundation

/// Schlüssel dieses Geräts für Mitteilungen. App und Erweiterung teilen sie über den
/// Schlüsselbund; der private Teil verlässt das Gerät nie.
struct PushKeys: Codable {
    enum KeyError: Error {
        case keychain
    }

    let privateKey: Data
    let auth: Data

    var publicPoint: Data {
        get throws { try P256.KeyAgreement.PrivateKey(rawRepresentation: privateKey).publicKey.x963Representation }
    }

    private static let account = "keys"
    private static let store = KeychainStore(
        service: "push",
        accessGroup: Bundle.main.object(forInfoDictionaryKey: "VereintKeychainGroup") as? String
    )

    static func load() -> PushKeys? {
        store.read(account).flatMap { try? JSONDecoder().decode(PushKeys.self, from: $0) }
    }

    static func loadOrCreate() throws -> PushKeys {
        if let keys = load() { return keys }
        let auth = SymmetricKey(size: .bits128).withUnsafeBytes { Data($0) }
        let keys = PushKeys(privateKey: P256.KeyAgreement.PrivateKey().rawRepresentation, auth: auth)
        guard store.write(try JSONEncoder().encode(keys), for: account) else { throw KeyError.keychain }
        return keys
    }

    static func delete() {
        store.delete(account)
    }
}

extension Data {
    var base64URL: String {
        base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}
