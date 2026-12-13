package de.maurer.baseservice.tenancy

import de.maurer.baseservice.domain.GroupKind
import de.maurer.baseservice.domain.StammtischRoleEntity
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.stereotype.Service
import java.util.UUID

/** Eine aktive Mitgliedschaft samt Rollen und Berechtigungen in diesem Stammtisch. */
data class MembershipView(
    val stammtischId: UUID,
    val stammtischName: String,
    val roles: Set<String>,
    val permissions: Set<String>,
    val boardRole: String?,
    /** Version des Gruppenbilds, `null` ohne Bild. */
    val imageVersion: Int? = null,
    /** Gruppenart; [permissions] ist bereits danach gefiltert. */
    val kind: GroupKind = GroupKind.DEFAULT
)

/**
 * Liest die Mitgliedschaften einer Person über alle Stammtische.
 *
 * Läuft im System-Kontext ([TenantTransactions.queryAsSystem]), weil die
 * Auswahl des Stammtischs vor dem eigentlichen Stammtisch-Kontext passiert.
 * Viele Dienste fragen die Mitgliedschaften mitten in ihrer Transaktion ab;
 * die Abfrage nutzt dann deren Datenbankverbindung mit, statt eine zweite zu
 * belegen. Die Methode gibt nur Daten der Person selbst heraus.
 */
@Service
class StammtischMemberships(private val tenantTransactions: TenantTransactions) {

    fun memberships(userId: UUID): List<MembershipView> = tenantTransactions.queryAsSystem { jdbc -> load(jdbc, userId) }

    private data class Membership(
        val stammtischId: UUID,
        val name: String,
        val kind: GroupKind,
        val imageVersion: Int?,
        val boardRole: String?
    )

    private fun load(jdbc: JdbcTemplate, userId: UUID): List<MembershipView> {
        val members = jdbc.query(
            """
            select s.id, s.name, s.kind, s.image_key, s.image_version, m.board_role
            from stammtisch_members m
            join stammtische s on s.id = m.stammtisch_id
            where m.user_id = ? and m.active = true and s.archived = false
            """.trimIndent(),
            { rs, _ ->
                Membership(
                    stammtischId = rs.getObject("id", UUID::class.java),
                    name = rs.getString("name"),
                    kind = GroupKind.valueOf(rs.getString("kind")),
                    imageVersion = rs.getInt("image_version").takeIf { rs.getString("image_key") != null },
                    boardRole = rs.getString("board_role")
                )
            },
            userId
        )
        if (members.isEmpty()) return emptyList()

        val roles = groupBy(jdbc, "select stammtisch_id, role from user_roles where user_id = ?", userId)
        val custom = groupBy(jdbc, "select stammtisch_id, permission from user_permissions where user_id = ?", userId)
        val definitions = mutableMapOf<UUID, MutableMap<String, Set<String>>>()
        jdbc.query(
            """
            select r.stammtisch_id, r.code, r.permissions
            from stammtisch_roles r
            join stammtisch_members m on m.stammtisch_id = r.stammtisch_id
            where m.user_id = ? and m.active = true
            """.trimIndent(),
            { rs ->
                definitions.getOrPut(rs.getObject(1, UUID::class.java)) { mutableMapOf() }[rs.getString(2)] =
                    StammtischRoleEntity.parsePermissions(rs.getString(3))
            },
            userId
        )

        return members.map { member ->
            val memberRoles = roles[member.stammtischId].orEmpty()
            val roleDefinitions = definitions[member.stammtischId].orEmpty()
            MembershipView(
                stammtischId = member.stammtischId,
                stammtischName = member.name,
                roles = memberRoles,
                permissions = member.kind.effectivePermissions(
                    memberRoles.flatMapTo(mutableSetOf()) { roleDefinitions[it].orEmpty() } +
                        custom[member.stammtischId].orEmpty()
                ),
                boardRole = member.boardRole,
                imageVersion = member.imageVersion,
                kind = member.kind
            )
        }.sortedBy { it.stammtischName.lowercase() }
    }

    /** Zweispaltige Abfrage (Stammtisch, Wert) als Werte je Stammtisch. */
    private fun groupBy(jdbc: JdbcTemplate, sql: String, userId: UUID): Map<UUID, Set<String>> {
        val result = mutableMapOf<UUID, MutableSet<String>>()
        jdbc.query(sql, { rs -> result.getOrPut(rs.getObject(1, UUID::class.java)) { mutableSetOf() }.add(rs.getString(2)) }, userId)
        return result
    }
}
