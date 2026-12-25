import Capacitor
import WebKit

/// Lässt die Anmeldeseiten von Keycloak in der App laufen, statt sie in Safari zu
/// öffnen. Bewusst nicht über `allowNavigation`: Damit dürften diese Seiten auch die
/// Plugins der App aufrufen.
@objc(VereintAuthHostPlugin)
final class AuthHostPlugin: CAPInstancePlugin, CAPBridgedPlugin {
    let identifier = "VereintAuthHostPlugin"
    let jsName = "VereintAuthHost"
    let pluginMethods: [CAPPluginMethod] = []
    /// Host der Anmeldung beim gewählten Server.
    var authHost: String?

    override func shouldOverrideLoad(_ navigationAction: WKNavigationAction) -> NSNumber? {
        guard let url = navigationAction.request.url,
              navigationAction.targetFrame != nil,
              let authHost = authHost,
              NavigationGuard.belongsToApp(url, hosts: [authHost])
        else { return nil }
        return false
    }
}
