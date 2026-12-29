package de.maurer.baseservice.repository

import de.maurer.baseservice.domain.*
import jakarta.persistence.LockModeType
import org.springframework.data.domain.Pageable
import org.springframework.data.jpa.repository.EntityGraph
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.JpaSpecificationExecutor
import org.springframework.data.jpa.repository.Lock
import org.springframework.data.jpa.repository.Modifying
import org.springframework.data.jpa.repository.Query
import org.springframework.data.repository.query.Param
import org.springframework.stereotype.Repository
import java.time.Instant
import java.util.Optional
import java.util.UUID

@Repository
interface UserRepository : JpaRepository<UserEntity, UUID>, JpaSpecificationExecutor<UserEntity> {
    fun findByKeycloakSubject(keycloakSubject: String): Optional<UserEntity>
    fun findByEmail(email: String): Optional<UserEntity>
    fun existsByEmailIgnoreCase(email: String): Boolean
    fun findByDisabled(disabled: Boolean): List<UserEntity>
    fun findFirstByEmailIgnoreCase(email: String): Optional<UserEntity>
}

@Repository
interface UserRoleRepository : JpaRepository<UserRoleEntity, UserRoleId> {
    fun findByIdUserId(userId: UUID): List<UserRoleEntity>
    fun findByIdRole(role: String): List<UserRoleEntity>
    fun findByStammtischIdAndIdUserId(stammtischId: UUID, userId: UUID): List<UserRoleEntity>
    fun deleteByIdUserId(userId: UUID)
    fun deleteByIdRole(role: String)
}

/** Gemeinsame Getränkedatenbank; gehört keinem Stammtisch. */
@Repository
interface DrinkLibraryRepository : JpaRepository<DrinkLibraryEntity, UUID> {
    @Query(
        """
        select d from DrinkLibraryEntity d
        where lower(d.name) like lower(concat('%', :term, '%'))
           or lower(coalesce(d.category, '')) like lower(concat('%', :term, '%'))
        order by d.name
        """
    )
    fun search(@Param("term") term: String, pageable: Pageable): List<DrinkLibraryEntity>
}

@Repository
interface DrinkLibraryBarcodeRepository : JpaRepository<DrinkLibraryBarcodeEntity, UUID> {
    fun findByBarcode(barcode: String): Optional<DrinkLibraryBarcodeEntity>
    fun findByBarcodeIn(barcodes: Collection<String>): List<DrinkLibraryBarcodeEntity>
    fun findByDrinkIdIn(drinkIds: Collection<UUID>): List<DrinkLibraryBarcodeEntity>
}

@Repository
interface StammtischRepository : JpaRepository<StammtischEntity, UUID> {
    fun countByCreatedByAndArchivedFalse(createdBy: UUID): Long

    fun findAllByOrderByNameAsc(): List<StammtischEntity>
}

/** Mitgliedschaften im aktuellen Stammtisch (Hibernate filtert über `@TenantId`). */
@Repository
interface StammtischMemberRepository : JpaRepository<StammtischMemberEntity, UUID> {
    fun findByUserId(userId: UUID): Optional<StammtischMemberEntity>

    @EntityGraph(attributePaths = ["user"])
    fun findByActiveTrue(): List<StammtischMemberEntity>

    @EntityGraph(attributePaths = ["user"])
    fun findAllBy(): List<StammtischMemberEntity>

    fun countByActiveTrue(): Long

    @Query("select m.user.id from StammtischMemberEntity m where m.active = true")
    fun findActiveUserIds(): List<UUID>

    @Query("select (count(m) > 0) from StammtischMemberEntity m where m.user.id = :userId and m.active = true")
    fun isActiveMember(@Param("userId") userId: UUID): Boolean

    /** Im System-Kontext: alle aktiven Mitgliedschaften einer Person über alle Stammtische. */
    fun findByUserIdAndActiveTrue(userId: UUID): List<StammtischMemberEntity>

    /** Im System-Kontext: aktive Mitglieder der genannten Stammtische (gemeinsame Gruppen). */
    @EntityGraph(attributePaths = ["user"])
    fun findByStammtischIdInAndActiveTrue(stammtischIds: Collection<UUID>): List<StammtischMemberEntity>
}

@Repository
interface StammtischRoleRepository : JpaRepository<StammtischRoleEntity, UUID> {
    fun findAllByOrderBySortOrderAscNameAsc(): List<StammtischRoleEntity>
    fun findByCode(code: String): Optional<StammtischRoleEntity>

    /** Für den System-Kontext, der alle Stammtische sieht. */
    fun findByStammtischId(stammtischId: UUID): List<StammtischRoleEntity>
}

@Repository
interface UserPermissionRepository : JpaRepository<UserPermissionEntity, UserPermissionId> {
    fun findByIdUserId(userId: UUID): List<UserPermissionEntity>
    fun findByStammtischIdAndIdUserId(stammtischId: UUID, userId: UUID): List<UserPermissionEntity>
    fun deleteByIdUserId(userId: UUID)
}

@Repository
interface EventRepository : JpaRepository<EventEntity, UUID> {
    fun findByOwnerId(ownerId: UUID): List<EventEntity>
    fun findByStatus(status: EventStatus): List<EventEntity>

    /** Events mehrerer Status (z. B. aktive und abgeschlossene für die Kasse). */
    fun findByStatusIn(statuses: Collection<EventStatus>): List<EventEntity>

    /** Events eines Status, die bis [until] beginnen (automatisches Aktivieren). */
    fun findByStatusAndStartsAtLessThanEqual(status: EventStatus, until: Instant): List<EventEntity>

    /** Events, die im Zeitraum beginnen (Statistik). */
    fun findByStartsAtBetween(from: Instant, until: Instant): List<EventEntity>

    /** Termine einer Serie, nach ursprünglichem Tag sortiert. */
    fun findBySeriesIdOrderBySeriesDateAsc(seriesId: UUID): List<EventEntity>

    /** Alle Termine einer Serie samt ihrer abgeteilten Serien (gemeinsamer Chat). */
    @Query("select e from EventEntity e join e.series s where s.id = :rootId or s.chatRootId = :rootId")
    fun findByChatRoot(@Param("rootId") rootId: UUID): List<EventEntity>
}

@Repository
interface EventSeriesRepository : JpaRepository<EventSeriesEntity, UUID> {
    /** Eine Serie samt aller aus ihr abgeteilten Serien. */
    @Query("select s from EventSeriesEntity s where s.id = :rootId or s.chatRootId = :rootId")
    fun findByChatRoot(@Param("rootId") rootId: UUID): List<EventSeriesEntity>
}

@Repository
interface EventSeriesRsvpRepository : JpaRepository<EventSeriesRsvpEntity, UUID> {
    fun findBySeriesId(seriesId: UUID): List<EventSeriesRsvpEntity>
    fun findBySeriesIdAndUserId(seriesId: UUID, userId: UUID): Optional<EventSeriesRsvpEntity>
}

