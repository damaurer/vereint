package de.maurer.vereint.app

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit
import com.getcapacitor.CapConfig
import org.json.JSONObject
import java.io.File

/** Der gewählte Server und ob die App gerade die Auswahl zeigt. */
object ServerStore {

    data class Server(val origin: String, val authHost: String)

    private const val ORIGIN = "origin"
    private const val AUTH_HOST = "authHost"

    /** Auswahl trotz gespeichertem Server zeigen. Nur im Speicher: Nach einem Neustart gilt wieder der Server. */
    private var choosing = false

    /** Seite des neuen Servers, die ein Einladungslink meinte; gilt für einen Start. */
    private var startPath: String? = null

    /** Link von außen, der zu einem anderen Server gehört. */
    var link: String? = null
        private set

    fun current(context: Context): Server? {
        val store = store(context)
        val origin = store.getString(ORIGIN, null) ?: return null
        return Server(origin, store.getString(AUTH_HOST, null) ?: return null)
    }

    fun openChoice(link: String? = null) {
        choosing = true
        this.link = link
    }

    fun closeChoice() {
        choosing = false
        link = null
    }

    fun connect(context: Context, server: Server, path: String?) {
        store(context).edit {
            putString(ORIGIN, server.origin)
            putString(AUTH_HOST, server.authHost)
        }
        startPath = path?.takeIf { it.startsWith("/") && !it.startsWith("//") }
        closeChoice()
    }

    /**
     * `capacitor.config.json` aus dem Paket, ergänzt um den gewählten Server. Ohne
     * Server oder während der Auswahl lädt Capacitor die Seite `www/index.html`.
     */
    fun config(context: Context): CapConfig {
        val server = current(context)
        if (server == null || choosing) return CapConfig.loadDefault(context)
        val config = JSONObject(context.assets.open(FILE).bufferedReader().use { it.readText() })
        config.getJSONObject("server").put("url", server.origin).put("appStartPath", startPath)
        startPath = null
        val directory = File(context.filesDir, "capacitor").apply { mkdirs() }
        File(directory, FILE).writeText(config.toString())
        return CapConfig.loadFromFile(context, directory.path)
    }

    private fun store(context: Context): SharedPreferences =
        context.getSharedPreferences("vereint-server", Context.MODE_PRIVATE)

    private const val FILE = "capacitor.config.json"
}
