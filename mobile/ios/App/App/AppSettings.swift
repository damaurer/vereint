import Foundation

/// Werte aus `Generated.xcconfig`, die über die Info.plist in die App kommen.
enum AppSettings {
    static let appHost = value("VereintAppHost")
    static let authHost = value("VereintAuthHost")
    static let firebaseProjectID = value("VereintFirebaseProjectID")
    static let firebaseSenderID = value("VereintFirebaseSenderID")
    static let firebaseAPIKey = value("VereintFirebaseAPIKey")
    static let firebaseAppID = value("VereintFirebaseAppID")

    private static func value(_ key: String) -> String {
        Bundle.main.object(forInfoDictionaryKey: key) as? String ?? ""
    }
}
