package de.maurer.baseservice.domain

import de.maurer.baseservice.security.Permission

/**
 * Bereiche, die eine Gruppenart ein- oder ausblendet. Chat, Events, Moments,
 * Mitglieder, Einladungen, Mitteilungen und Gruppeneinstellungen hat jede
 * Gruppe.
 */
enum class GroupFeature {
    /** Guthaben, Kasse (Auf- und Auszahlen, Korrekturen), mit Guthaben bezahlen, Runden. */
    credit,

    /** Getränke- und Speisenkatalog, Event-Getränke, Strichliste/Thekenterminal, Kiosk, Getränke erfassen. */
    drinks,

    /** Statistik der Gruppe und ihrer Events (Erfassung und Anzeige). */
    statistics
}

/**
 * Art einer Gruppe (Spalte `stammtische.kind`, Migration `035-group-kinds.xml`).
 *
 * - `full`: alles.
 * - `noCredit`: alles außer Guthaben und Bezahlen. Getränke werden weiter
 *   erfasst (Strichliste, Barcode, Katalog), aber ohne Guthabenbuchung
 *   (`revenueOnly` statt `credit`) bzw. als Fremdgetränk nur in der Statistik.
 * - `light`: nur Chat, Events und Moments.
 *
 * Die Art lässt sich nachträglich ändern. Dabei wird nichts gelöscht: Guthaben,
 * Buchungen, Katalog und Statistik bleiben gespeichert und sind nach einem
 * Wechsel zurück wieder sichtbar.
 */
enum class GroupKind(val features: Set<GroupFeature>) {
    full(GroupFeature.entries.toSet()),
    noCredit(setOf(GroupFeature.drinks, GroupFeature.statistics)),
    light(emptySet());

    fun has(feature: GroupFeature): Boolean = feature in features

    /** Gruppen dieser Art buchen Getränke aufs Guthaben (`credit`), sonst nur als Umsatz. */
    val accountingMode: AccountingMode
        get() = if (has(GroupFeature.credit)) AccountingMode.credit else AccountingMode.revenueOnly

    /**
     * Berechtigungen, die in dieser Gruppenart nichts bewirken, fallen aus den
     * effektiven Berechtigungen heraus. Die Rollen selbst behalten sie, damit
     * ein Wechsel zurück alles wiederherstellt.
     */
    fun effectivePermissions(permissions: Set<String>): Set<String> {
        val removed = buildSet {
            if (!has(GroupFeature.credit)) addAll(CREDIT_PERMISSIONS)
            if (!has(GroupFeature.drinks)) addAll(DRINK_PERMISSIONS)
        }
        return if (removed.isEmpty()) permissions else permissions - removed
    }

    companion object {
        val DEFAULT = full

        /** Guthaben sehen und Guthabenbuchungen korrigieren. */
        private val CREDIT_PERMISSIONS = setOf(Permission.BALANCE_READ_SELF, Permission.LEDGER_CORRECT)

        /** Alles rund um Getränke, Speisen, Strichliste und Kasse. */
        private val DRINK_PERMISSIONS = setOf(
            Permission.PURCHASE_SELF,
            Permission.PURCHASE_TABLET,
            Permission.CATALOG_PROPOSE,
            Permission.CATALOG_APPROVE,
            Permission.KIOSK_MANAGE,
            Permission.LEDGER_READ
        )

        fun fromValue(value: String?): GroupKind? = entries.firstOrNull { it.name == value?.trim() }

        fun values(): Set<String> = entries.map { it.name }.toSet()
    }
}