@Repository
interface EventSeriesInviteeRepository : JpaRepository<EventSeriesInviteeEntity, UUID> {
    fun findBySeriesId(seriesId: UUID): List<EventSeriesInviteeEntity>
}

@Repository
interface EventParticipantRepository : JpaRepository<EventParticipantEntity, UUID> {
    fun findByEventId(eventId: UUID): List<EventParticipantEntity>
    fun findByUserId(userId: UUID): List<EventParticipantEntity>
    fun findByEventIdAndUserId(eventId: UUID, userId: UUID): Optional<EventParticipantEntity>

    /**
     * Wie [findByEventIdAndUserId], sperrt die Zeile aber bis zum Ende der
     * Transaktion: Zwei Antworten gleichzeitig (Doppeltipp, Push und App)
     * laufen nacheinander, die zweite sieht die erste.
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select p from EventParticipantEntity p where p.event.id = :eventId and p.user.id = :userId")
    fun lockByEventIdAndUserId(@Param("eventId") eventId: UUID, @Param("userId") userId: UUID): Optional<EventParticipantEntity>

    /** Einladungen zu allen Terminen einer Serie samt ihrer abgeteilten Serien. */
    @Query("select p from EventParticipantEntity p join p.event e join e.series s where s.id = :rootId or s.chatRootId = :rootId")
    fun findByChatRoot(@Param("rootId") rootId: UUID): List<EventParticipantEntity>
    fun countByEventId(eventId: UUID): Long

    /** Zeilen: eventId, Zahl der Eingeladenen ohne Antwort, die ihre Statistik nicht ausgeschaltet haben. */
    @Query(
        """
        select p.event.id, count(p) from EventParticipantEntity p
        where p.event.id in :eventIds and p.rsvp = :status and p.user.statisticsEnabled = true
        group by p.event.id
        """
    )
    fun countUnansweredByEvent(
        @Param("eventIds") eventIds: Collection<UUID>,
        @Param("status") status: RsvpStatus
    ): List<Array<Any?>>

    /** Teilnahmen samt Event und Person für Events, die im Zeitraum beginnen (Statistik). */
    @Query(
        """
        select p from EventParticipantEntity p join fetch p.event e join fetch p.user u
        where e.startsAt >= :from and e.startsAt <= :until
        """
    )
    fun findForEventsStartingBetween(
        @Param("from") from: Instant,
        @Param("until") until: Instant
    ): List<EventParticipantEntity>

    /** Eingeladene, die noch keine Einladung bekommen haben, bei veröffentlichten bzw. laufenden Events. */
    @Query(
        """
        select p from EventParticipantEntity p join fetch p.event e join fetch p.user u
        where p.invitationSentAt is null
          and e.status in :statuses
          and (e.invitationNotifyAt is null or e.invitationNotifyAt <= :now)
          and e.startsAt > :now
          and u.disabled = false
        """
    )
    fun findDueInvitations(
        @Param("statuses") statuses: Collection<EventStatus>,
        @Param("now") now: Instant
    ): List<EventParticipantEntity>

    /** Teilnehmer mit fälliger Erinnerung; der genaue Zeitpunkt wird je Event im Dienst geprüft. */
    @Query(
        """
        select p from EventParticipantEntity p join fetch p.event e join fetch p.user u
        where p.reminderSentAt is null
          and p.rsvp <> :declined
          and e.reminderHoursBefore is not null
          and e.status in :statuses
          and e.startsAt > :now
          and u.disabled = false
        """
    )
    fun findReminderCandidates(
        @Param("statuses") statuses: Collection<EventStatus>,
        @Param("declined") declined: RsvpStatus,
        @Param("now") now: Instant
    ): List<EventParticipantEntity>
}

@Repository
interface EventInviteRepository : JpaRepository<EventInviteEntity, UUID> {
    fun findByTokenHash(tokenHash: String): Optional<EventInviteEntity>
    fun findByEventId(eventId: UUID): List<EventInviteEntity>
}

@Repository
interface EventGuestRepository : JpaRepository<EventGuestEntity, UUID> {
    fun findByGuestTokenHash(guestTokenHash: String): Optional<EventGuestEntity>
    fun findByEventId(eventId: UUID): List<EventGuestEntity>
}

@Repository
interface DrinkCatalogRepository : JpaRepository<DrinkCatalogEntity, UUID> {
    fun findByActiveTrue(): List<DrinkCatalogEntity>
    fun findByStatusOrderByNameAsc(status: DrinkStatus): List<DrinkCatalogEntity>
    fun findAllByOrderByNameAsc(): List<DrinkCatalogEntity>
    fun findByLibraryDrinkIdIn(libraryDrinkIds: Collection<UUID>): List<DrinkCatalogEntity>
    fun findByTallyCategoryId(tallyCategoryId: UUID): List<DrinkCatalogEntity>
}

/** Getränkebestand der Gruppe; ohne Zeile ist ein Getränk unbegrenzt. */
@Repository
interface DrinkStockRepository : JpaRepository<DrinkStockEntity, UUID> {
    fun findByDrinkId(drinkId: UUID): Optional<DrinkStockEntity>
    fun findByDrinkIdIn(drinkIds: Collection<UUID>): List<DrinkStockEntity>

    /** Sperrt den Bestand, damit parallele Käufe nicht dieselbe letzte Flasche buchen. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select s from DrinkStockEntity s where s.drinkId = :drinkId")
    fun lockByDrinkId(@Param("drinkId") drinkId: UUID): Optional<DrinkStockEntity>
}

/** Runden im Event (Issue #81). */
@Repository
interface RoundRepository : JpaRepository<RoundEntity, UUID> {
    @EntityGraph(attributePaths = ["sponsor", "event", "eventDrink"])
    fun findByEventIdOrderByCreatedAtAsc(eventId: UUID): List<RoundEntity>

