package de.maurer.baseservice

import de.maurer.baseservice.domain.DrinkCatalogEntity
import de.maurer.baseservice.domain.DrinkStatus
import de.maurer.baseservice.domain.EventDrinkEntity
import de.maurer.baseservice.domain.EventEntity
import de.maurer.baseservice.domain.EventParticipantEntity
import de.maurer.baseservice.domain.EventStatus
import de.maurer.baseservice.domain.UserEntity
import de.maurer.baseservice.dto.CorrectionRequest
import de.maurer.baseservice.dto.PurchaseRequest
import de.maurer.baseservice.dto.SetDrinkStockRequest
import de.maurer.baseservice.dto.TabletPurchaseRequest
import de.maurer.baseservice.dto.TopupRequest
import de.maurer.baseservice.error.AccessDeniedException
import de.maurer.baseservice.error.ApiException
import de.maurer.baseservice.error.ErrorCode
import de.maurer.baseservice.error.InvalidRequestException
import de.maurer.baseservice.repository.DrinkCatalogRepository
import de.maurer.baseservice.repository.EventDrinkRepository
import de.maurer.baseservice.repository.EventParticipantRepository
import de.maurer.baseservice.repository.EventRepository
import de.maurer.baseservice.repository.UserRepository
import de.maurer.baseservice.security.RolePermissionMatrix
import de.maurer.baseservice.security.UserPrincipal
import de.maurer.baseservice.security.UserRole
import de.maurer.baseservice.service.DrinkCatalogService
import de.maurer.baseservice.service.DrinkStockService
import de.maurer.baseservice.service.LedgerService
import de.maurer.baseservice.service.MembershipService
import de.maurer.baseservice.service.TabletRecorderService
import de.maurer.baseservice.service.UserService
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.test.context.ActiveProfiles
import java.math.BigDecimal
import java.util.UUID

/**
 * Getränkebestand je Gruppe gegen die echten Migrationen (H2-Profil `test`):
 * Bestand setzen, Abbuchen am Terminal und per Scan, Sperre bei 0, Rückgabe
 * bei Rücknahme und Korrektur, unbegrenzte Getränke ohne Bestand.
 */
