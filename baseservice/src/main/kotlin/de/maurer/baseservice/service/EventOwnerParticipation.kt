package de.maurer.baseservice.service

import de.maurer.baseservice.domain.EventEntity
import de.maurer.baseservice.domain.EventParticipantEntity
import de.maurer.baseservice.domain.RsvpStatus
import de.maurer.baseservice.repository.EventParticipantRepository
import org.springframework.stereotype.Component
import java.time.Duration
import java.time.Instant

/**
 * Wer ein Event anlegt, nimmt selbst teil: Der Owner steht als Teilnehmer mit
 * „Zugesagt“ im Event und kann die Antwort später wie alle anderen ändern.
 *
 * Er bekommt keine Einladung zu seinem eigenen Event (die Einladung gilt als
 * verschickt), keinen Hinweis „hat zugesagt“ im Event-Chat und keinen
 * Statistik-Eintrag für eine Antwort. Erinnerungen bekommt er wie alle, die
 * zugesagt haben. Bestehende Events bleiben, wie sie sind.
 */
@Component
class EventOwnerParticipation(
    private val eventParticipantRepository: EventParticipantRepository
) {

    /** Trägt den Owner von [event] als zugesagt ein, falls er dort noch nicht steht. */
    fun acceptForOwner(event: EventEntity) {
        val owner = event.owner ?: return
        if (eventParticipantRepository.findByEventIdAndUserId(event.id, owner.id).isPresent) return
        val now = Instant.now()
        val participant = EventParticipantEntity(event = event, user = owner, role = EventService.PARTICIPANT_ROLE_DEFAULT)
        participant.rsvp = RsvpStatus.accepted
        participant.rsvpAt = now
        participant.invitationSentAt = now
        // Wie bei verspäteten Einladungen: Ist der Erinnerungszeitpunkt schon vorbei, entfällt sie.
        val reminderAt = event.reminderHoursBefore?.let { event.startsAt.minus(Duration.ofHours(it.toLong())) }
        if (reminderAt != null && !now.isBefore(reminderAt)) participant.reminderSentAt = now
        eventParticipantRepository.save(participant)
    }
}
