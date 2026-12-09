package de.maurer.baseservice.controller

import de.maurer.baseservice.dto.CashBookDto
import de.maurer.baseservice.dto.CashBookEntryDto
import de.maurer.baseservice.dto.CashBookEntryRequest
import de.maurer.baseservice.dto.CashBookReversalRequest
import de.maurer.baseservice.security.AuthContext
import de.maurer.baseservice.service.CashBookService
import de.maurer.baseservice.support.Identifiers
import io.swagger.v3.oas.annotations.Operation
import io.swagger.v3.oas.annotations.tags.Tag
import jakarta.validation.Valid
import org.springframework.http.HttpStatus
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.*

/**
 * Kassenstand der Gruppe und Kassenbuch des Vorstands (Zu-/Abbuchungen mit
 * Grund, Storno). Lesen braucht `ledger.read`, Buchen `ledger.correct`;
 * Schreibvorgänge verlangen den Header `Idempotency-Key`.
 */
@RestController
@RequestMapping("/api/v1/ledger/cash")
@Tag(name = "Kassenbuch", description = "Kassenstand und Zu-/Abbuchungen des Vorstands")
class CashBookController(
    private val cashBookService: CashBookService,
    private val authContext: AuthContext
) {

    @GetMapping
    @Operation(
        summary = "Kassenstand abrufen",
        description = "Kassenstand, offenes Guthaben der Mitglieder, Gewinn und Kassenbuch der Gruppe (Vorstand/Admin)"
    )
    fun overview(): ResponseEntity<CashBookDto> =
        ResponseEntity.ok(cashBookService.overview(authContext.getRequiredPrincipal()))

    @PostMapping("/entries")
    @Operation(summary = "Zu- oder abbuchen", description = "Bucht Geld mit Grund in die Kasse oder aus der Kasse (Vorstand/Admin)")
    fun book(
        @RequestHeader(value = LedgerController.IDEMPOTENCY_HEADER, required = false) idempotencyKey: String?,
        @Valid @RequestBody request: CashBookEntryRequest
    ): ResponseEntity<CashBookEntryDto> =
        ResponseEntity.status(HttpStatus.CREATED)
            .body(cashBookService.book(request, idempotencyKey, authContext.getRequiredPrincipal()))

    @PostMapping("/entries/{entryId}/reverse")
    @Operation(summary = "Kassenbuchung stornieren", description = "Bucht denselben Betrag in Gegenrichtung zurück (Vorstand/Admin)")
    fun reverse(
        @PathVariable("entryId") entryId: String,
        @RequestHeader(value = LedgerController.IDEMPOTENCY_HEADER, required = false) idempotencyKey: String?,
        @Valid @RequestBody(required = false) request: CashBookReversalRequest?
    ): ResponseEntity<CashBookEntryDto> =
        ResponseEntity.status(HttpStatus.CREATED).body(
            cashBookService.reverse(
                Identifiers.parseUuid(entryId, "entryId"),
                request,
                idempotencyKey,
                authContext.getRequiredPrincipal()
            )
        )
}
