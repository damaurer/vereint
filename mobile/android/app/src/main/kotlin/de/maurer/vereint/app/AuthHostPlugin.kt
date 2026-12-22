package de.maurer.vereint.app

import android.net.Uri
import com.getcapacitor.Plugin
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Lässt die Anmeldeseiten von Keycloak in der App laufen, statt sie im Browser
 * zu öffnen. Bewusst nicht über `allowNavigation`: Damit dürften diese Seiten
 * auch die Plugins der App aufrufen.
 */
@CapacitorPlugin(name = "VereintAuthHost")
class AuthHostPlugin : Plugin() {
    override fun shouldOverrideLoad(url: Uri): Boolean? =
        if (url.scheme == "https" && url.host == ServerStore.current(context)?.authHost) false else null
}
