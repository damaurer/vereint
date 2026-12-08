package de.maurer.baseservice.dto

import java.math.BigDecimal

/**
 * Vorschau vor dem Entfernen einer Person aus der Gruppe
 * (`GET /api/v1/stammtisch/members/{id}/removal`).
 *
 * `blockedReason` nennt, warum der aufrufenden Person das Entfernen verwehrt
 * ist (`self`, `managerProtected`, `lastManager`); `null` heißt erlaubt.
 * `creditBalance` ist das Guthaben in dieser Gruppe (negativ = Schulden);
 * ist es nicht 0, muss das Entfernen mit `confirmBalance` bestätigt werden.
 */
data class MemberRemovalPreviewDto(
    val userId: String,
    val displayName: String,
    val currency: String,
    val creditBalance: BigDecimal,
    val upcomingInvitations: Int,
    val blockedReason: String?
)

/** Entfernen bestätigen (`POST /api/v1/stammtisch/members/{id}/removal`). */
data class RemoveMemberRequest(
    /** Bestätigt, dass ein offenes Guthaben oder offene Schulden bekannt sind. */
    val confirmBalance: Boolean = false
)
