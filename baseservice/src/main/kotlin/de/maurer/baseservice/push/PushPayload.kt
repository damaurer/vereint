package de.maurer.baseservice.push

import com.fasterxml.jackson.databind.ObjectMapper
import java.security.MessageDigest
import java.util.Base64

/** Inhalt einer Push-Nachricht, gleich für Browser ([VapidPushSender]) und native Apps ([FcmPushSender]). */
internal object PushPayload {

    private const val MAX_TITLE_LENGTH = 120
    private const val MAX_BODY_LENGTH = 400
    private val urlEncoder: Base64.Encoder = Base64.getUrlEncoder().withoutPadding()

    /** JSON für das Gerät; Texte gekürzt, damit die Nutzlast klein bleibt (max. ca. 4 KB). */
    fun of(message: PushMessage, objectMapper: ObjectMapper): ByteArray {
        val payload = linkedMapOf<String, Any>(
            "title" to truncate(message.title, MAX_TITLE_LENGTH),
            "body" to truncate(message.body, MAX_BODY_LENGTH),
            "type" to message.type
        )
        message.link?.takeIf { it.startsWith("/") && !it.startsWith("//") }?.let { payload["url"] = it }
        message.stammtischId?.let { payload["stammtischId"] = it }
        message.tag?.let { payload["tag"] = it }
        message.notificationId?.let { payload["notificationId"] = it }
        return objectMapper.writeValueAsBytes(payload)
    }

    /**
     * Kennung zum Ersetzen noch nicht zugestellter Nachrichten. `Topic` darf
     * höchstens 32 Zeichen aus dem base64url-Alphabet enthalten (RFC 8030); der
     * Hash verrät dem Push-Dienst außerdem nicht, um welches Gespräch es geht.
     */
    fun topicOf(tag: String?): String? {
        if (tag.isNullOrBlank()) return null
        val digest = MessageDigest.getInstance("SHA-256").digest(tag.toByteArray())
        return urlEncoder.encodeToString(digest.copyOf(24))
    }

    private fun truncate(value: String, max: Int): String =
        if (value.length > max) value.take(max - 1) + "…" else value
}
