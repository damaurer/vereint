package de.maurer.baseservice.service

import de.maurer.baseservice.domain.*
import de.maurer.baseservice.dto.*
import de.maurer.baseservice.error.AccessDeniedException
import de.maurer.baseservice.error.ApiException
import de.maurer.baseservice.error.ErrorCode
import de.maurer.baseservice.error.EventNotActiveException
import de.maurer.baseservice.error.IdempotencyConflictException
import de.maurer.baseservice.error.InvalidRequestException
import de.maurer.baseservice.error.Msg
import de.maurer.baseservice.error.ResourceNotFoundException
import de.maurer.baseservice.repository.EventDrinkRepository
import de.maurer.baseservice.repository.EventParticipantRepository
import de.maurer.baseservice.repository.EventRepository
import de.maurer.baseservice.repository.IdempotencyRecordRepository
import de.maurer.baseservice.repository.LedgerEntryRepository
import de.maurer.baseservice.repository.PurchaseSnapshotRepository
import de.maurer.baseservice.security.Permission
import de.maurer.baseservice.security.UserPrincipal
import de.maurer.baseservice.support.Identifiers
import de.maurer.baseservice.tenancy.StammtischAccess
import de.maurer.baseservice.tenancy.StammtischMembers
import org.springframework.http.HttpStatus
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.math.BigDecimal
import java.time.Duration
import java.time.Instant
import java.util.UUID

/**
 * Fachlicher Slice für Ledger, Guthaben und Kassenbuchungen (TICKET-015).
 *
 * Das Ledger ist append-only: Topup, Payout und Korrektur erzeugen ausschließlich
 * neue Buchungen; Korrekturen sind Gegenbuchungen auf die Ursprungszeile. Jeder
 * finanzielle Schreibvorgang trägt einen Idempotency-Key; Wiederholungen liefern
 * dasselbe Ergebnis oder einen kontrollierten Konflikt (siehe `docs/domains/ledger-and-finance.md`).
 *
 * Alle Aufrufe folgen `deny by default`: Mitglieder sehen ausschließlich das eigene
 * Guthaben, Vorstand und Administration lesen und buchen (LEDGER_READ/LEDGER_CORRECT).
 */