    /** Sperrt die Runde, damit parallele Striche die Höchstsumme nicht überschreiten. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select r from RoundEntity r where r.id = :id")
    fun findByIdForUpdate(@Param("id") id: UUID): Optional<RoundEntity>
}

@Repository
interface RoundInviteeRepository : JpaRepository<RoundInviteeEntity, UUID> {
    @EntityGraph(attributePaths = ["member", "round"])
    fun findByRoundIdIn(roundIds: Collection<UUID>): List<RoundInviteeEntity>
}

/** Strich-Kategorien der Gruppe (Spalten der Strichliste, Issue #80). */
@Repository
interface TallyCategoryRepository : JpaRepository<TallyCategoryEntity, UUID> {
    fun findByArchivedFalseOrderBySortOrderAscNameAsc(): List<TallyCategoryEntity>
}

@Repository
interface DrinkBarcodeRepository : JpaRepository<DrinkBarcodeEntity, UUID> {
    fun findByBarcode(barcode: String): Optional<DrinkBarcodeEntity>
    fun findByDrinkId(drinkId: UUID): List<DrinkBarcodeEntity>
}

@Repository
interface DrinkSublistRepository : JpaRepository<DrinkSublistEntity, UUID> {
    fun findByCreatedById(createdById: UUID): List<DrinkSublistEntity>
    fun findAllByOrderByNameAsc(): List<DrinkSublistEntity>
}

@Repository
interface DrinkSublistItemRepository : JpaRepository<DrinkSublistItemEntity, UUID> {
    fun findBySublistId(sublistId: UUID): List<DrinkSublistItemEntity>
    fun findBySublistIdAndDrinkId(sublistId: UUID, drinkId: UUID): Optional<DrinkSublistItemEntity>
    fun countBySublistId(sublistId: UUID): Long
}

@Repository
interface EventDrinkRepository : JpaRepository<EventDrinkEntity, UUID> {
    fun findByEventId(eventId: UUID): List<EventDrinkEntity>
    fun findByEventIdAndDrinkId(eventId: UUID, drinkId: UUID): Optional<EventDrinkEntity>
    fun findByDrinkId(drinkId: UUID): List<EventDrinkEntity>
}

@Repository
interface FoodCatalogRepository : JpaRepository<FoodCatalogEntity, UUID> {
    fun findByActiveTrue(): List<FoodCatalogEntity>
    fun findAllByOrderByNameAsc(): List<FoodCatalogEntity>
    fun findByActiveTrueOrderByNameAsc(): List<FoodCatalogEntity>
}

@Repository
interface EventFoodRepository : JpaRepository<EventFoodEntity, UUID> {
    fun findByEventId(eventId: UUID): List<EventFoodEntity>
    fun findByEventIdAndFoodId(eventId: UUID, foodId: UUID): Optional<EventFoodEntity>
}

/**
 * Append-only Zugriff auf das Ledger: Die Schnittstelle stellt bewusst keine
 * `delete`- oder Bulk-`update`-Operationen bereit. Korrekturen erfolgen als
 * Gegenbuchung; zusätzlich verweigert die Datenbank `UPDATE`/`DELETE`.
 */
@Repository
interface LedgerEntryRepository : org.springframework.data.repository.Repository<LedgerEntryEntity, UUID> {
    fun save(entry: LedgerEntryEntity): LedgerEntryEntity
    fun saveAndFlush(entry: LedgerEntryEntity): LedgerEntryEntity
    fun findById(id: UUID): Optional<LedgerEntryEntity>
    fun count(): Long
    fun findByIdempotencyKey(idempotencyKey: String): Optional<LedgerEntryEntity>

    /** Alle Buchungen des Stammtischs für den Datenexport. */
    @EntityGraph(attributePaths = ["event", "member", "drink", "food", "actor", "reversesEntry"])
    fun findAllByOrderByCreatedAtAsc(): List<LedgerEntryEntity>

    @EntityGraph(attributePaths = ["event", "member", "drink", "actor"])
    fun findByMemberId(memberId: UUID): List<LedgerEntryEntity>

    /** Vollständiger Kontoauszug einer Person in Buchungsreihenfolge. */
    @EntityGraph(attributePaths = ["event", "member", "drink", "actor", "reversesEntry"])
    fun findByMemberIdOrderByCreatedAtAsc(memberId: UUID): List<LedgerEntryEntity>

    @EntityGraph(attributePaths = ["event", "member", "drink", "actor"])
    fun findByEventId(eventId: UUID): List<LedgerEntryEntity>

    /** Buchungen ab einem Zeitpunkt für die Vereinsstatistik. */
    @EntityGraph(attributePaths = ["event", "member", "drink", "food", "reversesEntry"])
    fun findByCreatedAtGreaterThanEqual(since: Instant): List<LedgerEntryEntity>

    /** Mehrere Buchungen samt Mitglied, z. B. um Audit-Einträge mit Namen anzuzeigen. */
    @EntityGraph(attributePaths = ["member"])
    fun findByIdIn(ids: Collection<UUID>): List<LedgerEntryEntity>

    /** Buchungen, die auf Runden gingen (Verbrauch und Einlösungen, Issue #81). */
    @EntityGraph(attributePaths = ["round", "member", "beneficiary", "reversesEntry"])
    fun findByRoundIdIn(roundIds: Collection<UUID>): List<LedgerEntryEntity>

    /** Bereits vorhandene Gegenbuchungen zu einer Ursprungsbuchung (Doppelkorrektur vermeiden). */
    fun findByReversesEntryId(reversesEntryId: UUID): List<LedgerEntryEntity>

    /** Guthaben und Käufe einer Person je Event (Composite-Index). */
    @EntityGraph(attributePaths = ["event", "member", "drink", "actor"])
    fun findByEventIdAndMemberIdOrderByCreatedAtAsc(eventId: UUID, memberId: UUID): List<LedgerEntryEntity>

    /**
     * Summen aller Buchungen der Gruppe je Buchungsart und Modus, bei
     * Gegenbuchungen zusätzlich je Art und Modus der Ursprungsbuchung
     * (Kassenstand, siehe CashBookService).
     */
    @Query(
        """
        select l.entryType as entryType, l.accountingMode as accountingMode,
               r.entryType as reversedType, r.accountingMode as reversedMode,
               sum(l.amount) as total
        from LedgerEntryEntity l left join l.reversesEntry r
        group by l.entryType, l.accountingMode, r.entryType, r.accountingMode
        """
    )
    fun sumByType(): List<LedgerTypeTotal>

    /** Anzahl der Buchungen je Event, ohne die Buchungen selbst zu laden (Kasse). */
    @Query(
        """
        select l.event.id as eventId, count(l) as entryCount
        from LedgerEntryEntity l
        where l.event.id in :eventIds
        group by l.event.id
        """
    )
    fun countByEventIds(@Param("eventIds") eventIds: Collection<UUID>): List<EventEntryCount>

    /** Buchungen im Zeitraum ohne N+1-Nachladen. */
    @Query(
        """
        select l from LedgerEntryEntity l
        join fetch l.event
        join fetch l.member
        join fetch l.drink
        join fetch l.actor
        where l.createdAt >= :from and l.createdAt < :until
        order by l.createdAt asc
        """
    )
    fun findAllInPeriodWithRelations(
        @Param("from") from: Instant,
        @Param("until") until: Instant
    ): List<LedgerEntryEntity>
}

/** Projektion für [LedgerEntryRepository.countByEventIds]. */
interface EventEntryCount {
    val eventId: UUID
    val entryCount: Long
}

@Repository
interface PurchaseSnapshotRepository : JpaRepository<PurchaseSnapshotEntity, UUID> {
    fun findByLedgerEntryId(ledgerEntryId: UUID): Optional<PurchaseSnapshotEntity>
    fun findByLedgerEntryIdIn(ledgerEntryIds: Collection<UUID>): List<PurchaseSnapshotEntity>
}

@Repository
interface IdempotencyRecordRepository : JpaRepository<IdempotencyRecordEntity, UUID> {
    fun findByScopeAndIdempotencyKey(scope: String, idempotencyKey: String): Optional<IdempotencyRecordEntity>
    fun findByIdempotencyKey(idempotencyKey: String): List<IdempotencyRecordEntity>
}

@Repository
interface ConversationRepository : JpaRepository<ConversationEntity, UUID> {
    fun findByEventId(eventId: UUID): List<ConversationEntity>
    fun findByDirectKey(directKey: String): Optional<ConversationEntity>

