package de.maurer.vereint.app

import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import org.unifiedpush.android.connector.FailedReason
import org.unifiedpush.android.connector.PushService
import org.unifiedpush.android.connector.data.PushEndpoint
import org.unifiedpush.android.connector.data.PushMessage
import java.util.UUID

/** Zeigt eingehende Mitteilungen an, auch wenn die App nicht läuft. */
class VereintPushService : PushService() {

    override fun onMessage(message: PushMessage, instance: String) {
        if (!PushDevice.isEnabled(this)) return
        // Nicht lesbar, etwa nach einem Schlüsselwechsel: lieber ein neutraler Hinweis als gar keiner.
        val content = runCatching {
            check(message.decrypted) { "not decrypted" }
            JSONObject(String(message.content, Charsets.UTF_8))
        }.getOrElse {
            Log.w("VereintPush", "message not readable: ${it.javaClass.simpleName}")
            JSONObject()
        }
        show(content)
    }

    override fun onNewEndpoint(endpoint: PushEndpoint, instance: String) =
        PushDevice.onEndpoint(applicationContext, endpoint)

    override fun onRegistrationFailed(reason: FailedReason, instance: String) {
        Log.w("VereintPush", "registration failed: $reason")
        PushDevice.onRegistrationFailed()
    }

    /** Der Zustelldienst ist weg. Die Web-App meldet das Gerät beim nächsten Start neu an. */
    override fun onUnregistered(instance: String) {
        VereintPushPlugin.instance?.registrationChanged()
    }

    // Ohne Erlaubnis verwirft Android die Mitteilung stillschweigend; mehr ist nicht zu tun.
    @SuppressLint("MissingPermission")
    private fun show(content: JSONObject) {
        val manager = NotificationManagerCompat.from(this)
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL, getString(R.string.push_channel), NotificationManager.IMPORTANCE_HIGH)
        )
        val body = content.optString("body").ifEmpty { getString(R.string.push_fallback) }
        // Gleiche Kennung ersetzt die ältere Mitteilung, z. B. je Chat eine.
        val tag = content.optString("tag").ifEmpty { UUID.randomUUID().toString() }
        val intent = Intent(this, MainActivity::class.java)
            .setAction(VereintPushPlugin.ACTION_OPEN)
            .putExtra(VereintPushPlugin.EXTRA_URL, content.optString("url").ifEmpty { "/notifications" })
            .putExtra(VereintPushPlugin.EXTRA_GROUP, content.optString("stammtischId"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        manager.notify(
            tag,
            NOTIFICATION_ID,
            NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_notification)
                .setColor(ContextCompat.getColor(this, R.color.brand))
                .setContentTitle(content.optString("title").ifEmpty { getString(R.string.app_name) })
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(
                    PendingIntent.getActivity(
                        this,
                        tag.hashCode(),
                        intent,
                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                    )
                )
                .build()
        )
    }

    private companion object {
        const val CHANNEL = "vereint"
        const val NOTIFICATION_ID = 1
    }
}
