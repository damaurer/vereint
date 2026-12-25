package de.maurer.vereint.app

import android.Manifest
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationManagerCompat
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback

/** Mitteilungen auf diesem Gerät ein- und ausschalten. Gegenstück: `native-plugins.ts` im webservice. */
@CapacitorPlugin(
    name = "VereintPush",
    permissions = [Permission(alias = VereintPushPlugin.ALIAS, strings = [Manifest.permission.POST_NOTIFICATIONS])]
)
class VereintPushPlugin : Plugin() {

    override fun load() {
        instance = this
    }

    override fun handleOnDestroy() {
        if (instance === this) instance = null
        super.handleOnDestroy()
    }

    @PluginMethod
    fun status(call: PluginCall) {
        call.resolve(
            JSObject()
                .put("available", PushDevice.isAvailable(context))
                .put("permission", permission())
                .put("enabled", PushDevice.isEnabled(context))
        )
    }

    @PluginMethod
    fun register(call: PluginCall) {
        if (!PushDevice.isAvailable(context)) {
            call.reject("push not available", "unavailable")
            return
        }
        if (permission() == "prompt") requestPermissionForAlias(ALIAS, call, "permissionAnswered")
        else registerWithPermission(call)
    }

    @PermissionCallback
    private fun permissionAnswered(call: PluginCall) = registerWithPermission(call)

    private fun registerWithPermission(call: PluginCall) {
        if (permission() != "granted") {
            call.resolve(JSObject().put("permission", "denied"))
            return
        }
        PushDevice.register(activity, call.getString("vapidKey").orEmpty()) { endpoint ->
            val keys = endpoint?.pubKeySet
            if (keys == null) {
                call.reject("registration failed")
                return@register
            }
            call.resolve(
                JSObject()
                    .put("permission", "granted")
                    .put(
                        "registration",
                        JSObject().put("token", endpoint.url).put("p256dh", keys.pubKey).put("auth", keys.auth)
                    )
            )
        }
    }

    @PluginMethod
    fun currentToken(call: PluginCall) {
        call.resolve(JSObject().put("token", PushDevice.endpoint(context)))
    }

    @PluginMethod
    fun unregister(call: PluginCall) {
        PushDevice.disable(context)
        call.resolve()
    }

    fun registrationChanged() {
        notifyListeners("tokenChanged", JSObject())
    }

    override fun handleOnNewIntent(intent: Intent) {
        super.handleOnNewIntent(intent)
        if (intent.action != ACTION_OPEN) return
        // Aus der Liste der letzten Apps kommt derselbe Intent noch einmal; das ist kein neuer Tipp.
        val replayed = intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
        val url = intent.getStringExtra(EXTRA_URL)
        intent.action = Intent.ACTION_MAIN
        if (replayed || url == null) return
        val data = JSObject().put("url", url)
        intent.getStringExtra(EXTRA_GROUP)?.takeIf { it.isNotEmpty() }?.let { data.put("stammtischId", it) }
        notifyListeners("opened", data, true)
    }

    private fun permission(): String {
        val switchedOn = NotificationManagerCompat.from(context).areNotificationsEnabled()
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return if (switchedOn) "granted" else "denied"
        return when (getPermissionState(ALIAS)) {
            PermissionState.GRANTED -> if (switchedOn) "granted" else "denied"
            PermissionState.DENIED -> "denied"
            else -> "prompt"
        }
    }

    companion object {
        const val ALIAS = "notifications"
        const val ACTION_OPEN = "de.maurer.vereint.app.OPEN"
        const val EXTRA_URL = "url"
        const val EXTRA_GROUP = "stammtischId"

        /** Nur gesetzt, solange die Web-App läuft. */
        @Volatile
        var instance: VereintPushPlugin? = null
            private set
    }
}
