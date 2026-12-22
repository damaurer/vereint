package de.maurer.baseservice.push

import org.springframework.boot.context.properties.ConfigurationProperties

/**
 * Konfiguration des Versands an die nativen Apps über Firebase Cloud Messaging.
 *
 * Die Werte stammen aus den `FCM_*`-Umgebungsvariablen (siehe
 * `docs/baseservice/06-integrations.md`). Das Dienstkonto ist ein Secret und
 * bleibt im Spring-Service.
 */
@ConfigurationProperties(prefix = "vereint.push.fcm")
data class FcmProperties(
    val enabled: Boolean = false,
    /** Projekt-ID aus der Firebase-Konsole; leer = `project_id` des Dienstkontos. */
    val projectId: String = "",
    /** JSON-Schlüsseldatei des Dienstkontos, im Original oder Base64-kodiert – Secret. */
    val serviceAccount: String = ""
)
