package de.maurer.baseservice.dto

import jakarta.validation.constraints.DecimalMin
import jakarta.validation.constraints.Digits
import jakarta.validation.constraints.NotBlank
import jakarta.validation.constraints.NotNull
import jakarta.validation.constraints.Pattern
import jakarta.validation.constraints.Size
import java.math.BigDecimal
import java.time.Instant

/**
 * Zu- oder Abbuchung des Vorstands auf den Kassenstand der Gruppe.
 * [direction] ist `deposit` (zubuchen) oder `withdrawal` (abbuchen), der
 * Betrag immer positiv, ein Grund ist Pflicht.
 */
data class CashBookEntryRequest(
    @field:NotBlank(message = "direction {validation.notBlank}")
    @field:Pattern(regexp = "^(deposit|withdrawal)$", message = "direction {validation.cashDirection.allowed}")
    val direction: String? = null,

    @field:NotNull(message = "amount {validation.required}")
    @field:DecimalMin(value = "0.01", message = "amount {validation.positive}")
    @field:Digits(integer = 8, fraction = 2, message = "amount {validation.twoDecimals}")
    val amount: BigDecimal? = null,

    @field:NotBlank(message = "reason {validation.notBlank}")
    @field:Size(max = 255, message = "reason {validation.size.max}")
    val reason: String? = null
)

/** Storno einer Kassenbuchung; ohne Grund wird „Storno“ eingetragen. */
data class CashBookReversalRequest(
    @field:Size(max = 255, message = "reason {validation.size.max}")
    val reason: String? = null
)

/** Eine Zeile des Kassenbuchs. */
data class CashBookEntryDto(
    val id: String,
    val direction: String,
    val amount: BigDecimal,
    val currency: String,
    val reason: String,
    val actorDisplayName: String,
    val createdAt: Instant,
    /** Gesetzt, wenn diese Buchung eine andere storniert. */
    val reversesEntryId: String?,
    /** Wahr, wenn diese Buchung bereits storniert wurde. */
    val reversed: Boolean
)

/**
 * Kassenstand der Gruppe für den Vorstand.
 *
 * - [cashBalance] = [memberDeposits] + [salesWithoutCredit] + [manualDeposits] − [manualWithdrawals]:
 *   das Geld, das in der Kasse sein sollte.
 * - [memberCredit]: offenes Guthaben aller Personen der Gruppe; gehört den
 *   Mitgliedern (negativ, wenn sie in Summe im Minus stehen).
 * - [profit] = [cashBalance] − [memberCredit]: was der Gruppe selbst gehört.
 */
data class CashBookDto(
    val currency: String,
    val cashBalance: BigDecimal,
    val memberCredit: BigDecimal,
    val profit: BigDecimal,
    /** Guthaben-Einzahlungen minus Auszahlungen (inkl. deren Korrekturen). */
    val memberDeposits: BigDecimal,
    /** Verkäufe ohne Guthaben (`revenueOnly`, z. B. aus einer Zeit als Gruppe ohne Guthaben). */
    val salesWithoutCredit: BigDecimal,
    val manualDeposits: BigDecimal,
    val manualWithdrawals: BigDecimal,
    /** Kassenbuch, neueste Buchung zuerst. */
    val entries: List<CashBookEntryDto>
)