    /**
     * Legt den Vereinschat an, falls es ihn noch nicht gibt. Parallele erste
     * Aufrufe erzeugen so keinen zweiten Chat und keinen Fehler.
     */
    @Modifying
    @Query(
        value = "INSERT INTO conversations (id, stammtisch_id, type, title, direct_key, created_at, version) " +
            "VALUES (:id, :stammtischId, :type, :title, :key, CURRENT_TIMESTAMP, 0) ON CONFLICT DO NOTHING",
        nativeQuery = true
    )
    fun insertKeyedIfAbsent(
        @Param("id") id: UUID,
        @Param("stammtischId") stammtischId: UUID,
        @Param("type") type: String,
        @Param("title") title: String,
        @Param("key") key: String
    ): Int

    /** Wie [insertKeyedIfAbsent], für den einen Chat aller Termine einer Serie. */
    @Modifying
    @Query(
        value = "INSERT INTO conversations (id, stammtisch_id, type, series_id, title, direct_key, created_at, version) " +
            "VALUES (:id, :stammtischId, :type, :seriesId, :title, :key, CURRENT_TIMESTAMP, 0) ON CONFLICT DO NOTHING",
        nativeQuery = true
    )
    fun insertSeriesIfAbsent(
        @Param("id") id: UUID,
        @Param("stammtischId") stammtischId: UUID,
        @Param("type") type: String,
        @Param("seriesId") seriesId: UUID,
        @Param("title") title: String?,
        @Param("key") key: String
    ): Int

    /** Wie [insertKeyedIfAbsent], für den einen Chat eines Events. */
    @Modifying
    @Query(
        value = "INSERT INTO conversations (id, stammtisch_id, type, event_id, title, direct_key, created_at, version) " +
            "VALUES (:id, :stammtischId, :type, :eventId, :title, :key, CURRENT_TIMESTAMP, 0) ON CONFLICT DO NOTHING",
        nativeQuery = true
    )
    fun insertEventIfAbsent(
        @Param("id") id: UUID,
        @Param("stammtischId") stammtischId: UUID,
        @Param("type") type: String,
        @Param("eventId") eventId: UUID,
        @Param("title") title: String?,
        @Param("key") key: String
    ): Int
}

@Repository
interface ConversationMemberRepository : JpaRepository<ConversationMemberEntity, UUID> {
    fun findByConversationId(conversationId: UUID): List<ConversationMemberEntity>
    fun findByUserId(userId: UUID): List<ConversationMemberEntity>
    fun findByConversationIdAndUserId(conversationId: UUID, userId: UUID): Optional<ConversationMemberEntity>
    fun findByConversationIdAndGuestId(conversationId: UUID, guestId: UUID): Optional<ConversationMemberEntity>
    fun countByConversationId(conversationId: UUID): Long

    /**
     * Trägt ein Mitglied ein, falls es noch nicht eingetragen ist. Parallele
     * Aufrufe (z. B. zweimal „gelesen“ beim Öffnen) erzeugen keine Doppelzeile.
     */
    @Modifying
    @Query(
        value = "INSERT INTO conversation_members (id, stammtisch_id, conversation_id, user_id, joined_at) " +
            "VALUES (:id, :stammtischId, :conversationId, :userId, CURRENT_TIMESTAMP) ON CONFLICT DO NOTHING",
        nativeQuery = true
    )
    fun insertUserIfAbsent(
        @Param("id") id: UUID,
        @Param("stammtischId") stammtischId: UUID,
        @Param("conversationId") conversationId: UUID,
        @Param("userId") userId: UUID
    ): Int

    /**
     * Wie [insertUserIfAbsent], aber mit vorgegebenem Beitritt. Für Lesende, die
     * den Chat noch nie geöffnet haben: Mit dem Beitritt zur Anlage des Chats
     * zählt Ungelesenes genauso wie ganz ohne Zeile.
     */
    @Modifying
    @Query(
        value = "INSERT INTO conversation_members (id, stammtisch_id, conversation_id, user_id, joined_at) " +
            "VALUES (:id, :stammtischId, :conversationId, :userId, :joinedAt) ON CONFLICT DO NOTHING",
        nativeQuery = true
    )
    fun insertUserJoinedIfAbsent(
        @Param("id") id: UUID,
        @Param("stammtischId") stammtischId: UUID,
        @Param("conversationId") conversationId: UUID,
        @Param("userId") userId: UUID,
        @Param("joinedAt") joinedAt: Instant
    ): Int
}

@Repository
interface ChatMessageRepository : JpaRepository<ChatMessageEntity, UUID> {
    fun findByConversationIdOrderByCreatedAtAsc(conversationId: UUID): List<ChatMessageEntity>

    fun countByConversationId(conversationId: UUID): Long

    /**
     * Nachrichten im Zeitraum für die Statistik, ohne Inhalt (nichts wird
     * entschlüsselt): Art und Id des Gesprächs, Id und Name der Absenderin.
     */
    @Query(
        """
        select c.type, c.id, s.id, s.displayName from ChatMessageEntity m
        join m.conversation c left join m.sender s
        where m.createdAt >= :from and m.kind is null
        """
    )
    fun findStatisticsRowsSince(@Param("from") from: Instant): List<Array<Any?>>
    fun findFirstByConversationIdOrderByCreatedAtDesc(conversationId: UUID): Optional<ChatMessageEntity>

    /** Neueste echte Nachricht ohne Zu-/Absage-Hinweise (persönliche Mitteilungen). */
    fun findFirstByConversationIdAndKindIsNullOrderByCreatedAtDesc(conversationId: UUID): Optional<ChatMessageEntity>

    /** Ungelesene Nachrichten anderer (Mitglieder oder Gäste) seit `after`. */
    @Query(
        """
        select count(m) from ChatMessageEntity m left join m.sender s
        where m.conversation.id = :conversationId
          and m.createdAt > :after
          and m.kind is null
          and (s is null or s.id <> :userId)
        """
    )
    fun countUnread(
        @Param("conversationId") conversationId: UUID,
        @Param("userId") userId: UUID,
        @Param("after") after: Instant
    ): Long

