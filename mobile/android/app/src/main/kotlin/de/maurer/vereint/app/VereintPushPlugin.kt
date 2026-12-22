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
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.tasks.Task
import com.google.firebase.FirebaseApp
import com.google.firebase.installations.FirebaseInstallations
import com.google.firebase.messaging.FirebaseMessaging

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
                .put("available", isAvailable())
                .put("permission", permission())
                .put("enabled", PushDevice.isEnabled(context))
        )
    }

    @PluginMethod
    fun register(call: PluginCall) {
        if (!isAvailable()) {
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
        val messaging = FirebaseMessaging.getInstance()
        messaging.register()
            .onSuccessTask { installationId() }
            .addOnSuccessListener { token ->
                messaging.isAutoInitEnabled = true
                PushDevice.enable(context)
                PushDevice.rememberId(context, token)
                val (p256dh, auth) = PushDevice.publicKeys(context)
                call.resolve(
                    JSObject()
                        .put("permission", "granted")
                        .put("registration", JSObject().put("token", token).put("p256dh", p256dh).put("auth", auth))
                )
            }
            .addOnFailureListener { call.reject("registration failed", it) }
    }

    @PluginMethod
    fun currentToken(call: PluginCall) {
        if (!isAvailable() || !PushDevice.isEnabled(context)) {
            call.resolve()
            return
        }
        installationId()
            .addOnSuccessListener { call.resolve(JSObject().put("token", it)) }
            .addOnFailureListener { call.reject("no token", it) }
    }

    @PluginMethod
    fun unregister(call: PluginCall) {
        PushDevice.disable(context)
        NotificationManagerCompat.from(context).cancelAll()
        if (!isAvailable()) {
            call.resolve()
            return
        }
        val messaging = FirebaseMessaging.getInstance()
        messaging.isAutoInitEnabled = false
        // Der Schalter ist schon aus; ob Google die Abmeldung jetzt oder später erfährt, ist egal.
        messaging.unregister().addOnCompleteListener { call.resolve() }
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

    private fun installationId(): Task<String> = FirebaseInstallations.getInstance().id

    private fun isAvailable(): Boolean =
        FirebaseApp.getApps(context).isNotEmpty() &&
            GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context) == ConnectionResult.SUCCESS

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
