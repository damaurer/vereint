package de.maurer.baseservice.dto

import com.fasterxml.jackson.annotation.JsonIgnore
import io.swagger.v3.oas.annotations.media.Schema
import jakarta.validation.constraints.AssertTrue
import jakarta.validation.constraints.DecimalMin
import jakarta.validation.constraints.Digits
import jakarta.validation.constraints.NotBlank
import jakarta.validation.constraints.NotNull
import jakarta.validation.constraints.Pattern
import jakarta.validation.constraints.Size
import java.math.BigDecimal
import java.time.Instant

/** Dreistelliger ISO-4217-Währungscode; optional, Standard ist EUR. */
private const val CURRENCY_PATTERN = "^[A-Za-z]{3}$"

/**
 * Guthaben-Aufladung (`topup`). Der belastete/gutgeschriebene Betrag ist immer
 * positiv; das Vorzeichen ergibt sich aus der Buchungsart.
 */
data class TopupRequest(
    @field:NotBlank(message = "memberId {validation.notBlank}")
    val memberId: String? = null,

    @field:NotNull(message = "amount {validation.required}")
    @field:DecimalMin(value = "0.01", message = "amount {validation.positive}")
    @field:Digits(integer = 8, fraction = 2, message = "amount {validation.twoDecimals}")
    val amount: BigDecimal? = null,

    @field:Pattern(regexp = CURRENCY_PATTERN, message = "currency {validation.currencyIso}")
    val currency: String? = null,

    @field:Size(max = 255, message = "note {validation.size.max}")
    val note: String? = null
)

/** Guthaben-Auszahlung (`payout`). */
data class PayoutRequest(
    @field:NotBlank(message = "memberId {validation.notBlank}")
    val memberId: String? = null,

    @field:NotNull(message = "amount {validation.required}")
    @field:DecimalMin(value = "0.01", message = "amount {validation.positive}")
    @field:Digits(integer = 8, fraction = 2, message = "amount {validation.twoDecimals}")
    val amount: BigDecimal? = null,

    @field:Pattern(regexp = CURRENCY_PATTERN, message = "currency {validation.currencyIso}")
    val currency: String? = null,

    @field:Size(max = 255, message = "note {validation.size.max}")
    val note: String? = null
)

/** Korrektur einer bestehenden Buchung als Gegenbuchung. */
data class CorrectionRequest(
    @field:NotBlank(message = "originalEntryId {validation.notBlank}")
    val originalEntryId: String? = null,

    @field:Size(max = 255, message = "reason {validation.size.max}")
    val reason: String? = null
)

/**
 * PWA-Barcodekauf eines Mitglieds (`purchase`, `source = pwaBarcode`).
 *
 * Der Client liefert ausschließlich Event und gescannten Barcode (oder statt des
 * Barcodes die Katalog-ID des gewählten Getränks); Käufer, Preis,
 * Währung, Getränk und Abrechnungsmodus bestimmt der Server anhand des Eventgetränks
 * (siehe `docs/domains/ledger-and-finance.md`). Der belastete Käufer ist immer
 * der angemeldete Benutzer.
 */
data class PurchaseRequest(
    @field:NotBlank(message = "eventId {validation.notBlank}")
    val eventId: String? = null,

    @field:Size(max = 128, message = "barcode {validation.size.max}")
    val barcode: String? = null,

    /** Statt [barcode]: Getränk aus dem Katalog der Gruppe gewählt (Issue #122). */
    @field:Size(max = 64, message = "drinkId {validation.size.max}")
    val drinkId: String? = null
) {
    /** Genau eines: gescannter [barcode] oder aus dem Katalog gewählte [drinkId]. */
    @get:JsonIgnore
    @get:Schema(hidden = true)
    @get:AssertTrue(message = "barcode/drinkId {validation.drinkSelection}")
    val isDrinkSelected: Boolean
        get() = barcode.isNullOrBlank() != drinkId.isNullOrBlank()
}