    /** Wie [countUnread], ohne Nachrichten blockierter Personen (#153). */
    @Query(
        """
        select count(m) from ChatMessageEntity m left join m.sender s
        where m.conversation.id = :conversationId
          and m.createdAt > :after
          and m.kind is null
          and (s is null or (s.id <> :userId and s.id not in :hidden))
        """
    )
    fun countUnreadExcluding(
        @Param("conversationId") conversationId: UUID,
        @Param("userId") userId: UUID,
        @Param("after") after: Instant,
        @Param("hidden") hidden: Collection<UUID>
    ): Long

    /** Neueste Nachrichten ohne die blockierter Personen (#153); mit `PageRequest.of(0, 1)` die letzte. */
    @Query(
        """
        select m from ChatMessageEntity m left join m.sender s
        where m.conversation.id = :conversationId
          and (s is null or s.id not in :hidden)
        order by m.createdAt desc
        """
    )
    fun findLatestVisible(
        @Param("conversationId") conversationId: UUID,
        @Param("hidden") hidden: Collection<UUID>,
        pageable: Pageable
    ): List<ChatMessageEntity>

    /** Zeitpunkt der neuesten Nachricht anderer (Mitglieder oder Gäste) nach `after`; `null`, wenn keine. */
    @Query(
        """
        select max(m.createdAt) from ChatMessageEntity m left join m.sender s
        where m.conversation.id = :conversationId
          and m.createdAt > :after
          and (s is null or s.id <> :userId)
        """
    )
    fun latestForeignAfter(
        @Param("conversationId") conversationId: UUID,
        @Param("userId") userId: UUID,
        @Param("after") after: Instant
    ): Instant?

    /** Wer im Zeitraum (`after`, `until`] geschrieben hat, ohne `userId`; Empfänger der Haken-Signale. */
    @Query(
        """
        select distinct s.id from ChatMessageEntity m join m.sender s
        where m.conversation.id = :conversationId
          and m.createdAt > :after
          and m.createdAt <= :until
          and s.id <> :userId
        """
    )
    fun senderIdsBetween(
        @Param("conversationId") conversationId: UUID,
        @Param("userId") userId: UUID,
        @Param("after") after: Instant,
        @Param("until") until: Instant
    ): List<UUID>

    /** Bereits gespeicherte Nachricht zu einer App-Id (erneutes Senden nach Verbindungsabbruch). */
    fun findBySenderIdAndClientId(senderId: UUID, clientId: String): Optional<ChatMessageEntity>
}

@Repository
interface ChatReactionRepository : JpaRepository<ChatReactionEntity, UUID> {
    fun findByMessageIdIn(messageIds: Collection<UUID>): List<ChatReactionEntity>
    fun findByMessageIdAndUserIdAndEmoji(messageId: UUID, userId: UUID, emoji: String): Optional<ChatReactionEntity>
}

@Repository
interface NotificationRepository : JpaRepository<NotificationEntity, UUID> {
    fun findByUserIdOrderByCreatedAtDesc(userId: UUID): List<NotificationEntity>
    fun findByUserIdAndReadFalse(userId: UUID): List<NotificationEntity>

    /** Mitteilungen, die auf [link] oder eine Unterseite davon zeigen (etwa ein gelöschtes Event). */
    @Modifying
    @Query("delete from NotificationEntity n where n.link = :link or n.link like :prefix")
    fun deleteByLinkOrPrefix(@Param("link") link: String, @Param("prefix") prefix: String): Int
}

@Repository
interface PushSubscriptionRepository : JpaRepository<PushSubscriptionEntity, UUID> {
    fun findByUserId(userId: UUID): List<PushSubscriptionEntity>
    fun findByEndpoint(endpoint: String): Optional<PushSubscriptionEntity>
}

@Repository
interface MomentSessionRepository : JpaRepository<MomentSessionEntity, UUID> {
    fun findByEventIdAndActiveTrue(eventId: UUID): List<MomentSessionEntity>
    fun findByEventIdAndCreatorIdAndActiveTrue(eventId: UUID, creatorId: UUID): List<MomentSessionEntity>
    fun findByEventIdOrderByCreatedAtDesc(eventId: UUID): List<MomentSessionEntity>
    fun findByEventIdIn(eventIds: Collection<UUID>): List<MomentSessionEntity>
    fun findByActiveTrueOrderByCreatedAtDesc(): List<MomentSessionEntity>
    fun findByActiveFalseOrderByCreatedAtDesc(): List<MomentSessionEntity>
    /** Weltkarte: alle Moments der Gruppe, neueste zuerst. */
    fun findAllByOrderByCreatedAtDesc(): List<MomentSessionEntity>
    fun findByConversationId(conversationId: UUID): Optional<MomentSessionEntity>
    fun findByConversationExpiresAtAfter(now: Instant): List<MomentSessionEntity>
    fun countByCreatedAtGreaterThanEqual(from: Instant): Long
}

@Repository
interface MomentResponseRepository : JpaRepository<MomentResponseEntity, UUID> {
    fun findByMomentIdOrderByCreatedAtAsc(momentId: UUID): List<MomentResponseEntity>
    fun findByMomentId(momentId: UUID): List<MomentResponseEntity>
    fun findByMomentIdInOrderByCreatedAtAsc(momentIds: Collection<UUID>): List<MomentResponseEntity>
    fun findByUserId(userId: UUID): List<MomentResponseEntity>
    fun countByMomentId(momentId: UUID): Long
    fun countByCreatedAtGreaterThanEqual(from: Instant): Long
}

@Repository
interface AuditLogRepository :
    JpaRepository<AuditLogEntity, UUID>,
    JpaSpecificationExecutor<AuditLogEntity> {
    fun findByTargetEntityAndTargetId(targetEntity: String, targetId: String): List<AuditLogEntity>
    fun findByTargetEntityAndActionInAndTargetIdIn(
        targetEntity: String,
        actions: Collection<String>,
        targetIds: Collection<String>
    ): List<AuditLogEntity>
    fun findByActorId(actorId: UUID): List<AuditLogEntity>
}

@Repository
interface ImageAssetRepository : JpaRepository<ImageAssetEntity, UUID> {
    fun findByPurposeAndTargetIdAndStatus(
        purpose: ImagePurpose,
        targetId: UUID?,
        status: ImageStatus
    ): List<ImageAssetEntity>

    fun findByOwnerIdAndStatus(ownerId: UUID, status: ImageStatus): List<ImageAssetEntity>

    /** Belegter Speicher der aktuellen Bilder des Stammtischs (Plattform-Übersicht). */
    @Query("select coalesce(sum(i.sizeBytes), 0) from ImageAssetEntity i where i.status = :status")
    fun sumSizeBytesByStatus(@Param("status") status: ImageStatus): Long

