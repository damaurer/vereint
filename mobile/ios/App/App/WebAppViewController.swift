import Capacitor
import UIKit
import WebKit

/// Zeigt die Web-App des gewählten Servers und stellt vor dem ersten Laden die Anmeldung
/// wieder her. Ohne Server zeigt sie die Auswahl.
final class WebAppViewController: CAPBridgeViewController {
    private var navigationGuard: NavigationGuard?
    private var vault: SessionVault?
    /// Bleibt für die Lebensdauer dieser WebView gleich; ein Wechsel baut eine neue auf.
    let server = ServerStore.shared.active

    override func instanceDescriptor() -> InstanceDescriptor {
        let descriptor = super.instanceDescriptor()
        descriptor.serverURL = server?.origin
        return descriptor
    }

    /// Vor dem Austausch gegen eine neue WebView.
    func stop() {
        vault?.stop()
        vault = nil
        webView?.stopLoading()
    }

    override func capacitorDidLoad() {
        let authHostPlugin = AuthHostPlugin()
        authHostPlugin.authHost = server?.authHost
        bridge?.registerPluginInstance(authHostPlugin)
        bridge?.registerPluginInstance(VereintDevicePlugin())
        bridge?.registerPluginInstance(VereintPushPlugin())
        bridge?.registerPluginInstance(VereintServerPlugin())

        guard let webView else { return }
        webView.allowsBackForwardNavigationGestures = true
        if let handler = webView.navigationDelegate as? WebViewDelegationHandler {
            // Die WebView hält ihre Delegates nur schwach, daher die Eigenschaft.
            let navigationGuard = NavigationGuard(
                handler: handler,
                presenter: self,
                hosts: server.map { [$0.host, $0.authHost] } ?? []
            )
            self.navigationGuard = navigationGuard
            webView.navigationDelegate = navigationGuard
            webView.uiDelegate = navigationGuard
        }
        guard let server else { return }
        vault = SessionVault(
            cookies: webView.configuration.websiteDataStore.httpCookieStore,
            host: server.host,
            keychain: SessionVault.defaultKeychain
        )
    }

    /// Ruft `super` bewusst nicht auf: Capacitor lädt dort sofort die Startseite,
    /// die ohne die wiederhergestellten Cookies auf der Anmeldung landete.
    override func viewDidLoad() {
        Task { @MainActor in
            await restoreSession()
            if let url = ServerStore.shared.takeStartURL() {
                webView?.load(URLRequest(url: url))
            } else {
                loadWebView()
            }
        }
    }

    /// Wartet höchstens drei Sekunden; die App soll auch bei einem Fehler starten.
    private func restoreSession() async {
        guard let vault else { return }
        await withCheckedContinuation { continuation in
            var waiting = true
            let finish = { @MainActor in
                guard waiting else { return }
                waiting = false
                continuation.resume()
            }
            Task { @MainActor in
                await vault.start()
                finish()
            }
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: 3_000_000_000)
                finish()
            }
        }
    }
}
