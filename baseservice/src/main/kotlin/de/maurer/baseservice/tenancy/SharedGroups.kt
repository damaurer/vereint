package de.maurer.baseservice.tenancy

import de.maurer.baseservice.domain.UserEntity
import de.maurer.baseservice.repository.UserRepository
import org.springframework.stereotype.Component
import java.util.UUID

/** Eine Gruppe, in der beide Personen aktive Mitglieder sind. */
data class SharedGroup(val id: UUID, val name: String)

/** Eine andere Person aus den eigenen Gruppen samt den gemeinsamen Gruppen. */
data class GroupContact(val user: UserEntity, val groups: List<SharedGroup>)

/**
 * Personen, mit denen man eine Gruppe teilt, über alle eigenen Gruppen.
 *
 * Grundlage für Freundschaftsanfragen und Direktnachrichten. Liest im
 * System-Kontext, gibt aber nur Personen aus Gruppen heraus, in denen die
 * fragende Person selbst aktives Mitglied ist, und nennt nur diese Gruppen.
 * Personen aus fremden Gruppen bleiben unsichtbar.
 */
@Component
class SharedGroups(
    private val memberships: StammtischMemberships,
    private val userRepository: UserRepository,
    private val tenantTransactions: TenantTransactions
) {

    /**
     * Alle anderen aktiven Mitglieder der eigenen Gruppen mit aktivem Konto.
     *
     * Läuft oft mitten in der Transaktion eines Dienstes (Direktnachrichten,
     * Freunde); [TenantTransactions.queryAsSystem] nutzt dann deren Verbindung.
     */
    fun contactsOf(userId: UUID): List<GroupContact> {
        val own = memberships.memberships(userId).associate { it.stammtischId to it.stammtischName }
        if (own.isEmpty()) return emptyList()
        val placeholders = own.keys.joinToString(",") { "?" }
        val members = tenantTransactions.queryAsSystem { jdbc ->
            jdbc.query(
                "select user_id, stammtisch_id from stammtisch_members " +
                    "where active = true and user_id <> ? and stammtisch_id in ($placeholders)",
                { rs, _ -> rs.getObject(1, UUID::class.java) to rs.getObject(2, UUID::class.java) },
                userId, *own.keys.toTypedArray()
            )
        }
        if (members.isEmpty()) return emptyList()
        // Konten gehören keinem Stammtisch; das Repository liest sie im aktuellen Kontext.
        val users = userRepository.findAllById(members.map { it.first }.toSet())
            .filter { !it.disabled }
            .associateBy { it.id }
        return members
            .filter { (id, _) -> id in users }
            .groupBy({ it.first }, { it.second })
            .map { (id, groupIds) ->
                GroupContact(
                    user = users.getValue(id),
                    groups = groupIds.distinct()
                        .mapNotNull { groupId -> own[groupId]?.let { SharedGroup(groupId, it) } }
                        .sortedBy { it.name.lowercase() }
                )
            }
            .sortedBy { it.user.displayName.lowercase() }
    }

    /** Gemeinsame Gruppen zweier Personen; leer, wenn sie keine Gruppe teilen. */
    fun between(userId: UUID, otherId: UUID): List<SharedGroup> =
        contactsOf(userId).firstOrNull { it.user.id == otherId }?.groups.orEmpty()
}
