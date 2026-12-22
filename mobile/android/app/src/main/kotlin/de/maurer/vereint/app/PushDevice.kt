package de.maurer.vereint.app

import android.content.Context
import android.content.SharedPreferences
import android.util.Base64
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.edit
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.installations.FirebaseInstallations
import com.google.firebase.messaging.FirebaseMessaging
import org.json.JSONObject
import java.security.KeyFactory
import java.security.interfaces.ECPublicKey
import java.security.spec.PKCS8EncodedKeySpec
import java.security.SecureRandom

/** Schalter und Schlüssel dieses Geräts für Mitteilungen. Der private Schlüssel verlässt das Gerät nie. */
object PushDevice {

    private const val ENABLED = "enabled"
    private const val REGISTERED_ID = "registeredId"
    private const val PRIVATE_KEY = "privateKey"
    private const val PUBLIC_POINT = "p256dh"
    private const val AUTH = "auth"
    private const val URL_SAFE = Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP

    /** Ohne Firebase-Werte beim Bauen bietet die App keine Mitteilungen an. */
    fun initialize(context: Context) {
        if (BuildConfig.FIREBASE_APP_ID.isEmpty() || FirebaseApp.getApps(context).isNotEmpty()) return
        FirebaseApp.initializeApp(
            context,
            FirebaseOptions.Builder()
                .setProjectId(BuildConfig.FIREBASE_PROJECT_ID)
                .setGcmSenderId(BuildConfig.FIREBASE_SENDER_ID)
                .setApiKey(BuildConfig.FIREBASE_API_KEY)
                .setApplicationId(BuildConfig.FIREBASE_APP_ID)
                .build()
        )
    }

    fun isEnabled(context: Context): Boolean = store(context).getBoolean(ENABLED, false)

    fun enable(context: Context) = store(context).edit { putBoolean(ENABLED, true) }

    /** Merkt sich die Kennung bei Firebase und meldet, ob sie neu ist. */
    @Synchronized
    fun rememberId(context: Context, id: String): Boolean {
        val store = store(context)
        if (store.getString(REGISTERED_ID, null) == id) return false
        store.edit { putString(REGISTERED_ID, id) }
        return true
    }

    /** Schaltet aus und verwirft die Schlüssel; noch unterwegs befindliche Nachrichten bleiben unlesbar. */
    fun disable(context: Context) = store(context).edit { clear() }

    /**
     * Für den Wechsel des Servers. Die Kennung bei Firebase wird gelöscht, damit der
     * bisherige Server dieses Gerät nicht mehr erreicht, auch wenn der neue
     * Mitteilungen einschaltet.
     */
    fun leaveServer(context: Context) {
        disable(context)
        NotificationManagerCompat.from(context).cancelAll()
        if (FirebaseApp.getApps(context).isEmpty()) return
        val messaging = FirebaseMessaging.getInstance()
        messaging.isAutoInitEnabled = false
        messaging.unregister().addOnCompleteListener { FirebaseInstallations.getInstance().delete() }
    }

    /** Öffentlicher Schlüssel und Geheimnis, beim ersten Aufruf neu erzeugt. */
    @Synchronized
    fun publicKeys(context: Context): Pair<String, String> {
        val store = store(context)
        if (!store.contains(PRIVATE_KEY)) {
            val keys = PushCrypto.newKeyPair()
            val auth = ByteArray(16).also { SecureRandom().nextBytes(it) }
            store.edit {
                putString(PRIVATE_KEY, encode(keys.private.encoded))
                putString(PUBLIC_POINT, encode(PushCrypto.encodePoint(keys.public as ECPublicKey)))
                putString(AUTH, encode(auth))
            }
        }
        return store.getString(PUBLIC_POINT, "")!! to store.getString(AUTH, "")!!
    }

    fun decrypt(context: Context, encrypted: String): JSONObject {
        val store = store(context)
        val privateKey = KeyFactory.getInstance("EC")
            .generatePrivate(PKCS8EncodedKeySpec(decode(store.getString(PRIVATE_KEY, "")!!)))
        val plain = PushCrypto.decrypt(
            Base64.decode(encrypted, Base64.DEFAULT),
            privateKey,
            decode(store.getString(PUBLIC_POINT, "")!!),
            decode(store.getString(AUTH, "")!!)
        )
        return JSONObject(String(plain, Charsets.UTF_8))
    }

    private fun store(context: Context): SharedPreferences =
        context.getSharedPreferences("vereint-push", Context.MODE_PRIVATE)

    private fun encode(bytes: ByteArray): String = Base64.encodeToString(bytes, URL_SAFE)

    private fun decode(value: String): ByteArray = Base64.decode(value, URL_SAFE)
}
