import Capacitor

/// Mitteilungen auf diesem Gerät ein- und ausschalten. Gegenstück: `native-plugins.ts` im webservice.
@objc(VereintPushPlugin)
final class VereintPushPlugin: CAPInstancePlugin, CAPBridgedPlugin {
    let identifier = "VereintPushPlugin"
    let jsName = "VereintPush"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "register", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "currentToken", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "unregister", returnType: CAPPluginReturnPromise)
    ]

    private let push = PushCenter.shared

    override func load() {
        push.onRegistrationChanged = { [weak self] in
            self?.notifyListeners("tokenChanged", data: [:])
        }
        push.onOpened = { [weak self] data in
            self?.notifyListeners("opened", data: data, retainUntilConsumed: true)
        }
    }

    @objc func status(_ call: CAPPluginCall) {
        Task {
            call.resolve([
                "available": push.isAvailable,
                "projectId": AppSettings.firebaseProjectID,
                "permission": await push.permission(),
                "enabled": push.isEnabled
            ])
        }
    }

    @objc func register(_ call: CAPPluginCall) {
        Task {
            do {
                guard let registration = try await push.register() else {
                    call.resolve(["permission": "denied"])
                    return
                }
                call.resolve([
                    "permission": "granted",
                    "registration": [
                        "token": registration.token,
                        "p256dh": try registration.keys.publicPoint.base64URL,
                        "auth": registration.keys.auth.base64URL
                    ]
                ])
            } catch PushCenter.PushError.unavailable {
                call.reject("push not available", "unavailable")
            } catch {
                call.reject("registration failed", nil, error)
            }
        }
    }

    @objc func currentToken(_ call: CAPPluginCall) {
        Task {
            do {
                if let token = try await push.currentToken() { call.resolve(["token": token]) } else { call.resolve() }
            } catch {
                call.reject("no token", nil, error)
            }
        }
    }

    @objc func unregister(_ call: CAPPluginCall) {
        Task {
            await push.unregister()
            call.resolve()
        }
    }
}
