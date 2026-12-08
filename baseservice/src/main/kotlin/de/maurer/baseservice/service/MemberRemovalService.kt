package de.maurer.baseservice.service

import de.maurer.baseservice.domain.EventStatus
import de.maurer.baseservice.domain.UserEntity
import de.maurer.baseservice.dto.MemberRemovalPreviewDto
import de.maurer.baseservice.error.AccessDeniedException
import de.maurer.baseservice.error.ErrorCode
import de.maurer.baseservice.error.InvalidRequestException
import de.maurer.baseservice.error.LastAdminProtectedException
import de.maurer.baseservice.error.Messages
import de.maurer.baseservice.error.Msg
import de.maurer.baseservice.error.ResourceNotFoundException
import de.maurer.baseservice.error.SelfPrivilegeChangeDeniedException
import de.maurer.baseservice.push.PushDispatcher
import de.maurer.baseservice.push.PushMessage
import de.maurer.baseservice.repository.EventParticipantRepository
import de.maurer.baseservice.repository.StammtischRepository
import de.maurer.baseservice.security.Permission
import de.maurer.baseservice.security.UserPrincipal
import de.maurer.baseservice.tenancy.StammtischAccess
import de.maurer.baseservice.tenancy.StammtischManagers
import de.maurer.baseservice.tenancy.StammtischMembers
import de.maurer.baseservice.tenancy.TenantContext
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.time.Instant
import java.util.UUID

/**
 * Vorstand und Admin entfernen eine Person aus der gewählten Gruppe.
 *
 * - Recht `members.remove` (Vorstand, Admin) oder `members.manage` (Admin).
 * - Wer selbst Mitglieder oder Rollen verwalten kann, lässt sich nur mit
 *   `members.manage` entfernen: Der Vorstand kann keinen Admin entfernen.
 * - Nicht sich selbst (dafür gibt es „Gruppe verlassen“) und nicht den letzten
 *   Verwaltungszugang.
 * - Offenes Guthaben oder offene Schulden verhindern das Entfernen nicht, müssen
 *   aber mit `confirmBalance` bestätigt werden (Entscheidung Maurer, 2026-12-08).
 *
 * Nur die Mitgliedschaft in dieser Gruppe endet ([MembershipService.deactivate]):
 * Konto, andere Gruppen, Freundschaften und Direktnachrichten bleiben. Buchungen,
 * Statistik und Audit-Log der Gruppe bleiben erhalten. Die Person bekommt einen Push.
 */
@Service
@Transactional
class MemberRemovalService(
    private val userService: UserService,
    private val access: StammtischAccess,
    private val members: StammtischMembers,
    private val managers: StammtischManagers,
    private val membershipService: MembershipService,
    private val ledgerService: LedgerService,
    private val eventParticipantRepository: EventParticipantRepository,
    private val stammtischRepository: StammtischRepository,
    private val auditService: AuditService,
    private val pushDispatcher: PushDispatcher
) {

    @Transactional(readOnly = true)
    fun preview(id: UUID, principal: UserPrincipal, now: Instant = Instant.now()): MemberRemovalPreviewDto {
        val caller = userService.getOrCreateUser(principal)
        requireRemovePermission(principal, caller)
        val target = members.requireActiveUser(id)
        val (currency, balance) = ledgerService.creditBalanceOf(target.id)
        val upcoming = eventParticipantRepository.findByUserId(target.id).count { participant ->
            val event = participant.event ?: return@count false
            event.startsAt.isAfter(now) && (event.status == EventStatus.draft || event.status == EventStatus.published)
        }
        return MemberRemovalPreviewDto(
            userId = target.id.toString(),
            displayName = target.displayName,
            currency = currency,
            creditBalance = balance,
            upcomingInvitations = upcoming,
            blockedReason = blockedReason(principal, caller, target)
        )
    }

    fun remove(id: UUID, confirmBalance: Boolean, principal: UserPrincipal) {
        val caller = userService.getOrCreateUser(principal)
        requireRemovePermission(principal, caller)
        val target = members.requireActiveUser(id)
        when (blockedReason(principal, caller, target)) {
            REASON_SELF -> throw SelfPrivilegeChangeDeniedException(
                Msg("error.memberRemoval.self"), ErrorCode.SELF_PRIVILEGE_CHANGE_DENIED
            )
            REASON_MANAGER -> throw AccessDeniedException(Msg("error.memberRemoval.managerProtected"), ErrorCode.ACCESS_DENIED)
            REASON_LAST_MANAGER -> throw LastAdminProtectedException(
                Msg("error.stammtisch.lastManager"), ErrorCode.LAST_ROLE_MANAGER_PROTECTED
            )
        }
        val (currency, balance) = ledgerService.creditBalanceOf(target.id)
        if (balance.signum() != 0 && !confirmBalance) {
            throw InvalidRequestException(
                Msg("error.memberRemoval.balanceNotConfirmed", "$balance $currency"),
                ErrorCode.MEMBER_REMOVAL_BALANCE_OPEN
            )
        }

        membershipService.deactivate(target)
        auditService.recordUserChange(
            caller,
            AuditService.ACTION_MEMBER_REMOVED,
            target.id,
            null,
            if (balance.signum() != 0) "removed; balance=$balance $currency" else "removed"
        )
        notifyRemoved(target)
    }

    private fun blockedReason(principal: UserPrincipal, caller: UserEntity, target: UserEntity): String? = when {
        caller.id == target.id -> REASON_SELF
        managers.isManager(target.id) && !access.has(principal, caller, Permission.MEMBERS_MANAGE) -> REASON_MANAGER
        isLastManager(target.id) -> REASON_LAST_MANAGER
        else -> null
    }

    private fun isLastManager(userId: UUID): Boolean = try {
        managers.requireRemaining(leaving = setOf(userId))
        false
    } catch (_: LastAdminProtectedException) {
        true
    }

    private fun requireRemovePermission(principal: UserPrincipal, caller: UserEntity) {
        if (!access.hasAny(principal, caller, Permission.MEMBERS_REMOVE, Permission.MEMBERS_MANAGE)) {
            throw AccessDeniedException(Msg("error.memberRemoval.denied"), ErrorCode.ACCESS_DENIED)
        }
    }

    /**
     * Push an die entfernte Person. Er wird nicht als Mitteilung der Gruppe
     * gespeichert, denn die Gruppe kann sie nicht mehr öffnen; ein Tipp führt
     * zur Gruppenauswahl.
     */
    private fun notifyRemoved(target: UserEntity) {
        val name = stammtischRepository.findById(TenantContext.requireStammtischId())
            .map { it.name }
            .orElseThrow { ResourceNotFoundException(Msg("error.stammtisch.notFound"), ErrorCode.NOT_FOUND) }
        pushDispatcher.dispatch(
            listOf(target.id),
            PushMessage(
                title = Messages.defaultText(Msg("notification.memberRemoved.title")).trim(),
                body = Messages.defaultText(Msg("notification.memberRemoved.body", name)).trim(),
                type = TYPE_MEMBER_REMOVED,
                link = GROUPS_LINK,
                tag = "$TYPE_MEMBER_REMOVED-${TenantContext.requireStammtischId()}"
            )
        )
    }

    companion object {
        const val REASON_SELF = "self"
        const val REASON_MANAGER = "managerProtected"
        const val REASON_LAST_MANAGER = "lastManager"
        const val TYPE_MEMBER_REMOVED = "member_removed"
        const val GROUPS_LINK = "/gruppen"
    }
}
