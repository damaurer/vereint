package de.maurer.baseservice

import de.maurer.baseservice.domain.EventEntity
import de.maurer.baseservice.domain.EventStatus
import de.maurer.baseservice.domain.UserEntity
import de.maurer.baseservice.dto.CreateEventRequest
import de.maurer.baseservice.dto.RecurrenceRequest
import de.maurer.baseservice.dto.SendMessageRequest
import de.maurer.baseservice.error.AccessDeniedException
import de.maurer.baseservice.error.InvalidRequestException
import de.maurer.baseservice.repository.AuditLogRepository
import de.maurer.baseservice.repository.ConversationRepository
import de.maurer.baseservice.repository.EventParticipantRepository
import de.maurer.baseservice.repository.EventRepository
import de.maurer.baseservice.repository.NotificationRepository
import de.maurer.baseservice.security.UserPrincipal
import de.maurer.baseservice.security.UserRole
import de.maurer.baseservice.service.AuditService
import de.maurer.baseservice.service.ChatService
import de.maurer.baseservice.service.EventDeletionService
import de.maurer.baseservice.service.EventSeriesService
import de.maurer.baseservice.service.EventService
import de.maurer.baseservice.service.MembershipService
import de.maurer.baseservice.service.UserService
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.test.context.ActiveProfiles
import java.time.DayOfWeek
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.temporal.TemporalAdjusters
import java.util.UUID

/**
 * Admins löschen Events, die noch nicht begonnen haben, endgültig; bei Serien
 * nur diesen, diesen und folgende oder alle kommenden Termine.
 */