    /** Höchste bisher vergebene fachliche Bildversion eines Objekts (für die Fortschreibung). */
    @Query(
        """
        select coalesce(max(i.imageVersion), 0) from ImageAssetEntity i
        where i.purpose = :purpose and (:targetId is null or i.targetId = :targetId)
        """
    )
    fun findMaxImageVersion(
        @Param("purpose") purpose: ImagePurpose,
        @Param("targetId") targetId: UUID?
    ): Int
}

@Repository
interface MemberInviteRepository : JpaRepository<MemberInviteEntity, UUID> {
    fun findByTokenHash(tokenHash: String): Optional<MemberInviteEntity>

    /** Sperrt die Zeile, damit parallele Registrierungen die Nutzungsgrenze nicht überschreiten. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select i from MemberInviteEntity i where i.tokenHash = :tokenHash")
    fun findByTokenHashForUpdate(@Param("tokenHash") tokenHash: String): Optional<MemberInviteEntity>

    fun findAllByOrderByCreatedAtDesc(): List<MemberInviteEntity>
}

@Repository
interface MemberInviteRedemptionRepository : JpaRepository<MemberInviteRedemptionEntity, UUID> {
    @EntityGraph(attributePaths = ["user"])
    fun findByInviteIdIn(inviteIds: Collection<UUID>): List<MemberInviteRedemptionEntity>
}

@Repository
interface KioskSessionRepository : JpaRepository<KioskSessionEntity, UUID> {
    /** Sperrt die Zeile, damit parallele PIN-Versuche den Fehlerzähler nicht überholen. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select k from KioskSessionEntity k where k.id = :id")
    fun findByIdForUpdate(@Param("id") id: UUID): Optional<KioskSessionEntity>

    @EntityGraph(attributePaths = ["startedBy"])
    fun findByEndedAtIsNullOrderByStartedAtAsc(): List<KioskSessionEntity>

    fun countByEndedAtIsNull(): Long
}

@Repository
interface MomentTypeRepository : JpaRepository<MomentTypeEntity, UUID> {
    fun findByCode(code: String): Optional<MomentTypeEntity>
    fun findAllByOrderBySortOrderAscNameAsc(): List<MomentTypeEntity>

    @Query("select coalesce(max(t.sortOrder), 0) from MomentTypeEntity t")
    fun findMaxSortOrder(): Int
}

@Repository
interface MomentReactionRepository : JpaRepository<MomentReactionEntity, UUID> {
    fun findByCode(code: String): Optional<MomentReactionEntity>
    fun findAllByOrderBySortOrderAscNameAsc(): List<MomentReactionEntity>

    @Query("select coalesce(max(r.sortOrder), 0) from MomentReactionEntity r")
    fun findMaxSortOrder(): Int
}

@Repository
interface MomentMediaRepository : JpaRepository<MomentMediaEntity, UUID> {
    fun findByResponseIdIn(responseIds: Collection<UUID>): List<MomentMediaEntity>
    fun findByMomentId(momentId: UUID): List<MomentMediaEntity>
    fun countByMomentIdAndOwnerId(momentId: UUID, ownerId: UUID): Long
    fun findByResponseIsNullAndCreatedAtBefore(cutoff: Instant): List<MomentMediaEntity>
    fun countByCreatedAtGreaterThanEqual(from: Instant): Long

    /** Belegter Speicher aller Moment-Medien des Stammtischs. */
    @Query("select coalesce(sum(m.sizeBytes), 0) from MomentMediaEntity m")
    fun sumSizeBytes(): Long
}


@Repository
interface ChatMediaRepository : JpaRepository<ChatMediaEntity, UUID> {
    fun findByMessageIdIn(messageIds: Collection<UUID>): List<ChatMediaEntity>
    fun countByConversationIdAndOwnerIdAndMessageIdIsNull(conversationId: UUID, ownerId: UUID): Long
    fun findByMessageIdIsNullAndCreatedAtBefore(cutoff: Instant): List<ChatMediaEntity>
    fun findByConversationId(conversationId: UUID): List<ChatMediaEntity>
}

@Repository
interface DirectMediaRepository : JpaRepository<DirectMediaEntity, UUID> {
    fun findByMessageIdIn(messageIds: Collection<UUID>): List<DirectMediaEntity>
    fun countByConversationIdAndOwnerIdAndMessageIdIsNull(conversationId: UUID, ownerId: UUID): Long
    fun findByMessageIdIsNullAndCreatedAtBefore(cutoff: Instant): List<DirectMediaEntity>
}

@Repository
interface ChatPollRepository : JpaRepository<ChatPollEntity, UUID> {
    fun findByMessageIdIn(messageIds: Collection<UUID>): List<ChatPollEntity>
    fun findByMessageId(messageId: UUID): Optional<ChatPollEntity>
}

@Repository
interface ChatPollVoteRepository : JpaRepository<ChatPollVoteEntity, UUID> {
    fun findByPollIdIn(pollIds: Collection<UUID>): List<ChatPollVoteEntity>
    fun findByPollIdAndUserId(pollId: UUID, userId: UUID): List<ChatPollVoteEntity>
}

@Repository
interface DirectPollRepository : JpaRepository<DirectPollEntity, UUID> {
    fun findByMessageIdIn(messageIds: Collection<UUID>): List<DirectPollEntity>
    fun findByMessageId(messageId: UUID): Optional<DirectPollEntity>
}

@Repository
interface DirectPollVoteRepository : JpaRepository<DirectPollVoteEntity, UUID> {
    fun findByPollIdIn(pollIds: Collection<UUID>): List<DirectPollVoteEntity>
    fun findByPollIdAndUserId(pollId: UUID, userId: UUID): List<DirectPollVoteEntity>
}

// --- Persönliche, gruppenübergreifende Daten (keine Gruppe, keine Row-Level-Security) ---

@Repository
interface FriendshipRepository : JpaRepository<FriendshipEntity, UUID> {
    fun findByPairKey(pairKey: String): Optional<FriendshipEntity>

    @Query(
        """
        select f from FriendshipEntity f join fetch f.requester join fetch f.addressee
        where f.requester.id = :userId or f.addressee.id = :userId
        """
    )
    fun findInvolving(@Param("userId") userId: UUID): List<FriendshipEntity>
}

@Repository
interface DirectConversationRepository : JpaRepository<DirectConversationEntity, UUID> {
    fun findByPairKey(pairKey: String): Optional<DirectConversationEntity>
}

@Repository
interface DirectParticipantRepository : JpaRepository<DirectParticipantEntity, UUID> {
    @EntityGraph(attributePaths = ["conversation"])
    fun findByUserId(userId: UUID): List<DirectParticipantEntity>

    @EntityGraph(attributePaths = ["user"])
    fun findByConversationId(conversationId: UUID): List<DirectParticipantEntity>

