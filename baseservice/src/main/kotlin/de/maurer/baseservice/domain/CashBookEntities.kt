package de.maurer.baseservice.domain

import jakarta.persistence.*
import org.springframework.data.annotation.CreatedDate
import org.springframework.data.jpa.domain.support.AuditingEntityListener
import java.math.BigDecimal
import java.time.Instant
import java.util.UUID

/** Richtung einer Kassenbuchung des Vorstands. */
@Suppress("EnumEntryName")
enum class CashBookDirection {
    /** Geld kommt in die Kasse (Spende, Anfangsbestand, Einnahme außerhalb der App). */
    deposit,

    /** Geld geht aus der Kasse (Getränkeeinkauf, Ausgaben). */
    withdrawal;

    fun opposite(): CashBookDirection = if (this == deposit) withdrawal else deposit
}

/**
 * Zu- oder Abbuchung des Vorstands auf den Kassenstand der Gruppe (Tabelle
 * `cash_book_entries`, Migration `040-cash-book.xml`). Wie das Ledger
 * append-only: ein Fehler wird per Storno berichtigt, also eine Buchung in
 * Gegenrichtung mit Verweis [reversesEntry]. [amount] ist immer positiv.
 */
@Entity
@Table(name = "cash_book_entries")
@EntityListeners(AuditingEntityListener::class)
class CashBookEntryEntity(
    @Id
    @Column(name = "id", nullable = false)
    var id: UUID = UUID.randomUUID(),

    @Enumerated(EnumType.STRING)
    @Column(name = "direction", length = 16, nullable = false)
    var direction: CashBookDirection = CashBookDirection.deposit,

    @Column(name = "amount", precision = 10, scale = 2, nullable = false)
    var amount: BigDecimal = BigDecimal.ZERO,

    @Column(name = "currency", length = 3, nullable = false)
    var currency: String = "EUR",

    @Column(name = "reason", length = 255, nullable = false)
    var reason: String = "",

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "reverses_entry_id")
    var reversesEntry: CashBookEntryEntity? = null,

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "actor_id", nullable = false)
    var actor: UserEntity? = null,

    @Column(name = "idempotency_key", length = 128, nullable = false)
    var idempotencyKey: String = "",

    @CreatedDate
    @Column(name = "created_at", nullable = false, updatable = false)
    var createdAt: Instant = Instant.now()
) : StammtischScoped() {

    /** Wirkung auf den Kassenstand: positiv bei Zubuchung, negativ bei Abbuchung. */
    fun signedAmount(): BigDecimal = if (direction == CashBookDirection.deposit) amount else amount.negate()
}
