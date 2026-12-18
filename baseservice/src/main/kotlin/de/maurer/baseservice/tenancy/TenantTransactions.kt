package de.maurer.baseservice.tenancy

import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.stereotype.Component
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.TransactionDefinition
import org.springframework.transaction.support.TransactionSynchronizationManager
import org.springframework.transaction.support.TransactionTemplate
import java.util.UUID

/**
 * Wechselt den Stammtisch-Kontext sicher.
 *
 * Hibernate legt den Stammtisch beim Öffnen einer Sitzung fest, die
 * Datenbankverbindung bekommt ihn beim Ausleihen. Ein Wechsel innerhalb einer
 * laufenden Transaktion würde deshalb weiter die alte Sitzung und Verbindung
 * nutzen. Diese Klasse öffnet für den neuen Kontext immer eine eigene
 * Transaktion (`REQUIRES_NEW`) mit eigener Sitzung und Verbindung.
 *
 * **Nicht verschachteln.** Eine eigene Transaktion innerhalb einer laufenden
 * hält zwei Verbindungen gleichzeitig. Tun das so viele Anfragen gleichzeitig,
 * wie der Pool Verbindungen hat, wartet jede auf eine zweite Verbindung, die
 * nie frei wird: Der Fachservice hängt, bis der Pool nach 30 Sekunden
 * aufgibt. [inStammtisch], [readInStammtisch], [asSystem] und [readAsSystem]
 * gehören deshalb an den Anfang einer Anfrage oder in Methoden ohne
 * `@Transactional`. Kurze Lesezugriffe im System-Kontext, die auch mitten in
 * einer Transaktion nötig sind (Mitgliedschaften, gemeinsame Gruppen,
 * Stammtisch zu einem Token), laufen über [queryAsSystem]: Das nutzt die
 * Verbindung der laufenden Transaktion mit. Verschachtelte Aufrufe meldet die
 * Klasse als Warnung im Log; die Tests brechen dabei ab
 * (`vereint.tenancy.fail-on-nested-transactions`).
 */
@Component
class TenantTransactions(
    transactionManager: PlatformTransactionManager,
    private val jdbcTemplate: JdbcTemplate,
    @Value("\${vereint.tenancy.row-level-security:true}") private val rowLevelSecurity: Boolean,
    @Value("\${vereint.tenancy.fail-on-nested-transactions:false}") private val failOnNested: Boolean
) {

    private val log = LoggerFactory.getLogger(TenantTransactions::class.java)

    private val readWrite = TransactionTemplate(transactionManager).apply {
        propagationBehavior = TransactionDefinition.PROPAGATION_REQUIRES_NEW
    }

    private val readOnly = TransactionTemplate(transactionManager).apply {
        propagationBehavior = TransactionDefinition.PROPAGATION_REQUIRES_NEW
        isReadOnly = true
    }

    fun <T> inStammtisch(stammtischId: UUID, block: () -> T): T {
        checkNotNested("inStammtisch")
        return TenantContext.runIn(stammtischId) { readWrite.execute { block() } as T }
    }

    fun <T> readInStammtisch(stammtischId: UUID, block: () -> T): T {
        checkNotNested("readInStammtisch")
        return TenantContext.runIn(stammtischId) { readOnly.execute { block() } as T }
    }

    fun <T> asSystem(block: () -> T): T {
        checkNotNested("asSystem")
        return TenantContext.runAsSystem { readWrite.execute { block() } as T }
    }

    fun <T> readAsSystem(block: () -> T): T {
        checkNotNested("readAsSystem")
        return TenantContext.runAsSystem { readOnly.execute { block() } as T }
    }

    /**
     * Liest mit SQL ([JdbcTemplate]) über alle Stammtische, ohne eine zweite
     * Verbindung zu belegen.
     *
     * - Ohne laufende Transaktion: eigene kurze Lese-Transaktion im
     *   System-Kontext, wie [readAsSystem].
     * - In einer laufenden Transaktion: auf deren Verbindung. Die
     *   Row-Level-Security wird nur für die Dauer von [block] und nur in dieser
     *   Transaktion aufgehoben (`set_config(..., true)`), danach gilt wieder der
     *   vorherige Wert; spätestens das Transaktionsende stellt ihn zurück.
     *
     * Nur für reine SQL-Lesezugriffe: Hibernate-Repositories filtern in einer
     * laufenden Transaktion weiter auf deren Stammtisch. [block] darf deshalb
     * nur Daten der fragenden Person herausgeben und nichts schreiben.
     */
    fun <T> queryAsSystem(block: (JdbcTemplate) -> T): T {
        val dataSource = jdbcTemplate.dataSource
        if (dataSource == null || !TransactionSynchronizationManager.hasResource(dataSource)) {
            return readAsSystem { block(jdbcTemplate) }
        }
        if (!rowLevelSecurity) return block(jdbcTemplate)

        val previous = jdbcTemplate.queryForObject(
            "select current_setting('vereint.rls_bypass', true)", String::class.java
        )?.takeIf { it.isNotEmpty() } ?: "off"
        setBypass("on")
        var failure: Throwable? = null
        try {
            return block(jdbcTemplate)
        } catch (ex: Throwable) {
            failure = ex
            throw ex
        } finally {
            try {
                setBypass(previous)
            } catch (ex: Exception) {
                // Nach einem SQL-Fehler ist die Transaktion abgebrochen; ihr Ende setzt den Wert zurück.
                if (failure != null) failure.addSuppressed(ex) else throw ex
            }
        }
    }

    private fun setBypass(value: String) {
        jdbcTemplate.queryForObject("select set_config('vereint.rls_bypass', ?, true)", String::class.java, value)
    }

    private fun checkNotNested(operation: String) {
        if (!TransactionSynchronizationManager.isActualTransactionActive()) return
        val message = "TenantTransactions.$operation innerhalb einer laufenden Transaktion: " +
            "belegt eine zweite Datenbankverbindung und kann den Pool unter Last blockieren"
        if (failOnNested) throw IllegalStateException(message)
        log.warn(message, IllegalStateException("Aufrufer"))
    }
}
