package de.maurer.baseservice.controller

import de.maurer.baseservice.dto.MemberRemovalPreviewDto
import de.maurer.baseservice.dto.RemoveMemberRequest
import de.maurer.baseservice.security.AuthContext
import de.maurer.baseservice.service.MemberRemovalService
import de.maurer.baseservice.support.Identifiers
import io.swagger.v3.oas.annotations.Operation
import io.swagger.v3.oas.annotations.tags.Tag
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RestController

/** Personen aus der gewählten Gruppe entfernen (Vorstand und Admin). */
@RestController
@RequestMapping("/api/v1/stammtisch/members/{id}/removal")
@Tag(name = "Stammtische", description = "Mitgliedschaften, Einstellungen und Rollen eines Stammtischs")
class MemberRemovalController(
    private val memberRemovalService: MemberRemovalService,
    private val authContext: AuthContext
) {

    @GetMapping
    @Operation(
        summary = "Entfernen vorbereiten",
        description = "Guthaben, kommende Einladungen und ob das Entfernen erlaubt ist (members.remove oder members.manage)"
    )
    fun preview(@PathVariable id: String): ResponseEntity<MemberRemovalPreviewDto> =
        ResponseEntity.ok(memberRemovalService.preview(Identifiers.parseUuid(id, "id"), authContext.getRequiredPrincipal()))

    @PostMapping
    @Operation(
        summary = "Person aus der Gruppe entfernen",
        description = "Beendet die Mitgliedschaft in dieser Gruppe; Konto, Buchungen und Verläufe bleiben erhalten"
    )
    fun remove(@PathVariable id: String, @RequestBody(required = false) request: RemoveMemberRequest?): ResponseEntity<Void> {
        memberRemovalService.remove(
            Identifiers.parseUuid(id, "id"),
            request?.confirmBalance == true,
            authContext.getRequiredPrincipal()
        )
        return ResponseEntity.noContent().build()
    }
}
