package de.maurer.baseservice.service

import com.fasterxml.jackson.databind.ObjectMapper
import com.fasterxml.jackson.module.kotlin.readValue
import de.maurer.baseservice.domain.ChatPollEntity
import de.maurer.baseservice.domain.ChatPollVoteEntity
import de.maurer.baseservice.domain.DirectPollEntity
import de.maurer.baseservice.domain.DirectPollVoteEntity
import de.maurer.baseservice.dto.ChatPollDto
import de.maurer.baseservice.dto.ChatPollOptionDto
import de.maurer.baseservice.dto.PollRequest
import de.maurer.baseservice.error.AccessDeniedException
import de.maurer.baseservice.error.ErrorCode
import de.maurer.baseservice.error.EventNotActiveException
import de.maurer.baseservice.error.InvalidRequestException
import de.maurer.baseservice.error.Msg
import de.maurer.baseservice.error.ResourceNotFoundException
import de.maurer.baseservice.repository.ChatPollRepository
import de.maurer.baseservice.repository.ChatPollVoteRepository
import de.maurer.baseservice.repository.DirectPollRepository
import de.maurer.baseservice.repository.DirectPollVoteRepository
import de.maurer.baseservice.repository.UserRepository
import org.springframework.stereotype.Component
import java.time.Duration
import java.time.Instant
import java.util.UUID

/**
 * Umfragen in Chats: anlegen, abstimmen, beenden und für die Anzeige
 * aufbereiten. Läuft in der Transaktion des Aufrufers; wer den Chat lesen
 * bzw. darin schreiben darf, prüfen [ConversationService] und
 * [DirectMessageService] vorher.
 *
 * - Die Frage ist der Text der Nachricht, die Antworten stehen verschlüsselt
 *   an der Umfrage. Antworten ändern sich nach dem Anlegen nicht.
 * - Abstimmen setzt die eigene Auswahl als Ganzes: bei Einfachauswahl
 *   höchstens eine Antwort, eine leere Auswahl nimmt die Stimme zurück.
 *   Bis zum Ende darf man umentscheiden.
 * - Beenden dürfen die Erstellerin und in Gruppen Vorstand/Administration;
 *   mit `closesAt` endet eine Umfrage von selbst.
 * - Anonym heißt: niemand sieht Namen, auch die Erstellerin nicht. Gespeichert
 *   wird die Person trotzdem, damit jede nur einmal abstimmt.
 */
