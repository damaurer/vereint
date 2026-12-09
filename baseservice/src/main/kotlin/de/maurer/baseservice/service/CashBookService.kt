package de.maurer.baseservice.service

import de.maurer.baseservice.domain.AccountingMode
import de.maurer.baseservice.domain.CashBookDirection
import de.maurer.baseservice.domain.CashBookEntryEntity
import de.maurer.baseservice.domain.LedgerEntryType
import de.maurer.baseservice.domain.UserEntity
import de.maurer.baseservice.dto.CashBookDto
import de.maurer.baseservice.dto.CashBookEntryDto
import de.maurer.baseservice.dto.CashBookEntryRequest
import de.maurer.baseservice.dto.CashBookReversalRequest
import de.maurer.baseservice.error.AccessDeniedException
import de.maurer.baseservice.error.ApiException
import de.maurer.baseservice.error.ErrorCode
import de.maurer.baseservice.error.IdempotencyConflictException
import de.maurer.baseservice.error.InvalidRequestException
import de.maurer.baseservice.error.Msg
import de.maurer.baseservice.error.ResourceNotFoundException
import de.maurer.baseservice.repository.CashBookEntryRepository
import de.maurer.baseservice.repository.LedgerEntryRepository
import de.maurer.baseservice.repository.LedgerTypeTotal
import de.maurer.baseservice.security.Permission
import de.maurer.baseservice.security.UserPrincipal
import de.maurer.baseservice.tenancy.StammtischAccess
import org.springframework.http.HttpStatus
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.math.BigDecimal
import java.util.UUID

/**
 * Kassenstand der Gruppe und Kassenbuch des Vorstands.
 *
 * Der Kassenstand ist das Geld, das in der Kasse sein sollte:
 * Guthaben-Einzahlungen minus Auszahlungen, plus Verkäufe ohne Guthaben,
 * plus/minus die Zu- und Abbuchungen des Vorstands (Getränkeeinkauf, Spende,
 * Anfangsbestand …). Käufe mit Guthaben bewegen kein Bargeld; sie verringern
 * nur das offene Guthaben der Mitglieder. Daraus folgt der Gewinn der Gruppe:
 * Kassenstand minus offenes Guthaben.
 *
 * Lesen verlangt `ledger.read`, Buchen `ledger.correct` (Vorstand/Admin). Die
 * Kasse gibt es nur in Gruppen mit Guthaben (GroupFeatureRules). Jede Buchung
 * trägt einen Idempotency-Key und landet im Audit-Log.
 */