    fun findByConversationIdAndUserId(conversationId: UUID, userId: UUID): Optional<DirectParticipantEntity>
}

@Repository
interface DirectMessageRepository : JpaRepository<DirectMessageEntity, UUID> {
    @EntityGraph(attributePaths = ["sender"])
    fun findByConversationIdOrderByCreatedAtAsc(conversationId: UUID): List<DirectMessageEntity>

    @EntityGraph(attributePaths = ["sender"])
    fun findFirstByConversationIdOrderByCreatedAtDesc(conversationId: UUID): Optional<DirectMessageEntity>

    /** Ungelesene Nachrichten der anderen Person seit `after`. */
    @Query(
        """
        select count(m) from DirectMessageEntity m left join m.sender s
        where m.conversation.id = :conversationId
          and m.createdAt > :after
          and (s is null or s.id <> :userId)
        """
    )
    fun countUnread(
        @Param("conversationId") conversationId: UUID,
        @Param("userId") userId: UUID,
        @Param("after") after: Instant
    ): Long

    /** Zeitpunkt der neuesten Nachricht anderer (Mitglieder oder Gäste) nach `after`; `null`, wenn keine. */
    @Query(
        """
        select max(m.createdAt) from DirectMessageEntity m left join m.sender s
        where m.conversation.id = :conversationId
          and m.createdAt > :after
          and (s is null or s.id <> :userId)
        """
    )
    fun latestForeignAfter(
        @Param("conversationId") conversationId: UUID,
        @Param("userId") userId: UUID,
        @Param("after") after: Instant
    ): Instant?

    /** Wer im Zeitraum (`after`, `until`] geschrieben hat, ohne `userId`; Empfänger der Haken-Signale. */
    @Query(
        """
        select distinct s.id from DirectMessageEntity m join m.sender s
        where m.conversation.id = :conversationId
          and m.createdAt > :after
          and m.createdAt <= :until
          and s.id <> :userId
        """
    )
    fun senderIdsBetween(
        @Param("conversationId") conversationId: UUID,
        @Param("userId") userId: UUID,
        @Param("after") after: Instant,
        @Param("until") until: Instant
    ): List<UUID>

    /** Bereits gespeicherte Nachricht zu einer App-Id (erneutes Senden nach Verbindungsabbruch). */
    fun findBySenderIdAndClientId(senderId: UUID, clientId: String): Optional<DirectMessageEntity>
}

@Repository
interface DirectReactionRepository : JpaRepository<DirectReactionEntity, UUID> {
    fun findByMessageIdIn(messageIds: Collection<UUID>): List<DirectReactionEntity>
    fun findByMessageIdAndUserIdAndEmoji(messageId: UUID, userId: UUID, emoji: String): Optional<DirectReactionEntity>
}

/**
 * Statistikeinträge der aktuellen Gruppe (Hibernate-Mandant und
 * Row-Level-Security). Die Abfragen liefern Summen je Funktion, Event oder
 * Person; Rohzeilen verlassen den Fachservice nicht.
 */
@Repository
interface StatisticRecordRepository : JpaRepository<StatisticRecordEntity, UUID> {

    /** Einträge eines Events, das endgültig gelöscht wird. */
    @Modifying
    @Query("delete from StatisticRecordEntity r where r.eventId = :eventId")
    fun deleteByEventId(@Param("eventId") eventId: UUID): Int

    /** Zeilen: feature, kind, variant, Anzahl Einträge, Summe quantity. */
    @Query(
        "select r.feature, r.kind, r.variant, count(r), sum(r.quantity) from StatisticRecordEntity r " +
            "where r.occurredAt >= :from group by r.feature, r.kind, r.variant"
    )
    fun countByFeatureSince(@Param("from") from: Instant): List<Array<Any?>>

    /** Wie [countByFeatureSince], nur Einträge einer Person. */
    @Query(
        "select r.feature, r.kind, r.variant, count(r), sum(r.quantity) from StatisticRecordEntity r " +
            "where r.actorUserId = :actor and r.occurredAt >= :from group by r.feature, r.kind, r.variant"
    )
    fun countByFeatureForActorSince(@Param("actor") actor: UUID, @Param("from") from: Instant): List<Array<Any?>>

    /** Zeilen: eventId, feature, variant, Anzahl Einträge, Summe quantity. */
    @Query(
        "select r.eventId, r.feature, r.variant, count(r), sum(r.quantity) from StatisticRecordEntity r " +
            "where r.eventId in :eventIds group by r.eventId, r.feature, r.variant"
    )
    fun countByEvent(@Param("eventIds") eventIds: Collection<UUID>): List<Array<Any?>>

    /** Zeilen: eventId, feature, Summe quantity – nur Einträge einer Person. */
    @Query(
        "select r.eventId, r.feature, sum(r.quantity) from StatisticRecordEntity r " +
            "where r.eventId in :eventIds and r.actorUserId = :actor group by r.eventId, r.feature"
    )
    fun countByEventForActor(@Param("eventIds") eventIds: Collection<UUID>, @Param("actor") actor: UUID): List<Array<Any?>>

    /** Zeilen: eventId, Zahl verschiedener Personen mit Einträgen dieser Funktion. */
    @Query(
        "select r.eventId, count(distinct r.actorUserId) from StatisticRecordEntity r " +
            "where r.eventId in :eventIds and r.feature = :feature group by r.eventId"
    )
    fun countActorsByEvent(@Param("eventIds") eventIds: Collection<UUID>, @Param("feature") feature: String): List<Array<Any?>>

    /** Zeilen: actorUserId, Summe quantity einer Funktion seit [from]. */
    @Query(
        "select r.actorUserId, sum(r.quantity) from StatisticRecordEntity r " +
            "where r.feature = :feature and r.occurredAt >= :from and r.actorUserId is not null group by r.actorUserId"
    )
    fun sumByActor(@Param("feature") feature: String, @Param("from") from: Instant): List<Array<Any?>>

    /** Zeilen: actorUserId, Summe quantity einer Funktion in einem Event. */
    @Query(
        "select r.actorUserId, sum(r.quantity) from StatisticRecordEntity r " +
            "where r.feature = :feature and r.eventId = :eventId and r.actorUserId is not null group by r.actorUserId"
    )
    fun sumByActorInEvent(@Param("feature") feature: String, @Param("eventId") eventId: UUID): List<Array<Any?>>

    /** Zeilen: eventId, actorUserId, variant, occurredAt der Antworten (je Person die letzte zählt). */
    @Query(
        "select r.eventId, r.actorUserId, r.variant, r.occurredAt from StatisticRecordEntity r " +
            "where r.feature = :feature and r.eventId in :eventIds and r.actorUserId is not null"
    )
    fun answersForEvents(
        @Param("feature") feature: String,
        @Param("eventIds") eventIds: Collection<UUID>
    ): List<Array<Any?>>

