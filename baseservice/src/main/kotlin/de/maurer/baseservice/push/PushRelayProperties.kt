package de.maurer.baseservice.push

import org.springframework.boot.context.properties.ConfigurationProperties

/**
 * Mitteilungen an native Apps zwischen Servern weiterreichen (`PUSH_RELAY_*`,
 * siehe `docs/baseservice/06-integrations.md`).
 */
@ConfigurationProperties(prefix = "vereint.push.relay")
data class PushRelayProperties(
    /** Beim Herausgeber der App: Mitteilungen anderer Server annehmen. Braucht `FCM_ENABLED=true`. */
    val enabled: Boolean = false,
    /** Auf allen anderen Servern: Adresse des Herausgebers, `https://…`. Ohne Wirkung bei `FCM_ENABLED=true`. */
    val url: String = ""
) {
    init {
        require(url.isBlank() || url.trim().startsWith("https://")) { "PUSH_RELAY_URL must start with https://" }
    }
}
