package de.maurer.baseservice.push

import com.fasterxml.jackson.databind.ObjectMapper
import org.slf4j.LoggerFactory
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration

/**
 * Versand an native Apps über den Server des App-Herausgebers.
 *
 * Google und Apple nehmen Mitteilungen für eine Store-App nur von deren
 * Herausgeber an. Ein Server, der die App nicht selbst herausgibt, reicht seine
 * Mitteilungen deshalb an die Weiterleitung dort (`PushRelayController`). Der
 * Inhalt ist schon für das Gerät verschlüsselt; die Weiterleitung sieht nur die
 * Kennung der Installation, Größe und Zeitpunkt.
 */
class RelayPushSender(
    baseUrl: String,
    private val objectMapper: ObjectMapper,
    private val ttlSeconds: Long,
    private val httpClient: HttpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build()
) : DevicePushSender {

    private val log = LoggerFactory.getLogger(RelayPushSender::class.java)
    private val uri = URI.create(baseUrl.trim().trimEnd('/') + PATH)

    override fun isEnabled(): Boolean = true

    override fun send(target: DevicePushTarget, message: PushMessage): PushDeliveryResult {
        return try {
            val push = EncryptedPush.of(target, message, ttlSeconds, objectMapper)
            val status = httpClient.send(
                HttpRequest.newBuilder(uri)
                    .timeout(Duration.ofSeconds(20))
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofByteArray(objectMapper.writeValueAsBytes(push)))
                    .build(),
                HttpResponse.BodyHandlers.discarding()
            ).statusCode()
            PushDeliveryResult(
                target.deviceId,
                success = status in 200..299,
                statusCode = status,
                gone = status == 410
            )
        } catch (ex: Exception) {
            if (ex is InterruptedException) Thread.currentThread().interrupt()
            log.warn("push relay error device={}: {}", target.deviceId, ex.message)
            PushDeliveryResult(target.deviceId, success = false, error = ex.javaClass.simpleName)
        }
    }

    companion object {
        const val PATH = "/api/v1/push-relay"
    }
}
