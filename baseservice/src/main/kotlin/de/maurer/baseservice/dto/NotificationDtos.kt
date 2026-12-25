package de.maurer.baseservice.dto

import jakarta.validation.constraints.NotBlank
import jakarta.validation.constraints.Pattern
import jakarta.validation.constraints.Size
import java.time.Instant

/**
 * Öffentliche Sicht auf eine gespeicherte Benachrichtigung (TICKET-020).
 *
 * Enthält ausschließlich für den Empfänger bestimmte, bereits serverseitig
 * autorisierte Daten. Empfängerbezug (`userId`) wird nicht ausgegeben, weil die
 * Liste stets die eigene ist.
 */
data class NotificationDto(
    val id: String,
    val title: String,
    val body: String,
    val type: String,
    val read: Boolean,
    val createdAt: Instant,
    /** Ziel in der App, z. B. `/events/{id}`; `null` ohne eigenes Ziel. */
    val link: String? = null,
    /**
     * Gruppe des Eintrags, nur in den persönlichen Mitteilungen gesetzt. Der
     * Service Worker wechselt beim Antippen in diese Gruppe.
     */
    val stammtischId: String? = null,
    /**
     * Nur bei Einladungen (`event_invitation`): die aktuelle eigene Antwort auf
     * das Event (`invited`, `accepted`, `maybe`, `declined`). Liste und Service
     * Worker bieten Zu- und Absagen damit nur noch an, wo es etwas ändert.
     */
    val rsvp: String? = null
)

/** Anzahl ungelesener Benachrichtigungen des Aufrufers. */
data class UnreadCountDto(
    val unread: Long
)

/**
 * Öffentliche Sicht auf ein Push-Abonnement. Die geheimen Schlüssel (`p256dh`,
 * `auth`) werden bewusst nicht ausgegeben; sie verlassen den Spring-Service nicht.
 */
data class PushSubscriptionDto(
    val id: String,
    val endpoint: String,
    val userAgent: String?,
    val createdAt: Instant,
    val updatedAt: Instant
)

/**
 * Anfrage zum Registrieren oder Auffrischen eines Web-Push-Abonnements. Endpoint
 * und Schlüssel stammen aus der Browser-`PushSubscription`; das Abonnement gehört
 * immer dem angemeldeten Aufrufer.
 */
data class RegisterPushSubscriptionRequest(
    @field:NotBlank(message = "endpoint {validation.notBlank}")
    @field:Size(max = 2048, message = "endpoint {validation.size.max}")
    val endpoint: String? = null,

    @field:NotBlank(message = "p256dh {validation.notBlank}")
    @field:Size(max = 255, message = "p256dh {validation.size.max}")
    val p256dh: String? = null,

    @field:NotBlank(message = "auth {validation.notBlank}")
    @field:Size(max = 255, message = "auth {validation.size.max}")
    val auth: String? = null,

    @field:Size(max = 512, message = "userAgent {validation.size.max}")
    val userAgent: String? = null
)

/**
 * Meldet ein Gerät mit nativer App für Mitteilungen an. Die Schlüssel erzeugt die
 * App; der private Teil bleibt auf dem Gerät. Das Gerät gehört dem Aufrufer.
 */
data class RegisterPushDeviceRequest(
    @field:NotBlank(message = "platform {validation.notBlank}")
    @field:Pattern(regexp = "ios", message = "platform {validation.pushPlatform}")
    val platform: String? = null,

    @field:NotBlank(message = "token {validation.notBlank}")
    @field:Size(max = 512, message = "token {validation.size.max}")
    val token: String? = null,

    @field:NotBlank(message = "p256dh {validation.notBlank}")
    @field:Size(max = 255, message = "p256dh {validation.size.max}")
    val p256dh: String? = null,

    @field:NotBlank(message = "auth {validation.notBlank}")
    @field:Size(max = 255, message = "auth {validation.size.max}")
    val auth: String? = null,

    @field:Size(max = 32, message = "appVersion {validation.size.max}")
    val appVersion: String? = null
)

/** Meldet ein eigenes Gerät ab, beim Ausschalten der Mitteilungen und beim Abmelden. */
data class RemovePushDeviceRequest(
    @field:NotBlank(message = "token {validation.notBlank}")
    @field:Size(max = 512, message = "token {validation.size.max}")
    val token: String? = null
)

/**
 * Anfrage von Vorstand/Administration, eine Benachrichtigung an ein Mitglied zu
 * senden. Der Server speichert sie und stellt sie – sofern konfiguriert – per
 * Web Push (VAPID) an alle Abonnements des Empfängers zu.
 */
data class SendNotificationRequest(
    @field:NotBlank(message = "userId {validation.notBlank}")
    val userId: String? = null,

    @field:NotBlank(message = "title {validation.notBlank}")
    @field:Size(max = 255, message = "title {validation.size.max}")
    val title: String? = null,

    @field:NotBlank(message = "body {validation.notBlank}")
    @field:Size(max = 4000, message = "body {validation.size.max}")
    val body: String? = null,

    @field:Size(max = 64, message = "type {validation.size.max}")
    val type: String? = null
)

/** Rundbrief an ausgewählte Mitglieder (`userIds`) oder an alle aktiven Mitglieder. */
data class BroadcastNotificationRequest(
    val userIds: List<String>? = null,

    val allMembers: Boolean? = null,

    @field:NotBlank(message = "title {validation.notBlank}")
    @field:Size(max = 255, message = "title {validation.size.max}")
    val title: String? = null,

    @field:NotBlank(message = "body {validation.notBlank}")
    @field:Size(max = 4000, message = "body {validation.size.max}")
    val body: String? = null
)

data class BroadcastResultDto(
    val sent: Int
)

/**
 * Ob dieser Server die iOS-App erreicht. Apple stellt nur zu, was der Herausgeber der
 * App schickt; die App vergleicht deshalb [projectId] mit dem Firebase-Projekt, mit
 * dem sie gebaut ist. Ohne [projectId] läuft der Versand über den Herausgeber.
 */
data class DevicePushServiceDto(
    val enabled: Boolean,
    val projectId: String?
)

/** Öffentlicher VAPID-Schlüssel, den der Browser zum Abonnieren benötigt. */
data class VapidPublicKeyDto(
    val enabled: Boolean,
    val publicKey: String
)
