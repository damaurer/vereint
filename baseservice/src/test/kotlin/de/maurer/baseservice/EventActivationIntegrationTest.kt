package de.maurer.baseservice

import de.maurer.baseservice.domain.EventEntity
import de.maurer.baseservice.domain.EventStatus
import de.maurer.baseservice.domain.UserEntity
import de.maurer.baseservice.dto.UpdateEventRequest
import de.maurer.baseservice.repository.EventRepository
import de.maurer.baseservice.repository.UserRepository
import de.maurer.baseservice.security.RolePermissionMatrix
import de.maurer.baseservice.security.UserPrincipal
import de.maurer.baseservice.security.UserRole
import de.maurer.baseservice.service.EventActivationService
import de.maurer.baseservice.service.EventService
import de.maurer.baseservice.service.TabletRecorderService
import de.maurer.baseservice.tenancy.StammtischJobs
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.test.context.ActiveProfiles
import org.springframework.transaction.PlatformTransactionManager
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.time.ZoneOffset
import java.time.temporal.ChronoUnit
import java.util.UUID

/**
 * Events gehen zur Startzeit von selbst auf aktiv und erscheinen damit am
 * Thekenterminal; nur automatisch aktivierte schließt der Job nach dem Ende ab.
 */
@SpringBootTest
@ActiveProfiles("test")
class EventActivationIntegrationTest @Autowired constructor(
    private val eventRepository: EventRepository,
    private val userRepository: UserRepository,
    private val stammtischJobs: StammtischJobs,
    private val transactionManager: PlatformTransactionManager,
    private val tabletRecorderService: TabletRecorderService,
    private val eventService: EventService
) {

    private val now: Instant = Instant.now().truncatedTo(ChronoUnit.SECONDS)

    private val terminal = UserPrincipal(
        subject = "kc-activation-terminal-${UUID.randomUUID()}",
        displayName = "Theke",
        roles = setOf(RolePermissionMatrix.ROLE_TABLET_RECORDER)
    )

    private fun activationAt(at: Instant) =
        EventActivationService(eventRepository, stammtischJobs, transactionManager, Clock.fixed(at, ZoneOffset.UTC))

    private fun event(status: EventStatus, startsIn: Duration, length: Duration? = Duration.ofHours(4)): EventEntity {
        val owner = userRepository.save(UserEntity(keycloakSubject = "kc-owner-${UUID.randomUUID()}", displayName = "Owner"))
        val start = now.plus(startsIn)
        return eventRepository.save(
            EventEntity(
                title = "Treffen ${UUID.randomUUID().toString().take(8)}",
                status = status,
                owner = owner,
                startsAt = start,
                endsAt = length?.let { start.plus(it) }
            )
        )
    }

    private fun reload(event: EventEntity) = eventRepository.findById(event.id).orElseThrow()

    @Test
    fun `published event becomes active thirty minutes before start`() {
        val soon = event(EventStatus.published, Duration.ofMinutes(25))
        val later = event(EventStatus.published, Duration.ofMinutes(40))

        activationAt(now).updateDue()

        assertEquals(EventStatus.active, reload(soon).status)
        assertEquals(now, reload(soon).autoActivatedAt)
        assertEquals(EventStatus.published, reload(later).status)
    }

    @Test
    fun `running event without end is activated, past and draft events are not`() {
        val running = event(EventStatus.published, Duration.ofHours(-2), length = null)
        val over = event(EventStatus.published, Duration.ofHours(-8), length = null)
        val endedEarlier = event(EventStatus.published, Duration.ofHours(-5), length = Duration.ofHours(2))
        val draft = event(EventStatus.draft, Duration.ofMinutes(-10))
        val cancelled = event(EventStatus.cancelled, Duration.ofMinutes(-10))

        activationAt(now).updateDue()

        assertEquals(EventStatus.active, reload(running).status)
        assertEquals(EventStatus.published, reload(over).status)
        assertEquals(EventStatus.published, reload(endedEarlier).status)
        assertEquals(EventStatus.draft, reload(draft).status)
        assertEquals(EventStatus.cancelled, reload(cancelled).status)
    }

    @Test
    fun `terminal lists an event that has just started without waiting for the job`() {
        val started = event(EventStatus.published, Duration.ofMinutes(-5))

        val listed = tabletRecorderService.listActiveEvents(terminal)

        assertTrue(listed.any { it.id == started.id.toString() })
        assertEquals(EventStatus.active, reload(started).status)
    }

    @Test
    fun `auto activated event is completed six hours after its end, manual ones stay active`() {
        val auto = event(EventStatus.published, Duration.ofMinutes(-30), length = Duration.ofHours(2))
        val manual = event(EventStatus.active, Duration.ofMinutes(-30), length = Duration.ofHours(2))
        activationAt(now).updateDue()
        assertEquals(EventStatus.active, reload(auto).status)

        activationAt(now.plus(Duration.ofHours(7))).updateDue()
        assertEquals(EventStatus.active, reload(auto).status)

        activationAt(now.plus(Duration.ofHours(8))).updateDue()
        assertEquals(EventStatus.completed, reload(auto).status)
        assertEquals(EventStatus.active, reload(manual).status)
    }

    @Test
    fun `setting the status by hand ends the automatic handling`() {
        val event = event(EventStatus.published, Duration.ofMinutes(-30), length = Duration.ofHours(2))
        activationAt(now).updateDue()
        val board = UserPrincipal(
            subject = "kc-activation-board-${UUID.randomUUID()}",
            displayName = "Vorstand",
            roles = setOf(UserRole.BOARD, UserRole.MEMBER)
        )

        eventService.updateEvent(event.id, UpdateEventRequest(status = "completed"), board)
        eventService.updateEvent(event.id, UpdateEventRequest(status = "active"), board)
        assertNull(reload(event).autoActivatedAt)

        activationAt(now.plus(Duration.ofDays(1))).updateDue()
        assertEquals(EventStatus.active, reload(event).status)
    }
}
