package de.maurer.baseservice.service

import de.maurer.baseservice.domain.StammtischMemberEntity
import de.maurer.baseservice.domain.UserEntity
import de.maurer.baseservice.domain.UserRoleEntity
import de.maurer.baseservice.domain.UserRoleId
import de.maurer.baseservice.error.ErrorCode
import de.maurer.baseservice.error.InvalidRequestException
import de.maurer.baseservice.error.Msg
import de.maurer.baseservice.domain.EventStatus
import de.maurer.baseservice.repository.EventParticipantRepository
import de.maurer.baseservice.repository.StammtischMemberRepository
import de.maurer.baseservice.repository.StammtischRoleRepository
import de.maurer.baseservice.repository.UserRoleRepository
import de.maurer.baseservice.security.UserRole
import de.maurer.baseservice.tenancy.TenantContext
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.time.Instant

/**
 * Mitgliedschaften im aktuellen Stammtisch anlegen und beenden.
 *
 * Aufrufer laufen immer im Stammtisch-Kontext; Hibernate setzt
 * `stammtisch_id` der neuen Zeilen selbst.
 */
@Service
@Transactional
class MembershipService(
    private val memberRepository: StammtischMemberRepository,
    private val roleRepository: StammtischRoleRepository,
    private val userRoleRepository: UserRoleRepository,
    private val eventParticipantRepository: EventParticipantRepository
) {

    /**
     * Nimmt die Person in den aktuellen Stammtisch auf (oder reaktiviert eine
     * beendete Mitgliedschaft) und vergibt zusätzlich [roles]. Bestehende
     * Rollen bleiben erhalten. Liefert `true`, wenn die Person vorher kein
     * aktives Mitglied war.
     */
    fun addMember(user: UserEntity, roles: Set<String> = setOf(UserRole.MEMBER)): Boolean {
        TenantContext.requireStammtischId()
        if (user.deleted) {
            throw InvalidRequestException(Msg("error.account.deleted"), ErrorCode.INVALID_REQUEST)
        }
        val existing = memberRepository.findByUserId(user.id).orElse(null)
        val wasActive = existing?.active == true
        val member = existing ?: StammtischMemberEntity(user = user)
        member.active = true
        memberRepository.save(member)

        val known = roleRepository.findAll().map { it.code }.toSet()
        val current = userRoleRepository.findByIdUserId(user.id).map { it.id.role }.toSet()
        roles.filter { it in known && it !in current }.forEach { role ->
            userRoleRepository.save(UserRoleEntity(UserRoleId(user.id, role), user))
        }
        userRoleRepository.flush()
        return !wasActive
    }

    /**
     * Beendet die Mitgliedschaft; Buchungen und Verläufe bleiben erhalten, Rollen
     * entfallen. Einladungen zu kommenden Events (Entwurf oder veröffentlicht)
     * fallen weg, damit keine Erinnerungen mehr kommen und die Gästeliste stimmt;
     * vergangene und laufende Events behalten die Person.
     */
    fun deactivate(user: UserEntity, now: Instant = Instant.now()) {
        val member = memberRepository.findByUserId(user.id).orElse(null) ?: return
        member.active = false
        memberRepository.save(member)
        userRoleRepository.deleteByIdUserId(user.id)
        userRoleRepository.flush()
        val upcoming = eventParticipantRepository.findByUserId(user.id).filter { participant ->
            val event = participant.event ?: return@filter false
            event.startsAt.isAfter(now) && event.status in UPCOMING_STATUSES
        }
        if (upcoming.isNotEmpty()) {
            eventParticipantRepository.deleteAll(upcoming)
            eventParticipantRepository.flush()
        }
    }

    @Transactional(readOnly = true)
    fun isActiveMember(user: UserEntity): Boolean = memberRepository.isActiveMember(user.id)

    @Transactional(readOnly = true)
    fun membership(user: UserEntity): StammtischMemberEntity? = memberRepository.findByUserId(user.id).orElse(null)

    private companion object {
        val UPCOMING_STATUSES = setOf(EventStatus.draft, EventStatus.published)
    }
}