/**
 * Vorschau eines Barcodekaufs, bevor das Mitglied bestätigt. Genau eines von
 * `barcode` (gescannt) und `drinkId` (aus dem Katalog gewählt) ist anzugeben.
 * Ohne `eventId`
 * liefert der Server alle laufenden Events des Mitglieds, an denen das Getränk
 * per Selbstbedienung verkauft wird.
 */
data class PurchasePreviewRequest(
    @field:Size(max = 128, message = "barcode {validation.size.max}")
    val barcode: String? = null,

    val eventId: String? = null,

    /** Statt [barcode]: Getränk aus dem Katalog der Gruppe gewählt (Issue #122). */
    @field:Size(max = 64, message = "drinkId {validation.size.max}")
    val drinkId: String? = null
) {
    /** Genau eines: gescannter [barcode] oder aus dem Katalog gewählte [drinkId]. */
    @get:JsonIgnore
    @get:Schema(hidden = true)
    @get:AssertTrue(message = "barcode/drinkId {validation.drinkSelection}")
    val isDrinkSelected: Boolean
        get() = barcode.isNullOrBlank() != drinkId.isNullOrBlank()
}

/** Ein Event, an dem das gescannte Getränk gekauft werden kann, mit dessen Preis. */
data class PurchaseOptionDto(
    val eventId: String,
    val eventTitle: String,
    val unitPrice: BigDecimal,
    val currency: String
)

/**
 * Was nach einem Scan möglich ist; es wird nichts gebucht.
 *
 * - [options]: laufende Events mit Selbstbedienung, an denen das Getränk
 *   gekauft werden kann. Ist die Liste nicht leer, gilt nur der Kauf über das
 *   Event; [creditPurchase] ist dann `null` und [foreignDrink] `false`.
 * - [creditPurchase]: Kauf mit Guthaben ohne Event zum Preis aus dem Katalog
 *   der Gruppe; `null`, wenn das Getränk dort keinen Preis hat.
 * - [foreignDrink]: das Getränk darf nur für die Statistik erfasst werden
 *   (Fremdgetränk). Zugleich heißt es, dass ein Guthabenkauf in die Statistik
 *   eingehen würde; nur dann lässt er sich davon ausnehmen.
 * - [drinkId] ist `null`, wenn das Getränk nur in der Getränkedatenbank steht.
 * - [barcode] ist `null`, wenn das Getränk aus dem Katalog gewählt wurde.
 */
data class PurchasePreviewDto(
    val barcode: String?,
    val drinkId: String?,
    val drinkName: String,
    val imageReference: String?,
    val options: List<PurchaseOptionDto>,
    val creditBalance: BigDecimal,
    val balanceCurrency: String,
    val creditPurchase: CreditPurchaseOptionDto? = null,
    val foreignDrink: Boolean = false,
    val libraryDrinkId: String? = null
)

/**
 * Getränk, das ein Mitglied statt zu scannen aus dem Katalog der Gruppe wählen
 * kann (Issue #122): freigegeben, aktiv und mit Preis. [unitPrice] ist der
 * Katalogpreis; an einem laufenden Event gilt nach der Auswahl dessen Preis.
 */
data class PurchasableDrinkDto(
    val id: String,
    val name: String,
    val category: String?,
    val imageReference: String?,
    val unitPrice: BigDecimal,
    val currency: String,
    val volumeMl: Int? = null,
    /** Flaschen auf Lager; `null` = unbegrenzt, `0` = ausverkauft. */
    val stock: Int? = null
)

/** Preis eines Guthabenkaufs ohne Event (Katalogpreis der Gruppe). */
data class CreditPurchaseOptionDto(
    val unitPrice: BigDecimal,
    val currency: String
)

/**
 * Kauf mit Guthaben ohne Event (Issue #110). Preis und Getränk bestimmt der
 * Server aus dem Katalog der Gruppe. Mit `recordStatistics = false` entsteht
 * kein Statistikeintrag.
 */
