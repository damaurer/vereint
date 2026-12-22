package de.maurer.vereint.app

import java.net.URI

/** Prüft, was von der Auswahlseite oder aus einem Link kommt, bevor die App damit arbeitet. */
object ServerAddress {

    private val HOST = Regex("(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+")

    /** `https://host[:port]` einer Adresse oder `null`, wenn es keine sichere Web-Adresse ist. */
    fun originOf(address: String?): String? {
        val uri = runCatching { URI(address ?: return null) }.getOrNull() ?: return null
        val host = uri.host?.lowercase() ?: return null
        if (!uri.scheme.equals("https", ignoreCase = true) || uri.rawUserInfo != null || !isHost(host)) return null
        return if (uri.port == -1 || uri.port == 443) "https://$host" else "https://$host:${uri.port}"
    }

    fun isHost(host: String?): Boolean = host != null && HOST.matches(host)
}