@Service
@Transactional
class LedgerService(
    private val ledgerEntryRepository: LedgerEntryRepository,
    private val idempotencyRecordRepository: IdempotencyRecordRepository,
    private val purchaseSnapshotRepository: PurchaseSnapshotRepository,
    private val access: StammtischAccess,
    private val members: StammtischMembers,
    private val eventRepository: EventRepository,
    private val eventDrinkRepository: EventDrinkRepository,
    private val eventParticipantRepository: EventParticipantRepository,
    private val userService: UserService,
    private val auditService: AuditService,
    private val snapshots: LedgerSnapshots,
    private val notes: LedgerNotes,
    private val statisticsRecorder: StatisticsRecorder,
    private val scanRules: BarcodeScanRules,
    private val drinkStock: DrinkStockService
) {

    /**
     * Guthabenübersicht aller aktiven Mitglieder für die Kasse (Vorstand/Admin),
     * sortiert nach Namen.
     */
    @Transactional(readOnly = true)
    fun listBalances(principal: UserPrincipal): List<MemberBalanceOverviewDto> {
        val caller = userService.getOrCreateUser(principal)
        requireLedgerRead(caller, principal)
        return members.activeUsers()
            .map { member ->
                val entries = ledgerEntryRepository.findByMemberIdOrderByCreatedAtAsc(member.id)
                val balance = computeBalance(member, entries)
                MemberBalanceOverviewDto(
                    memberId = balance.memberId,
                    displayName = member.displayName,
                    currency = balance.currency,
                    creditBalance = balance.creditBalance,
                    lastEntryAt = entries.lastOrNull()?.createdAt
                )
            }
    }

    @Transactional(readOnly = true)
    fun getMemberBalance(memberId: UUID, principal: UserPrincipal): MemberBalanceDto {
        val caller = userService.getOrCreateUser(principal)
        requireCanReadMember(caller, principal, memberId)
        val member = requireUser(memberId)
        val entries = ledgerEntryRepository.findByMemberIdOrderByCreatedAtAsc(memberId)
        return computeBalance(member, entries)
    }

    @Transactional(readOnly = true)
    fun listMemberEntries(memberId: UUID, principal: UserPrincipal): List<LedgerEntryDto> {
        val caller = userService.getOrCreateUser(principal)
        requireCanReadMember(caller, principal, memberId)
        requireUser(memberId)
        val entries = snapshots.attach(ledgerEntryRepository.findByMemberIdOrderByCreatedAtAsc(memberId))
        val notesById = notes.notesFor(entries)
        return entries.map { toDto(it, notesById[it.id]) }
    }

    /**
     * Events für „Kasse & Finanzen“: nur aktive und abgeschlossene, neueste zuerst,
     * jeweils mit der Zahl ihrer Buchungen. Nur Events mit Buchungen haben eine Abrechnung.
     */
    @Transactional(readOnly = true)
    fun listTreasuryEvents(principal: UserPrincipal): List<TreasuryEventDto> {
        val caller = userService.getOrCreateUser(principal)
        requireEventSummaryAccess(caller, principal)
        val events = eventRepository.findByStatusIn(TREASURY_EVENT_STATUSES)
        if (events.isEmpty()) return emptyList()
        val counts = ledgerEntryRepository.countByEventIds(events.map { it.id })
            .associate { it.eventId to it.entryCount.toInt() }
        return events
            .sortedByDescending { it.startsAt }
            .map { event ->
                val entryCount = counts[event.id] ?: 0
                TreasuryEventDto(
                    id = event.id.toString(),
                    title = event.title,
                    status = event.status.name,
                    startsAt = event.startsAt,
                    endsAt = event.endsAt,
                    entryCount = entryCount,
                    hasSettlement = entryCount > 0
                )
            }
    }

    private fun requireEventSummaryAccess(caller: UserEntity, principal: UserPrincipal) {
        if (!access.hasAny(principal, caller, Permission.LEDGER_READ, Permission.EVENT_MANAGE)) {
            throw AccessDeniedException(
                Msg("error.ledger.eventSummaryDenied"),
                ErrorCode.ACCESS_DENIED
            )
        }
    }

    @Transactional(readOnly = true)
    fun getEventSummary(eventId: UUID, principal: UserPrincipal): EventLedgerSummaryDto {
        val caller = userService.getOrCreateUser(principal)
        requireEventSummaryAccess(caller, principal)
        val entries = snapshots.attach(ledgerEntryRepository.findByEventId(eventId))
        val purchases = entries.filter { it.entryType == LedgerEntryType.purchase }
        val purchaseCorrections = entries.filter {
            it.entryType == LedgerEntryType.correction && it.reversesEntry?.entryType == LedgerEntryType.purchase
        }
        val revenueTotal = purchases.sumOf { it.amount } -
            purchaseCorrections.sumOf { it.reversesEntry?.amount ?: BigDecimal.ZERO }
        val costTotal = purchases.sumOf { it.purchaseSnapshot?.costPrice ?: BigDecimal.ZERO } -
            purchaseCorrections.sumOf { it.reversesEntry?.purchaseSnapshot?.costPrice ?: BigDecimal.ZERO }
        val profitTotal = purchases.sumOf { it.purchaseSnapshot?.profit ?: BigDecimal.ZERO } -
            purchaseCorrections.sumOf { it.reversesEntry?.purchaseSnapshot?.profit ?: BigDecimal.ZERO }
        val creditConsumptionTotal =
            purchases.filter { it.accountingMode == AccountingMode.credit }.sumOf { it.amount } -
                purchaseCorrections
                    .filter { it.reversesEntry?.accountingMode == AccountingMode.credit }
                    .sumOf { it.reversesEntry?.amount ?: BigDecimal.ZERO }
        val currency = entries.firstOrNull()?.currency ?: DEFAULT_CURRENCY
        return EventLedgerSummaryDto(
            eventId = eventId.toString(),
            currency = currency,
            revenueTotal = revenueTotal.setScale(2),
            costTotal = costTotal.setScale(2),
            profitTotal = profitTotal.setScale(2),
            creditConsumptionTotal = creditConsumptionTotal.setScale(2),
            entryCount = entries.size
        )
    }

    fun topup(request: TopupRequest, idempotencyKey: String?, principal: UserPrincipal): LedgerEntryDto {
        val caller = userService.getOrCreateUser(principal)
        requireLedgerWrite(caller, principal)
        val key = requireIdempotencyKey(idempotencyKey)
        val amount = requirePositiveAmount(request.amount)
        val member = members.requireActiveUser(parseId(request.memberId, "memberId"))
        val currency = normalizeCurrency(request.currency)
        return appendWrite(
            AppendWriteCommand(
                scope = SCOPE_TOPUP,
                key = key,
                entryType = LedgerEntryType.topup,
                member = member,
                event = null,
                drink = null,
                amount = amount,
                currency = currency,
                accountingMode = AccountingMode.credit,
                source = null,
                actor = caller,
                reversesEntry = null,
                auditAction = AuditService.ACTION_LEDGER_TOPUP,
                note = request.note
            )
        )
    }

    fun payout(request: PayoutRequest, idempotencyKey: String?, principal: UserPrincipal): LedgerEntryDto {
        val caller = userService.getOrCreateUser(principal)
        requireLedgerWrite(caller, principal)
        val key = requireIdempotencyKey(idempotencyKey)
        val amount = requirePositiveAmount(request.amount)
        val member = members.requireActiveUser(parseId(request.memberId, "memberId"))
        val currency = normalizeCurrency(request.currency)
        return appendWrite(
            AppendWriteCommand(
                scope = SCOPE_PAYOUT,
                key = key,
                entryType = LedgerEntryType.payout,
                member = member,
                event = null,
                drink = null,
                amount = amount,
                currency = currency,
                accountingMode = AccountingMode.credit,
                source = null,
                actor = caller,
                reversesEntry = null,
                auditAction = AuditService.ACTION_LEDGER_PAYOUT,
                note = request.note
            )
        )
    }

    fun correct(request: CorrectionRequest, idempotencyKey: String?, principal: UserPrincipal): LedgerEntryDto {
        val caller = userService.getOrCreateUser(principal)
        requireLedgerWrite(caller, principal)
        val key = requireIdempotencyKey(idempotencyKey)
        val originalId = parseId(request.originalEntryId, "originalEntryId")
        val original = ledgerEntryRepository.findById(originalId).orElseThrow {
            ResourceNotFoundException(Msg("error.ledger.entryNotFound", originalId), ErrorCode.NOT_FOUND)
        }
        if (original.entryType == LedgerEntryType.correction) {
            throw InvalidRequestException(
                Msg("error.ledger.correctionOfCorrection"),
                ErrorCode.INVALID_REQUEST
            )
        }
        if (ledgerEntryRepository.findByReversesEntryId(originalId).isNotEmpty()) {
            throw ApiException(
                ErrorCode.LEDGER_ALREADY_CORRECTED,
                Msg("error.ledger.alreadyCorrected", originalId),
                HttpStatus.CONFLICT
            )
        }
        val member = original.member
            ?: throw ResourceNotFoundException(Msg("error.ledger.originalWithoutMember"), ErrorCode.NOT_FOUND)
        return appendWrite(
            AppendWriteCommand(
                scope = SCOPE_CORRECTION,
                key = key,
                entryType = LedgerEntryType.correction,
                member = member,
                event = original.event,
                drink = original.drink,
                food = original.food,
                amount = original.amount,
                currency = original.currency,
                accountingMode = original.accountingMode,
                source = null,
                actor = caller,
                reversesEntry = original,
                tallyCategory = original.tallyCategory,
                round = original.round,
                beneficiary = original.beneficiary,
                auditAction = AuditService.ACTION_LEDGER_CORRECTION,
                note = request.reason
            )
        )
    }

    /**
     * Bereits gespeicherte Buchung zu einem Idempotency-Key, damit ein wiederholter
     * Strich nicht erneut auf eine Runde geprüft wird (Issue #81).
     */
    @Transactional(readOnly = true)
    fun findByIdempotencyKey(idempotencyKey: String?): LedgerEntryEntity? {
        val key = idempotencyKey?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        return ledgerEntryRepository.findByIdempotencyKey(key).orElse(null)
    }

    /** DTO einer gespeicherten Buchung samt Beleg. */
    @Transactional(readOnly = true)
    fun describe(entry: LedgerEntryEntity): LedgerEntryDto = toDto(snapshots.attach(entry))

    /**
     * Macht einen eben erfassten Strichlisten-Kauf am Tablet rückgängig.
     *
     * Das Thekentablet darf keine allgemeinen Korrekturen buchen. Damit ein
     * versehentlicher Strich trotzdem sofort zurückgenommen werden kann, erlaubt
     * diese Methode genau eine Gegenbuchung, wenn die Ursprungsbuchung
     * - ein manueller Tablet-Kauf an genau diesem Event ist,
     * - vom selben Tablet-Benutzer erfasst wurde und
     * - höchstens [TABLET_UNDO_WINDOW] alt ist.
     * Alles andere bleibt eine Korrektur durch Vorstand/Admin. Wiederholungen mit
     * demselben Idempotency-Key liefern die bereits erzeugte Gegenbuchung.
     */
    fun undoTabletPurchase(
        eventId: UUID,
        entryId: UUID,
        actor: UserEntity,
        idempotencyKey: String?,
        now: Instant = Instant.now()
    ): LedgerEntryDto {
        val key = requireIdempotencyKey(idempotencyKey)
        val original = ledgerEntryRepository.findById(entryId).orElseThrow {
            ResourceNotFoundException(Msg("error.ledger.entryNotFound", entryId), ErrorCode.NOT_FOUND)
        }
        val replay = ledgerEntryRepository.findByIdempotencyKey(key).orElse(null)
        if (replay != null && replay.reversesEntry?.id == original.id) {
            return toDto(snapshots.attach(replay))
        }
        val tabletSource = original.source == PurchaseSource.tabletManual ||
            (original.round != null && (original.source == PurchaseSource.round || original.source == PurchaseSource.evening))
        if (original.entryType != LedgerEntryType.purchase ||
            !tabletSource ||
            original.event?.id != eventId
        ) {
            throw InvalidRequestException(
                Msg("error.ledger.undoOnlyTally"),
                ErrorCode.INVALID_REQUEST
            )
        }
        if (original.actor?.id != actor.id) {
            throw AccessDeniedException(
                Msg("error.ledger.undoOnlyRecorder"),
                ErrorCode.ACCESS_DENIED
            )
        }
        if (original.createdAt.isBefore(now.minus(TABLET_UNDO_WINDOW))) {
            throw InvalidRequestException(
                Msg("error.ledger.undoWindowExpired", TABLET_UNDO_WINDOW.toMinutes()),
                ErrorCode.INVALID_REQUEST
            )
        }
        if (ledgerEntryRepository.findByReversesEntryId(original.id).isNotEmpty()) {
            throw ApiException(
                ErrorCode.LEDGER_ALREADY_CORRECTED,
                Msg("error.ledger.alreadyUndone", original.id),
                HttpStatus.CONFLICT
            )
        }
        val member = original.member
            ?: throw ResourceNotFoundException(Msg("error.ledger.originalWithoutMember"), ErrorCode.NOT_FOUND)
        return appendWrite(
            AppendWriteCommand(
                scope = SCOPE_CORRECTION,
                key = key,
                entryType = LedgerEntryType.correction,
                member = member,
                event = original.event,
                drink = original.drink,
                food = original.food,
                amount = original.amount,
                currency = original.currency,
                accountingMode = original.accountingMode,
                source = null,
                actor = actor,
                reversesEntry = original,
                tallyCategory = original.tallyCategory,
                round = original.round,
                beneficiary = original.beneficiary,
                auditAction = AuditService.ACTION_LEDGER_CORRECTION,
                note = "tablet-undo; event=$eventId"
            )
        )
    }

    /**
     * PWA-Barcodekauf eines Mitglieds (TICKET-016). Der Client liefert nur Event und
     * gescannten Barcode; Käufer, Preis, Währung, Getränk und Abrechnungsmodus werden
     * serverseitig bestimmt: Käufer ist stets der angemeldete Benutzer, Preis/Währung
     * ermittelt [EventDrinkPricing] (Kategoriepreis > Event-Preis > Getränkepreis), der
     * Modus ist `credit` (persönliches Verzehrbudget), in Gruppen ohne Guthaben `revenueOnly` (nur erfasst).
     *
     * Der Kauf ist nur an einem aktiven Event, zu dem der Käufer gehört (eingeladen,
     * Veranstalter oder Vorstand/Admin), und für ein dort selbstbedienbares,
     * freigegebenes Getränk möglich. Es entsteht ein unveränderlicher Beleg-Snapshot.
     * Wiederholungen mit demselben Idempotency-Key erzeugen keine Doppelbuchung.
     */
    fun purchaseByBarcode(
        request: PurchaseRequest,
        idempotencyKey: String?,
        principal: UserPrincipal
    ): LedgerEntryDto {
        val caller = userService.getOrCreateUser(principal)
        requireMember(caller, principal)
        val key = requireIdempotencyKey(idempotencyKey)

        val event = requireEvent(parseId(request.eventId, "eventId"))
        if (event.status != EventStatus.active) {
            throw EventNotActiveException(
                Msg("error.ledger.barcodeEventNotActive"),
                ErrorCode.EVENT_NOT_ACTIVE
            )
        }
        if (!canBuyAt(caller, principal, event)) {
            throw AccessDeniedException(
                Msg("error.ledger.barcodeNotParticipant"),
                ErrorCode.ACCESS_DENIED
            )
        }

        val selected = scanRules.resolve(request.barcode, request.drinkId)
        val barcode = selected.barcode
        val drink = requireCatalogDrink(selected)
        val eventDrink = eventDrinkRepository.findByEventIdAndDrinkId(event.id, drink.id).orElseThrow {
            ApiException(
                ErrorCode.DRINK_NOT_IN_EVENT,
                Msg("error.ledger.drinkNotInEvent", selected.reference),
                HttpStatus.NOT_FOUND
            )
        }
        if (!eventDrink.selfServiceEnabled) {
            throw ApiException(
                ErrorCode.SELF_SERVICE_DISABLED,
                Msg("error.ledger.selfServiceDisabled"),
                HttpStatus.FORBIDDEN
            )
        }

        val pricing = EventDrinkPricing.resolve(eventDrink)
        val currency = pricing.currency
        val unitPrice = pricing.unitPrice
        val costPrice = (eventDrink.costPrice ?: drink.costPrice).setScale(2)
        val profit = (unitPrice - costPrice).setScale(2)

        return appendWrite(
            AppendWriteCommand(
                scope = SCOPE_PURCHASE,
                key = key,
                entryType = LedgerEntryType.purchase,
                tallyCategory = pricing.tallyCategory,
                member = caller,
                event = event,
                drink = drink,
                food = null,
                amount = unitPrice,
                currency = currency,
                accountingMode = access.currentKind().accountingMode,
                source = PurchaseSource.pwaBarcode,
                actor = caller,
                reversesEntry = null,
                auditAction = AuditService.ACTION_LEDGER_PURCHASE,
                note = "event=${event.id}; ${selectionNote(selected)}",
                snapshotFactory = {
                    PurchaseSnapshotEntity(
                        ledgerEntry = it,
                        itemType = "DRINK",
                        drinkName = drink.name,
                        foodName = null,
                        imageReference = eventDrink.imageSnapshot ?: drink.imageReference,
                        barcode = barcode,
                        unitPrice = unitPrice,
                        costPrice = costPrice,
                        profit = profit,
                        currency = currency,
                        catalogVersion = eventDrink.catalogVersion
                    )
                }
            )
        )
    }

    /**
     * Zeigt dem Mitglied vor dem Bezahlen, welches Getränk zum Barcode gehört und
     * was damit möglich ist; gebucht wird nichts.
     *
     * - Wird das Getränk an einem laufenden Event mit Selbstbedienung verkauft,
     *   an dem das Mitglied kaufen darf, gelten dieselben Regeln wie bei
     *   [purchaseByBarcode]: nur der Kauf über das Event (`options`).
     * - Sonst, solange das Mitglied an keinem laufenden Event mit
     *   Selbstbedienung teilnimmt (Issue #110): Kauf mit Guthaben zum
     *   Katalogpreis ([purchaseWithCredit]), wenn das Getränk im Katalog einen
     *   Preis hat, und Fremdgetränk ([ForeignDrinkService]), wenn die Statistik
     *   für die Person und die Gruppe eingeschaltet ist. Für ein Fremdgetränk
     *   reicht ein Eintrag in der Getränkedatenbank.
     */
    @Transactional(readOnly = true)
    fun previewBarcodePurchase(request: PurchasePreviewRequest, principal: UserPrincipal): PurchasePreviewDto {
        val caller = userService.getOrCreateUser(principal)
        requireMember(caller, principal)
        val selected = scanRules.resolve(request.barcode, request.drinkId)
        val barcode = selected.barcode
        val drink = selected.catalog
        val requestedEventId = request.eventId?.trim()?.ifBlank { null }?.let { parseId(it, "eventId") }

        val options = drink?.let { eventOptions(it, caller, principal, requestedEventId) }.orEmpty()
        val balance = computeBalance(caller, ledgerEntryRepository.findByMemberIdOrderByCreatedAtAsc(caller.id))
        if (options.isNotEmpty()) {
            return PurchasePreviewDto(
                barcode = barcode,
                drinkId = drink!!.id.toString(),
                drinkName = drink.name,
                imageReference = drink.imageReference,
                options = options,
                creditBalance = balance.creditBalance,
                balanceCurrency = balance.currency,
                libraryDrinkId = drink.libraryDrinkId?.toString()
            )
        }

        val library = selected.library
        if (drink == null && library == null) {
            throw ResourceNotFoundException(Msg("error.drink.barcodeNotFound", selected.reference), ErrorCode.NOT_FOUND)
        }
        val name = drink?.name ?: library!!.name
        // Mit Event-Bezug oder während eines laufenden Events mit Selbstbedienung: kein Kauf ohne Event.
        if (requestedEventId != null || scanRules.atSelfServiceEvent(caller)) {
            throw ApiException(
                ErrorCode.DRINK_NOT_IN_EVENT,
                Msg("error.ledger.noOpenEventForDrink", name),
                HttpStatus.NOT_FOUND
            )
        }
        // Gruppen ohne Guthaben: nur erfassen (Fremdgetränk), nie bezahlen.
        val credit = drink?.takeIf { it.defaultPrice.signum() > 0 && access.hasFeature(GroupFeature.credit) }
            ?.let { CreditPurchaseOptionDto(unitPrice = it.defaultPrice.setScale(2), currency = normalizeCurrency(it.currency)) }
        val foreignDrink = statisticsRecorder.allows(caller)
        if (credit == null && !foreignDrink) {
            throw ApiException(
                ErrorCode.DRINK_NOT_IN_EVENT,
                Msg("error.ledger.noScanOption", name),
                HttpStatus.NOT_FOUND
            )
        }
        return PurchasePreviewDto(
            barcode = barcode,
            drinkId = drink?.id?.toString(),
            drinkName = name,
            imageReference = drink?.imageReference,
            options = emptyList(),
            creditBalance = balance.creditBalance,
            balanceCurrency = balance.currency,
            creditPurchase = credit,
            foreignDrink = foreignDrink,
            libraryDrinkId = (drink?.libraryDrinkId ?: library?.id)?.toString()
        )
    }

    /** Laufende Events mit Selbstbedienung für [drink], an denen [caller] kaufen darf; neueste zuerst. */
    private fun eventOptions(
        drink: DrinkCatalogEntity,
        caller: UserEntity,
        principal: UserPrincipal,
        requestedEventId: UUID?
    ): List<PurchaseOptionDto> =
        eventDrinkRepository.findByDrinkId(drink.id)
            .filter { it.selfServiceEnabled }
            .mapNotNull { eventDrink -> eventDrink.event?.let { it to eventDrink } }
            .filter { (event, _) ->
                event.status == EventStatus.active &&
                    (requestedEventId == null || event.id == requestedEventId) &&
                    canBuyAt(caller, principal, event)
            }
            .sortedByDescending { (event, _) -> event.startsAt }
            .map { (event, eventDrink) ->
                val pricing = EventDrinkPricing.resolve(eventDrink)
                PurchaseOptionDto(
                    eventId = event.id.toString(),
                    eventTitle = event.title,
                    unitPrice = pricing.unitPrice,
                    currency = pricing.currency
                )
            }

    /**
     * Getränke, die ein Mitglied statt zu scannen aus dem Katalog der Gruppe
     * wählen kann (Issue #122): freigegeben, aktiv und mit Preis. Nach der
     * Auswahl geht es mit [previewBarcodePurchase] (Katalog-ID statt Strichcode)
     * weiter wie nach einem Scan. Nur der Katalog der aktuellen Gruppe ist
     * sichtbar.
     */
    @Transactional(readOnly = true)
    fun listPayableDrinks(principal: UserPrincipal): List<PurchasableDrinkDto> {
        val caller = userService.getOrCreateUser(principal)
        requireMember(caller, principal)
        val drinks = scanRules.payableCatalogDrinks(requirePrice = access.hasFeature(GroupFeature.credit))
        val stock = drinkStock.stockOf(drinks.map { it.id })
        return drinks.map {
            PurchasableDrinkDto(
                id = it.id.toString(),
                name = it.name,
                category = it.category,
                imageReference = it.imageReference,
                unitPrice = it.defaultPrice.setScale(2),
                currency = normalizeCurrency(it.currency),
                volumeMl = it.volumeMl,
                stock = stock[it.id]
            )
        }
    }

    /**
     * Kauf mit Guthaben ohne Event (Issue #110): nur, solange das Mitglied an
     * keinem laufenden Event mit Selbstbedienung teilnimmt (dort gilt
     * [purchaseByBarcode]). Es gilt der Preis aus dem Katalog der Gruppe; ohne
     * Preis ist der Kauf nicht möglich. Die Buchung trägt die Herkunft
     * `pwaBarcode` und lässt sich wie jeder eigene Barcodekauf 10 Minuten lang
     * zurücknehmen ([undoBarcodePurchase]). Mit `recordStatistics = false`
     * entsteht kein Statistikeintrag; sonst zählt der Kauf ohne Event-Bezug,
     * sofern Nutzer und Gruppe die Erfassung nicht ausgeschaltet haben.
     */
    fun purchaseWithCredit(
        request: CreditPurchaseRequest,
        idempotencyKey: String?,
        principal: UserPrincipal
    ): LedgerEntryDto {
        val caller = userService.getOrCreateUser(principal)
        requireMember(caller, principal)
        val key = requireIdempotencyKey(idempotencyKey)
        val selected = scanRules.resolve(request.barcode, request.drinkId)
        val barcode = selected.barcode
        val drink = requireCatalogDrink(selected)
        val replay = ledgerEntryRepository.findByIdempotencyKey(key).isPresent
        if (!replay && scanRules.atSelfServiceEvent(caller)) {
            throw ApiException(
                ErrorCode.CREDIT_PURCHASE_AT_EVENT,
                Msg("error.ledger.creditPurchaseAtEvent"),
                HttpStatus.CONFLICT
            )
        }
        if (drink.defaultPrice.signum() <= 0) {
            throw ApiException(
                ErrorCode.NO_CATALOG_PRICE,
                Msg("error.ledger.noCatalogPrice", drink.name),
                HttpStatus.NOT_FOUND
            )
        }
        val currency = normalizeCurrency(drink.currency)
        val unitPrice = drink.defaultPrice.setScale(2)
        val costPrice = drink.costPrice.setScale(2)
        val profit = (unitPrice - costPrice).setScale(2)
        val recordStatistics = request.recordStatistics != false

        return appendWrite(
            AppendWriteCommand(
                scope = SCOPE_PURCHASE,
                key = key,
                entryType = LedgerEntryType.purchase,
                member = caller,
                event = null,
                drink = drink,
                amount = unitPrice,
                currency = currency,
                accountingMode = AccountingMode.credit,
                source = PurchaseSource.pwaBarcode,
                actor = caller,
                auditAction = AuditService.ACTION_LEDGER_PURCHASE,
                note = "credit; ${selectionNote(selected)}; statistics=$recordStatistics",
                recordStatistics = recordStatistics,
                snapshotFactory = {
                    PurchaseSnapshotEntity(
                        ledgerEntry = it,
                        itemType = "DRINK",
                        drinkName = drink.name,
                        foodName = null,
                        imageReference = drink.imageReference,
                        barcode = barcode,
                        unitPrice = unitPrice,
                        costPrice = costPrice,
                        profit = profit,
                        currency = currency,
                        catalogVersion = drink.catalogVersion
                    )
                }
            )
        )
    }

    /**
     * Nimmt einen eigenen Barcodekauf zurück, so wie das Tablet einen eben
     * gesetzten Strich zurücknehmen darf: genau eine Gegenbuchung, nur für eigene
     * Barcodekäufe und nur innerhalb von [PURCHASE_UNDO_WINDOW]. Ältere Käufe
     * korrigiert der Vorstand. Wiederholungen mit demselben Idempotency-Key liefern
     * die bereits erzeugte Gegenbuchung.
     */
    fun undoBarcodePurchase(
        entryId: UUID,
        idempotencyKey: String?,
        principal: UserPrincipal,
        now: Instant = Instant.now()
    ): LedgerEntryDto {
        val caller = userService.getOrCreateUser(principal)
        requireMember(caller, principal)
        val key = requireIdempotencyKey(idempotencyKey)
        val original = ledgerEntryRepository.findById(entryId)
            .filter { it.member?.id == caller.id }
            .orElseThrow {
                ResourceNotFoundException(Msg("error.ledger.entryNotFound", entryId), ErrorCode.NOT_FOUND)
            }
        val replay = ledgerEntryRepository.findByIdempotencyKey(key).orElse(null)
        if (replay != null && replay.reversesEntry?.id == original.id) {
            return toDto(snapshots.attach(replay))
        }
        if (original.entryType != LedgerEntryType.purchase || original.source != PurchaseSource.pwaBarcode) {
            throw InvalidRequestException(
                Msg("error.ledger.undoOnlyBarcode"),
                ErrorCode.INVALID_REQUEST
            )
        }
        if (original.createdAt.isBefore(now.minus(PURCHASE_UNDO_WINDOW))) {
            throw InvalidRequestException(
                Msg("error.ledger.purchaseUndoWindowExpired", PURCHASE_UNDO_WINDOW.toMinutes()),
                ErrorCode.INVALID_REQUEST
            )
        }
        if (ledgerEntryRepository.findByReversesEntryId(original.id).isNotEmpty()) {
            throw ApiException(
                ErrorCode.LEDGER_ALREADY_CORRECTED,
                Msg("error.ledger.alreadyUndone", original.id),
                HttpStatus.CONFLICT
            )
        }
        return appendWrite(
            AppendWriteCommand(
                scope = SCOPE_CORRECTION,
                key = key,
                entryType = LedgerEntryType.correction,
                member = caller,
                event = original.event,
                drink = original.drink,
                food = original.food,
                amount = original.amount,
                currency = original.currency,
                accountingMode = original.accountingMode,
                source = null,
                actor = caller,
                reversesEntry = original,
                tallyCategory = original.tallyCategory,
                round = original.round,
                beneficiary = original.beneficiary,
                auditAction = AuditService.ACTION_LEDGER_CORRECTION,
                note = "member-undo; event=${original.event?.id ?: "-"}"
            )
        )
    }

    /**
     * Manueller Tablet-Kauf über die Strichliste (TICKET-017). Käufer, Getränk,
     * Preis, Währung und Abrechnungsmodus werden serverseitig vorgegeben: Der Käufer
     * ist ein bereits aufgelöstes Eventmitglied, Preis/Währung ermittelt
     * [EventDrinkPricing] (Kategoriepreis > Event-Preis > Getränkepreis), der Modus ist `credit` (in Gruppen ohne
     * Guthaben `revenueOnly`, siehe [de.maurer.baseservice.domain.GroupKind]) und die Herkunft `tabletManual`.
     *
     * Die fachliche Berechtigung (`purchase.tablet`), der aktive Eventstatus, die
     * Teilnahme des Käufers und die Tablet-Freigabe des Getränks werden im
     * [de.maurer.baseservice.service.TabletRecorderService] geprüft; hier entsteht
     * ausschließlich die unveränderliche Buchung samt Beleg-Snapshot. Wiederholungen
     * mit demselben Idempotency-Key erzeugen keine Doppelbuchung.
     */
    fun recordTabletPurchase(
        event: EventEntity,
        member: UserEntity,
        drink: DrinkCatalogEntity,
        eventDrink: EventDrinkEntity,
        actor: UserEntity,
        idempotencyKey: String?,
        round: RoundEntity? = null
    ): LedgerEntryDto {
        val key = requireIdempotencyKey(idempotencyKey)
        // Geht der Strich auf eine Runde, zahlt der Geber; getrunken hat [member].
        val payer = round?.sponsor ?: member
        val source = when (round?.kind) {
            null -> PurchaseSource.tabletManual
            RoundKind.round -> PurchaseSource.round
            RoundKind.evening -> PurchaseSource.evening
        }
        val pricing = EventDrinkPricing.resolve(eventDrink)
        val currency = pricing.currency
        val unitPrice = pricing.unitPrice
        val costPrice = (eventDrink.costPrice ?: drink.costPrice).setScale(2)
        val profit = (unitPrice - costPrice).setScale(2)

        return appendWrite(
            AppendWriteCommand(
                scope = SCOPE_PURCHASE,
                key = key,
                entryType = LedgerEntryType.purchase,
                tallyCategory = pricing.tallyCategory,
                round = round,
                beneficiary = if (round != null) member else null,
                member = payer,
                event = event,
                drink = drink,
                food = null,
                amount = unitPrice,
                currency = currency,
                accountingMode = access.currentKind().accountingMode,
                source = source,
                actor = actor,
                reversesEntry = null,
                auditAction = AuditService.ACTION_LEDGER_PURCHASE,
                note = "event=${event.id}; tablet; member=${member.id}; round=${round?.id ?: "-"}",
                snapshotFactory = {
                    PurchaseSnapshotEntity(
                        ledgerEntry = it,
                        itemType = "DRINK",
                        drinkName = drink.name,
                        foodName = null,
                        imageReference = eventDrink.imageSnapshot ?: drink.imageReference,
                        barcode = null,
                        unitPrice = unitPrice,
                        costPrice = costPrice,
                        profit = profit,
                        currency = currency,
                        catalogVersion = eventDrink.catalogVersion
                    )
                }
            )
        )
    }

    /**
     * Manueller Tablet-Kauf für Speisen über die Strichliste mit hierarchischer Preisauflösung.
     */
    fun recordTabletFoodPurchase(
        event: EventEntity,
        member: UserEntity,
        food: FoodCatalogEntity,
        eventFood: EventFoodEntity,
        actor: UserEntity,
        idempotencyKey: String?
    ): LedgerEntryDto {
        val key = requireIdempotencyKey(idempotencyKey)
        val currency = eventFood.currency
        val unitPrice = (eventFood.price ?: food.defaultPrice).setScale(2)
        val costPrice = (eventFood.costPrice ?: food.costPrice).setScale(2)
        val profit = (unitPrice - costPrice).setScale(2)

        return appendWrite(
            AppendWriteCommand(
                scope = SCOPE_PURCHASE,
                key = key,
                entryType = LedgerEntryType.purchase,
                member = member,
                event = event,
                drink = null,
                food = food,
                amount = unitPrice,
                currency = currency,
                accountingMode = access.currentKind().accountingMode,
                source = PurchaseSource.tabletManual,
                actor = actor,
                reversesEntry = null,
                auditAction = AuditService.ACTION_LEDGER_PURCHASE,
                note = "event=${event.id}; tablet_food; member=${member.id}",
                snapshotFactory = {
                    PurchaseSnapshotEntity(
                        ledgerEntry = it,
                        itemType = "FOOD",
                        drinkName = null,
                        foodName = food.name,
                        imageReference = null,
                        barcode = null,
                        unitPrice = unitPrice,
                        costPrice = costPrice,
                        profit = profit,
                        currency = currency,
                        catalogVersion = null
                    )
                }
            )
        )
    }

    private data class AppendWriteCommand(
        val scope: String,
        val key: String,
        val entryType: LedgerEntryType,
        val member: UserEntity,
        val event: EventEntity? = null,
        val drink: DrinkCatalogEntity? = null,
        val food: FoodCatalogEntity? = null,
        val amount: BigDecimal,
        val currency: String,
        val accountingMode: AccountingMode,
        val source: PurchaseSource? = null,
        val actor: UserEntity,
        val reversesEntry: LedgerEntryEntity? = null,
        val tallyCategory: TallyCategoryEntity? = null,
        val round: RoundEntity? = null,
        val beneficiary: UserEntity? = null,
        val auditAction: String,
        val note: String? = null,
        val snapshotFactory: ((LedgerEntryEntity) -> PurchaseSnapshotEntity)? = null,
        /** `false`: Kauf ohne Statistikeintrag (Guthabenkauf ohne Event, Issue #110). */
        val recordStatistics: Boolean = true
    )

    /**
     * Fügt eine Buchung idempotent an. Wiederholungen mit demselben Schlüssel und
     * identischen Kerndaten liefern die bestehende Buchung; abweichende Daten führen
     * zu einem `409 idempotency_conflict`.
     *
     * [cmd.snapshotFactory] erzeugt bei Käufen den unveränderlichen Beleg-Snapshot,
     * nachdem die Buchung gespeichert wurde.
     */
    private fun appendWrite(cmd: AppendWriteCommand): LedgerEntryDto {
        val existing = ledgerEntryRepository.findByIdempotencyKey(cmd.key).orElse(null)
        if (existing != null) {
            if (matchesReplay(existing, cmd.entryType, cmd.member, cmd.amount, cmd.currency)) {
                return toDto(snapshots.attach(existing), notes.noteFor(existing))
            }
            throw IdempotencyConflictException(
                Msg("error.idempotency.conflict", cmd.key),
                ErrorCode.IDEMPOTENCY_CONFLICT
            )
        }

        // Getränkebestand: Kauf zieht eine Flasche ab (bei 0 abgelehnt), Gegenbuchung legt sie zurück.
        val stockDrink = cmd.drink
        if (stockDrink != null) {
            when {
                cmd.entryType == LedgerEntryType.purchase -> drinkStock.take(stockDrink)
                cmd.reversesEntry?.entryType == LedgerEntryType.purchase -> drinkStock.giveBack(stockDrink)
            }
        }

        val entry = LedgerEntryEntity(
            entryType = cmd.entryType,
            event = cmd.event,
            member = cmd.member,
            drink = cmd.drink,
            food = cmd.food,
            amount = cmd.amount.setScale(2),
            currency = cmd.currency,
            accountingMode = cmd.accountingMode,
            source = cmd.source,
            actor = cmd.actor,
            reversesEntry = cmd.reversesEntry,
            idempotencyKey = cmd.key,
            tallyCategory = cmd.tallyCategory,
            round = cmd.round,
            beneficiary = cmd.beneficiary
        )
        val saved = ledgerEntryRepository.save(entry)
        cmd.snapshotFactory?.let {
            val snapshot = purchaseSnapshotRepository.save(it(saved))
            saved.purchaseSnapshot = snapshot
        }
        recordIdempotency(cmd.scope, cmd.key)
        val reversed = cmd.reversesEntry
        if (reversed != null) {
            statisticsRecorder.reverse(reversed)
        } else if (cmd.recordStatistics) {
            statisticsRecorder.ledgerEntry(saved)
        }
        val note = LedgerNotes.normalize(cmd.note)
        // Das Notizfeld muss zuletzt stehen: LedgerNotes liest es von dort für die Anzeige.
        auditService.recordLedgerEntry(
            cmd.actor,
            cmd.auditAction,
            saved.id,
            "type=${cmd.entryType}; member=${cmd.member.id}; amount=${cmd.amount.setScale(2)} ${cmd.currency}; " +
                "reverses=${cmd.reversesEntry?.id ?: "-"}; note=${note ?: "-"}"
        )
        val shownNote = note.takeIf {
            when (cmd.entryType) {
                LedgerEntryType.topup, LedgerEntryType.payout -> true
                LedgerEntryType.correction -> !LedgerNotes.isTechnical(cmd.auditAction, it ?: "")
                else -> false
            }
        }
        return toDto(saved, shownNote)
    }

    private fun matchesReplay(
        existing: LedgerEntryEntity,
        entryType: LedgerEntryType,
        member: UserEntity,
        amount: BigDecimal,
        currency: String
    ): Boolean =
        existing.entryType == entryType &&
            existing.member?.id == member.id &&
            existing.amount.compareTo(amount) == 0 &&
            existing.currency == currency

    private fun recordIdempotency(scope: String, key: String) {
        if (idempotencyRecordRepository.findByScopeAndIdempotencyKey(scope, key).isPresent) {
            return
        }
        idempotencyRecordRepository.save(
            IdempotencyRecordEntity(
                idempotencyKey = key,
                scope = scope,
                expiresAt = Instant.now().plus(IDEMPOTENCY_TTL)
            )
        )
    }

    /** Währung und Guthaben einer Person im aktuellen Stammtisch, ohne Rechteprüfung (für die Kontolöschung). */
    @Transactional(readOnly = true)
    fun creditBalanceOf(memberId: UUID): Pair<String, BigDecimal> {
        val entries = ledgerEntryRepository.findByMemberIdOrderByCreatedAtAsc(memberId)
        val balance = entries.sumOf { balanceDelta(it) }.setScale(2)
        return (entries.firstOrNull()?.currency ?: DEFAULT_CURRENCY) to balance
    }

    private fun computeBalance(member: UserEntity, entries: List<LedgerEntryEntity>): MemberBalanceDto {
        val topupTotal = entries.filter { it.entryType == LedgerEntryType.topup }.sumOf { it.amount }
        val payoutTotal = entries.filter { it.entryType == LedgerEntryType.payout }.sumOf { it.amount }
        val purchaseTotal = entries
            .filter { it.entryType == LedgerEntryType.purchase && it.accountingMode == AccountingMode.credit }
            .sumOf { it.amount }
        val correctionTotal = entries
            .filter { it.entryType == LedgerEntryType.correction }
            .sumOf { balanceDelta(it) }
        val creditBalance = entries.sumOf { balanceDelta(it) }
        val currency = entries.firstOrNull()?.currency ?: DEFAULT_CURRENCY
        return MemberBalanceDto(
            memberId = member.id.toString(),
            currency = currency,
            creditBalance = creditBalance.setScale(2),
            topupTotal = topupTotal.setScale(2),
            payoutTotal = payoutTotal.setScale(2),
            purchaseTotal = purchaseTotal.setScale(2),
            correctionTotal = correctionTotal.setScale(2),
            entryCount = entries.size
        )
    }

    /** Signierter Effekt einer Buchung auf das Guthaben. */
    private fun balanceDelta(entry: LedgerEntryEntity): BigDecimal = when (entry.entryType) {
        LedgerEntryType.topup -> entry.amount
        LedgerEntryType.payout -> entry.amount.negate()
        LedgerEntryType.purchase ->
            if (entry.accountingMode == AccountingMode.credit) entry.amount.negate() else BigDecimal.ZERO
        LedgerEntryType.correction -> entry.reversesEntry?.let { balanceDelta(it).negate() } ?: BigDecimal.ZERO
    }

    private fun requireCanReadMember(caller: UserEntity, principal: UserPrincipal, memberId: UUID) {
        if (caller.id == memberId) return
        if (access.has(principal, caller, Permission.LEDGER_READ)) return
        throw AccessDeniedException(
            Msg("error.ledger.balanceViewDenied"),
            ErrorCode.ACCESS_DENIED
        )
    }

    private fun requireLedgerRead(caller: UserEntity, principal: UserPrincipal) {
        if (!access.has(principal, caller, Permission.LEDGER_READ)) {
            throw AccessDeniedException(
                Msg("error.ledger.cashDenied"),
                ErrorCode.ACCESS_DENIED
            )
        }
    }

    private fun requireLedgerWrite(caller: UserEntity, principal: UserPrincipal) {
        if (!access.has(principal, caller, Permission.LEDGER_CORRECT)) {
            throw AccessDeniedException(
                Msg("error.ledger.cashDenied"),
                ErrorCode.ACCESS_DENIED
            )
        }
    }

    /**
     * Barcodekäufe sind der Mitglieder-PWA vorbehalten: nur wer Mitglied (bzw.
     * Vorstand/Admin) ist, darf für das eigene Konto kaufen. Gäste und die technische
     * Tablet-Rolle sind ausgeschlossen (`deny by default`).
     */
    private fun requireMember(caller: UserEntity, principal: UserPrincipal) {
        if (!access.has(principal, caller, Permission.PURCHASE_SELF)) {
            throw AccessDeniedException(
                Msg("error.ledger.barcodeMembersOnly"),
                ErrorCode.ACCESS_DENIED
            )
        }
    }

    /** Wer an einem Event kaufen darf: Event-Verwaltung (Vorstand), Veranstalter und Eingeladene. */
    private fun canBuyAt(caller: UserEntity, principal: UserPrincipal, event: EventEntity): Boolean =
        access.has(principal, caller, Permission.EVENT_MANAGE) ||
            event.owner?.id == caller.id ||
            eventParticipantRepository.findByEventIdAndUserId(event.id, caller.id).isPresent

    private fun requireEvent(id: UUID): EventEntity =
        eventRepository.findById(id).orElseThrow {
            ResourceNotFoundException(Msg("error.event.notFound", id), ErrorCode.NOT_FOUND)
        }

    /**
     * Löst einen Barcode auf ein freigegebenes, aktives Getränk auf. Nicht freigegebene
     * oder inaktive Getränke werden wie ein unbekannter Barcode behandelt.
     */
    /** Getränk aus dem Katalog der Gruppe; ein Eintrag nur in der Getränkedatenbank reicht zum Bezahlen nicht. */
    private fun requireCatalogDrink(selected: BarcodeScanRules.SelectedDrink): DrinkCatalogEntity =
        selected.catalog
            ?: throw ResourceNotFoundException(Msg("error.drink.barcodeNotFound", selected.reference), ErrorCode.NOT_FOUND)

    /** Herkunft des Getränks für die Buchungsnotiz: gescannt oder aus dem Katalog gewählt. */
    private fun selectionNote(selected: BarcodeScanRules.SelectedDrink): String =
        selected.barcode?.let { "barcode=$it" } ?: "catalog=${selected.catalog?.id}"

    /** Auch frühere Mitglieder: Kontoauszüge bleiben nach dem Austritt lesbar. */
    private fun requireUser(id: UUID): UserEntity = members.requireKnownUser(id)

    private fun parseId(value: String?, field: String): UUID = Identifiers.parseUuid(value, field)

    private fun requirePositiveAmount(amount: BigDecimal?): BigDecimal {
        val value = amount ?: throw InvalidRequestException(Msg("error.field.required", "amount"), ErrorCode.INVALID_REQUEST)
        if (value.signum() <= 0) {
            throw InvalidRequestException(Msg("error.ledger.amountNotPositive"), ErrorCode.INVALID_REQUEST)
        }
        return value
    }

    private fun requireIdempotencyKey(value: String?): String {
        val key = value?.trim()
        if (key.isNullOrBlank()) {
            throw InvalidRequestException(
                Msg("error.idempotency.keyRequired"),
                ErrorCode.IDEMPOTENCY_KEY_REQUIRED
            )
        }
        if (key.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
            throw InvalidRequestException(
                Msg("error.field.tooLong", "Idempotency-Key", MAX_IDEMPOTENCY_KEY_LENGTH),
                ErrorCode.INVALID_REQUEST
            )
        }
        return key
    }

    private fun normalizeCurrency(value: String?): String {
        val trimmed = value?.trim()
        if (trimmed.isNullOrBlank()) return DEFAULT_CURRENCY
        return trimmed.uppercase()
    }

    private fun toDto(entry: LedgerEntryEntity, note: String? = null): LedgerEntryDto {
        val snapshot = entry.purchaseSnapshot?.let {
            PurchaseSnapshotDto(
                itemType = it.itemType,
                drinkName = it.drinkName,
                foodName = it.foodName,
                imageReference = it.imageReference,
                barcode = it.barcode,
                unitPrice = it.unitPrice,
                costPrice = it.costPrice,
                profit = it.profit,
                currency = it.currency,
                catalogVersion = it.catalogVersion
            )
        }
        return LedgerEntryDto(
            id = entry.id.toString(),
            entryType = entry.entryType.name,
            eventId = entry.event?.id?.toString(),
            memberId = entry.member?.id?.toString().orEmpty(),
            memberDisplayName = entry.member?.displayName.orEmpty(),
            drinkId = entry.drink?.id?.toString(),
            foodId = entry.food?.id?.toString(),
            amount = entry.amount,
            currency = entry.currency,
            accountingMode = entry.accountingMode.name,
            source = entry.source?.name,
            actorId = entry.actor?.id?.toString().orEmpty(),
            reversesEntryId = entry.reversesEntry?.id?.toString(),
            idempotencyKey = entry.idempotencyKey,
            createdAt = entry.createdAt,
            snapshot = snapshot,
            tallyCategoryId = entry.tallyCategory?.id?.toString(),
            tallyCategoryName = entry.tallyCategory?.name,
            roundId = entry.round?.id?.toString(),
            beneficiaryId = entry.beneficiary?.id?.toString(),
            beneficiaryDisplayName = entry.beneficiary?.displayName,
            note = note
        )
    }

    companion object {
        const val DEFAULT_CURRENCY = "EUR"

        /** Events, die „Kasse & Finanzen“ zeigt: gerade aktiv oder abgeschlossen. */
        val TREASURY_EVENT_STATUSES: Set<EventStatus> = setOf(EventStatus.active, EventStatus.completed)
        const val MAX_IDEMPOTENCY_KEY_LENGTH = 128
        const val MAX_BARCODE_LENGTH = 128
        const val SCOPE_TOPUP = "ledger-topup"
        const val SCOPE_PAYOUT = "ledger-payout"
        const val SCOPE_CORRECTION = "ledger-correction"
        const val SCOPE_PURCHASE = "ledger-purchase"
        val IDEMPOTENCY_TTL: Duration = Duration.ofDays(30)

        /** Wie lange ein Tablet einen eigenen Strich selbst zurücknehmen darf. */
        val TABLET_UNDO_WINDOW: Duration = Duration.ofMinutes(10)

        /** Wie lange ein Mitglied einen eigenen Barcodekauf selbst zurücknehmen darf. */
        val PURCHASE_UNDO_WINDOW: Duration = TABLET_UNDO_WINDOW
    }
}
