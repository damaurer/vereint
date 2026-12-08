package de.maurer.baseservice.service

import de.maurer.baseservice.domain.EventEntity
import de.maurer.baseservice.domain.EventStatus
import de.maurer.baseservice.repository.EventRepository
import de.maurer.baseservice.tenancy.StammtischJobs
import org.slf4j.LoggerFactory
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Service
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.annotation.Transactional
import org.springframework.transaction.support.TransactionTemplate
import java.time.Clock
import java.time.Duration
import java.time.Instant

/**
 * Stellt Events zur Startzeit von selbst auf aktiv, damit ein laufender Abend
 * ohne Handgriff am Thekenterminal und beim Bezahlen per Scan erscheint.
 *
 * - Veröffentlichte Events werden ab [ACTIVATE_BEFORE] vor Beginn aktiv,
 *   solange sie noch nicht vorbei sind (Ende oder ohne Ende Beginn + [OPEN_END]).
 * - Nur so aktivierte Events schließt der Job [COMPLETE_AFTER] nach dem Ende
 *   wieder ab. Von Hand aktiv gestellte Events bleiben, wie sie sind.
 * - Entwürfe und abgesagte Events bleiben unberührt.
 */
@Service
class EventActivationService(
    private val eventRepository: EventRepository,
    private val stammtischJobs: StammtischJobs,
    transactionManager: PlatformTransactionManager,
    private val clock: Clock = Clock.systemUTC()
) {

    private val log = LoggerFactory.getLogger(EventActivationService::class.java)
    private val tx = TransactionTemplate(transactionManager)

    /** Hintergrundlauf: jede Gruppe in ihrem eigenen Kontext und ihrer eigenen Transaktion. */
    @Scheduled(
        fixedDelayString = "\${vereint.events.activation-check-interval:PT1M}",
        initialDelayString = "\${vereint.events.activation-check-initial-delay:PT45S}"
    )
    fun updateEverywhere() {
        stammtischJobs.forEachStammtisch("event-activation") { tx.execute { updateDue() } }
    }

    /** Aktiviert fällige und schließt abgelaufene Events der aktuellen Gruppe ab; liefert die Zahl der Änderungen. */
    @Transactional
    fun updateDue(): Int {
        val now = clock.instant()
        var changed = 0
        for (event in eventRepository.findByStatusAndStartsAtLessThanEqual(EventStatus.published, now.plus(ACTIVATE_BEFORE))) {
            if (!endOf(event).isAfter(now)) continue
            event.status = EventStatus.active
            event.autoActivatedAt = now
            eventRepository.save(event)
            changed++
        }
        for (event in eventRepository.findByStatus(EventStatus.active)) {
            if (event.autoActivatedAt == null) continue
            if (now.isBefore(endOf(event).plus(COMPLETE_AFTER))) continue
            event.status = EventStatus.completed
            eventRepository.save(event)
            changed++
        }
        if (changed > 0) log.info("event activation changed {} event(s)", changed)
        return changed
    }

    private fun endOf(event: EventEntity): Instant = event.endsAt ?: event.startsAt.plus(OPEN_END)

    companion object {
        /** So lange vor Beginn ist die Theke schon offen. */
        val ACTIVATE_BEFORE: Duration = Duration.ofMinutes(30)

        /** Ohne Ende gilt ein Event bis sechs Stunden nach Beginn (wie in Eventliste und Chat). */
        val OPEN_END: Duration = Duration.ofHours(6)

        /** Nachlauf nach dem Ende für späte Buchungen, bevor das Event abgeschlossen wird. */
        val COMPLETE_AFTER: Duration = Duration.ofHours(6)
    }
}
