package de.maurer.baseservice.service

import de.maurer.baseservice.domain.EventEntity
import de.maurer.baseservice.domain.UserEntity
import de.maurer.baseservice.dto.EventDeletionDto
import de.maurer.baseservice.error.AccessDeniedException
import de.maurer.baseservice.error.ErrorCode
import de.maurer.baseservice.error.InvalidRequestException
import de.maurer.baseservice.error.Msg
import de.maurer.baseservice.error.ResourceNotFoundException
import de.maurer.baseservice.repository.ChatMediaRepository
import de.maurer.baseservice.repository.ConversationRepository
import de.maurer.baseservice.repository.EventDrinkRepository
import de.maurer.baseservice.repository.EventFoodRepository
import de.maurer.baseservice.repository.EventGuestRepository
import de.maurer.baseservice.repository.EventInviteRepository
import de.maurer.baseservice.repository.EventParticipantRepository
import de.maurer.baseservice.repository.EventRepository
import de.maurer.baseservice.repository.EventSeriesRepository
import de.maurer.baseservice.repository.NotificationRepository
import de.maurer.baseservice.repository.StatisticRecordRepository
import de.maurer.baseservice.security.UserPrincipal
import org.slf4j.LoggerFactory
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import org.springframework.transaction.support.TransactionSynchronization
import org.springframework.transaction.support.TransactionSynchronizationManager
import java.time.Instant
import java.util.UUID

/**
 * Endgültiges Löschen von Events, die noch nicht begonnen haben.
 *
 * - Recht `event.delete` (Systemrolle Admin) oder Plattform-Admin.
 * - Nur Status Entwurf, Veröffentlicht oder Abgesagt, Beginn in der Zukunft und
 *   nicht schon vom Hintergrundjob aktiv gestellt.
 * - Hängen Buchungen, Runden oder Moments am Event, wird nicht gelöscht: diese
 *   Daten dürfen nicht verloren gehen.
 * - Weg sind danach Einladungen, Zu-/Absagen, Gäste, Getränke-/Speisenauswahl,
 *   der Event-Chat (samt Bildern/Videos), Statistik-Einträge und die Mitteilungen
 *   zum Event. Wer schon eingeladen war und nicht abgesagt hat, bekommt
 *   „Abgesagt: …“ als Mitteilung (wie beim Absagen).
 * - Serien: `this` löscht nur diesen Termin (er kommt nicht wieder), `following`
 *   diesen und alle folgenden, `all` alle noch nicht begonnenen Termine. Bei
 *   `following`/`all` endet die Serie dort. Vergangene Termine bleiben stehen.
 * - Jeder gelöschte Termin steht im Audit-Log (`EVENT_DELETED`).
 */
