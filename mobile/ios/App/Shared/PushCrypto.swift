import CryptoKit
import Foundation

/// Empfängerseite von RFC 8291 (`aes128gcm`). Der Absender ist `WebPushEncryption` im
/// baseservice; dort steht auch, wie die Schlüssel entstehen.
enum PushCrypto {
    enum DecryptionError: Error {
        case malformed
    }

    private static let pointLength = 65
    private static let headerLength = 16 + 4 + 1

    /// Wirft, wenn die Nachricht nicht für diesen Schlüssel bestimmt oder verändert ist.
    static func decrypt(_ message: Data, privateKey: Data, auth: Data) throws -> Data {
        let bytes = [UInt8](message)
        // 16 Byte Prüfsumme und mindestens das Trennzeichen.
        guard bytes.count > headerLength + pointLength + 16, Int(bytes[20]) == pointLength else {
            throw DecryptionError.malformed
        }
        let salt = Data(bytes[0..<16])
        let senderPoint = Data(bytes[headerLength..<(headerLength + pointLength)])
        let ciphertext = Data(bytes[(headerLength + pointLength)...])

        let key = try P256.KeyAgreement.PrivateKey(rawRepresentation: privateKey)
        let secret = try key.sharedSecretFromKeyAgreement(with: .init(x963Representation: senderPoint))
        let info = Data("WebPush: info\0".utf8) + key.publicKey.x963Representation + senderPoint
        let ikm = secret.hkdfDerivedSymmetricKey(using: SHA256.self, salt: auth, sharedInfo: info, outputByteCount: 32)
        let contentKey = HKDF<SHA256>.deriveKey(
            inputKeyMaterial: ikm, salt: salt, info: Data("Content-Encoding: aes128gcm\0".utf8), outputByteCount: 16
        )
        let nonce = HKDF<SHA256>.deriveKey(
            inputKeyMaterial: ikm, salt: salt, info: Data("Content-Encoding: nonce\0".utf8), outputByteCount: 12
        ).withUnsafeBytes { Data($0) }

        let box = try AES.GCM.SealedBox(combined: nonce + ciphertext)
        let padded = try AES.GCM.open(box, using: contentKey)
        // Auffüllung: Nullbytes hinter dem Trennzeichen 0x02 (letzter Datensatz).
        guard let end = padded.lastIndex(where: { $0 != 0 }), padded[end] == 2 else {
            throw DecryptionError.malformed
        }
        return Data(padded[padded.startIndex..<end])
    }
}

/// Entschlüsselter Inhalt einer Mitteilung, siehe `PushPayload` im baseservice.
struct PushContent: Decodable {
    let title: String
    let body: String
    let url: String?
    let stammtischId: String?
    let tag: String?
}
