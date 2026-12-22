package de.maurer.baseservice.push

import com.fasterxml.jackson.databind.ObjectMapper
import org.slf4j.LoggerFactory
import java.net.URI
import java.net.URLEncoder
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.security.KeyFactory
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.PKCS8EncodedKeySpec
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.util.Base64

/** Ein Gerät mit der iOS-App: Kennung bei Firebase und der öffentliche Schlüssel, den die App erzeugt hat. */
data class DevicePushTarget(
    val deviceId: String,
    val token: String,
    val p256dh: String,
    val auth: String
)

/** Versand an die iOS-App: direkt an Firebase, über die Weiterleitung eines anderen Servers oder gar nicht. */
interface DevicePushSender {
    /** Firebase-Projekt, an das dieser Server selbst sendet. Nur eine damit gebaute App bekommt etwas. */
    val projectId: String? get() = null
    fun isEnabled(): Boolean
    fun send(target: DevicePushTarget, message: PushMessage): PushDeliveryResult
}

object NoOpDevicePushSender : DevicePushSender {
    override fun isEnabled() = false
    override fun send(target: DevicePushTarget, message: PushMessage) =
        PushDeliveryResult(target.deviceId, success = false, error = "device-push-disabled")
}

/** Fertig verschlüsselte Mitteilung für ein Gerät; mehr als das sieht weder Firebase noch eine Weiterleitung. */
data class EncryptedPush(
    val fid: String,
    /** RFC-8291-Nachricht, Base64. */
    val enc: String,
    /** Ersetzt noch nicht zugestellte Mitteilungen mit gleichem Wert, z. B. je Chat. */
    val topic: String?,
    val ttlSeconds: Long
) {
    companion object {
        /** Längste Aufbewahrung bei Firebase: vier Wochen. */
        const val MAX_TTL_SECONDS = 2_419_200L

        fun of(target: DevicePushTarget, message: PushMessage, ttlSeconds: Long, objectMapper: ObjectMapper): EncryptedPush {
            val encrypted = WebPushEncryption.encrypt(PushPayload.of(message, objectMapper), target.p256dh, target.auth)
            return EncryptedPush(
                fid = target.token,
                enc = Base64.getEncoder().encodeToString(encrypted),
                topic = PushPayload.topicOf(message.tag),
                ttlSeconds = ttlSeconds.coerceIn(0, MAX_TTL_SECONDS)
            )
        }
    }
}

/**
 * Versand an die iOS-App über die HTTP-v1-Schnittstelle von Firebase Cloud
 * Messaging; Firebase reicht die Nachricht an Apple weiter. Android und Browser
 * erreicht der [VapidPushSender].
 *
 * Der Inhalt ist wie beim Web Push nach RFC 8291 mit einem Schlüssel des Geräts
 * verschlüsselt ([WebPushEncryption]) und steht Base64-kodiert im Feld `enc`.
 * Google und Apple sehen weder Text noch Ziel. iOS verlangt einen sichtbaren
 * Hinweis; er bleibt neutral, bis die Erweiterung der App ihn durch den
 * entschlüsselten Text ersetzt.
 */
