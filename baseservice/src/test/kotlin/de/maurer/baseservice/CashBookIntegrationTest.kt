package de.maurer.baseservice

import de.maurer.baseservice.domain.GroupFeature
import de.maurer.baseservice.domain.UserEntity
import de.maurer.baseservice.dto.CashBookDto
import de.maurer.baseservice.dto.CashBookEntryRequest
import de.maurer.baseservice.dto.CashBookReversalRequest
import de.maurer.baseservice.dto.CorrectionRequest
import de.maurer.baseservice.dto.TopupRequest
import de.maurer.baseservice.error.AccessDeniedException
import de.maurer.baseservice.error.ApiException
import de.maurer.baseservice.error.InvalidRequestException
import de.maurer.baseservice.repository.UserRepository
import de.maurer.baseservice.security.UserPrincipal
import de.maurer.baseservice.security.UserRole
import de.maurer.baseservice.service.CashBookService
import de.maurer.baseservice.service.LedgerService
import de.maurer.baseservice.service.MembershipService
import de.maurer.baseservice.tenancy.GroupFeatureRules
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.http.HttpStatus
import org.springframework.test.context.ActiveProfiles
import java.math.BigDecimal
import java.util.UUID

/**
 * Kassenstand und Kassenbuch des Vorstands gegen das H2-Profil mit den echten
 * Migrationen. Andere Tests buchen in dieselbe Gruppe, daher werden nur die
 * Veränderungen des Kassenstands geprüft.
 */
@SpringBootTest
@ActiveProfiles("test")
class CashBookIntegrationTest @Autowired constructor(
    private val cashBookService: CashBookService,
    private val ledgerService: LedgerService,
    private val userRepository: UserRepository,
    private val membershipService: MembershipService
) {

    private val admin = UserPrincipal(
        subject = "kc-cash-admin-${UUID.randomUUID()}",
        displayName = "Kassenwart",
        roles = setOf(UserRole.ADMIN)
    )

    private fun newMember(): UserEntity {
        val user = userRepository.saveAndFlush(
            UserEntity(
                id = UUID.randomUUID(),
                keycloakSubject = "kc-cash-member-${UUID.randomUUID()}",
                displayName = "Mitglied ${UUID.randomUUID()}"
            )
        )
        membershipService.addMember(user)
        return user
    }

    private fun key(prefix: String) = "$prefix-${UUID.randomUUID()}"

    private fun book(direction: String, amount: String, reason: String) =
        cashBookService.book(CashBookEntryRequest(direction, BigDecimal(amount), reason), key("cash"), admin)

    private fun CashBookDto.diff(before: CashBookDto) = Triple(
        cashBalance - before.cashBalance,
        memberCredit - before.memberCredit,
        profit - before.profit
    )

    private fun assertMoney(expected: String, actual: BigDecimal) =
        assertEquals(0, BigDecimal(expected).compareTo(actual), "erwartet $expected, war $actual")

    @Test
    fun `topups raise cash and member credit, board bookings change cash and profit`() {
        val member = newMember()
        val before = cashBookService.overview(admin)

        ledgerService.topup(TopupRequest(memberId = member.id.toString(), amount = BigDecimal("20.00")), key("topup"), admin)
        book("deposit", "10.00", "Spende")
        book("withdrawal", "5.50", "Getränkeeinkauf")

        val after = cashBookService.overview(admin)
        val (cash, credit, profit) = after.diff(before)
        assertMoney("24.50", cash)
        assertMoney("20.00", credit)
        assertMoney("4.50", profit)
        assertEquals("Getränkeeinkauf", after.entries.first().reason, "neueste Buchung zuerst")
        assertEquals("withdrawal", after.entries.first().direction)
        assertEquals("Kassenwart", after.entries.first().actorDisplayName)
    }

    @Test
    fun `a corrected topup leaves cash and credit unchanged`() {
        val member = newMember()
        val before = cashBookService.overview(admin)
        val topup = ledgerService.topup(
            TopupRequest(memberId = member.id.toString(), amount = BigDecimal("15.00")),
            key("topup"),
            admin
        )
        ledgerService.correct(CorrectionRequest(originalEntryId = topup.id, reason = "falsch"), key("corr"), admin)

        val (cash, credit, _) = cashBookService.overview(admin).diff(before)
        assertMoney("0", cash)
        assertMoney("0", credit)
    }

    @Test
    fun `a booking can be reversed exactly once`() {
        val entry = book("withdrawal", "8.00", "Eis")
        val before = cashBookService.overview(admin)

        val reversal = cashBookService.reverse(UUID.fromString(entry.id), null, key("rev"), admin)
        assertEquals("deposit", reversal.direction)
        assertEquals("Storno: Eis", reversal.reason)
        assertEquals(entry.id, reversal.reversesEntryId)

        val after = cashBookService.overview(admin)
        assertMoney("8.00", after.cashBalance - before.cashBalance)
        assertTrue(after.entries.single { it.id == entry.id }.reversed)

        val again = assertThrows(ApiException::class.java) {
            cashBookService.reverse(UUID.fromString(entry.id), CashBookReversalRequest("nochmal"), key("rev"), admin)
        }
        assertEquals(HttpStatus.CONFLICT, again.status)
        assertThrows(InvalidRequestException::class.java) {
            cashBookService.reverse(UUID.fromString(reversal.id), null, key("rev"), admin)
        }
    }

    @Test
    fun `the same idempotency key books only once`() {
        val before = cashBookService.overview(admin)
        val idem = key("cash")
        val request = CashBookEntryRequest("deposit", BigDecimal("3.00"), "Trinkgeld")
        val first = cashBookService.book(request, idem, admin)
        val second = cashBookService.book(request, idem, admin)

        assertEquals(first.id, second.id)
        assertMoney("3.00", cashBookService.overview(admin).cashBalance - before.cashBalance)
    }

    @Test
    fun `a reason is required`() {
        assertThrows(InvalidRequestException::class.java) {
            cashBookService.book(CashBookEntryRequest("deposit", BigDecimal("1.00"), "  "), key("cash"), admin)
        }
    }

    @Test
    fun `members can neither see nor book the cash balance`() {
        val member = newMember()
        val principal = UserPrincipal(
            subject = member.keycloakSubject,
            displayName = member.displayName,
            roles = setOf(UserRole.MEMBER)
        )
        assertThrows(AccessDeniedException::class.java) { cashBookService.overview(principal) }
        assertThrows(AccessDeniedException::class.java) {
            cashBookService.book(CashBookEntryRequest("deposit", BigDecimal("1.00"), "x"), key("cash"), principal)
        }
    }

    @Test
    fun `the cash book belongs to the credit feature`() {
        assertEquals(GroupFeature.credit, GroupFeatureRules.requiredFeature("/api/v1/ledger/cash"))
        assertEquals(GroupFeature.credit, GroupFeatureRules.requiredFeature("/api/v1/ledger/cash/entries"))
        assertEquals(GroupFeature.credit, GroupFeatureRules.requiredFeature("/api/v1/ledger/cash/entries/x/reverse"))
        assertFalse(GroupFeatureRules.requiredFeature("/api/v1/ledger/events") == GroupFeature.credit)
    }
}
