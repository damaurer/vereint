package de.maurer.baseservice.domain

import de.maurer.baseservice.crypto.EncryptedStringConverter
import jakarta.persistence.*
import org.springframework.data.annotation.CreatedDate
import org.springframework.data.jpa.domain.support.AuditingEntityListener
import java.time.Instant
import java.util.UUID

/**
 * Umfrage in einem Gruppen-, Event-, Serien- oder Moment-Chat. Hängt an genau
 * einer Chatnachricht, deren Text die Frage ist. Die Antwortmöglichkeiten
 * stehen verschlüsselt als JSON-Liste in [options]; sie ändern sich nach dem
 * Anlegen nicht mehr.
 */
@Entity
@Table(name = "chat_polls")
@EntityListeners(AuditingEntityListener::class)
class ChatPollEntity(
    @Id
    @Column(name = "id", nullable = false)
    var id: UUID = UUID.randomUUID(),

    @Column(name = "message_id", nullable = false, updatable = false, unique = true)
    var messageId: UUID = UUID.randomUUID(),

    @Convert(converter = EncryptedStringConverter::class)
    @Column(name = "options", nullable = false, updatable = false)
    var options: String = "[]",

    @Column(name = "multiple_choice", nullable = false, updatable = false)
    var multipleChoice: Boolean = false,

    @Column(name = "anonymous", nullable = false, updatable = false)
    var anonymous: Boolean = false,

    /** Optionales Ende: danach nimmt die Umfrage keine Stimmen mehr an. */
    @Column(name = "closes_at", updatable = false)
    var closesAt: Instant? = null,

    /** Von Hand beendet (Erstellerin, in Gruppen auch Vorstand/Administration). */
    @Column(name = "closed_at")
    var closedAt: Instant? = null,

    @CreatedDate
    @Column(name = "created_at", nullable = false, updatable = false)
    var createdAt: Instant = Instant.now(),

    @Version
    @Column(name = "version", nullable = false)
    var version: Long = 0
) : StammtischScoped()

/** Eine Stimme: Person und gewählte Antwort (Position in der Liste). */
@Entity
@Table(name = "chat_poll_votes")
class ChatPollVoteEntity(
    @Id
    @Column(name = "id", nullable = false)
    var id: UUID = UUID.randomUUID(),

    @Column(name = "poll_id", nullable = false, updatable = false)
    var pollId: UUID = UUID.randomUUID(),

    @Column(name = "user_id", nullable = false, updatable = false)
    var userId: UUID = UUID.randomUUID(),

    @Column(name = "option_index", nullable = false, updatable = false)
    var optionIndex: Int = 0,

    @Column(name = "created_at", nullable = false, updatable = false)
    var createdAt: Instant = Instant.now()
) : StammtischScoped()

/** Umfrage in einer Direktnachricht (gruppenübergreifend, ohne Gruppe). */
@Entity
@Table(name = "direct_polls")
@EntityListeners(AuditingEntityListener::class)
class DirectPollEntity(
    @Id
    @Column(name = "id", nullable = false)
    var id: UUID = UUID.randomUUID(),

    @Column(name = "message_id", nullable = false, updatable = false, unique = true)
    var messageId: UUID = UUID.randomUUID(),

    @Convert(converter = EncryptedStringConverter::class)
    @Column(name = "options", nullable = false, updatable = false)
    var options: String = "[]",

    @Column(name = "multiple_choice", nullable = false, updatable = false)
    var multipleChoice: Boolean = false,

    @Column(name = "anonymous", nullable = false, updatable = false)
    var anonymous: Boolean = false,

    @Column(name = "closes_at", updatable = false)
    var closesAt: Instant? = null,

    @Column(name = "closed_at")
    var closedAt: Instant? = null,

    @CreatedDate
    @Column(name = "created_at", nullable = false, updatable = false)
    var createdAt: Instant = Instant.now(),

    @Version
    @Column(name = "version", nullable = false)
    var version: Long = 0
)

@Entity
@Table(name = "direct_poll_votes")
class DirectPollVoteEntity(
    @Id
    @Column(name = "id", nullable = false)
    var id: UUID = UUID.randomUUID(),

    @Column(name = "poll_id", nullable = false, updatable = false)
    var pollId: UUID = UUID.randomUUID(),

    @Column(name = "user_id", nullable = false, updatable = false)
    var userId: UUID = UUID.randomUUID(),

    @Column(name = "option_index", nullable = false, updatable = false)
    var optionIndex: Int = 0,

    @Column(name = "created_at", nullable = false, updatable = false)
    var createdAt: Instant = Instant.now()
)
