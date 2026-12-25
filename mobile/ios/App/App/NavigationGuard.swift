import Capacitor
import UIKit
import WebKit

/// Sitzt vor dem Delegate von Capacitor und ändert zwei Dinge: Abgebrochene
/// Seitenaufrufe zeigen nicht die Offline-Seite, und Links, die ein neues Fenster
/// öffnen, bleiben in der App, wenn sie zur App oder zur Anmeldung gehören.
/// Alles andere geht unverändert an Capacitor.
final class NavigationGuard: NSObject, WKNavigationDelegate, WKUIDelegate {
    private let handler: WebViewDelegationHandler
    private weak var presenter: UIViewController?
    /// Host des Servers und der Anmeldung; leer, solange die Auswahl offen ist.
    private let hosts: [String]

    init(handler: WebViewDelegationHandler, presenter: UIViewController, hosts: [String]) {
        self.hosts = hosts
        self.handler = handler
        self.presenter = presenter
    }

    override func responds(to selector: Selector!) -> Bool {
        super.responds(to: selector) || handler.responds(to: selector)
    }

    override func forwardingTarget(for selector: Selector!) -> Any? {
        handler.responds(to: selector) ? handler : super.forwardingTarget(for: selector)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        guard !Self.isCancellation(error) else { return }
        handler.webView(webView, didFail: navigation, withError: error)
    }

    func webView(
        _ webView: WKWebView,
        didFailProvisionalNavigation navigation: WKNavigation!,
        withError error: Error
    ) {
        guard !Self.isCancellation(error) else { return }
        handler.webView(webView, didFailProvisionalNavigation: navigation, withError: error)
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        guard let url = navigationAction.request.url else { return nil }
        guard Self.belongsToApp(url, hosts: hosts), let presenter else {
            UIApplication.shared.open(url)
            return nil
        }
        let popup = PopupViewController(configuration: configuration, hosts: hosts)
        presenter.present(UINavigationController(rootViewController: popup), animated: true)
        return popup.webView
    }

    /// Doppeltipp, Weiterleitung während des Ladens oder ein Link in eine andere App
    /// (WebKit 102): kein Fehler, den jemand sehen sollte.
    static func isCancellation(_ error: Error) -> Bool {
        let error = error as NSError
        return (error.domain == NSURLErrorDomain && error.code == NSURLErrorCancelled)
            || (error.domain == "WebKitErrorDomain" && error.code == 102)
    }

    static func belongsToApp(_ url: URL, hosts: [String]) -> Bool {
        url.scheme == "https" && url.user == nil && url.host.map(hosts.contains) == true
    }
}

/// Fenster in der App für Links mit `target="_blank"`, z. B. Rechtstexte oder die
/// Kontoverwaltung. Es teilt die Anmeldung, hat aber keinen Zugriff auf die Plugins.
private final class PopupViewController: UIViewController, WKNavigationDelegate, WKUIDelegate {
    let webView: WKWebView
    private let hosts: [String]

    init(configuration: WKWebViewConfiguration, hosts: [String]) {
        self.hosts = hosts
        configuration.userContentController = WKUserContentController()
        webView = WKWebView(frame: .zero, configuration: configuration)
        super.init(nibName: nil, bundle: nil)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        navigationItem.rightBarButtonItem = UIBarButtonItem(
            systemItem: .done,
            primaryAction: UIAction { [weak self] _ in self?.dismiss(animated: true) }
        )
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func loadView() {
        view = webView
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
    ) {
        let mainFrame = navigationAction.targetFrame?.isMainFrame ?? true
        guard mainFrame, let url = navigationAction.request.url, url.absoluteString != "about:blank",
              !NavigationGuard.belongsToApp(url, hosts: hosts)
        else {
            decisionHandler(.allow)
            return
        }
        UIApplication.shared.open(url)
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        title = webView.title
    }

    func webViewDidClose(_ webView: WKWebView) {
        dismiss(animated: true)
    }
}
