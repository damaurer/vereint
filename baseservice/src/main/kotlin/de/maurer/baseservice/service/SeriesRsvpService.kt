package de.maurer.baseservice.service

import de.maurer.baseservice.domain.EventEntity
import de.maurer.baseservice.domain.EventSeriesEntity
import de.maurer.baseservice.domain.EventSeriesRsvpEntity
import de.maurer.baseservice.domain.EventStatus
import de.maurer.baseservice.domain.RsvpStatus
import de.maurer.baseservice.domain.StatisticFeature
import de.maurer.baseservice.domain.StatisticKind
import de.maurer.baseservice.domain.UserEntity
import de.maurer.baseservice.dto.EventDto
import de.maurer.baseservice.dto.RsvpRequest
import de.maurer.baseservice.error.AccessDeniedException
import de.maurer.baseservice.error.ErrorCode
import de.maurer.baseservice.error.InvalidRequestException
import de.maurer.baseservice.error.Msg
import de.maurer.baseservice.error.ResourceNotFoundException
import de.maurer.baseservice.repository.EventParticipantRepository
import de.maurer.baseservice.repository.EventRepository
import de.maurer.baseservice.repository.EventSeriesRepository
import de.maurer.baseservice.repository.EventSeriesRsvpRepository
import de.maurer.baseservice.security.UserPrincipal
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.time.Instant
import java.util.UUID

/**
 * Zu- oder Absage für einen Termin einer Serie und alle folgenden.
 *
 * - Die Antwort gilt für diesen Termin und jeden folgenden, der noch Antworten
 *   annimmt, auch über eine Teilung der Serie hinweg. Frühere eigene Antworten
 *   auf diese Termine werden ersetzt.
 * - Sie bleibt an der Serie stehen ([EventSeriesRsvpEntity]): Jeder später
 *   angelegte Termin übernimmt sie für alle, die dazu eingeladen werden. Wer
 *   so schon geantwortet hat, bekommt für den Termin keine Einladung mehr,
 *   die Erinnerung aber schon.
 * - Einzelne Termine lassen sich danach wie gewohnt einzeln beantworten.
 * - Im Serien-Chat steht ein einziger Hinweis, in der Statistik eine Antwort.
 */
