package de.maurer.baseservice

import de.maurer.baseservice.domain.AccountingMode
import de.maurer.baseservice.domain.DrinkBarcodeEntity
import de.maurer.baseservice.domain.DrinkCatalogEntity
import de.maurer.baseservice.domain.DrinkStatus
import de.maurer.baseservice.domain.EventDrinkEntity
import de.maurer.baseservice.domain.EventEntity
import de.maurer.baseservice.domain.EventParticipantEntity
import de.maurer.baseservice.domain.EventStatus
import de.maurer.baseservice.domain.GroupKind
import de.maurer.baseservice.domain.RsvpStatus
import de.maurer.baseservice.domain.UserEntity
import de.maurer.baseservice.dto.AcceptTermsRequest
import de.maurer.baseservice.dto.CreateStammtischRequest
import de.maurer.baseservice.dto.PurchasePreviewRequest
import de.maurer.baseservice.dto.PurchaseRequest
import de.maurer.baseservice.error.InvalidRequestException
import de.maurer.baseservice.repository.DrinkBarcodeRepository
import de.maurer.baseservice.repository.DrinkCatalogRepository
import de.maurer.baseservice.repository.EventDrinkRepository
import de.maurer.baseservice.repository.EventParticipantRepository
import de.maurer.baseservice.repository.EventRepository
import de.maurer.baseservice.repository.LedgerEntryRepository
import de.maurer.baseservice.security.UserPrincipal
import de.maurer.baseservice.security.UserRole
import de.maurer.baseservice.service.LedgerService
import de.maurer.baseservice.service.MembershipService
import de.maurer.baseservice.service.PlatformService
import de.maurer.baseservice.service.TermsService
import de.maurer.baseservice.service.UserService
import de.maurer.baseservice.tenancy.TenantContext
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.http.MediaType
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt
import org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity
import org.springframework.test.context.ActiveProfiles
import org.springframework.test.web.servlet.MockMvc
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.status
import org.springframework.test.web.servlet.setup.DefaultMockMvcBuilder
import org.springframework.test.web.servlet.setup.MockMvcBuilders
import org.springframework.web.context.WebApplicationContext
import java.math.BigDecimal
import java.time.Duration
import java.time.Instant
import java.util.UUID

/**
 * Gruppenarten: `full`, `noCredit` (ohne Guthaben, Getränke werden nur
 * erfasst) und `light` (nur Chat, Events und Moments).
 */
