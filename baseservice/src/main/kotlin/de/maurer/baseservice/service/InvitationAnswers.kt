package de.maurer.baseservice.service

import de.maurer.baseservice.domain.EventParticipantEntity

/**
 * Eigene Antwort zu Einladungs-Mitteilungen: Mitteilungsliste und Service
 * Worker zeigen Zu- und Absagen nur, solange die Antwort sie noch ändert.
 */
internal object InvitationAnswers {

    private val EVENT_LINK = Regex("^/events/([0-9a-fA-F-]{36})/?$")

    /** Antwort je Event-ID (als String) aus den eigenen Teilnahmen. */
    fun of(participations: List<EventParticipantEntity>): Map<String, String> =
        participations.mapNotNull { p -> p.event?.id?.let { it.toString() to p.rsvp.name } }.toMap()

    /** Antwort zur Mitteilung, nur bei Einladungen mit Event-Link. */
    fun answerFor(type: String, link: String?, answers: Map<String, String>): String? {
        if (type != EventInvitationService.TYPE_INVITATION || link == null) return null
        val eventId = EVENT_LINK.matchEntire(link)?.groupValues?.get(1)?.lowercase() ?: return null
        return answers[eventId]
    }
}