@Service
@Transactional
class CashBookService(
    private val cashBookEntryRepository: CashBookEntryRepository,
    private val ledgerEntryRepository: LedgerEntryRepository,
    private val access: StammtischAccess,
    private val userService: UserService,
    private val auditService: AuditService
) {

    @Transactional(readOnly = true)
    fun overview(principal: UserPrincipal): CashBookDto {
        val caller = userService.getOrCreateUser(principal)
        require(caller, principal, Permission.LEDGER_READ)
        val totals = ledgerEntryRepository.sumByType()
        val memberDeposits = totals.sumOf { depositDelta(it) }
        val salesWithoutCredit = totals.sumOf { revenueOnlyDelta(it) }
        val memberCredit = totals.sumOf { creditDelta(it) }
        val entries = cashBookEntryRepository.findAllByOrderByCreatedAtDesc()
        val reversedIds = entries.mapNotNull { it.reversesEntry?.id }.toSet()
        val manualDeposits = entries.filter { it.direction == CashBookDirection.deposit }.sumOf { it.amount }
        val manualWithdrawals = entries.filter { it.direction == CashBookDirection.withdrawal }.sumOf { it.amount }
        val cashBalance = memberDeposits + salesWithoutCredit + manualDeposits - manualWithdrawals
        return CashBookDto(
            currency = DEFAULT_CURRENCY,
            cashBalance = cashBalance.setScale(2),
            memberCredit = memberCredit.setScale(2),
            profit = (cashBalance - memberCredit).setScale(2),
            memberDeposits = memberDeposits.setScale(2),
            salesWithoutCredit = salesWithoutCredit.setScale(2),
            manualDeposits = manualDeposits.setScale(2),
            manualWithdrawals = manualWithdrawals.setScale(2),
            entries = entries.map { toDto(it, it.id in reversedIds) }
        )
    }

    fun book(request: CashBookEntryRequest, idempotencyKey: String?, principal: UserPrincipal): CashBookEntryDto {
        val caller = userService.getOrCreateUser(principal)
        require(caller, principal, Permission.LEDGER_CORRECT)
        val key = requireIdempotencyKey(idempotencyKey)
        val direction = CashBookDirection.entries.firstOrNull { it.name == request.direction?.trim() }
            ?: throw InvalidRequestException(Msg("error.field.required", "direction"), ErrorCode.INVALID_REQUEST)
        val amount = request.amount?.takeIf { it.signum() > 0 }
            ?: throw InvalidRequestException(Msg("error.ledger.amountNotPositive"), ErrorCode.INVALID_REQUEST)
        val reason = request.reason?.trim()?.takeIf { it.isNotEmpty() }
            ?: throw InvalidRequestException(Msg("error.field.required", "reason"), ErrorCode.INVALID_REQUEST)
        return append(caller, key, direction, amount.setScale(2), reason.take(MAX_REASON), null)
    }

    fun reverse(
        entryId: UUID,
        request: CashBookReversalRequest?,
        idempotencyKey: String?,
        principal: UserPrincipal
    ): CashBookEntryDto {
        val caller = userService.getOrCreateUser(principal)
        require(caller, principal, Permission.LEDGER_CORRECT)
        val key = requireIdempotencyKey(idempotencyKey)
        val original = cashBookEntryRepository.findById(entryId).orElseThrow {
            ResourceNotFoundException(Msg("error.cashBook.entryNotFound", entryId), ErrorCode.NOT_FOUND)
        }
        // Wiederholung mit demselben Key: bestehendes Storno zurückgeben.
        cashBookEntryRepository.findByIdempotencyKey(key).orElse(null)?.let { existing ->
            if (existing.reversesEntry?.id == original.id) return toDto(existing, false)
            throw IdempotencyConflictException(Msg("error.idempotency.conflict", key), ErrorCode.IDEMPOTENCY_CONFLICT)
        }
        if (original.reversesEntry != null) {
            throw InvalidRequestException(Msg("error.cashBook.reversalOfReversal"), ErrorCode.INVALID_REQUEST)
        }
        if (cashBookEntryRepository.existsByReversesEntryId(original.id)) {
            throw ApiException(
                ErrorCode.LEDGER_ALREADY_CORRECTED,
                Msg("error.cashBook.alreadyReversed"),
                HttpStatus.CONFLICT
            )
        }
        val reason = request?.reason?.trim()?.takeIf { it.isNotEmpty() } ?: "Storno: ${original.reason}"
        return append(caller, key, original.direction.opposite(), original.amount, reason.take(MAX_REASON), original)
    }

    private fun append(
        caller: UserEntity,
        key: String,
        direction: CashBookDirection,
        amount: BigDecimal,
        reason: String,
        reverses: CashBookEntryEntity?
    ): CashBookEntryDto {
        val existing = cashBookEntryRepository.findByIdempotencyKey(key).orElse(null)
        if (existing != null) {
            if (existing.direction == direction && existing.amount.compareTo(amount) == 0 &&
                existing.reversesEntry?.id == reverses?.id
            ) {
                return toDto(existing, false)
            }
            throw IdempotencyConflictException(Msg("error.idempotency.conflict", key), ErrorCode.IDEMPOTENCY_CONFLICT)
        }
        val saved = cashBookEntryRepository.save(
            CashBookEntryEntity(
                direction = direction,
                amount = amount,
                currency = DEFAULT_CURRENCY,
                reason = reason,
                reversesEntry = reverses,
                actor = caller,
                idempotencyKey = key
            )
        )
        auditService.recordCashBookEntry(
            caller,
            if (reverses == null) AuditService.ACTION_CASH_BOOKED else AuditService.ACTION_CASH_REVERSED,
            saved.id,
            "direction=$direction; amount=$amount $DEFAULT_CURRENCY; reverses=${reverses?.id ?: "-"}; note=$reason"
        )
        return toDto(saved, false)
    }

    private fun require(caller: UserEntity, principal: UserPrincipal, permission: String) {
        if (!access.has(principal, caller, permission)) {
            throw AccessDeniedException(Msg("error.ledger.cashDenied"), ErrorCode.ACCESS_DENIED)
        }
    }

    private fun requireIdempotencyKey(value: String?): String {
        val key = value?.trim()
        if (key.isNullOrBlank()) {
            throw InvalidRequestException(Msg("error.idempotency.keyRequired"), ErrorCode.IDEMPOTENCY_KEY_REQUIRED)
        }
        if (key.length > LedgerService.MAX_IDEMPOTENCY_KEY_LENGTH) {
            throw InvalidRequestException(
                Msg("error.field.tooLong", "Idempotency-Key", LedgerService.MAX_IDEMPOTENCY_KEY_LENGTH),
                ErrorCode.INVALID_REQUEST
            )
        }
        return key
    }

    private fun toDto(entry: CashBookEntryEntity, reversed: Boolean) = CashBookEntryDto(
        id = entry.id.toString(),
        direction = entry.direction.name,
        amount = entry.amount,
        currency = entry.currency,
        reason = entry.reason,
        actorDisplayName = entry.actor?.displayName.orEmpty(),
        createdAt = entry.createdAt,
        reversesEntryId = entry.reversesEntry?.id?.toString(),
        reversed = reversed
    )

    companion object {
        const val DEFAULT_CURRENCY = LedgerService.DEFAULT_CURRENCY
        private const val MAX_REASON = 255

        /** Art und Modus einer Summe; bei Gegenbuchungen die der Ursprungsbuchung mit umgekehrtem Vorzeichen. */
        private fun effective(total: LedgerTypeTotal): Triple<LedgerEntryType?, AccountingMode?, BigDecimal> =
            if (total.entryType == LedgerEntryType.correction) {
                Triple(total.reversedType, total.reversedMode, total.total.negate())
            } else {
                Triple(total.entryType, total.accountingMode, total.total)
            }

        /** Bargeld aus Guthaben: Einzahlungen plus, Auszahlungen minus. */
        internal fun depositDelta(total: LedgerTypeTotal): BigDecimal {
            val (type, _, amount) = effective(total)
            return when (type) {
                LedgerEntryType.topup -> amount
                LedgerEntryType.payout -> amount.negate()
                else -> BigDecimal.ZERO
            }
        }

        /** Verkäufe ohne Guthaben (`revenueOnly`) gelten als bar bezahlt. */
        internal fun revenueOnlyDelta(total: LedgerTypeTotal): BigDecimal {
            val (type, mode, amount) = effective(total)
            return if (type == LedgerEntryType.purchase && mode == AccountingMode.revenueOnly) amount else BigDecimal.ZERO
        }

        /** Wirkung auf das offene Guthaben der Mitglieder (wie LedgerService.balanceDelta). */
        internal fun creditDelta(total: LedgerTypeTotal): BigDecimal {
            val (type, mode, amount) = effective(total)
            return when (type) {
                LedgerEntryType.topup -> amount
                LedgerEntryType.payout -> amount.negate()
                LedgerEntryType.purchase -> if (mode == AccountingMode.credit) amount.negate() else BigDecimal.ZERO
                else -> BigDecimal.ZERO
            }
        }
    }
}
