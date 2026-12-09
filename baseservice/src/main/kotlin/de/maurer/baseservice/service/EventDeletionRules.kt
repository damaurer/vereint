package de.maurer.baseservice.service

import de.maurer.baseservice.domain.EventEntity
import de.maurer.baseservice.domain.EventStatus
import de.maurer.baseservice.domain.UserEntity
import de.maurer.baseservice.error.Msg
import de.maurer.baseservice.repository.LedgerEntryRepository
import de.maurer.baseservice.repository.MomentSessionRepository
import de.maurer.baseservice.repository.RoundRepository
import de.maurer.baseservice.security.Permission
import de.maurer.baseservice.security.UserPrincipal
import de.maurer.baseservice.tenancy.StammtischAccess
import org.springframework.stereotype.Component
import java.time.Instant

/**
 * Wann ein Event endgültig gelöscht werden darf (siehe [EventDeletionService]).
 * Eigene Komponente, damit auch die Eventdetails `canDelete` liefern können.
 */
@Component
class EventDeletionRules(
    private val ledgerEntryRepository: LedgerEntryRepository,
    private val roundRepository: RoundRepository,
    private val momentSessionRepository: MomentSessionRepository,
    private val access: StammtischAccess
) {

    /** Recht `event.delete` (Systemrolle Admin) oder Plattform-Admin. */
    fun mayDelete(principal: UserPrincipal, caller: UserEntity): Boolean =
        principal.platformAdmin || access.has(principal, caller, Permission.EVENT_DELETE)

    /** Ob [caller] dieses Event jetzt löschen könnte (Button in der Verwaltung). */
    fun canDelete(event: EventEntity, principal: UserPrincipal, caller: UserEntity): Boolean =
        mayDelete(principal, caller) && blocker(event, Instant.now()) == null

    /** Warum das Event nicht gelöscht werden darf; `null`, wenn es geht. */
    fun blocker(event: EventEntity, now: Instant): Msg? = when {
        event.status !in DELETABLE_STATUSES || event.autoActivatedAt != null -> Msg("error.event.delete.status")
        !event.startsAt.isAfter(now) -> Msg("error.event.delete.started")
        ledgerEntryRepository.findByEventId(event.id).isNotEmpty() ||
            roundRepository.findByEventIdOrderByCreatedAtAsc(event.id).isNotEmpty() -> Msg("error.event.delete.hasBookings")
        momentSessionRepository.findByEventIdOrderByCreatedAtDesc(event.id).isNotEmpty() -> Msg("error.event.delete.hasMoments")
        else -> null
    }

    companion object {
        /** Noch nicht gestartet: Entwurf, Veröffentlicht oder Abgesagt. */
        val DELETABLE_STATUSES = setOf(EventStatus.draft, EventStatus.published, EventStatus.cancelled)
    }
}
