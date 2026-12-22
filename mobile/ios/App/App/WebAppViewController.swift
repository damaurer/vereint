import Capacitor
import UIKit
import WebKit

/// Zeigt die Web-App und stellt vor dem ersten Laden die Anmeldung wieder her.
final class WebAppViewController: CAPBridgeViewController {
    private var navigationGuard: NavigationGuard?
    private var vault: SessionVault?

    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(AuthHostPlugin())
        bridge?.registerPluginInstance(VereintDevicePlugin())
        bridge?.registerPluginInstance(VereintPushPlugin())

        guard let webView else { return }
        webView.allowsBackForwardNavigationGestures = true
        if let handler = webView.navigationDelegate as? WebViewDelegationHandler {
            // Die WebView hält ihre Delegates nur schwach, daher die Eigenschaft.
            let navigationGuard = NavigationGuard(handler: handler, presenter: self)
            self.navigationGuard = navigationGuard
            webView.navigationDelegate = navigationGuard
            webView.uiDelegate = navigationGuard
        }
        vault = SessionVault(
            cookies: webView.configuration.websiteDataStore.httpCookieStore,
            host: AppSettings.appHost,
            keychain: KeychainStore(service: "session")
        )
    }

    /// Ruft `super` bewusst nicht auf: Capacitor lädt dort sofort die Startseite,
    /// die ohne die wiederhergestellten Cookies auf der Anmeldung landete.
    override func viewDidLoad() {
        Task { @MainActor in
            await restoreSession()
            loadWebView()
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
