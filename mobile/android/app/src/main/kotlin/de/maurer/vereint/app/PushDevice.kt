package de.maurer.vereint.app

import android.app.Activity
import android.content.Context
import android.content.SharedPreferences
import android.os.Handler
import android.os.Looper
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.edit
import org.unifiedpush.android.connector.UnifiedPush
import org.unifiedpush.android.connector.data.PushEndpoint

/**
 * Mitteilungen auf diesem Gerät nach dem offenen Standard UnifiedPush: Der gewählte
 * Server schickt sie wie an einen Browser (Web Push mit seinem VAPID-Schlüssel),
 * niemand sonst ist beteiligt. Zugestellt werden sie von einer App wie ntfy, wenn
 * eine installiert ist, sonst von den Google-Play-Diensten.
 *
 * Schlüssel und Entschlüsselung liegen in der Bibliothek von UnifiedPush.
 */
object PushDevice {

    private const val ENABLED = "enabled"
    private const val ENDPOINT = "endpoint"
    private const val TIMEOUT_MS = 20_000L

    private val main = Handler(Looper.getMainLooper())

    /** Wartet auf die Antwort des Zustelldienstes; nur auf dem Hauptthread anfassen. */
    private var pending: ((PushEndpoint?) -> Unit)? = null
    private val timeout = Runnable { answer(null) }

    /** Ohne Google-Play-Dienste und ohne App wie ntfy kann niemand zustellen. */
    fun isAvailable(context: Context): Boolean = UnifiedPush.getDistributors(context).isNotEmpty()

    fun isEnabled(context: Context): Boolean = store(context).getBoolean(ENABLED, false)

    /** Adresse, an die der Server schickt; `null`, solange Mitteilungen aus sind. */
    fun endpoint(context: Context): String? = store(context).getString(ENDPOINT, null)

    /**
     * Meldet das Gerät an oder frischt die Anmeldung auf. Sind mehrere Zustelldienste
     * installiert, fragt Android einmal, welcher es sein soll. [done] bekommt `null`,
     * wenn es nicht geklappt hat.
     */
    fun register(activity: Activity, vapidKey: String, done: (PushEndpoint?) -> Unit) = main.post {
        answer(null)
        UnifiedPush.tryUseCurrentOrDefaultDistributor(activity) { found ->
            main.post {
                if (!found) {
                    done(null)
                    return@post
                }
                pending = done
                main.postDelayed(timeout, TIMEOUT_MS)
                runCatching { UnifiedPush.register(activity.applicationContext, vapid = vapidKey) }
                    .onFailure { answer(null) }
            }
        }
    }

    /** Der Zustelldienst nennt die Adresse, auch ungefragt, wenn sie sich geändert hat. */
    fun onEndpoint(context: Context, endpoint: PushEndpoint) {
        main.post {
            val waiting = pending != null
            if (!waiting && !isEnabled(context)) return@post
            val changed = endpoint(context) != endpoint.url
            store(context).edit {
                putBoolean(ENABLED, true)
                putString(ENDPOINT, endpoint.url)
            }
            // Läuft die Web-App gerade nicht, meldet sie die neue Adresse beim nächsten Start.
            if (waiting) answer(endpoint) else if (changed) VereintPushPlugin.instance?.registrationChanged()
        }
    }

    fun onRegistrationFailed() {
        main.post { answer(null) }
    }

    /**
     * Schaltet aus und verwirft Adresse und Schlüssel. Auch beim Wechsel des Servers:
     * Der bisherige erreicht dieses Gerät danach nicht mehr.
     */
    fun disable(context: Context) {
        UnifiedPush.unregister(context)
        store(context).edit { clear() }
        NotificationManagerCompat.from(context).cancelAll()
    }

    private fun answer(endpoint: PushEndpoint?) {
        main.removeCallbacks(timeout)
        val done = pending
        pending = null
        done?.invoke(endpoint)
    }

    private fun store(context: Context): SharedPreferences =
        context.getSharedPreferences("vereint-push", Context.MODE_PRIVATE)
}