class FcmPushSender(
    properties: FcmProperties,
    private val objectMapper: ObjectMapper,
    private val ttlSeconds: Long,
    private val httpClient: HttpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build(),
    private val clock: Clock = Clock.systemUTC(),
    private val messagingUrl: String = "https://fcm.googleapis.com"
) : DevicePushSender {

    private val log = LoggerFactory.getLogger(FcmPushSender::class.java)
    private val account = ServiceAccount.parse(properties.serviceAccount, objectMapper)
    override val projectId = properties.projectId.ifBlank { account.projectId }
    private var accessToken: AccessToken? = null

    init {
        require(projectId.isNotBlank()) { "FCM_PROJECT_ID is missing" }
    }

    override fun isEnabled(): Boolean = true

    override fun send(target: DevicePushTarget, message: PushMessage): PushDeliveryResult =
        send(target.deviceId, EncryptedPush.of(target, message, ttlSeconds, objectMapper))

    /** [reference] kennzeichnet die Sendung im Ergebnis und im Log. */
    fun send(reference: String, push: EncryptedPush): PushDeliveryResult {
        return try {
            val body = objectMapper.writeValueAsBytes(messageOf(push))
            var response = post(body)
            if (response.statusCode() == 401) {
                // Zugriffstoken vorzeitig ungültig (z. B. Schlüssel gewechselt): einmal neu holen.
                synchronized(this) { accessToken = null }
                response = post(body)
            }
            val status = response.statusCode()
            when {
                status in 200..299 -> PushDeliveryResult(reference, success = true, statusCode = status)
                // Nur `UNREGISTERED` heißt: App entfernt oder Token abgelaufen. Ein 404 ohne diesen
                // Code kommt von einer falschen Projekt-ID und darf keine Geräte löschen.
                status == 404 && response.body().contains("UNREGISTERED") ->
                    PushDeliveryResult(reference, success = false, statusCode = status, gone = true)
                else -> PushDeliveryResult(reference, success = false, statusCode = status)
            }
        } catch (ex: Exception) {
            if (ex is InterruptedException) Thread.currentThread().interrupt()
            log.warn("fcm delivery error push={}: {}", reference, ex.message)
            PushDeliveryResult(reference, success = false, error = ex.javaClass.simpleName)
        }
    }

    private fun post(body: ByteArray): HttpResponse<String> = httpClient.send(
        HttpRequest.newBuilder(URI.create("$messagingUrl/v1/projects/$projectId/messages:send"))
            .timeout(Duration.ofSeconds(15))
            .header("Authorization", "Bearer ${accessToken()}")
            .header("Content-Type", "application/json")
            .POST(HttpRequest.BodyPublishers.ofByteArray(body))
            .build(),
        HttpResponse.BodyHandlers.ofString()
    )

    internal fun messageOf(push: EncryptedPush): Map<String, Any> {
        val apnsHeaders = linkedMapOf(
            "apns-priority" to "10",
            "apns-expiration" to clock.instant().plusSeconds(push.ttlSeconds).epochSecond.toString()
        )
        push.topic?.let { apnsHeaders["apns-collapse-id"] = it }
        return mapOf(
            "message" to mapOf(
                // Kennung der Firebase-Installation; löst die alten Registrierungstoken (`token`) ab.
                "fid" to push.fid,
                "data" to mapOf("enc" to push.enc),
                "apns" to mapOf(
                    "headers" to apnsHeaders,
                    "payload" to mapOf(
                        "aps" to mapOf(
                            "alert" to mapOf("title" to "Vereint", "body" to "Neue Mitteilung"),
                            "mutable-content" to 1,
                            "sound" to "default"
                        )
                    )
                )
            )
        )
    }

    /** Zugriffstoken von Google, bis kurz vor Ablauf wiederverwendet. */
    @Synchronized
    private fun accessToken(): String {
        val now = clock.instant()
        accessToken?.takeIf { it.expiresAt.isAfter(now.plusSeconds(60)) }?.let { return it.value }

        val form = "grant_type=" + URLEncoder.encode("urn:ietf:params:oauth:grant-type:jwt-bearer", Charsets.UTF_8) +
            "&assertion=" + assertion(now)
        val response = httpClient.send(
            HttpRequest.newBuilder(URI.create(account.tokenUri))
                .timeout(Duration.ofSeconds(15))
                .header("Content-Type", "application/x-www-form-urlencoded")
                .POST(HttpRequest.BodyPublishers.ofString(form))
                .build(),
            HttpResponse.BodyHandlers.ofString()
        )
        check(response.statusCode() == 200) { "token request failed with status ${response.statusCode()}" }
        val json = objectMapper.readTree(response.body())
        val token = AccessToken(
            json.path("access_token").asText(),
            now.plusSeconds(json.path("expires_in").asLong(3600))
        )
        check(token.value.isNotBlank()) { "token response without access_token" }
        accessToken = token
        return token.value
    }

    /** Mit dem Schlüssel des Dienstkontos signierte Anfrage (RFC 7523). */
    private fun assertion(now: Instant): String {
        val header = mapOf("alg" to "RS256", "typ" to "JWT", "kid" to account.keyId)
        val claims = mapOf(
            "iss" to account.clientEmail,
            "scope" to SCOPE,
            "aud" to account.tokenUri,
            "iat" to now.epochSecond,
            "exp" to now.plusSeconds(3600).epochSecond
        )
        val input = "${encode(objectMapper.writeValueAsBytes(header))}.${encode(objectMapper.writeValueAsBytes(claims))}"
        val signature = Signature.getInstance("SHA256withRSA").apply {
            initSign(account.privateKey)
            update(input.toByteArray())
        }.sign()
        return "$input.${encode(signature)}"
    }

    private fun encode(bytes: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)

    private class AccessToken(val value: String, val expiresAt: Instant)

    private class ServiceAccount(
        val projectId: String,
        val clientEmail: String,
        val keyId: String,
        val tokenUri: String,
        val privateKey: PrivateKey
    ) {
        companion object {
            /** Ungültige Werte brechen den Start ab, ohne den Schlüssel ins Log zu schreiben. */
            fun parse(value: String, objectMapper: ObjectMapper): ServiceAccount {
                try {
                    val text = value.trim()
                    val json = if (text.startsWith("{")) text else String(Base64.getMimeDecoder().decode(text))
                    val node = objectMapper.readTree(json)
                    val pem = node.path("private_key").asText().replace(Regex("-----[A-Z ]+-----"), "")
                    val key = KeyFactory.getInstance("RSA")
                        .generatePrivate(PKCS8EncodedKeySpec(Base64.getMimeDecoder().decode(pem)))
                    val email = node.path("client_email").asText()
                    require(email.isNotBlank())
                    return ServiceAccount(
                        projectId = node.path("project_id").asText(),
                        clientEmail = email,
                        keyId = node.path("private_key_id").asText(),
                        tokenUri = node.path("token_uri").asText().ifBlank { "https://oauth2.googleapis.com/token" },
                        privateKey = key
                    )
                } catch (ex: Exception) {
                    // Ohne Ursache: Meldungen des JSON-Parsers können Teile des Schlüssels enthalten.
                    throw IllegalArgumentException(
                        "FCM_SERVICE_ACCOUNT is not a valid service account key (${ex.javaClass.simpleName})"
                    )
                }
            }
        }
    }

    companion object {
        private const val SCOPE = "https://www.googleapis.com/auth/firebase.messaging"
    }
}
