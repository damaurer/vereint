package de.maurer.vereint.app

import android.webkit.CookieManager
import android.webkit.WebStorage
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Auswahl des Servers. Gegenstücke: `mobile/www/server-choice.js` und
 * `native-plugins.ts` im webservice.
 *
 * Verbinden kann nur die Auswahlseite, die in der App selbst liegt. Die Web-App
 * eines Servers kann die Auswahl öffnen, die App aber nicht umlenken.
 */
@CapacitorPlugin(name = "VereintServer")
class VereintServerPlugin : Plugin() {

    @PluginMethod
    fun status(call: PluginCall) {
        call.resolve(
            JSObject()
                .put("current", ServerStore.current(context)?.origin)
                .put("link", ServerStore.link)
        )
    }

    @PluginMethod
    fun choose(call: PluginCall) {
        ServerStore.openChoice()
        restart(call)
    }

    @PluginMethod
    fun cancel(call: PluginCall) {
        ServerStore.closeChoice()
        restart(call)
    }

    @PluginMethod
    fun connect(call: PluginCall) {
        val origin = ServerAddress.originOf(call.getString("origin"))
        val authHost = call.getString("authHost")
        if (bridge.serverUrl != null || origin == null || authHost == null || !ServerAddress.isHost(authHost)) {
            call.reject("not allowed", "denied")
            return
        }
        val previous = ServerStore.current(context)
        ServerStore.connect(context, ServerStore.Server(origin, authHost), call.getString("path"))
        activity.runOnUiThread {
            if (previous == null || previous.origin == origin) restart(call) else forget { restart(call) }
        }
    }

    /** Auf dem neuen Server soll nichts vom alten übrig sein, auch keine Mitteilungen. */
    private fun forget(done: () -> Unit) {
        PushDevice.leaveServer(context)
        WebStorage.getInstance().deleteAllData()
        bridge.webView.clearCache(true)
        CookieManager.getInstance().removeAllCookies { done() }
    }

    private fun restart(call: PluginCall) {
        call.resolve()
        activity.runOnUiThread { (activity as MainActivity).restart() }
    }
}
