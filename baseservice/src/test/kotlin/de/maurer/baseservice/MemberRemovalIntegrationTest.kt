package de.maurer.baseservice

import de.maurer.baseservice.dto.CreateEventRequest
import de.maurer.baseservice.dto.CreateMemberInviteRequest
import de.maurer.baseservice.dto.CreateStammtischRequest
import de.maurer.baseservice.dto.TopupRequest
import de.maurer.baseservice.error.AccessDeniedException
import de.maurer.baseservice.error.ErrorCode
import de.maurer.baseservice.error.InvalidRequestException
import de.maurer.baseservice.error.ResourceNotFoundException
import de.maurer.baseservice.error.SelfPrivilegeChangeDeniedException
import de.maurer.baseservice.live.LiveUpdateHub
import de.maurer.baseservice.push.PushDispatcher
import de.maurer.baseservice.push.PushMessage
import de.maurer.baseservice.repository.AuditLogRepository
import de.maurer.baseservice.repository.EventParticipantRepository
import de.maurer.baseservice.repository.StammtischMemberRepository
import de.maurer.baseservice.security.Permission
import de.maurer.baseservice.security.UserPrincipal
import de.maurer.baseservice.security.UserRole
import de.maurer.baseservice.service.AuditService
import de.maurer.baseservice.service.EventService
import de.maurer.baseservice.service.LedgerService
import de.maurer.baseservice.service.MemberInviteService
import de.maurer.baseservice.service.MemberRemovalService
import de.maurer.baseservice.service.PlatformService
import de.maurer.baseservice.service.UserService
import de.maurer.baseservice.tenancy.StammtischAccess
import de.maurer.baseservice.tenancy.StammtischMemberships
import de.maurer.baseservice.tenancy.TenantContext
import de.maurer.baseservice.tenancy.TenantTransactions
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import org.mockito.Mockito
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.test.context.ActiveProfiles
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean
import java.math.BigDecimal
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.UUID

/**
 * Vorstand und Admin entfernen Personen aus einer Gruppe. Jeder Test legt eine
 * eigene Gruppe B an; der Plattform-Admin ist dort Admin.
 */
