package de.maurer.baseservice

import de.maurer.baseservice.dto.CreateMemberInviteRequest
import de.maurer.baseservice.dto.CreateStammtischRequest
import de.maurer.baseservice.dto.PollRequest
import de.maurer.baseservice.dto.SendMessageRequest
import de.maurer.baseservice.error.AccessDeniedException
import de.maurer.baseservice.error.EventNotActiveException
import de.maurer.baseservice.error.InvalidRequestException
import de.maurer.baseservice.live.LiveEvent
import de.maurer.baseservice.live.LiveUpdateHub
import de.maurer.baseservice.push.PushDispatcher
import de.maurer.baseservice.security.UserPrincipal
import de.maurer.baseservice.security.UserRole
import de.maurer.baseservice.service.ConversationService
import de.maurer.baseservice.service.DirectMessageService
import de.maurer.baseservice.service.MemberInviteService
import de.maurer.baseservice.service.PlatformService
import de.maurer.baseservice.service.UserService
import de.maurer.baseservice.tenancy.TenantContext
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNotNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import org.mockito.Mockito
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.test.context.ActiveProfiles
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.UUID

/**
 * Umfragen im Gruppenchat und in Direktnachrichten: anlegen, abstimmen,
 * umentscheiden, anonym, beenden. Gruppenchats laufen wie in
 * [ChatReceiptsIntegrationTest] in einer je Test neuen Gruppe B.
 */
