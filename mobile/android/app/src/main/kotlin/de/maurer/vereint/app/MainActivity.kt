package de.maurer.vereint.app

import android.content.Intent
import android.os.Bundle
import android.os.SystemClock
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewFeature
import com.getcapacitor.Bridge
import com.getcapacitor.BridgeActivity
import com.getcapacitor.BridgeWebViewClient
import com.getcapacitor.WebViewListener

/** Zeigt die Web-App des gewählten Servers oder die Auswahl. Alles Weitere steckt in den Plugins. */
class MainActivity : BridgeActivity() {

    private var firstPageShown = false

    override fun onCreate(savedInstanceState: Bundle?) {
        val start = SystemClock.elapsedRealtime()
        installSplashScreen().setKeepOnScreenCondition {
            !firstPageShown && SystemClock.elapsedRealtime() - start < SPLASH_LIMIT_MS
        }
        registerPlugin(AuthHostPlugin::class.java)
        registerPlugin(VereintDevicePlugin::class.java)
        registerPlugin(VereintPushPlugin::class.java)
        registerPlugin(VereintServerPlugin::class.java)
        if (savedInstanceState == null) openChoiceFor(intent)
        config = ServerStore.config(this)
        super.onCreate(savedInstanceState)
    }

    override fun load() {
        super.load()
        bridge.setWebViewClient(VereintWebViewClient(bridge))
        bridge.addWebViewListener(object : WebViewListener() {
            override fun onPageCommitVisible(view: WebView?, url: String?) {
                firstPageShown = true
            }
        })
        // Passkeys: Android prüft über assetlinks.json auf dem Keycloak-Host, ob die App dazugehört.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_AUTHENTICATION)) {
            WebSettingsCompat.setWebAuthenticationSupport(
                bridge.webView.settings,
                WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP
            )
        }
    }

    override fun onNewIntent(intent: Intent) {
        if (openChoiceFor(intent)) restart() else super.onNewIntent(intent)
    }

    /**
     * Ein Link zu einem anderen Server als dem gewählten: Die Auswahl öffnet sich
     * mit diesem Link, statt dass er ins Leere führt.
     */
    private fun openChoiceFor(intent: Intent): Boolean {
        if (intent.action != Intent.ACTION_VIEW || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return false
        val link = intent.dataString
        val origin = ServerAddress.originOf(link) ?: return false
        if (origin == ServerStore.current(this)?.origin) return false
        ServerStore.openChoice(link)
        setIntent(Intent(Intent.ACTION_MAIN))
        return true
    }

    /** Baut die WebView neu auf; Capacitor legt den Server nur beim Start fest. */
    fun restart() {
        // Sonst käme der Link, mit dem die App gestartet wurde, noch einmal an.
        setIntent(Intent(Intent.ACTION_MAIN))
        recreate()
    }

    /**
     * Die WebView schreibt Cookies verzögert. Ohne das hier könnte eine frische
     * Anmeldung verloren gehen, wenn Android die App kurz danach beendet.
     */
    override fun onPause() {
        super.onPause()
        CookieManager.getInstance().flush()
    }

    private companion object {
        const val SPLASH_LIMIT_MS = 4_000L
    }
}

private class VereintWebViewClient(private val bridge: Bridge) : BridgeWebViewClient(bridge) {

    /**
     * Capacitor ersetzt jede Seite mit Fehlerstatus durch die Offline-Seite. Die
     * Web-App hat aber eigene Seiten dafür (z. B. 404), und Keycloak antwortet
     * bei falschem Passwort mit einem Fehlerstatus. Nur wenn der Server gerade
     * nicht erreichbar ist, passt die Offline-Seite.
     */
    override fun onReceivedHttpError(
        view: WebView,
        request: WebResourceRequest,
        errorResponse: WebResourceResponse
    ) {
        if (errorResponse.statusCode in 502..504) super.onReceivedHttpError(view, request, errorResponse)
    }

    /** Android beendet bei Speichermangel den Prozess der Seite; ohne Neustart stürzte die App ab. */
    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
        if (!super.onRenderProcessGone(view, detail)) bridge.activity.recreate()
        return true
    }
}