@Service
@Transactional
class EventDeletionService(
    private val eventRepository: EventRepository,
    private val eventParticipantRepository: EventParticipantRepository,
    private val eventInviteRepository: EventInviteRepository,
    private val eventGuestRepository: EventGuestRepository,
    private val eventDrinkRepository: EventDrinkRepository,
    private val eventFoodRepository: EventFoodRepository,
    private val conversationRepository: ConversationRepository,
    private val chatMediaRepository: ChatMediaRepository,
    private val notificationRepository: NotificationRepository,
    private val statisticRecordRepository: StatisticRecordRepository,
    private val seriesRepository: EventSeriesRepository,
    private val eventSeriesService: EventSeriesService,
    private val eventInvitationService: EventInvitationService,
    private val auditService: AuditService,
    private val mediaStore: MediaStore,
    private val userService: UserService,
    private val rules: EventDeletionRules
) {

    private val log = LoggerFactory.getLogger(EventDeletionService::class.java)

    fun delete(eventId: UUID, scope: String?, principal: UserPrincipal): EventDeletionDto {
        val caller = userService.getOrCreateUser(principal)
        if (!rules.mayDelete(principal, caller)) {
            throw AccessDeniedException(Msg("error.event.delete.denied"), ErrorCode.ACCESS_DENIED)
        }
        val event = eventRepository.findById(eventId).orElseThrow {
            ResourceNotFoundException(Msg("error.event.notFound", eventId), ErrorCode.NOT_FOUND)
        }
        val effectiveScope = scope?.trim()?.ifBlank { null } ?: EventSeriesService.SCOPE_THIS
        if (effectiveScope !in SCOPES) {
            throw InvalidRequestException(Msg("error.event.delete.invalidScope", effectiveScope), ErrorCode.INVALID_REQUEST)
        }
        val now = Instant.now()
        val series = event.series
        // Erst prüfen, dann löschen: entweder alle gewählten Termine oder keiner.
        requireDeletable(event, now)

        val targets: List<EventEntity> = if (series == null || effectiveScope == EventSeriesService.SCOPE_THIS) {
            listOf(event)
        } else {
            val occurrenceDate = event.seriesDate ?: event.startsAt.atZone(EventSeriesSupport.zone(series)).toLocalDate()
            eventRepository.findBySeriesIdOrderBySeriesDateAsc(series.id).filter { candidate ->
                when (effectiveScope) {
                    EventSeriesService.SCOPE_FOLLOWING ->
                        candidate.id == event.id || candidate.seriesDate?.let { !it.isBefore(occurrenceDate) } == true
                    // „Alle“: alles, was noch nicht begonnen hat; Vergangenes bleibt.
                    else -> candidate.id == event.id || (candidate.startsAt.isAfter(now) && candidate.autoActivatedAt == null &&
                        candidate.status in EventDeletionRules.DELETABLE_STATUSES)
                }
            }
        }
        targets.forEach { requireDeletable(it, now) }

        if (series != null) {
            if (effectiveScope == EventSeriesService.SCOPE_THIS) {
                val date = event.seriesDate
                if (date != null) eventSeriesService.excludeDate(series, date)
            } else {
                val from = targets.mapNotNull { it.seriesDate }.minOrNull()
                if (from != null) eventSeriesService.endFrom(series, from)
            }
            seriesRepository.save(series)
        }

        val mediaKeys = mutableListOf<String>()
        targets.sortedBy { it.startsAt }.forEach { mediaKeys += hardDelete(it, caller, effectiveScope) }
        eventRepository.flush()
        deleteFilesAfterCommit(mediaKeys)
        return EventDeletionDto(deleted = targets.size)
    }

    private fun requireDeletable(event: EventEntity, now: Instant) {
        val reason = rules.blocker(event, now) ?: return
        throw InvalidRequestException(reason, ErrorCode.INVALID_REQUEST)
    }

    /** Löscht ein Event samt allem, was nur an ihm hängt; liefert die Schlüssel der Chat-Dateien. */
    private fun hardDelete(event: EventEntity, caller: UserEntity, scope: String): List<String> {
        eventInvitationService.notifyDeleted(event)
        val participants = eventParticipantRepository.findByEventId(event.id)
        val details = "title=${event.title}; startsAt=${event.startsAt}; status=${event.status.name}; " +
            "participants=${participants.size}" + (event.series?.let { "; scope=$scope" } ?: "")
        auditService.recordEventDeleted(caller, event.id, details)

        val conversations = conversationRepository.findByEventId(event.id)
        val keys = conversations.flatMap { c -> chatMediaRepository.findByConversationId(c.id).map { it.storageKey } }
        val link = "/events/${event.id}"
        notificationRepository.deleteByLinkOrPrefix(link, "$link/%")
        statisticRecordRepository.deleteByEventId(event.id)

        eventParticipantRepository.deleteAll(participants)
        eventGuestRepository.deleteAll(eventGuestRepository.findByEventId(event.id))
        eventInviteRepository.deleteAll(eventInviteRepository.findByEventId(event.id))
        eventDrinkRepository.deleteAll(eventDrinkRepository.findByEventId(event.id))
        eventFoodRepository.deleteAll(eventFoodRepository.findByEventId(event.id))
        // Nachrichten, Reaktionen, Umfragen und Medienzeilen gehen per ON DELETE CASCADE mit.
        conversationRepository.deleteAll(conversations)
        eventRepository.delete(event)
        return keys
    }

    /** Dateien erst nach erfolgreichem Commit löschen; ein Rollback lässt sie stehen. */
    private fun deleteFilesAfterCommit(keys: List<String>) {
        if (keys.isEmpty()) return
        val delete = {
            keys.forEach { key ->
                try {
                    mediaStore.delete(key)
                } catch (e: RuntimeException) {
                    log.warn("Chat-Datei '{}' des gelöschten Events konnte nicht entfernt werden: {}", key, e.message)
                }
            }
        }
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(object : TransactionSynchronization {
                override fun afterCommit() = delete()
            })
        } else {
            delete()
        }
    }

    companion object {
        private val SCOPES = setOf(EventSeriesService.SCOPE_THIS, EventSeriesService.SCOPE_FOLLOWING, EventSeriesService.SCOPE_ALL)
    }
}