@SpringBootTest
@ActiveProfiles("test")
class ChatPollIntegrationTest @Autowired constructor(
    private val platformService: PlatformService,
    private val memberInviteService: MemberInviteService,
    private val userService: UserService,
    private val conversationService: ConversationService,
    private val directMessageService: DirectMessageService
) {

    /** Gleiche Overrides wie [ChatReceiptsIntegrationTest], damit beide einen Spring-Kontext teilen. */
    @MockitoSpyBean
    private lateinit var liveUpdateHub: LiveUpdateHub

    @MockitoSpyBean
    private lateinit var pushDispatcher: PushDispatcher

    private lateinit var adminB: UserPrincipal
    private lateinit var stammtischB: UUID

    @BeforeEach
    fun setup() {
        val platform = UserPrincipal(
            subject = "kc-platform-${UUID.randomUUID()}",
            displayName = "Plattform",
            roles = setOf(UserRole.ADMIN),
            platformAdmin = true
        )
        stammtischB = UUID.fromString(platformService.create(CreateStammtischRequest(name = "Gruppe B"), platform).id)
        adminB = platform.copy(roles = setOf(UserRole.ADMIN, UserRole.MEMBER), stammtischId = stammtischB.toString())
        Mockito.clearInvocations(liveUpdateHub)
    }

    private fun person(name: String) =
        UserPrincipal(subject = "kc-$name-${UUID.randomUUID()}", displayName = name, roles = setOf(UserRole.MEMBER))
            .also { userService.getOrCreateUser(it) }

    private fun idOf(principal: UserPrincipal) = userService.getOrCreateUser(principal).id

    private fun <T> asB(block: () -> T): T = TenantContext.runIn(stammtischB, block)

    private fun inB(principal: UserPrincipal): UserPrincipal {
        val token = asB { memberInviteService.createInvite(CreateMemberInviteRequest(), adminB).token }
        TenantContext.runWithoutTenant { memberInviteService.join(token, principal) }
        return principal.copy(stammtischId = stammtischB.toString())
    }

    private fun pollRequest(question: String, vararg options: String, multiple: Boolean = false, anonymous: Boolean = false, closesAt: Instant? = null) =
        SendMessageRequest(
            message = question,
            poll = PollRequest(options = options.toList(), multipleChoice = multiple, anonymous = anonymous, closesAt = closesAt)
        )

    @Test
    fun `group poll counts votes live, lets people change their mind and shows names`() {
        val alice = inB(person("Alice"))
        val bob = inB(person("Bob"))
        val carol = inB(person("Carol"))
        val club = UUID.fromString(asB { conversationService.clubSummary(alice) }.id)

        val sent = asB { conversationService.sendMessage(club, pollRequest("Wann grillen wir?", "Samstag", "Sonntag"), alice) }
        val messageId = UUID.fromString(sent.id)
        assertEquals("Wann grillen wir?", sent.message)
        assertEquals(listOf("Samstag", "Sonntag"), sent.poll?.options?.map { it.label })
        assertTrue(sent.poll!!.canClose, "die Erstellerin darf beenden")

        // In der Chatliste steht die Frage mit Umfrage-Kennzeichen.
        val preview = asB { conversationService.clubSummary(bob) }.lastMessage
        assertTrue(preview!!.poll)

        Mockito.clearInvocations(liveUpdateHub)
        asB { conversationService.votePoll(club, messageId, listOf(0), bob) }
        val afterCarol = asB { conversationService.votePoll(club, messageId, listOf(1), carol) }
        assertEquals(2, afterCarol.poll!!.voters)
        assertEquals(listOf(1, 1), afterCarol.poll!!.options.map { it.votes })
        assertTrue(afterCarol.poll!!.options[1].votedByMe)
        assertFalse(afterCarol.poll!!.canClose, "andere Mitglieder dürfen nicht beenden")
        // Alle im Chat bekommen ein Live-Signal, auch die Erstellerin.
        val aliceSignals = Mockito.mockingDetails(liveUpdateHub).invocations
            .filter { it.method.name == "publish" && (it.arguments[0] as Collection<*>).contains(idOf(alice)) }
            .map { it.arguments[1] as LiveEvent }
        assertTrue(aliceSignals.any { it.type == LiveEvent.CHAT && it.conversationId == club.toString() })

        // Bob entscheidet um; nur eine Antwort bei Einfachauswahl.
        asB { conversationService.votePoll(club, messageId, listOf(1), bob) }
        assertThrows<InvalidRequestException> { asB { conversationService.votePoll(club, messageId, listOf(0, 1), bob) } }
        assertThrows<InvalidRequestException> { asB { conversationService.votePoll(club, messageId, listOf(5), bob) } }

        val seen = asB { conversationService.listMessages(club, alice) }.single { it.id == sent.id }.poll!!
        assertEquals(listOf(0, 2), seen.options.map { it.votes })
        assertEquals(listOf("Bob", "Carol"), seen.options[1].voterNames)

        // Stimme zurücknehmen.
        val withdrawn = asB { conversationService.votePoll(club, messageId, emptyList(), bob) }
        assertEquals(1, withdrawn.poll!!.voters)
    }

    @Test
    fun `anonymous multiple choice poll hides names and closes for everyone`() {
        val alice = inB(person("Alice"))
        val bob = inB(person("Bob"))
        val club = UUID.fromString(asB { conversationService.clubSummary(alice) }.id)
        val sent = asB {
            conversationService.sendMessage(club, pollRequest("Was bringt ihr mit?", "Salat", "Brot", "Bier", multiple = true, anonymous = true), alice)
        }
        val messageId = UUID.fromString(sent.id)

        val voted = asB { conversationService.votePoll(club, messageId, listOf(0, 2), bob) }
        assertEquals(listOf(1, 0, 1), voted.poll!!.options.map { it.votes })
        assertTrue(voted.poll!!.options.all { it.voterNames.isEmpty() }, "anonym: keine Namen")
        assertEquals(1, voted.poll!!.voters)

        assertThrows<AccessDeniedException> { asB { conversationService.closePoll(club, messageId, bob) } }
        val closed = asB { conversationService.closePoll(club, messageId, alice) }
        assertTrue(closed.poll!!.closed)
        assertThrows<EventNotActiveException> { asB { conversationService.votePoll(club, messageId, listOf(1), bob) } }
    }

    @Test
    fun `group admins can end any poll and invalid polls are refused`() {
        val alice = inB(person("Alice"))
        val club = UUID.fromString(asB { conversationService.clubSummary(alice) }.id)
        val sent = asB { conversationService.sendMessage(club, pollRequest("Ort?", "Hier", "Dort"), alice) }

        val closed = asB { conversationService.closePoll(club, UUID.fromString(sent.id), adminB) }
        assertTrue(closed.poll!!.closed)

        assertThrows<InvalidRequestException> { asB { conversationService.sendMessage(club, pollRequest("Nur eine?", "Ja"), alice) } }
        assertThrows<InvalidRequestException> { asB { conversationService.sendMessage(club, pollRequest("Doppelt?", "Ja", "ja"), alice) } }
        assertThrows<InvalidRequestException> {
            asB { conversationService.sendMessage(club, pollRequest("Vorbei?", "Ja", "Nein", closesAt = Instant.now().minusSeconds(60)), alice) }
        }
        // Ohne Umfrage-Nachricht gibt es nichts abzustimmen.
        val plain = asB { conversationService.sendMessage(club, SendMessageRequest(message = "Hallo"), alice) }
        assertThrows<de.maurer.baseservice.error.ResourceNotFoundException> {
            asB { conversationService.votePoll(club, UUID.fromString(plain.id), listOf(0), alice) }
        }
    }

    @Test
    fun `poll with an end in the past of its own accord takes no more votes`() {
        val alice = inB(person("Alice"))
        val club = UUID.fromString(asB { conversationService.clubSummary(alice) }.id)
        val sent = asB {
            conversationService.sendMessage(club, pollRequest("Gleich vorbei?", "Ja", "Nein", closesAt = Instant.now().plus(1, ChronoUnit.HOURS)), alice)
        }
        assertNotNull(sent.poll!!.closesAt)
        assertFalse(sent.poll!!.closed)
    }

    @Test
    fun `direct message polls work between the two people`() {
        val alice = person("Alice")
        val bob = person("Bob")
        val conversation = UUID.fromString(directMessageService.start(idOf(bob).toString(), alice).id)

        val sent = directMessageService.send(conversation, pollRequest("Kino oder Kneipe?", "Kino", "Kneipe"), alice)
        val messageId = UUID.fromString(sent.id)
        assertTrue(directMessageService.list(bob).single().lastMessage!!.poll)

        val voted = directMessageService.votePoll(conversation, messageId, listOf(1), bob)
        assertEquals(listOf(0, 1), voted.poll!!.options.map { it.votes })
        assertEquals(listOf("Bob"), voted.poll!!.options[1].voterNames)

        assertThrows<AccessDeniedException> { directMessageService.closePoll(conversation, messageId, bob) }
        assertTrue(directMessageService.closePoll(conversation, messageId, alice).poll!!.closed)
        assertTrue(directMessageService.messages(conversation, bob).single().poll!!.closed)
    }
}