@SpringBootTest
@ActiveProfiles("test")
class MemberRemovalIntegrationTest @Autowired constructor(
    private val platformService: PlatformService,
    private val memberInviteService: MemberInviteService,
    private val memberRemovalService: MemberRemovalService,
    private val memberRepository: StammtischMemberRepository,
    private val eventParticipantRepository: EventParticipantRepository,
    private val auditLogRepository: AuditLogRepository,
    private val memberships: StammtischMemberships,
    private val tenantTransactions: TenantTransactions,
    private val userService: UserService,
    private val eventService: EventService,
    private val ledgerService: LedgerService,
    private val access: StammtischAccess
) {

    /** Gleiche Overrides wie [PersonalNetworkIntegrationTest], damit sich die Klassen einen Spring-Kontext teilen. */
    @MockitoSpyBean
    private lateinit var pushDispatcher: PushDispatcher

    @MockitoSpyBean
    private lateinit var liveUpdateHub: LiveUpdateHub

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
    }

    private fun <T> asB(block: () -> T): T = TenantContext.runIn(stammtischB, block)

    /** Tritt B per Einladung bei und bekommt dort [roles]; liefert den Principal wie nach dem Filter. */
    private fun member(name: String, vararg roles: String): UserPrincipal {
        val principal = UserPrincipal(subject = "kc-$name-${UUID.randomUUID()}", displayName = name, roles = setOf(UserRole.MEMBER))
        userService.getOrCreateUser(principal)
        val token = asB { memberInviteService.createInvite(CreateMemberInviteRequest(), adminB).token }
        TenantContext.runWithoutTenant { memberInviteService.join(token, principal) }
        val all = setOf(UserRole.MEMBER) + roles
        if (roles.isNotEmpty()) asB { userService.assignRoles(idOf(principal), all, adminB) }
        return principal.copy(roles = all, stammtischId = stammtischB.toString())
    }

    private fun idOf(principal: UserPrincipal) = userService.getOrCreateUser(principal).id

    private fun isMemberOfB(principal: UserPrincipal) =
        memberships.memberships(idOf(principal)).any { it.stammtischId == stammtischB }

    @Test
    fun `board and admin hold the new permission`() {
        val board = member("Vorstand", UserRole.BOARD)
        asB {
            assertTrue(access.has(board, userService.getOrCreateUser(board), Permission.MEMBERS_REMOVE))
            assertTrue(access.has(adminB, userService.getOrCreateUser(adminB), Permission.MEMBERS_REMOVE))
        }
    }

    @Test
    fun `board removes a member, keeps bookings and drops upcoming invitations`() {
        val board = member("Vorstand", UserRole.BOARD)
        val anna = member("Anna")
        val annaId = idOf(anna)
        asB {
            ledgerService.topup(TopupRequest(memberId = annaId.toString(), amount = BigDecimal("5.00")), UUID.randomUUID().toString(), adminB)
            eventService.createEvent(
                CreateEventRequest(
                    title = "Stammtisch",
                    startsAt = Instant.now().plus(2, ChronoUnit.DAYS),
                    status = "published",
                    inviteUserIds = listOf(annaId.toString())
                ),
                adminB
            )
        }

        val preview = asB { memberRemovalService.preview(annaId, board) }
        assertEquals("Anna", preview.displayName)
        assertEquals(BigDecimal("5.00"), preview.creditBalance)
        assertEquals(1, preview.upcomingInvitations)
        assertNull(preview.blockedReason)

        val ex = asB { assertThrows<InvalidRequestException> { memberRemovalService.remove(annaId, false, board) } }
        assertEquals(ErrorCode.MEMBER_REMOVAL_BALANCE_OPEN, ex.errorCode)
        assertTrue(isMemberOfB(anna))

        Mockito.clearInvocations(pushDispatcher)
        asB { memberRemovalService.remove(annaId, true, board) }

        assertFalse(isMemberOfB(anna))
        asB {
            // Mitgliedschaft und Buchungen bleiben, die Rollen und kommende Einladungen nicht.
            assertFalse(memberRepository.findByUserId(annaId).orElseThrow().active)
            assertEquals(BigDecimal("5.00"), ledgerService.creditBalanceOf(annaId).second)
            assertTrue(eventParticipantRepository.findByUserId(annaId).isEmpty())
            assertTrue(auditLogRepository.findAll().any { it.action == AuditService.ACTION_MEMBER_REMOVED && it.targetId == annaId.toString() })
            // Ein zweites Mal: nicht mehr gefunden.
            assertThrows<ResourceNotFoundException> { memberRemovalService.remove(annaId, true, board) }
        }

        val pushes = Mockito.mockingDetails(pushDispatcher).invocations
            .filter { it.method.name == "dispatch" && (it.arguments[0] as Collection<*>).contains(annaId) }
            .map { it.arguments[1] as PushMessage }
        val removed = pushes.single { it.type == MemberRemovalService.TYPE_MEMBER_REMOVED }
        assertTrue(removed.body.contains("Gruppe B"))
    }

    @Test
    fun `board cannot remove admins or itself, members cannot remove anyone`() {
        val board = member("Vorstand", UserRole.BOARD)
        val bert = member("Bert")
        val adminId = idOf(adminB)

        asB {
            assertEquals(MemberRemovalService.REASON_MANAGER, memberRemovalService.preview(adminId, board).blockedReason)
            assertThrows<AccessDeniedException> { memberRemovalService.remove(adminId, true, board) }
            assertEquals(MemberRemovalService.REASON_SELF, memberRemovalService.preview(idOf(board), board).blockedReason)
            assertThrows<SelfPrivilegeChangeDeniedException> { memberRemovalService.remove(idOf(board), true, board) }
            assertThrows<AccessDeniedException> { memberRemovalService.remove(idOf(board), true, bert) }
            assertThrows<AccessDeniedException> { memberRemovalService.preview(idOf(board), bert) }
        }
        assertTrue(isMemberOfB(adminB))
        assertTrue(isMemberOfB(board))
    }

    @Test
    fun `admin removes board and other admins but never the last one`() {
        val board = member("Vorstand", UserRole.BOARD)
        val second = member("Zweitadmin", UserRole.ADMIN)

        asB {
            memberRemovalService.remove(idOf(board), false, adminB)
            memberRemovalService.remove(idOf(second), false, adminB)
        }
        assertFalse(isMemberOfB(board))
        assertFalse(isMemberOfB(second))

        // Kommt die Person per Einladung zurück, ist sie wieder einfaches Mitglied.
        val back = member("Zweitadmin-zurück")
        assertTrue(isMemberOfB(back))
    }

    @Test
    fun `removing affects only this group`() {
        val anna = member("Anna")
        val annaId = idOf(anna)
        val before = memberships.memberships(annaId).map { it.stammtischId }.toSet()
        asB { memberRemovalService.remove(annaId, false, adminB) }
        assertEquals(before - stammtischB, memberships.memberships(annaId).map { it.stammtischId }.toSet())
    }
}
