package de.maurer.baseservice

import de.maurer.baseservice.security.UserPrincipal
import de.maurer.baseservice.security.UserRole
import de.maurer.baseservice.service.UserService
import de.maurer.baseservice.support.DefaultStammtischExtension.Companion.DEFAULT_STAMMTISCH_ID
import de.maurer.baseservice.tenancy.StammtischMemberships
import de.maurer.baseservice.tenancy.TenantContext
import de.maurer.baseservice.tenancy.TenantTransactions
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.test.context.ActiveProfiles
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.support.TransactionTemplate
import java.util.UUID

/**
 * Eine eigene Transaktion mitten in einer anderen belegt eine zweite
 * Verbindung (siehe [TenantTransactions]). Die Tests brechen dabei ab;
 * Lesezugriffe über [TenantTransactions.queryAsSystem] bleiben erlaubt.
 */
@SpringBootTest
@ActiveProfiles("test")
class TenantTransactionsNestingTest @Autowired constructor(
    private val tenantTransactions: TenantTransactions,
    private val memberships: StammtischMemberships,
    private val userService: UserService,
    transactionManager: PlatformTransactionManager
) {

    private val transaction = TransactionTemplate(transactionManager)

    @Test
    fun `a new transaction inside a running one is refused in tests`() {
        assertThrows(IllegalStateException::class.java) {
            TenantContext.runIn(DEFAULT_STAMMTISCH_ID) {
                transaction.execute { tenantTransactions.readAsSystem { 1 } }
            }
        }
        // Ohne laufende Transaktion ist es der vorgesehene Weg.
        tenantTransactions.readAsSystem { 1 }
    }

    @Test
    fun `memberships can be read inside a running transaction`() {
        val principal = UserPrincipal(subject = "kc-nesting-${UUID.randomUUID()}", roles = setOf(UserRole.MEMBER))
        val userId = TenantContext.runWithoutTenant { userService.getOrCreateUser(principal) }.id

        val inside = TenantContext.runIn(DEFAULT_STAMMTISCH_ID) {
            transaction.execute { memberships.memberships(userId) }!!
        }
        assertEquals(memberships.memberships(userId), inside)
    }
}