@Component
class ChatPolls(
    private val chatPollRepository: ChatPollRepository,
    private val chatPollVoteRepository: ChatPollVoteRepository,
    private val directPollRepository: DirectPollRepository,
    private val directPollVoteRepository: DirectPollVoteRepository,
    private val userRepository: UserRepository,
    private val objectMapper: ObjectMapper
) {

    /** Geprüfte Angaben einer neuen Umfrage. */
    data class NewPoll(
        val options: List<String>,
        val multipleChoice: Boolean,
        val anonymous: Boolean,
        val closesAt: Instant?
    )

    /** Prüft Frage und Antworten einer neuen Umfrage. */
    fun parse(request: PollRequest, question: String, hasMedia: Boolean, now: Instant = Instant.now()): NewPoll {
        if (hasMedia) throw invalid(Msg("error.poll.noMedia"))
        if (question.isBlank() || question.length > MAX_QUESTION_LENGTH) {
            throw invalid(Msg("error.poll.question", MAX_QUESTION_LENGTH))
        }
        val options = request.options.orEmpty().map { it.trim() }.filter { it.isNotEmpty() }
        if (options.size < MIN_OPTIONS || options.size > MAX_OPTIONS) {
            throw invalid(Msg("error.poll.optionCount", MIN_OPTIONS, MAX_OPTIONS))
        }
        if (options.any { it.length > MAX_OPTION_LENGTH }) throw invalid(Msg("error.poll.optionLength", MAX_OPTION_LENGTH))
        if (options.map { it.lowercase() }.distinct().size != options.size) throw invalid(Msg("error.poll.optionDuplicate"))
        val closesAt = request.closesAt
        if (closesAt != null && (!closesAt.isAfter(now) || closesAt.isAfter(now.plus(MAX_DURATION)))) {
            throw invalid(Msg("error.poll.closesAt"))
        }
        return NewPoll(options, request.multipleChoice, request.anonymous, closesAt)
    }

    fun createGroup(messageId: UUID, poll: NewPoll) {
        chatPollRepository.save(
            ChatPollEntity(
                messageId = messageId,
                options = objectMapper.writeValueAsString(poll.options),
                multipleChoice = poll.multipleChoice,
                anonymous = poll.anonymous,
                closesAt = poll.closesAt
            )
        )
    }

    fun createDirect(messageId: UUID, poll: NewPoll) {
        directPollRepository.save(
            DirectPollEntity(
                messageId = messageId,
                options = objectMapper.writeValueAsString(poll.options),
                multipleChoice = poll.multipleChoice,
                anonymous = poll.anonymous,
                closesAt = poll.closesAt
            )
        )
    }

    /**
     * Umfragen der Nachrichten [senders] (Nachricht → Absender-Id) für [callerId].
     * [moderator]: darf jede Umfrage beenden (Vorstand/Administration der Gruppe).
     */
    fun groupPolls(senders: Map<UUID, UUID?>, callerId: UUID, moderator: Boolean): Map<UUID, ChatPollDto> {
        if (senders.isEmpty()) return emptyMap()
        val polls = chatPollRepository.findByMessageIdIn(senders.keys)
        if (polls.isEmpty()) return emptyMap()
        val votes = chatPollVoteRepository.findByPollIdIn(polls.map { it.id }).groupBy({ it.pollId }, { it.userId to it.optionIndex })
        val names = namesOf(votes.values.flatten().map { it.first })
        return polls.associate { poll ->
            poll.messageId to toDto(poll.view(), votes[poll.id].orEmpty(), names, callerId, senders[poll.messageId], moderator)
        }
    }

    fun directPolls(senders: Map<UUID, UUID?>, callerId: UUID): Map<UUID, ChatPollDto> {
        if (senders.isEmpty()) return emptyMap()
        val polls = directPollRepository.findByMessageIdIn(senders.keys)
        if (polls.isEmpty()) return emptyMap()
        val votes = directPollVoteRepository.findByPollIdIn(polls.map { it.id }).groupBy({ it.pollId }, { it.userId to it.optionIndex })
        val names = namesOf(votes.values.flatten().map { it.first })
        return polls.associate { poll ->
            poll.messageId to toDto(poll.view(), votes[poll.id].orEmpty(), names, callerId, senders[poll.messageId], false)
        }
    }

    /** Ob die Nachricht eine Umfrage ist (für die Vorschau in der Chatliste). */
    fun isGroupPoll(messageId: UUID): Boolean = chatPollRepository.findByMessageId(messageId).isPresent

    fun isDirectPoll(messageId: UUID): Boolean = directPollRepository.findByMessageId(messageId).isPresent

    /**
     * Setzt die Auswahl von [userId]. Liefert `true`, wenn die Person vorher
     * noch nicht abgestimmt hatte und jetzt eine Stimme hat (für die Statistik).
     */
    fun voteGroup(messageId: UUID, userId: UUID, choice: List<Int>?): Boolean {
        val poll = chatPollRepository.findByMessageId(messageId).orElseThrow { notFound() }
        val wanted = checkChoice(poll.view(), choice)
        val current = chatPollVoteRepository.findByPollIdAndUserId(poll.id, userId)
        val have = current.map { it.optionIndex }.toSet()
        // Nur Unterschiede schreiben: Hibernate fügt vor dem Löschen ein, die Eindeutigkeit bliebe sonst hängen.
        chatPollVoteRepository.deleteAll(current.filter { it.optionIndex !in wanted })
        chatPollVoteRepository.saveAll((wanted - have).map { ChatPollVoteEntity(pollId = poll.id, userId = userId, optionIndex = it) })
        return have.isEmpty() && wanted.isNotEmpty()
    }

    fun voteDirect(messageId: UUID, userId: UUID, choice: List<Int>?): Boolean {
        val poll = directPollRepository.findByMessageId(messageId).orElseThrow { notFound() }
        val wanted = checkChoice(poll.view(), choice)
        val current = directPollVoteRepository.findByPollIdAndUserId(poll.id, userId)
        val have = current.map { it.optionIndex }.toSet()
        directPollVoteRepository.deleteAll(current.filter { it.optionIndex !in wanted })
        directPollVoteRepository.saveAll((wanted - have).map { DirectPollVoteEntity(pollId = poll.id, userId = userId, optionIndex = it) })
        return have.isEmpty() && wanted.isNotEmpty()
    }

    /** Beendet die Umfrage; [allowed] sagt, ob die Person das darf. */
    fun closeGroup(messageId: UUID, allowed: Boolean, now: Instant = Instant.now()) {
        val poll = chatPollRepository.findByMessageId(messageId).orElseThrow { notFound() }
        if (!allowed) throw AccessDeniedException(Msg("error.poll.closeDenied"), ErrorCode.ACCESS_DENIED)
        if (!poll.view().isClosed(now)) poll.closedAt = now
    }

    fun closeDirect(messageId: UUID, allowed: Boolean, now: Instant = Instant.now()) {
        val poll = directPollRepository.findByMessageId(messageId).orElseThrow { notFound() }
        if (!allowed) throw AccessDeniedException(Msg("error.poll.closeDenied"), ErrorCode.ACCESS_DENIED)
        if (!poll.view().isClosed(now)) poll.closedAt = now
    }

    // --- Interne Helfer ---

    /** Gemeinsame Sicht auf Gruppen- und Direkt-Umfragen. */
    private data class PollView(
        val options: List<String>,
        val multipleChoice: Boolean,
        val anonymous: Boolean,
        val closesAt: Instant?,
        val closedAt: Instant?
    ) {
        fun isClosed(now: Instant): Boolean = closedAt != null || (closesAt != null && !closesAt.isAfter(now))
    }

    private fun ChatPollEntity.view() = PollView(readOptions(options), multipleChoice, anonymous, closesAt, closedAt)
    private fun DirectPollEntity.view() = PollView(readOptions(options), multipleChoice, anonymous, closesAt, closedAt)

    private fun readOptions(json: String): List<String> = objectMapper.readValue(json)

    private fun checkChoice(poll: PollView, choice: List<Int>?, now: Instant = Instant.now()): Set<Int> {
        if (poll.isClosed(now)) throw EventNotActiveException(Msg("error.poll.closed"), ErrorCode.EVENT_NOT_ACTIVE)
        val wanted = choice.orEmpty().toSet()
        if (wanted.any { it < 0 || it >= poll.options.size }) throw invalid(Msg("error.poll.optionUnknown"))
        if (!poll.multipleChoice && wanted.size > 1) throw invalid(Msg("error.poll.singleChoice"))
        return wanted
    }

    private fun namesOf(userIds: Collection<UUID>): Map<UUID, String> =
        if (userIds.isEmpty()) emptyMap() else userRepository.findAllById(userIds.toSet()).associate { it.id to it.displayName }

    private fun toDto(
        poll: PollView,
        votes: List<Pair<UUID, Int>>,
        names: Map<UUID, String>,
        callerId: UUID,
        senderId: UUID?,
        moderator: Boolean,
        now: Instant = Instant.now()
    ): ChatPollDto {
        val closed = poll.isClosed(now)
        val byOption = votes.groupBy({ it.second }, { it.first })
        return ChatPollDto(
            options = poll.options.mapIndexed { index, label ->
                val voters = byOption[index].orEmpty()
                ChatPollOptionDto(
                    index = index,
                    label = label,
                    votes = voters.size,
                    votedByMe = callerId in voters,
                    voterNames = if (poll.anonymous) emptyList() else voters.map { names[it] ?: ChatService.UNKNOWN_SENDER_NAME }.sorted()
                )
            },
            multipleChoice = poll.multipleChoice,
            anonymous = poll.anonymous,
            closesAt = poll.closesAt,
            closed = closed,
            voters = votes.map { it.first }.distinct().size,
            canClose = !closed && (senderId == callerId || moderator)
        )
    }

    private fun invalid(msg: Msg) = InvalidRequestException(msg, ErrorCode.INVALID_REQUEST)

    private fun notFound() = ResourceNotFoundException(Msg("error.poll.notFound"), ErrorCode.NOT_FOUND)

    companion object {
        const val MIN_OPTIONS = 2
        const val MAX_OPTIONS = 12
        const val MAX_OPTION_LENGTH = 100
        const val MAX_QUESTION_LENGTH = 300
        val MAX_DURATION: Duration = Duration.ofDays(365)

        /** `variant` der Statistik für Stimmen in Umfragen (zählen bei den Antworten im Chat). */
        const val STATISTIC_VARIANT = "poll"
    }
}
