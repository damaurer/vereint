package de.maurer.baseservice.service

import de.maurer.baseservice.domain.DrinkCatalogEntity
import de.maurer.baseservice.domain.DrinkStockEntity
import de.maurer.baseservice.dto.DrinkStockDto
import de.maurer.baseservice.dto.SetDrinkStockRequest
import de.maurer.baseservice.error.AccessDeniedException
import de.maurer.baseservice.error.ApiException
import de.maurer.baseservice.error.ErrorCode
import de.maurer.baseservice.error.InvalidRequestException
import de.maurer.baseservice.error.Msg
import de.maurer.baseservice.error.ResourceNotFoundException
import de.maurer.baseservice.repository.DrinkCatalogRepository
import de.maurer.baseservice.repository.DrinkStockRepository
import de.maurer.baseservice.security.Permission
import de.maurer.baseservice.security.UserPrincipal
import de.maurer.baseservice.tenancy.StammtischAccess
import org.springframework.http.HttpStatus
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.time.Instant
import java.util.UUID

/**
 * Getränkebestand je Gruppe: wie viele Flaschen eines Getränks noch da sind.
 *
 * - Ohne gesetzten Bestand ist ein Getränk unbegrenzt buchbar (wie bisher).
 * - Jeder Kauf eines Getränks der Gruppe zieht eine Flasche ab, egal ob am
 *   Thekenterminal/Kiosk, per Barcode oder aus dem Katalog im Event, als
 *   Runde oder als Guthabenkauf ohne Event ([take]).
 * - Ist der Bestand 0, lehnt [take] den Kauf mit `409 drink_out_of_stock` ab.
 * - Jede Gegenbuchung eines Getränkekaufs (Rücknahme am Terminal, eigene
 *   Rücknahme, Korrektur durch den Vorstand) legt die Flasche zurück ([giveBack]).
 * - Fremdgetränke betreffen den Bestand nicht; sie stammen nicht aus dem
 *   Vorrat der Gruppe.
 *
 * Die Zeile wird beim Buchen gesperrt, damit zwei gleichzeitige Käufe nicht
 * dieselbe letzte Flasche buchen.
 */
@Service
@Transactional
class DrinkStockService(
    private val stockRepository: DrinkStockRepository,
    private val drinkCatalogRepository: DrinkCatalogRepository,
    private val access: StammtischAccess,
    private val userService: UserService,
    private val auditService: AuditService
) {

    /** Bestand je Getränk; Getränke ohne Eintrag fehlen in der Map (= unbegrenzt). */
    @Transactional(readOnly = true)
    fun stockOf(drinkIds: Collection<UUID>): Map<UUID, Int> =
        if (drinkIds.isEmpty()) emptyMap()
        else stockRepository.findByDrinkIdIn(drinkIds.toSet()).associate { it.drinkId to it.quantity }

    @Transactional(readOnly = true)
    fun stockOf(drinkId: UUID): Int? = stockOf(listOf(drinkId))[drinkId]

    /** Zieht eine Flasche ab; bei Bestand 0 wird der Kauf abgelehnt. */
    fun take(drink: DrinkCatalogEntity) {
        val stock = stockRepository.lockByDrinkId(drink.id).orElse(null) ?: return
        if (stock.quantity <= 0) {
            throw ApiException(
                ErrorCode.DRINK_OUT_OF_STOCK,
                Msg("error.drinkStock.soldOut", drink.name),
                HttpStatus.CONFLICT
            )
        }
        stock.quantity -= 1
        stock.updatedAt = Instant.now()
    }

    /** Legt die Flasche einer zurückgenommenen Buchung zurück, sofern der Bestand gezählt wird. */
    fun giveBack(drink: DrinkCatalogEntity) {
        val stock = stockRepository.lockByDrinkId(drink.id).orElse(null) ?: return
        stock.quantity += 1
        stock.updatedAt = Instant.now()
    }

    /**
     * Setzt den Bestand (Vorstand/Admin, `catalog.approve`). `quantity = null`
     * hebt die Zählung auf; das Getränk ist dann wieder unbegrenzt.
     */
    fun setStock(drinkId: UUID, request: SetDrinkStockRequest, principal: UserPrincipal): DrinkStockDto {
        val caller = userService.getOrCreateUser(principal)
        if (!access.has(principal, caller, Permission.CATALOG_APPROVE)) {
            throw AccessDeniedException(Msg("error.drinkStock.manageDenied"), ErrorCode.ACCESS_DENIED)
        }
        val drink = drinkCatalogRepository.findById(drinkId).orElseThrow {
            ResourceNotFoundException(Msg("error.drink.notFound", drinkId), ErrorCode.NOT_FOUND)
        }
        val quantity = request.quantity
        if (quantity != null && (quantity < 0 || quantity > MAX_QUANTITY)) {
            throw InvalidRequestException(Msg("error.drinkStock.invalidQuantity", MAX_QUANTITY), ErrorCode.INVALID_REQUEST)
        }
        val existing = stockRepository.lockByDrinkId(drink.id).orElse(null)
        val before = existing?.quantity
        if (quantity == null) {
            existing?.let { stockRepository.delete(it) }
        } else if (existing == null) {
            stockRepository.save(DrinkStockEntity(drinkId = drink.id, quantity = quantity))
        } else {
            existing.quantity = quantity
            existing.updatedAt = Instant.now()
        }
        auditService.recordDrinkStockChange(
            caller,
            drink.id,
            "drink=${drink.name}; old=${before ?: "-"}; new=${quantity ?: "-"}"
        )
        return DrinkStockDto(drinkId = drink.id.toString(), quantity = quantity)
    }

    companion object {
        const val MAX_QUANTITY = 100_000
    }
}