@SpringBootTest
@ActiveProfiles("test")
class DrinkStockIntegrationTest @Autowired constructor(
    private val drinkStockService: DrinkStockService,
    private val drinkCatalogService: DrinkCatalogService,
    private val tabletRecorderService: TabletRecorderService,
    private val ledgerService: LedgerService,
    private val userService: UserService,
    private val membershipService: MembershipService,
    private val userRepository: UserRepository,
    private val eventRepository: EventRepository,
    private val eventParticipantRepository: EventParticipantRepository,
    private val drinkCatalogRepository: DrinkCatalogRepository,
    private val eventDrinkRepository: EventDrinkRepository
) {

    private val board = UserPrincipal(
        subject = "kc-stock-board-${UUID.randomUUID()}",
        displayName = "Vorstand",
        roles = setOf(UserRole.BOARD, UserRole.MEMBER)
    )
    private val terminal = UserPrincipal(
        subject = "kc-stock-terminal-${UUID.randomUUID()}",
        displayName = "Theke",
        roles = setOf(RolePermissionMatrix.ROLE_TABLET_RECORDER)
    )

    private fun unique(name: String) = "$name ${UUID.randomUUID().toString().take(8)}"

    private fun member(): Pair<UserPrincipal, UserEntity> {
        val principal = UserPrincipal(
            subject = "kc-stock-member-${UUID.randomUUID()}",
            displayName = "Felix Braun",
            roles = setOf(UserRole.MEMBER)
        )
        val user = userService.getOrCreateUser(principal)
        membershipService.addMember(user)
        ledgerService.topup(TopupRequest(memberId = user.id.toString(), amount = BigDecimal("50.00")), "stock-topup-${UUID.randomUUID()}", board)
        return principal to user
    }

    private fun activeEvent(vararg participants: UserEntity): EventEntity {
        val owner = userRepository.save(UserEntity(keycloakSubject = "kc-owner-${UUID.randomUUID()}", displayName = "Owner"))
        val event = eventRepository.save(EventEntity(title = unique("Treffen"), status = EventStatus.active, owner = owner))
        participants.forEach { eventParticipantRepository.save(EventParticipantEntity(event = event, user = it)) }
        return event
    }

    private fun drink(name: String): DrinkCatalogEntity =
        drinkCatalogRepository.save(
            DrinkCatalogEntity(
                name = unique(name),
                defaultPrice = BigDecimal("2.50"),
                status = DrinkStatus.approved,
                active = true
            )
        )

    private fun eventDrink(event: EventEntity, drink: DrinkCatalogEntity) =
        eventDrinkRepository.save(EventDrinkEntity(event = event, drink = drink, price = drink.defaultPrice))

    private fun tally(event: EventEntity, buyer: UserEntity, eventDrink: EventDrinkEntity) =
        tabletRecorderService.recordPurchase(
            event.id,
            TabletPurchaseRequest(memberId = buyer.id.toString(), eventDrinkId = eventDrink.id.toString()),
            "stock-tally-${UUID.randomUUID()}",
            terminal
        )

    private fun stockOf(drink: DrinkCatalogEntity) = drinkCatalogService.getDrink(drink.id, board).stock

    @Test
    fun `drinks without stock stay unlimited`() {
        val (_, felix) = member()
        val wasser = drink("Wasser")
        val event = activeEvent(felix)
        val inEvent = eventDrink(event, wasser)

        repeat(3) { tally(event, felix, inEvent) }

        assertNull(stockOf(wasser))
        assertNull(tabletRecorderService.listTabletDrinks(event.id, terminal).single { it.drinkId == wasser.id.toString() }.stock)
    }

    @Test
    fun `tallies count stock down, block at zero and undo puts the bottle back`() {
        val (_, felix) = member()
        val helles = drink("Helles")
        val event = activeEvent(felix)
        val inEvent = eventDrink(event, helles)
        drinkStockService.setStock(helles.id, SetDrinkStockRequest(quantity = 2), board)

        tally(event, felix, inEvent)
        val last = tally(event, felix, inEvent)
        assertEquals(0, stockOf(helles))

        val soldOut = assertThrows(ApiException::class.java) { tally(event, felix, inEvent) }
        assertEquals(ErrorCode.DRINK_OUT_OF_STOCK, soldOut.errorCode)

        tabletRecorderService.undoPurchase(event.id, UUID.fromString(last.id), "stock-undo-${UUID.randomUUID()}", terminal)
        assertEquals(1, stockOf(helles))
        assertEquals(1, tabletRecorderService.listTabletDrinks(event.id, terminal).single { it.drinkId == helles.id.toString() }.stock)

        tally(event, felix, inEvent)
        assertEquals(0, stockOf(helles))
    }

    @Test
    fun `scan purchases count down, are refused at zero and a correction restocks`() {
        val (principal, felix) = member()
        val pils = drink("Pils")
        val event = activeEvent(felix)
        eventDrink(event, pils)
        drinkStockService.setStock(pils.id, SetDrinkStockRequest(quantity = 1), board)

        val bought = ledgerService.purchaseByBarcode(
            PurchaseRequest(eventId = event.id.toString(), drinkId = pils.id.toString()),
            "stock-scan-${UUID.randomUUID()}",
            principal
        )
        assertEquals(0, stockOf(pils))
        val refused = assertThrows(ApiException::class.java) {
            ledgerService.purchaseByBarcode(
                PurchaseRequest(eventId = event.id.toString(), drinkId = pils.id.toString()),
                "stock-scan-${UUID.randomUUID()}",
                principal
            )
        }
        assertEquals(ErrorCode.DRINK_OUT_OF_STOCK, refused.errorCode)

        ledgerService.correct(
            CorrectionRequest(originalEntryId = bought.id, reason = "falsch gebucht"),
            "stock-correct-${UUID.randomUUID()}",
            board
        )
        assertEquals(1, stockOf(pils))
    }

    @Test
    fun `only the board sets stock, negatives are rejected and null makes it unlimited again`() {
        val (plain, _) = member()
        val radler = drink("Radler")

        assertThrows(AccessDeniedException::class.java) {
            drinkStockService.setStock(radler.id, SetDrinkStockRequest(quantity = 5), plain)
        }
        assertThrows(InvalidRequestException::class.java) {
            drinkStockService.setStock(radler.id, SetDrinkStockRequest(quantity = -1), board)
        }

        drinkStockService.setStock(radler.id, SetDrinkStockRequest(quantity = 5), board)
        assertEquals(5, stockOf(radler))
        assertEquals(5, drinkCatalogService.listDrinks(board, null).single { it.id == radler.id.toString() }.stock)

        drinkStockService.setStock(radler.id, SetDrinkStockRequest(quantity = null), board)
        assertNull(stockOf(radler))
    }
}
