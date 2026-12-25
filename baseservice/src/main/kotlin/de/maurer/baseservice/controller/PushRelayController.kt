package de.maurer.baseservice.controller

import de.maurer.baseservice.push.DevicePushSender
import de.maurer.baseservice.push.EncryptedPush
import de.maurer.baseservice.push.FcmPushSender
import io.swagger.v3.oas.annotations.Operation
import jakarta.validation.Valid
import jakarta.validation.constraints.Max
import jakarta.validation.constraints.Min
import jakarta.validation.constraints.Pattern
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty
import org.springframework.http.HttpStatus
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RestController

/**
 * Nimmt fertig verschlüsselte Mitteilungen anderer Vereint-Server an und reicht
 * sie an Firebase weiter (Absender: `RelayPushSender`). Nur beim Herausgeber der
 * App aktiv (`PUSH_RELAY_ENABLED=true`), sonst gibt es den Endpunkt nicht.
 *
 * Ohne Anmeldung: Wer die Kennung einer Installation kennt, hat sie von dem
 * Gerät selbst. Lesbar wird eine Mitteilung nur mit dessen Schlüssel. Die Menge
 * begrenzt der webservice je Absender und je Gerät. Gespeichert wird nichts.
 */
@RestController
@ConditionalOnProperty(prefix = "vereint.push.relay", name = ["enabled"], havingValue = "true")
class PushRelayController(devicePushSender: DevicePushSender) {

    private val sender = requireNotNull(devicePushSender as? FcmPushSender) {
        "PUSH_RELAY_ENABLED needs FCM_ENABLED=true"
    }

    @PostMapping("/api/v1/push-relay")
    @Operation(summary = "Verschlüsselte Mitteilung eines anderen Vereint-Servers an ein Gerät weiterreichen")
    fun relay(@Valid @RequestBody request: PushRelayRequest): ResponseEntity<Void> {
        val result = sender.send("relay", EncryptedPush(request.fid, request.enc, request.topic, request.ttlSeconds))
        val status = when {
            result.success -> HttpStatus.ACCEPTED
            // Der Absender löscht das Gerät daraufhin bei sich.
            result.gone -> HttpStatus.GONE
            else -> HttpStatus.BAD_GATEWAY
        }
        return ResponseEntity.status(status).build()
    }
}

data class PushRelayRequest(
    @field:Pattern(regexp = "[\\w:-]{8,512}")
    val fid: String,
    @field:Pattern(regexp = "[A-Za-z0-9+/]{100,4000}={0,2}")
    val enc: String,
    @field:Pattern(regexp = "[\\w-]{1,32}")
    val topic: String? = null,
    @field:Min(0)
    @field:Max(EncryptedPush.MAX_TTL_SECONDS)
    val ttlSeconds: Long = EncryptedPush.MAX_TTL_SECONDS
)