    /** Quellen (z. B. Buchungen) mit Eintrag dieser Funktion seit [from]. */
    @Query("select r.sourceId from StatisticRecordEntity r where r.feature = :feature and r.occurredAt >= :from and r.sourceId is not null")
    fun sourceIdsSince(@Param("feature") feature: String, @Param("from") from: Instant): List<UUID>

    /** Zeilen: actorUserId, variant, eventId, Summe quantity einer Funktion seit [from]. */
    @Query(
        "select r.actorUserId, r.variant, r.eventId, sum(r.quantity) from StatisticRecordEntity r " +
            "where r.feature = :feature and r.occurredAt >= :from group by r.actorUserId, r.variant, r.eventId"
    )
    fun breakdownSince(@Param("feature") feature: String, @Param("from") from: Instant): List<Array<Any?>>

    fun existsByFeatureAndSourceId(feature: String, sourceId: UUID): Boolean

    fun findFirstByFeatureAndSourceId(feature: String, sourceId: UUID): StatisticRecordEntity?

    /** Einträge einer Funktion seit [from] (Fremdgetränke für die Getränkestatistik). */
    fun findByFeatureAndOccurredAtGreaterThanEqual(feature: String, from: Instant): List<StatisticRecordEntity>

    /** Zeilen: eventId, variant, occurredAt der eigenen Antworten auf Einladungen seit [from]. */
    @Query(
        "select r.eventId, r.variant, r.occurredAt from StatisticRecordEntity r " +
            "where r.feature = 'rsvp' and r.actorUserId = :actor and r.occurredAt >= :from and r.eventId is not null"
    )
    fun answersOfActorSince(@Param("actor") actor: UUID, @Param("from") from: Instant): List<Array<Any?>>

    /** Zahl der Events mit mindestens einem Eintrag dieser Funktion einer Person seit [from]. */
    @Query(
        "select count(distinct r.eventId) from StatisticRecordEntity r " +
            "where r.actorUserId = :actor and r.feature = :feature and r.occurredAt >= :from and r.eventId is not null"
    )
    fun countEventsOfActorSince(@Param("actor") actor: UUID, @Param("feature") feature: String, @Param("from") from: Instant): Long

    /** Gruppen mit Einträgen einer Person; nur im System-Kontext sinnvoll (Löschen der eigenen Daten). */
    @Query("select distinct r.stammtischId from StatisticRecordEntity r where r.actorUserId = :actor")
    fun findStammtischIdsByActor(@Param("actor") actor: UUID): List<UUID>

    fun countByStammtischId(stammtischId: UUID): Long

    fun findAllByOrderByOccurredAtAsc(): List<StatisticRecordEntity>

    @Modifying
    @Query("delete from StatisticRecordEntity r where r.feature = :feature and r.sourceId = :sourceId")
    fun deleteByFeatureAndSource(@Param("feature") feature: String, @Param("sourceId") sourceId: UUID): Int

    @Modifying
    @Query("delete from StatisticRecordEntity r where r.stammtischId = :stammtischId and r.actorUserId = :actor")
    fun deleteByActor(@Param("stammtischId") stammtischId: UUID, @Param("actor") actor: UUID): Int

    @Modifying
    @Query("delete from StatisticRecordEntity r where r.stammtischId = :stammtischId")
    fun deleteAllOfStammtisch(@Param("stammtischId") stammtischId: UUID): Int
}

/** Blockierungen (#153), persönlich und gruppenübergreifend. */
@Repository
interface UserBlockRepository : JpaRepository<UserBlockEntity, UUID> {
    @Query("select b from UserBlockEntity b join fetch b.blocked where b.blocker.id = :blockerId order by b.createdAt desc")
    fun findByBlockerId(@Param("blockerId") blockerId: UUID): List<UserBlockEntity>

    fun findByBlockerIdAndBlockedId(blockerId: UUID, blockedId: UUID): Optional<UserBlockEntity>

    @Query("select b.blocked.id from UserBlockEntity b where b.blocker.id = :userId")
    fun findBlockedIds(@Param("userId") userId: UUID): List<UUID>

    @Query("select b.blocker.id from UserBlockEntity b where b.blocked.id = :userId")
    fun findBlockerIds(@Param("userId") userId: UUID): List<UUID>

    @Query(
        """
        select count(b) > 0 from UserBlockEntity b
        where (b.blocker.id = :a and b.blocked.id = :b) or (b.blocker.id = :b and b.blocked.id = :a)
        """
    )
    fun existsEitherWay(@Param("a") a: UUID, @Param("b") b: UUID): Boolean
}

/** Meldungen zu Inhalten der aktuellen Gruppe. */
@Repository
interface ContentReportRepository : JpaRepository<ContentReportEntity, UUID> {
    fun findByStatusOrderByCreatedAtDesc(status: ReportStatus): List<ContentReportEntity>
    fun findAllByOrderByCreatedAtDesc(): List<ContentReportEntity>
    fun existsByReporterIdAndTargetTypeAndTargetIdAndStatus(
        reporterId: UUID,
        targetType: ReportTargetType,
        targetId: UUID,
        status: ReportStatus
    ): Boolean
    fun findByTargetTypeAndTargetIdAndStatus(targetType: ReportTargetType, targetId: UUID, status: ReportStatus): List<ContentReportEntity>
    fun countByStatus(status: ReportStatus): Long
}

/** Meldungen zu Direktnachrichten; nur für die Anwendungs-Administration. */
@Repository
interface DirectReportRepository : JpaRepository<DirectReportEntity, UUID> {
    fun findByStatusOrderByCreatedAtDesc(status: ReportStatus): List<DirectReportEntity>
    fun findAllByOrderByCreatedAtDesc(): List<DirectReportEntity>
    fun existsByReporterIdAndTargetIdAndStatus(reporterId: UUID, targetId: UUID, status: ReportStatus): Boolean
    fun findByTargetIdAndStatus(targetId: UUID, status: ReportStatus): List<DirectReportEntity>
}

/** Summe der Ledger-Buchungen einer Art (Projektion für den Kassenstand). */
interface LedgerTypeTotal {
    val entryType: LedgerEntryType
    val accountingMode: AccountingMode
    val reversedType: LedgerEntryType?
    val reversedMode: AccountingMode?
    val total: java.math.BigDecimal
}

interface CashBookEntryRepository : org.springframework.data.repository.Repository<CashBookEntryEntity, UUID> {
    fun save(entry: CashBookEntryEntity): CashBookEntryEntity
    fun findById(id: UUID): Optional<CashBookEntryEntity>
    fun findByIdempotencyKey(idempotencyKey: String): Optional<CashBookEntryEntity>
    fun existsByReversesEntryId(reversesEntryId: UUID): Boolean

    /** Kassenbuch der Gruppe, neueste Buchung zuerst. */
    @EntityGraph(attributePaths = ["actor", "reversesEntry"])
    fun findAllByOrderByCreatedAtDesc(): List<CashBookEntryEntity>
}