@SpringBootTest
@ActiveProfiles("test")
class GroupKindIntegrationTest @Autowired constructor(
    private val context: WebApplicationContext,
    private val platformService: PlatformService,
    private val userService: UserService,
    private val membershipService: MembershipService,
    private val termsService: TermsService,
    private val ledgerService: LedgerService,
    private val ledgerEntryRepository: LedgerEntryRepository,
    private val drinkCatalogRepository: DrinkCatalogRepository,
    private val drinkBarcodeRepository: DrinkBarcodeRepository,
    private val eventRepository: EventRepository,
    private val eventParticipantRepository: EventParticipantRepository,
    private val eventDrinkRepository: EventDrinkRepository
) {

    private lateinit var mockMvc: MockMvc
    private lateinit var platform: UserPrincipal
    private val suffix = UUID.randomUUID().toString().take(8)

    @BeforeEach
    fun setup() {
        mockMvc = MockMvcBuilders.webAppContextSetup(context)
            .apply<DefaultMockMvcBuilder>(springSecurity())
            .build()
        platform = UserPrincipal(
            subject = "kc-kind-platform-${UUID.randomUUID()}",
            displayName = "Plattform",
            roles = setOf(UserRole.ADMIN),
            platformAdmin = true
        )
    }

    private fun group(kind: String?): UUID {
        val group = UUID.fromString(platformService.create(CreateStammtischRequest(name = "Art $kind $suffix", kind = kind), platform).id)
        // Statistik setzt die Zustimmung zu den AGB voraus.
        TenantContext.runIn(group) {
            termsService.accept(platform.copy(stammtischId = group.toString()), AcceptTermsRequest(acceptTerms = true))
        }
        return group
    }

    /** Plattform-Admin ist Admin der neuen Gruppe und hat dort alle Rechte. */
    private val token
        get() = jwt().jwt { it.subject(platform.subject).claim("realm_access", mapOf("roles" to listOf("admin"))) }

    private fun call(group: UUID, path: String) =
        mockMvc.perform(get(path).header("X-Stammtisch-Id", group.toString()).with(token))

    @Test
    fun `groups are full unless a kind is chosen`() {
        val group = group(null)
        assertEquals("full", platformService.list(platform).single { it.id == group.toString() }.kind)
        call(group, "/api/v1/stammtisch")
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.kind").value("full"))
            .andExpect(jsonPath("$.features.length()").value(3))
        call(group, "/api/v1/ledger/balances").andExpect(status().isOk)
    }

    @Test
    fun `a group without credit has drinks and statistics but no wallet, treasury or rounds`() {
        val group = group("noCredit")
        call(group, "/api/v1/stammtisch")
            .andExpect(jsonPath("$.kind").value("noCredit"))
            .andExpect(jsonPath("$.features.length()").value(2))
            .andExpect(jsonPath("$.myPermissions[?(@ == 'balance.read.self')]").isEmpty)
            .andExpect(jsonPath("$.myPermissions[?(@ == 'purchase.tablet')]").isNotEmpty)
        call(group, "/api/v1/ledger/balances")
            .andExpect(status().isForbidden)
            .andExpect(jsonPath("$.code").value("group_feature_disabled"))
        call(group, "/api/v1/events/${UUID.randomUUID()}/rounds").andExpect(status().isForbidden)
        call(group, "/api/v1/drinks").andExpect(status().isOk)
        call(group, "/api/v1/tally-categories").andExpect(status().isOk)
        call(group, "/api/v1/statistics").andExpect(status().isOk)
        call(group, "/api/v1/auth/access")
            .andExpect(jsonPath("$.groupKind").value("noCredit"))
            .andExpect(jsonPath("$.allowedAppContexts[?(@ == 'boardTreasury')]").isEmpty)
    }

    @Test
    fun `a light group has only chat, events and moments`() {
        val group = group("light")
        call(group, "/api/v1/stammtisch")
            .andExpect(jsonPath("$.kind").value("light"))
            .andExpect(jsonPath("$.features.length()").value(0))
            .andExpect(jsonPath("$.myPermissions[?(@ == 'purchase.tablet')]").isEmpty)
            .andExpect(jsonPath("$.myPermissions[?(@ == 'stammtisch.manage')]").isNotEmpty)
        listOf("/api/v1/drinks", "/api/v1/food", "/api/v1/kiosk/sessions", "/api/v1/statistics", "/api/v1/ledger/purchases/catalog")
            .forEach { call(group, it).andExpect(status().isForbidden) }
        listOf("/api/v1/events", "/api/v1/moments", "/api/v1/conversations", "/api/v1/statistics/me")
            .forEach { call(group, it).andExpect(status().isOk) }
    }

    @Test
    fun `the kind can be changed later and nothing is lost`() {
        val group = group("light")
        mockMvc.perform(
            put("/api/v1/stammtisch/kind").header("X-Stammtisch-Id", group.toString()).with(token)
                .contentType(MediaType.APPLICATION_JSON).content("""{"kind":"full"}""")
        ).andExpect(status().isOk).andExpect(jsonPath("$.kind").value("full"))
        call(group, "/api/v1/drinks").andExpect(status().isOk)

        mockMvc.perform(
            put("/api/v1/stammtisch/kind").header("X-Stammtisch-Id", group.toString()).with(token)
                .contentType(MediaType.APPLICATION_JSON).content("""{"kind":"gold"}""")
        ).andExpect(status().isBadRequest)
    }

    @Test
    fun `an unknown kind is rejected when creating a group`() {
        assertThrows(InvalidRequestException::class.java) { group("gold") }
    }

    @Test
    fun `drinks in a group without credit are recorded without touching anyone's credit`() {
        val group = group("noCredit")
        val anna = UserPrincipal(subject = "kc-kind-anna-$suffix", displayName = "Anna", roles = setOf(UserRole.MEMBER), stammtischId = group.toString())
        val annaUser: UserEntity = TenantContext.runIn(group) {
            val user = userService.getOrCreateUser(anna)
            membershipService.addMember(user, setOf(UserRole.MEMBER))
            termsService.accept(anna, AcceptTermsRequest(acceptTerms = true))
            user
        }
        val code = "40${(100000000000L..999999999999L).random()}"
        val (drink, event) = TenantContext.runIn(group) {
            val drink = drinkCatalogRepository.saveAndFlush(
                DrinkCatalogEntity(
                    name = "Helles $suffix", category = "Bier", defaultPrice = BigDecimal("3.00"), costPrice = BigDecimal("1.00"),
                    status = DrinkStatus.approved, active = true
                )
            )
            drinkBarcodeRepository.saveAndFlush(DrinkBarcodeEntity(drink = drink, barcode = code))
            val owner = userService.getOrCreateUser(platform)
            val event = eventRepository.saveAndFlush(
                EventEntity(title = "Abend $suffix", status = EventStatus.active, owner = owner, startsAt = Instant.now().minus(Duration.ofHours(1)))
            )
            eventParticipantRepository.saveAndFlush(EventParticipantEntity(event = event, user = annaUser, rsvp = RsvpStatus.accepted))
            eventDrinkRepository.saveAndFlush(EventDrinkEntity(event = event, drink = drink, price = BigDecimal("2.00"), selfServiceEnabled = true))
            drink to event
        }

        TenantContext.runIn(group) {
            ledgerService.purchaseByBarcode(PurchaseRequest(eventId = event.id.toString(), barcode = code), "kind-$suffix", anna)
        }
        val entry = TenantContext.runIn(group) { ledgerEntryRepository.findByEventId(event.id).single() }
        assertEquals(AccountingMode.revenueOnly, entry.accountingMode)
        assertEquals(0, TenantContext.runIn(group) { ledgerService.creditBalanceOf(annaUser.id).second }.signum())

        // Ohne laufendes Event: kein Kauf mit Guthaben, nur erfassen.
        TenantContext.runIn(group) { eventRepository.saveAndFlush(event.apply { status = EventStatus.completed }) }
        val preview = TenantContext.runIn(group) {
            ledgerService.previewBarcodePurchase(PurchasePreviewRequest(drinkId = drink.id.toString()), anna)
        }
        assertNull(preview.creditPurchase)
        assertTrue(preview.foreignDrink)
        assertFalse(GroupKind.noCredit.effectivePermissions(setOf("balance.read.self")).contains("balance.read.self"))
    }
}
