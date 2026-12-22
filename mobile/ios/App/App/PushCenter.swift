import FirebaseCore
import FirebaseInstallations
import FirebaseMessaging
import UIKit
import UserNotifications

/// Anmeldung bei Apple und Firebase sowie Tipps auf Mitteilungen.
///
/// Firebase bekommt nur eine Kennung dieser Installation. Den Inhalt der
/// Mitteilungen verschlüsselt der Server für dieses Gerät (`PushKeys`), lesbar wird
/// er erst in der Erweiterung `NotificationService`.
final class PushCenter: NSObject, UNUserNotificationCenterDelegate, MessagingDelegate {
    static let shared = PushCenter()

    struct Registration {
        let token: String
        let keys: PushKeys
    }

    enum PushError: Error {
        case unavailable
        case timeout
    }

    private static let enabledKey = "vereint.push.enabled"
    private static let registeredKey = "vereint.push.registeredId"

    private let defaults = UserDefaults.standard
    private var waiting: [CheckedContinuation<Void, Error>] = []

    /// Neue Kennung bei Firebase; gesetzt, solange die Web-App läuft.
    var onRegistrationChanged: (() -> Void)?
    /// Der Tipp, der die App gestartet hat, kommt vor dem Laden der Web-App an und wartet hier.
    var onOpened: (([String: Any]) -> Void)? {
        didSet {
            guard let onOpened, let pendingTap else { return }
            self.pendingTap = nil
            onOpened(pendingTap)
        }
    }
    private var pendingTap: [String: Any]?

    var isEnabled: Bool { defaults.bool(forKey: Self.enabledKey) }

    /// Ohne Firebase-Werte beim Bauen bietet die App keine Mitteilungen an.
    var isAvailable: Bool { FirebaseApp.app() != nil }

    @MainActor
    func start() {
        UNUserNotificationCenter.current().delegate = self
        guard !AppSettings.firebaseAppID.isEmpty else { return }
        let options = FirebaseOptions(
            googleAppID: AppSettings.firebaseAppID,
            gcmSenderID: AppSettings.firebaseSenderID
        )
        options.apiKey = AppSettings.firebaseAPIKey
        options.projectID = AppSettings.firebaseProjectID
        FirebaseApp.configure(options: options)
        Messaging.messaging().delegate = self
        // Apple verlangt die Anmeldung bei jedem Start, die Kennung kann sich ändern.
        if isEnabled { UIApplication.shared.registerForRemoteNotifications() }
    }

    func permission() async -> String {
        switch await UNUserNotificationCenter.current().notificationSettings().authorizationStatus {
        case .notDetermined: return "prompt"
        case .denied: return "denied"
        default: return "granted"
        }
    }

    /// Fragt bei Bedarf um Erlaubnis. `nil`, wenn sie fehlt.
    @MainActor
    func register() async throws -> Registration? {
        guard isAvailable else { throw PushError.unavailable }
        guard try await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .badge, .sound])
        else { return nil }

        if Messaging.messaging().apnsToken == nil {
            try await withCheckedThrowingContinuation { continuation in
                waiting.append(continuation)
                UIApplication.shared.registerForRemoteNotifications()
                DispatchQueue.main.asyncAfter(deadline: .now() + 15) { [weak self] in
                    self?.resumeWaiting(with: .failure(PushError.timeout))
                }
            }
        }
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            Messaging.messaging().register { error in
                if let error { continuation.resume(throwing: error) } else { continuation.resume() }
            }
        }
        let keys = try PushKeys.loadOrCreate()
        let token = try await Installations.installations().installationID()
        Messaging.messaging().isAutoInitEnabled = true
        defaults.set(true, forKey: Self.enabledKey)
        defaults.set(token, forKey: Self.registeredKey)
        return Registration(token: token, keys: keys)
    }

    func currentToken() async throws -> String? {
        guard isAvailable, isEnabled else { return nil }
        return try await Installations.installations().installationID()
    }

    /// Schaltet aus und verwirft die Schlüssel; noch unterwegs befindliche Mitteilungen bleiben unlesbar.
    @MainActor
    func unregister() async {
        defaults.removeObject(forKey: Self.enabledKey)
        defaults.removeObject(forKey: Self.registeredKey)
        PushKeys.delete()
        UNUserNotificationCenter.current().removeAllDeliveredNotifications()
        UIApplication.shared.unregisterForRemoteNotifications()
        guard isAvailable else { return }
        Messaging.messaging().isAutoInitEnabled = false
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            // Der Schalter ist schon aus; ob Firebase es jetzt oder später erfährt, ist egal.
            Messaging.messaging().unregister { _ in continuation.resume() }
        }
    }

    /// Für den Wechsel des Servers. Die Kennung bei Firebase wird gelöscht, damit der
    /// bisherige Server dieses Gerät nicht mehr erreicht, auch wenn der neue
    /// Mitteilungen einschaltet.
    @MainActor
    func leaveServer() async {
        await unregister()
        guard isAvailable else { return }
        try? await Installations.installations().delete()
    }

    // MARK: Apple

    @MainActor
    func didRegister(deviceToken: Data) {
        guard isAvailable else { return }
        Messaging.messaging().apnsToken = deviceToken
        resumeWaiting(with: .success(()))
    }

    @MainActor
    func didFailToRegister(_ error: Error) {
        resumeWaiting(with: .failure(error))
    }

    private func resumeWaiting(with result: Result<Void, Error>) {
        let continuations = waiting
        waiting = []
        continuations.forEach { $0.resume(with: result) }
    }

    // MARK: Firebase

    /// Kommt bei jedem Start, auch mit unveränderter Kennung.
    func messaging(_ messaging: Messaging, didReceiveRegistration installationId: String?) {
        guard let installationId, isEnabled, defaults.string(forKey: Self.registeredKey) != installationId else { return }
        defaults.set(installationId, forKey: Self.registeredKey)
        DispatchQueue.main.async { self.onRegistrationChanged?() }
    }

    // MARK: Mitteilungen

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .list, .sound])
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        if response.actionIdentifier == UNNotificationDefaultActionIdentifier {
            let info = response.notification.request.content.userInfo
            var data: [String: Any] = ["url": info["url"] as? String ?? "/notifications"]
            if let group = info["stammtischId"] as? String { data["stammtischId"] = group }
            DispatchQueue.main.async { self.opened(data) }
        }
        completionHandler()
    }

    private func opened(_ data: [String: Any]) {
        if let onOpened { onOpened(data) } else { pendingTap = data }
    }
}