@Service
@Transactional
class SeriesRsvpService(
    private val eventRepository: EventRepository,
    private val seriesRepository: EventSeriesRepository,
    private val seriesRsvpRepository: EventSeriesRsvpRepository,
    private val eventParticipantRepository: EventParticipantRepository,
    private val userService: UserService,
    private val eventService: EventService,
    private val chatRsvpNotes: ChatRsvpNotes,
    private val statisticsRecorder: StatisticsRecorder
) {

    fun respondFollowing(eventId: UUID, request: RsvpRequest, principal: UserPrincipal): EventDto {
        val caller = userService.getOrCreateUser(principal)
        val event = eventRepository.findById(eventId).orElseThrow {
            ResourceNotFoundException(Msg("error.event.notFound", eventId), ErrorCode.NOT_FOUND)
        }
        val series = event.series
            ?: throw InvalidRequestException(Msg("error.event.series.notSeries"), ErrorCode.INVALID_REQUEST)
        val anchor = eventParticipantRepository.lockByEventIdAndUserId(event.id, caller.id).orElseThrow {
            AccessDeniedException(Msg("error.event.rsvp.notInvited"), ErrorCode.ACCESS_DENIED)
        }
        if (event.status in CLOSED) {
            throw InvalidRequestException(Msg("error.event.rsvp.closed"), ErrorCode.INVALID_REQUEST)
        }
        val status = RsvpStatus.fromValue(request.status)
            ?.takeIf { it != RsvpStatus.invited }
            ?: throw InvalidRequestException(Msg("validation.rsvp.allowed"), ErrorCode.INVALID_REQUEST)

        val now = Instant.now()
        val rootId = series.chatRootId ?: series.id
        val targets = eventRepository.findByChatRoot(rootId)
            .filter { it.id == event.id || (it.status !in CLOSED && !it.startsAt.isBefore(event.startsAt) && !it.startsAt.isBefore(now)) }
        var changed = false
        for (target in targets) {
            val participant = if (target.id == event.id) {
                anchor
            } else {
                eventParticipantRepository.lockByEventIdAndUserId(target.id, caller.id).orElse(null) ?: continue
            }
            val fromSeries = target.id != event.id
            if (participant.rsvp == status && participant.rsvpFromSeries == fromSeries) continue
            if (participant.rsvp != status) changed = true
            participant.rsvp = status
            participant.rsvpAt = now
            participant.rsvpFromSeries = fromSeries
            // Schon beantwortet: Die Einladung zu diesem Termin wäre nur Lärm.
            if (participant.invitationSentAt == null) participant.invitationSentAt = now
            eventParticipantRepository.save(participant)
        }

        // Stehende Antwort an dieser Serie und an jeder später abgeteilten.
        val anchorDate = event.seriesDate
        seriesRepository.findByChatRoot(rootId)
            .filter { it.id == series.id || anchorDate == null || it.startsOn.isAfter(anchorDate) }
            .forEach { if (store(it, caller, status)) changed = true }

        if (changed) {
            chatRsvpNotes.seriesRsvpChanged(event, caller, status)
            statisticsRecorder.record(
                StatisticFeature.RSVP,
                kind = StatisticKind.RESPONSE,
                actor = caller,
                event = event,
                variant = status.name,
                respondsTo = event.id,
                sourceId = anchor.id
            )
        }
        return eventService.getEvent(event.id, principal)
    }

    /**
     * Übernimmt die stehenden Antworten der Serie in die Einladungen zu
     * [event], etwa nach dem Anlegen eines neuen Termins.
     */
    fun applyStanding(event: EventEntity) {
        val series = event.series ?: return
        if (event.status in CLOSED) return
        val answers = seriesRsvpRepository.findBySeriesId(series.id)
            .mapNotNull { answer -> answer.user?.id?.let { it to answer.rsvp } }
            .toMap()
        if (answers.isEmpty()) return
        val now = Instant.now()
        for (participant in eventParticipantRepository.findByEventId(event.id)) {
            val answer = answers[participant.user?.id] ?: continue
            if (participant.rsvp == answer) continue
            // Eine eigene Antwort auf genau diesen Termin bleibt.
            if (participant.rsvp != RsvpStatus.invited && !participant.rsvpFromSeries && participant.user?.id != event.owner?.id) continue
            participant.rsvp = answer
            participant.rsvpAt = now
            participant.rsvpFromSeries = true
            if (participant.invitationSentAt == null) participant.invitationSentAt = now
            eventParticipantRepository.save(participant)
        }
    }

    /** Beim Teilen einer Serie: Die neue Serie übernimmt die stehenden Antworten. */
    fun copyStanding(from: EventSeriesEntity, to: EventSeriesEntity) {
        seriesRsvpRepository.findBySeriesId(from.id).forEach {
            seriesRsvpRepository.save(EventSeriesRsvpEntity(series = to, user = it.user, rsvp = it.rsvp))
        }
    }

    private fun store(series: EventSeriesEntity, user: UserEntity, status: RsvpStatus): Boolean {
        val existing = seriesRsvpRepository.findBySeriesIdAndUserId(series.id, user.id).orElse(null)
        if (existing != null) {
            if (existing.rsvp == status) return false
            existing.rsvp = status
            seriesRsvpRepository.save(existing)
            return true
        }
        seriesRsvpRepository.save(EventSeriesRsvpEntity(series = series, user = user, rsvp = status))
        return true
    }

    companion object {
        private val CLOSED = setOf(EventStatus.cancelled, EventStatus.archived, EventStatus.completed)
    }
}
