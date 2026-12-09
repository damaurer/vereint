package de.maurer.baseservice.tenancy

import de.maurer.baseservice.domain.GroupFeature
import org.springframework.util.AntPathMatcher

/**
 * Welche Endpunkte zu welchem Bereich einer Gruppe gehören (siehe
 * [de.maurer.baseservice.domain.GroupKind]). Hat die gewählte Gruppe den
 * Bereich nicht, antwortet der [StammtischContextFilter] mit `403`
 * `group_feature_disabled`, bevor ein Controller läuft.
 *
 * Die Regeln werden der Reihe nach geprüft; die erste passende gilt. Pfade
 * ohne Regel (Chat, Events, Moments, Mitglieder, Gruppe, Mitteilungen, …)
 * stehen jeder Gruppe offen. Gruppenübergreifende Seiten wie *Meine
 * Statistik* oder der Kalender haben bewusst keine Regel.
 */
object GroupFeatureRules {

    private val matcher = AntPathMatcher()

    private val RULES: List<Pair<String, GroupFeature>> = listOf(
        // Guthaben und Kasse
        "/api/v1/ledger/balances" to GroupFeature.credit,
        "/api/v1/ledger/members/**" to GroupFeature.credit,
        "/api/v1/ledger/purchases/credit" to GroupFeature.credit,
        "/api/v1/ledger/topups" to GroupFeature.credit,
        "/api/v1/ledger/payouts" to GroupFeature.credit,
        "/api/v1/ledger/corrections" to GroupFeature.credit,
        // Kassenstand und Kassenbuch gehören zur Kasse
        "/api/v1/ledger/cash" to GroupFeature.credit,
        "/api/v1/ledger/cash/**" to GroupFeature.credit,
        // Runden buchen vom Guthaben des Gebers ab
        "/api/v1/events/*/rounds/**" to GroupFeature.credit,
        // Übrige Buchungen: Getränke erfassen (Barcode, Katalog, Rückgängig, Eventabrechnung)
        "/api/v1/ledger/**" to GroupFeature.drinks,
        "/api/v1/drinks/**" to GroupFeature.drinks,
        "/api/v1/food/**" to GroupFeature.drinks,
        "/api/v1/sublists/**" to GroupFeature.drinks,
        "/api/v1/tally-categories/**" to GroupFeature.drinks,
        "/api/v1/events/*/drinks/**" to GroupFeature.drinks,
        "/api/v1/events/*/food/**" to GroupFeature.drinks,
        "/api/v1/kiosk/**" to GroupFeature.drinks,
        "/api/v1/tablet/**" to GroupFeature.drinks,
        "/api/v1/statistics/foreign-drinks/**" to GroupFeature.drinks,
        // Statistik der Gruppe und ihrer Events
        "/api/v1/statistics" to GroupFeature.statistics,
        "/api/v1/statistics/drinks" to GroupFeature.statistics,
        "/api/v1/statistics/overview" to GroupFeature.statistics,
        "/api/v1/statistics/group-events" to GroupFeature.statistics,
        "/api/v1/statistics/features" to GroupFeature.statistics,
        "/api/v1/events/*/statistics" to GroupFeature.statistics,
        "/api/v1/stammtisch/statistics-settings" to GroupFeature.statistics,
        "/api/v1/stammtisch/statistics" to GroupFeature.statistics
    )

    /** Bereich, den der Pfad braucht; `null`, wenn jede Gruppe ihn nutzen darf. */
    fun requiredFeature(path: String): GroupFeature? {
        val normalized = path.trimEnd('/').ifEmpty { "/" }
        return RULES.firstOrNull { (pattern, _) -> matcher.match(pattern, normalized) }?.second
    }
}