@SpringBootTest
@ActiveProfiles("test")
class EventDeletionIntegrationTest @Autowired constructor(
    private val eventDeletionService: EventDeletionService,
    private val eventService: EventService,
    private val eventSeriesService: EventSeriesService,
    private val chatService: ChatService,
    private val userService: UserService,
    private val membershipService: MembershipService,
    private val eventRepository: EventRepository,
    private val eventParticipantRepository: EventParticipantRepository,
    private val conversationRepository: ConversationRepository,
    private val notificationRepository: NotificationRepository,
    private val auditLogRepository: AuditLogRepository
) {
    private val zone = ZoneId.of("Europe/Berlin")

    private val admin = UserPrincipal(
        subject = "kc-delete-admin-${UUID.randomUUID()}",
        displayName = "Admin",
        roles = setOf(UserRole.ADMIN, UserRole.MEMBER)
    )

    private val board = UserPrincipal(
        subject = "kc-delete-board-${UUID.randomUUID()}",
        displayName = "Vorstand",
        roles = setOf(UserRole.BOARD, UserRole.MEMBER)
    )

    private fun person(name: String): Pair<UserPrincipal, UserEntity> {
        val principal = UserPrincipal(subject = "kc-delete-${UUID.randomUUID()}", displayName = name, roles = setOf(UserRole.MEMBER))
        val user = userService.getOrCreateUser(principal)
        membershipService.addMember(user)
        return principal to user
    }

    private fun single(invitee: UserEntity? = null, startsIn: Duration = Duration.ofDays(3), status: String = "published") =
        eventService.createEvent(
            CreateEventRequest(
                title = "Grillen ${UUID.randomUUID().toString().take(6)}",
                startsAt = Instant.now().plus(startsIn),
                status = status,
                inviteUserIds = listOfNotNull(invitee?.id?.toString())
            ),
            board
        )

    private fun reload(id: String): EventEntity? = eventRepository.findById(UUID.fromString(id)).orElse(null)

    private fun nextWeekday(day: DayOfWeek): LocalDate = LocalDate.now(zone).plusDays(1).with(TemporalAdjusters.nextOrSame(day))

    private fun at(date: LocalDate, time: String) = date.atTime(LocalTime.parse(time)).atZone(zone).toInstant()

    private fun weekly(count: Int) = nextWeekday(DayOfWeek.WEDNESDAY).let { start ->
        eventSeriesService.create(
            CreateEventRequest(
                title = "Probe ${UUID.randomUUID().toString().take(6)}",
                startsAt = at(start, "19:00"),
                status = "published",
                recurrence = RecurrenceRequest(frequency = "WEEKLY", weekdays = listOf("WE"), count = count)
            ),
            board
        )
    }

    @Test
    fun `admin deletes an upcoming event with invitations, chat and notifications`() {
        val (anna, annaUser) = person("Anna")
        val event = single(annaUser)
        val eventId = UUID.fromString(event.id)
        chatService.sendMessage(eventId, SendMessageRequest(message = "Ich bringe Salat"), anna)
        val chatIds = conversationRepository.findByEventId(eventId).map { it.id }
        assertTrue(chatIds.isNotEmpty())
        assertTrue(notificationRepository.findByUserIdOrderByCreatedAtDesc(annaUser.id).any { it.link == "/events/$eventId" })
        assertTrue(eventService.getEvent(eventId, admin).canDelete)

        val result = eventDeletionService.delete(eventId, null, admin)

        assertEquals(1, result.deleted)
        assertNull(reload(event.id))
        assertTrue(eventParticipantRepository.findByEventId(eventId).isEmpty())
        chatIds.forEach { assertFalse(conversationRepository.existsById(it)) }
        val notes = notificationRepository.findByUserIdOrderByCreatedAtDesc(annaUser.id)
        assertTrue(notes.none { it.link?.startsWith("/events/$eventId") == true }, "alte Einladung ist weg")
        assertTrue(notes.any { it.type == "event_cancelled" && it.link == null }, "Anna erfährt, dass es nicht stattfindet")
        val audit = auditLogRepository.findByTargetEntityAndTargetId(AuditService.TARGET_EVENT, eventId.toString())
        assertEquals(listOf(AuditService.ACTION_EVENT_DELETED), audit.map { it.action })
    }

    @Test
    fun `only admins may delete, board and owner may not`() {
        val event = single()
        val eventId = UUID.fromString(event.id)

        assertFalse(eventService.getEvent(eventId, board).canDelete)
        assertThrows<AccessDeniedException> { eventDeletionService.delete(eventId, null, board) }
        assertNotNull(reload(event.id))
    }

    @Test
    fun `started, active and auto activated events cannot be deleted`() {
        val started = single(startsIn = Duration.ofMinutes(-5))
        val active = single(status = "published").also {
            val entity = reload(it.id)!!
            entity.status = EventStatus.active
            eventRepository.save(entity)
        }
        val autoActivated = single().also {
            val entity = reload(it.id)!!
            entity.autoActivatedAt = Instant.now()
            entity.status = EventStatus.active
            eventRepository.save(entity)
        }

        listOf(started, active, autoActivated).forEach { event ->
            val id = UUID.fromString(event.id)
            assertFalse(eventService.getEvent(id, admin).canDelete)
            assertThrows<InvalidRequestException> { eventDeletionService.delete(id, null, admin) }
            assertNotNull(reload(event.id))
        }
    }

    @Test
    fun `draft and cancelled events can be deleted`() {
        val draft = single(status = "draft")
        val cancelled = single(status = "published").also {
            val entity = reload(it.id)!!
            entity.status = EventStatus.cancelled
            eventRepository.save(entity)
        }
        eventDeletionService.delete(UUID.fromString(draft.id), "this", admin)
        eventDeletionService.delete(UUID.fromString(cancelled.id), "this", admin)
        assertNull(reload(draft.id))
        assertNull(reload(cancelled.id))
    }

    @Test
    fun `deleting one date of a series keeps it from coming back`() {
        val first = weekly(5)
        val seriesId = UUID.fromString(first.series!!.id)
        val dates = eventRepository.findBySeriesIdOrderBySeriesDateAsc(seriesId)
        assertEquals(5, dates.size)

        eventDeletionService.delete(dates[2].id, "this", admin)
        eventSeriesService.extendAll()

        val left = eventRepository.findBySeriesIdOrderBySeriesDateAsc(seriesId)
        assertEquals(4, left.size)
        assertFalse(left.any { it.seriesDate == dates[2].seriesDate }, "der gelöschte Tag kommt nicht wieder")
    }

    @Test
    fun `deleting this and following ends the series, all removes every upcoming date`() {
        val first = weekly(6)
        val seriesId = UUID.fromString(first.series!!.id)
        val dates = eventRepository.findBySeriesIdOrderBySeriesDateAsc(seriesId)

        assertEquals(3, eventDeletionService.delete(dates[3].id, "following", admin).deleted)
        eventSeriesService.extendAll()
        assertEquals(dates.take(3).map { it.id }, eventRepository.findBySeriesIdOrderBySeriesDateAsc(seriesId).map { it.id })

        assertEquals(3, eventDeletionService.delete(dates[1].id, "all", admin).deleted)
        eventSeriesService.extendAll()
        assertTrue(eventRepository.findBySeriesIdOrderBySeriesDateAsc(seriesId).isEmpty())
    }

    @Test
    fun `unknown scope is rejected`() {
        val event = single()
        assertThrows<InvalidRequestException> { eventDeletionService.delete(UUID.fromString(event.id), "everything", admin) }
        assertNotNull(reload(event.id))
    }
}