data class CreditPurchaseRequest(
    @field:Size(max = 128, message = "barcode {validation.size.max}")
    val barcode: String? = null,

    val recordStatistics: Boolean? = true,

    /** Statt [barcode]: Getränk aus dem Katalog der Gruppe gewählt (Issue #122). */
    @field:Size(max = 64, message = "drinkId {validation.size.max}")
    val drinkId: String? = null
) {
    /** Genau eines: gescannter [barcode] oder aus dem Katalog gewählte [drinkId]. */
    @get:JsonIgnore
    @get:Schema(hidden = true)
    @get:AssertTrue(message = "barcode/drinkId {validation.drinkSelection}")
    val isDrinkSelected: Boolean
        get() = barcode.isNullOrBlank() != drinkId.isNullOrBlank()
}

/** Beleg-Snapshot eines Kaufs; unveränderlich (siehe `docs/domains/ledger-and-finance.md`). */
data class PurchaseSnapshotDto(
    val itemType: String = "DRINK",
    val drinkName: String? = null,
    val foodName: String? = null,
    val imageReference: String? = null,
    val barcode: String? = null,
    val unitPrice: BigDecimal,
    val costPrice: BigDecimal = BigDecimal.ZERO,
    val profit: BigDecimal = BigDecimal.ZERO,
    val currency: String,
    val catalogVersion: Int? = 1
)

/** Einzelne Ledger-Zeile in Textform der Kennungen (UUID). */
data class LedgerEntryDto(
    val id: String,
    val entryType: String,
    val eventId: String?,
    val memberId: String,
    val memberDisplayName: String,
    val drinkId: String?,
    val foodId: String? = null,
    val amount: BigDecimal,
    val currency: String,
    val accountingMode: String,
    val source: String?,
    val actorId: String,
    val reversesEntryId: String?,
    val idempotencyKey: String,
    val createdAt: Instant,
    val snapshot: PurchaseSnapshotDto?,
    /** Strich-Kategorie, zu deren Preis gebucht wurde (Issue #80). */
    val tallyCategoryId: String? = null,
    val tallyCategoryName: String? = null,
    /** Runde, auf die der Strich ging; `memberId` ist dann der Geber (Issue #81). */
    val roundId: String? = null,
    /** Wer getrunken hat, wenn die Buchung auf eine Runde ging. */
    val beneficiaryId: String? = null,
    val beneficiaryDisplayName: String? = null,
    /** Notiz der Kasse zu einer Ein- oder Auszahlung bzw. Begründung einer Korrektur; sonst `null`. */
    val note: String? = null
)

/**
 * Guthaben und Umsatzkennzahlen einer Person.
 *
 * `creditBalance` = Topups − Payouts − Kredit-Käufe ± Korrekturen. Käufe im Modus
 * `revenueOnly` verändern das Guthaben nicht, erhöhen aber den Umsatz.
 */
/** Zeile der Guthabenübersicht in der Kasse. */
data class MemberBalanceOverviewDto(
    val memberId: String,
    val displayName: String,
    val currency: String,
    val creditBalance: BigDecimal,
    val lastEntryAt: Instant?
)

data class MemberBalanceDto(
    val memberId: String,
    val currency: String,
    val creditBalance: BigDecimal,
    val topupTotal: BigDecimal,
    val payoutTotal: BigDecimal,
    val purchaseTotal: BigDecimal,
    val correctionTotal: BigDecimal,
    val entryCount: Int
)

/**
 * Event in der Liste „Kasse & Finanzen“: nur aktive und abgeschlossene Events.
 * [hasSettlement] ist wahr, sobald am Event mindestens eine Buchung hängt;
 * nur dann gibt es eine Abrechnung.
 */
data class TreasuryEventDto(
    val id: String,
    val title: String,
    val status: String,
    val startsAt: Instant,
    val endsAt: Instant?,
    val entryCount: Int,
    val hasSettlement: Boolean
)

/** Aggregierte Kassen-/Umsatzsicht eines Events für Vorstand und Administration. */
data class EventLedgerSummaryDto(
    val eventId: String,
    val currency: String,
    val revenueTotal: BigDecimal,
    val costTotal: BigDecimal = BigDecimal.ZERO,
    val profitTotal: BigDecimal = BigDecimal.ZERO,
    val creditConsumptionTotal: BigDecimal,
    val entryCount: Int
)
