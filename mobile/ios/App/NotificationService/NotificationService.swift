import UserNotifications

/// Ersetzt den neutralen Hinweis durch den entschlüsselten Text, bevor iOS die
/// Mitteilung zeigt. Klappt das nicht, bleibt „Neue Mitteilung“ stehen.
final class NotificationService: UNNotificationServiceExtension {
    override func didReceive(
        _ request: UNNotificationRequest,
        withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
    ) {
        contentHandler(Self.decrypted(request.content) ?? request.content)
    }

    private static func decrypted(_ original: UNNotificationContent) -> UNNotificationContent? {
        guard let content = original.mutableCopy() as? UNMutableNotificationContent,
              let encoded = original.userInfo["enc"] as? String,
              let message = Data(base64Encoded: encoded),
              let keys = PushKeys.load(),
              let plain = try? PushCrypto.decrypt(message, privateKey: keys.privateKey, auth: keys.auth),
              let push = try? JSONDecoder().decode(PushContent.self, from: plain)
        else { return nil }

        content.title = push.title
        content.body = push.body
        content.threadIdentifier = push.tag ?? ""
        var info: [String: Any] = [:]
        info["url"] = push.url
        info["stammtischId"] = push.stammtischId
        content.userInfo = info
        return content
    }
}
