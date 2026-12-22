import Capacitor
import WebKit

/// Auswahl des Servers. Gegenstücke: `mobile/www/server-choice.js` und
/// `native-plugins.ts` im webservice.
///
/// Verbinden kann nur die Auswahlseite, die in der App selbst liegt. Die Web-App eines
/// Servers kann die Auswahl öffnen, die App aber nicht umlenken.
@objc(VereintServerPlugin)
final class VereintServerPlugin: CAPInstancePlugin, CAPBridgedPlugin {
    let identifier = "VereintServerPlugin"
    let jsName = "VereintServer"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "choose", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancel", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "connect", returnType: CAPPluginReturnPromise)
    ]

    @objc func status(_ call: CAPPluginCall) {
        Task { @MainActor in
            var result: [String: Any] = [:]
            if let current = ServerStore.shared.current { result["current"] = current.origin }
            if let link = ServerStore.shared.link { result["link"] = link }
            call.resolve(result)
        }
    }

    @objc func choose(_ call: CAPPluginCall) {
        Task { @MainActor in
            call.resolve()
            ServerStore.shared.openChoice()
        }
    }

    @objc func cancel(_ call: CAPPluginCall) {
        Task { @MainActor in
            call.resolve()
            ServerStore.shared.cancelChoice()
        }
    }

    @objc func connect(_ call: CAPPluginCall) {
        let origin = call.getString("origin") ?? ""
        let authHost = call.getString("authHost") ?? ""
        let path = call.getString("path")
        Task { @MainActor in
            guard let controller = bridge?.viewController as? WebAppViewController, controller.server == nil,
                  let server = ServerStore.Server(origin: origin, authHost: authHost)
            else {
                call.reject("not allowed", "denied")
                return
            }
            if let previous = ServerStore.shared.current, previous.origin != server.origin { await forget() }
            call.resolve()
            ServerStore.shared.connect(to: server, path: path)
        }
    }

    /// Auf dem neuen Server soll nichts vom alten übrig sein, auch keine Mitteilungen.
    @MainActor
    private func forget() async {
        Task { @MainActor in await PushCenter.shared.leaveServer() }
        SessionVault.forgetAll()
        await WKWebsiteDataStore.default().removeData(
            ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(),
            modifiedSince: .distantPast
        )
    }
}
