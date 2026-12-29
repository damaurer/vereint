/**
 * Datenverträge der fachlichen API (`/api/v1`), soweit die Mitglieder-PWA sie
 * konsumiert (TICKET-024). Die Formen entsprechen den Kotlin-DTOs des
 * Spring-Fachservice; Kennungen sind Zeichenketten (UUID), Zeitstempel
 * ISO-8601, Geldbeträge dezimale Zeichenketten.
 */

import type { BoardRole, UserRole } from '../auth/auth.types';

export type { BoardRole, UserRole } from '../auth/auth.types';

/** Zulässige Eventstatuswerte gemäß Datenvertrag (`EventStatus`). */
export type EventStatus =
  | 'draft'
  | 'published'
  | 'active'
  | 'cancelled'
  | 'completed'
  | 'archived';

/** Eigenes Benutzerprofil (`GET /api/v1/users/me`). */
export interface MemberProfile {
  id: string;
  keycloakSubject: string;
  displayName: string;
  email: string | null;
  disabled: boolean;
  drinkRecorder: boolean;
  boardRole: BoardRole | null;
  roles: UserRole[];
  permissions: string[];
  createdAt: string;
  updatedAt: string;
}

/** Aktualisierung des eigenen Profils (`PUT /api/v1/users/me`). */
export interface UpdateProfilePayload {
  displayName?: string;
  email?: string;
}

/** Kompakte Eventzeile (`GET /api/v1/events`). */
export interface EventSummary {
  id: string;
  title: string;
  status: EventStatus;
  startsAt: string;
  endsAt: string | null;
  ownerId: string;
  ownerDisplayName: string;
  location?: string | null;
  /** Eigene Antwort, falls man eingeladen ist. */
  myRsvp?: RsvpStatus | null;
  /** Serie, falls das Event ein Termin einer Wiederholung ist. */
  seriesId?: string | null;
}

/**
 * Event in „Kasse & Finanzen“ (`GET /api/v1/ledger/events`): nur aktive und
 * abgeschlossene Events. Eine Abrechnung gibt es nur bei `hasSettlement`.
 */
export interface TreasuryEvent {
  id: string;
  title: string;
  status: EventStatus;
  startsAt: string;
  endsAt: string | null;
  entryCount: number;
  hasSettlement: boolean;
}

/** Richtung einer Kassenbuchung des Vorstands. */
export type CashBookDirection = 'deposit' | 'withdrawal';

/** Zeile des Kassenbuchs (`GET /api/v1/ledger/cash`). */
export interface CashBookEntry {
  id: string;
  direction: CashBookDirection;
  amount: string;
  currency: string;
  reason: string;
  actorDisplayName: string;
  createdAt: string;
  /** Gesetzt, wenn diese Buchung eine andere storniert. */
  reversesEntryId: string | null;
  /** Wahr, wenn diese Buchung bereits storniert wurde. */
  reversed: boolean;
}

/**
 * Kassenstand der Gruppe: `cashBalance` ist das Bargeld in der Kasse,
 * `memberCredit` das offene Guthaben der Mitglieder, `profit` der Rest.
 */
export interface CashBook {
  currency: string;
  cashBalance: string;
  memberCredit: string;
  profit: string;
  memberDeposits: string;
  salesWithoutCredit: string;
  manualDeposits: string;
  manualWithdrawals: string;
  entries: CashBookEntry[];
}

/** Zu- oder Abbuchung (`POST /api/v1/ledger/cash/entries`). */
export interface CashBookPayload {
  direction: CashBookDirection;
  amount: string;
  reason: string;
}

/** Antwort eines Eingeladenen; `invited` heißt: noch keine Antwort. */
export type RsvpStatus = 'invited' | 'accepted' | 'maybe' | 'declined';

export interface RsvpCounts {
  invited: number;
  accepted: number;
  maybe: number;
  declined: number;
}

/** Eventdetails (`GET /api/v1/events/{id}`). */
export interface EventDetail {
  id: string;
  title: string;
  description: string | null;
  location: string | null;
  startsAt: string;
  endsAt: string | null;
  status: EventStatus;
  ownerId: string;
  ownerDisplayName: string;
  participantCount: number;
  createdAt: string;
  updatedAt: string;
  /** Ab wann Eingeladene benachrichtigt werden; `null` = bei Veröffentlichung. */
  invitationNotifyAt?: string | null;
  /** Erinnerung so viele Stunden vor Beginn; `null` = keine. */
  reminderHoursBefore?: number | null;
  myRsvp?: RsvpStatus | null;
  rsvpCounts?: RsvpCounts;
  canManage?: boolean;
  /** Darf jetzt endgültig gelöscht werden (Admin, noch nicht begonnen, keine Buchungen). */
  canDelete?: boolean;
  /** „Statistik für dieses Event“; fehlt bei älteren Antworten (dann an). */
  statisticsEnabled?: boolean;
  /** Serie, falls das Event ein Termin einer Wiederholung ist. */
  series?: EventSeries | null;
}

/** Rhythmus einer Wiederholung (angelehnt an RFC 5545). */
export type RecurrenceFrequency = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY' | 'NONE';

/** Wochentag im RRULE-Kürzel. */
export type WeekdayCode = 'MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU';

/** Wiederholung beim Anlegen/Bearbeiten (`recurrence`). */
export interface RecurrencePayload {
  frequency: RecurrenceFrequency;
  interval?: number;
  weekdays?: WeekdayCode[];
  /** Position im Monat: 1 … 5, -1 = letzter. */
  positions?: number[];
  /** Tage im Monat: 1 … 31, -1 = letzter Tag. */
  monthDays?: number[];
  months?: number[];
  count?: number | null;
  /** Letzter möglicher Tag (`YYYY-MM-DD`). */
  until?: string | null;
  extraDates?: string[];
  excludedDates?: string[];
  /** Einladung so viele Tage vor jedem Termin; `null` = sofort. */
  inviteLeadDays?: number | null;
}

/** Serie in den Eventdetails. */
export interface EventSeries {
  id: string;
  rrule: string | null;
  frequency: RecurrenceFrequency;
  interval: number;
  weekdays: WeekdayCode[];
  positions: number[];
  monthDays: number[];
  months: number[];
  count: number | null;
  until: string | null;
  extraDates: string[];
  excludedDates: string[];
  inviteLeadDays: number | null;
  startsOn: string;
  timeZone: string;
  occurrenceDate: string | null;
  detached: boolean;
  inviteAllMembers: boolean;
  upcoming: { eventId: string; startsAt: string; status: EventStatus }[];
  /** Eigene Antwort für die ganze Serie; neue Termine übernehmen sie. */
  myStandingRsvp?: 'accepted' | 'maybe' | 'declined' | null;
}

/** Vorschau (`POST /api/v1/events/recurrence-preview`). */
export interface RecurrencePreview {
  dates: string[];
  more: boolean;
  rrule: string | null;
}

/** Neues Event (`POST /api/v1/events`). */
export interface CreateEventPayload {
  title: string;
  description?: string | null;
  location?: string | null;
  startsAt: string;
  endsAt?: string | null;
  status?: 'draft' | 'published';
  invitationNotifyAt?: string | null;
  reminderHoursBefore?: number | null;
  inviteUserIds?: string[];
  inviteAllMembers?: boolean;
  /** „Statistik für dieses Event“; Standard an. */
  statisticsEnabled?: boolean;
  /** Gesetzt = wiederkehrendes Event; `startsAt` ist der erste mögliche Termin. */
  recurrence?: RecurrencePayload;
}

/** Mitglieder einladen (`POST /api/v1/events/{id}/invitations`). */
export interface InviteMembersPayload {
  userIds?: string[];
  allMembers?: boolean;
  /** Bei Serien: `following` lädt auch zu allen folgenden Terminen ein. */
  scope?: 'this' | 'following';
}

/** Eintrag des Mitgliederverzeichnisses (`GET /api/v1/users/directory`, alle Angemeldeten). */
export interface DirectoryMember {
  id: string;
  displayName: string;
  boardRole: string | null;
  roles: string[];
}

/** Zeile der Guthabenübersicht (`GET /api/v1/ledger/balances`, Vorstand/Admin). */
export interface MemberBalanceOverview {
  memberId: string;
  displayName: string;
  currency: string;
  creditBalance: string;
  lastEntryAt: string | null;
}

/** Rundbrief (`POST /api/v1/notifications/broadcast`, Vorstand/Admin). */
export interface BroadcastPayload {
  userIds?: string[];
  allMembers?: boolean;
  title: string;
  body: string;
}

export interface BroadcastResult {
  sent: number;
}

/** Teilnehmer eines Events (`GET /api/v1/events/{id}/participants`). */
export interface EventParticipant {
  userId: string;
  displayName: string;
  role: string;
  joinedAt: string;
  rsvp?: RsvpStatus;
  rsvpAt?: string | null;
}

/**
 * Guthaben und Umsatzkennzahlen einer Person
 * (`GET /api/v1/ledger/members/{memberId}/balance`).
 */
export interface MemberBalance {
  memberId: string;
  currency: string;
  creditBalance: string;
  topupTotal: string;
  payoutTotal: string;
  purchaseTotal: string;
  correctionTotal: string;
  entryCount: number;
}

/** Zulässige Belegpositionstypen. */
export type PurchaseItemType = 'DRINK' | 'FOOD';

/** Unveränderlicher Beleg-Snapshot eines Kaufs. */
export interface PurchaseSnapshot {
  itemType?: PurchaseItemType;
  drinkName: string | null;
  foodName?: string | null;
  imageReference: string | null;
  barcode: string | null;
  unitPrice: string;
  costPrice?: string;
  profit?: string;
  currency: string;
  catalogVersion: number | null;
}

/**
 * Einzelne Ledger-Buchung
 * (`GET /api/v1/ledger/members/{memberId}/entries`).
 */
export interface LedgerEntry {
  id: string;
  entryType: string;
  eventId: string | null;
  memberId: string;
  memberDisplayName: string;
  drinkId: string | null;
  foodId?: string | null;
  amount: string;
  currency: string;
  accountingMode: string;
  source: string | null;
  actorId: string;
  reversesEntryId: string | null;
  idempotencyKey: string;
  createdAt: string;
  snapshot: PurchaseSnapshot | null;
  /** Strich-Kategorie, zu deren Preis das Getränk gebucht wurde. */
  tallyCategoryId?: string | null;
  tallyCategoryName?: string | null;
  /** Runde, auf die der Strich ging; `memberId` ist dann der Geber. */
  roundId?: string | null;
  /** Wer getrunken hat, wenn die Buchung auf eine Runde ging. */
  beneficiaryId?: string | null;
  beneficiaryDisplayName?: string | null;
  /** Notiz der Kasse zu einer Ein- oder Auszahlung (Issue #121). */
  note?: string | null;
}

/** Ein laufendes Event, an dem das gescannte Getränk gekauft werden kann. */
export interface PurchaseOption {
  eventId: string;
  eventTitle: string;
  unitPrice: string;
  currency: string;
}

/** Guthabenkauf ohne Event zum Katalogpreis der Gruppe. */
export interface CreditPurchaseOption {
  unitPrice: string;
  currency: string;
}

/**
 * Vorschau nach einem Scan (`POST /api/v1/ledger/purchases/preview`); bucht nichts.
 * Mit `options` gilt nur der Kauf über das laufende Event. Ohne `options` darf
 * die Person wählen: `creditPurchase` (Guthaben zum Katalogpreis) und, wenn die
 * Statistik an ist, `foreignDrink` (nur Statistik).
 */
export interface PurchasePreview {
  /** `null`, wenn das Getränk aus dem Katalog gewählt statt gescannt wurde. */
  barcode: string | null;
  /** `null`, wenn das Getränk nur in der Getränkedatenbank steht. */
  drinkId: string | null;
  drinkName: string;
  imageReference: string | null;
  options: PurchaseOption[];
  creditBalance: string;
  balanceCurrency: string;
  creditPurchase?: CreditPurchaseOption | null;
  /** Fremdgetränk möglich; zugleich: ein Guthabenkauf ginge in die Statistik ein. */
  foreignDrink?: boolean;
  libraryDrinkId?: string | null;
}

/**
 * Getränk, das ein Mitglied statt zu scannen aus dem Katalog der Gruppe wählen
 * kann (`GET /api/v1/ledger/purchases/catalog`, Issue #122): freigegeben, aktiv,
 * mit Preis. `unitPrice` ist der Katalogpreis; an einem laufenden Event gilt
 * nach der Auswahl dessen Preis.
 */
export interface PurchasableDrink {
  id: string;
  name: string;
  category: string | null;
  imageReference: string | null;
  unitPrice: string;
  currency: string;
  volumeMl?: number | null;
  /** Flaschen auf Lager; `null`/fehlt = unbegrenzt, `0` = ausverkauft. */
  stock?: number | null;
}

/** Welches Getränk: gescannter Strichcode (Text) oder aus dem Katalog gewählt (`drinkId`). */
export type DrinkRef = string | { drinkId: string };

/** Erfasstes Fremdgetränk (`POST /api/v1/statistics/foreign-drinks`): nur Statistik, ohne Buchung. */
export interface ForeignDrink {
  id: string;
  drinkName: string;
  drinkId: string | null;
  libraryDrinkId: string | null;
  occurredAt: string;
  removableUntil: string;
}

/**
 * Verträge der Verwaltungs- und Tablet-Kontexte (TICKET-026): Vorstand/Kasse,
 * Kommunikation, Administration/Audit sowie der Drink-Recorder. Sämtliche
 * Autorisierung verbleibt serverseitig im Fachservice (`deny by default`); die
 * Oberflächen formulieren ausschließlich die Aufrufe.
 */

/** Aggregierte Kassen-/Umsatzsicht eines Events (`GET /api/v1/ledger/events/{id}/summary`). */
export interface EventLedgerSummary {
  eventId: string;
  currency: string;
  revenueTotal: string;
  costTotal?: string;
  profitTotal?: string;
  creditConsumptionTotal: string;
  entryCount: number;
}

/** Guthaben-Aufladung (`POST /api/v1/ledger/topups`, nur Vorstand/Admin). */
export interface TopupPayload {
  memberId: string;
  amount: string;
  currency?: string;
  note?: string;
}

/** Guthaben-Auszahlung (`POST /api/v1/ledger/payouts`, nur Vorstand/Admin). */
export interface PayoutPayload {
  memberId: string;
  amount: string;
  currency?: string;
  note?: string;
}

/** Korrektur als Gegenbuchung (`POST /api/v1/ledger/corrections`, nur Vorstand/Admin). */
export interface CorrectionPayload {
  originalEntryId: string;
  reason?: string;
}

/** Gespeicherte Benachrichtigung (`GET`/`POST /api/v1/notifications`). */
export interface NotificationMessage {
  id: string;
  title: string;
  body: string;
  type: string;
  read: boolean;
  createdAt: string;
  /** Ziel in der App, z. B. `/events/{id}`. */
  link?: string | null;
}

/** Versenden einer Benachrichtigung (`POST /api/v1/notifications`, nur Vorstand/Admin). */
export interface SendNotificationPayload {
  userId: string;
  title: string;
  body: string;
  type?: string;
}

/** Ein Eintrag des Audit-Protokolls (`GET /api/v1/audit-logs`, nur Vorstand/Admin). */
export interface AuditLogEntry {
  id: string;
  action: string;
  targetEntity: string;
  targetId: string | null;
  actorId: string | null;
  actorDisplayName: string | null;
  details: string | null;
  createdAt: string;
  /** Betroffene Person (Mitglied, Empfänger), vom Server aufgelöst. */
  targetName?: string | null;
  /** Betreff, z. B. Titel einer Mitteilung. */
  targetTitle?: string | null;
}

/** Kompaktes aktives Event für die Tablet-Auswahl (`GET /api/v1/tablet/events`). */
export interface TabletEvent {
  id: string;
  title: string;
  location: string | null;
  startsAt: string;
  status: EventStatus;
}

/** Für den Tablet-Kontext freigegebenes Eventmitglied. */
export interface TabletMember {
  memberId: string;
  displayName: string;
}

/** Manueller Strichlisten-Kauf (`POST /api/v1/tablet/events/{id}/purchases`). */
export interface TabletPurchasePayload {
  memberId: string;
  eventDrinkId?: string | null;
  eventFoodId?: string | null;
}

/** Buchbares Eventgetränk einer Spalte der Strichliste. */
export interface TabletBoardDrink {
  eventDrinkId: string;
  drinkName: string;
  /** Flaschen auf Lager; `null`/fehlt = unbegrenzt, `0` = ausverkauft. */
  stock?: number | null;
}

/** Spalte der Strichliste: Strich-Kategorie mit Preis je Strich. */
export interface TabletBoardColumn {
  categoryId: string;
  name: string;
  price: string;
  currency: string;
  drinks: TabletBoardDrink[];
}

/** Zeile der Strichliste: Striche des Abends je Kategorie-ID. */
export interface TabletBoardMember {
  memberId: string;
  displayName: string;
  counts: Record<string, number>;
  otherCount: number;
  /** Laufende Runde, auf die der nächste Strich geht; fehlt = eigene Rechnung. */
  fundedBy?: RoundFunding | null;
}

/** Strichliste eines Events (`GET /api/v1/tablet/events/{id}/board`). */
export interface TabletBoard {
  columns: TabletBoardColumn[];
  members: TabletBoardMember[];
  tallyCount: number;
  revenue: string;
  currency: string;
  /** Laufende Runden, nur zur Anzeige. */
  rounds?: Round[];
}

/** Art einer Runde: ein Getränk je Person oder alles bis zur Höchstsumme. */
export type RoundKind = 'round' | 'evening';

/** Stand einer Runde. */
export type RoundStatus = 'running' | 'usedUp' | 'expired' | 'ended';

/** Wer gerade für eine Person an der Theke zahlt. */
export interface RoundFunding {
  roundId: string;
  sponsorName: string;
  kind: RoundKind;
}

export interface RoundInvitee {
  memberId: string;
  displayName: string;
  redeemedCount: number;
  redeemed: boolean;
}

/** Runde im Event (`GET /api/v1/events/{id}/rounds`). */
export interface Round {
  id: string;
  eventId: string;
  sponsorId: string;
  sponsorName: string;
  kind: RoundKind;
  /** fehlt = alle Getränke */
  eventDrinkId: string | null;
  drinkName: string | null;
  maxAmount: string;
  usedAmount: string;
  currency: string;
  /** fehlt = bis Event-Ende */
  validUntil: string | null;
  endedAt: string | null;
  status: RoundStatus;
  createdAt: string;
  invitees: RoundInvitee[];
}

/** Gültigkeit beim Ausgeben. */
export type RoundValidity = '30m' | '1h' | 'eventEnd';

/** Runde ausgeben (`POST /api/v1/events/{id}/rounds`). */
export interface CreateRoundPayload {
  kind: RoundKind;
  eventDrinkId?: string | null;
  validity: RoundValidity;
  memberIds: string[];
  /** nur bei `evening` */
  maxAmount?: number | null;
}

/** Formular „Runde ausgeben“ (`GET /api/v1/events/{id}/rounds/options`). */
export interface RoundOptions {
  eventId: string;
  eventTitle: string;
  creditBalance: string;
  currency: string;
  drinks: { eventDrinkId: string; drinkName: string; price: string; currency: string }[];
  members: { memberId: string; displayName: string; accepted: boolean; present: boolean }[];
}

/** Globaler Speisenkatalog (`GET /api/v1/food`). */
export interface FoodSummary {
  id: string;
  name: string;
  category: string | null;
  defaultPrice: string;
  costPrice: string;
  currency: string;
  active: boolean;
}

/** Speisedetails (`GET /api/v1/food/{id}`). */
export interface FoodDetail {
  id: string;
  name: string;
  description: string | null;
  category: string | null;
  defaultPrice: string;
  costPrice: string;
  currency: string;
  active: boolean;
  createdById: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateFoodPayload {
  name: string;
  description?: string;
  category?: string;
  defaultPrice: string | number;
  costPrice?: string | number;
  currency?: string;
}

export interface UpdateFoodPayload {
  name?: string;
  description?: string;
  category?: string;
  defaultPrice?: string | number;
  costPrice?: string | number;
  currency?: string;
  active?: boolean;
}

/** Eventspeise (`GET /api/v1/events/{id}/food`). */
export interface EventFood {
  id: string;
  eventId: string;
  foodId: string;
  foodName: string;
  price: string | null;
  effectivePrice: string;
  costPrice: string | null;
  effectiveCostPrice: string;
  currency: string;
  selfServiceEnabled: boolean;
  tabletEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AddEventFoodPayload {
  foodId: string;
  price?: string | number | null;
  costPrice?: string | number | null;
  currency?: string;
  selfServiceEnabled?: boolean;
  tabletEnabled?: boolean;
}

export interface UpdateEventFoodPayload {
  price?: string | number | null;
  costPrice?: string | number | null;
  currency?: string;
  selfServiceEnabled?: boolean;
  tabletEnabled?: boolean;
}

/** Kombiniertes Angebot an Getränken und Speisen für das Tablet. */
export interface TabletItems {
  drinks: any[];
  food: EventFood[];
}

/** Administrative Benutzeraktualisierung (`PUT /api/v1/users/{id}`). */
export interface AdminUpdateUserPayload {
  displayName?: string;
  email?: string;
  disabled?: boolean;
  drinkRecorder?: boolean;
  boardRole?: BoardRole | '' | null;
  roles?: string[];
  permissions?: string[];
}

/** Setzt die Rollen eines Benutzers (`PUT /api/v1/users/{id}/roles`). */
export interface AssignRolesPayload {
  roles: string[];
}

/** Setzt die Permissions eines Benutzers (`PUT /api/v1/users/{id}/permissions`). */
export interface AssignPermissionsPayload {
  permissions: string[];
}

/** Aktiviert/deaktiviert einen Benutzer (`PUT /api/v1/users/{id}/status`). */
export interface UpdateUserStatusPayload {
  disabled: boolean;
}

/** Warum das Entfernen verwehrt ist (`null` = erlaubt). */
export type MemberRemovalBlock = 'self' | 'managerProtected' | 'lastManager';

/** Vorschau vor dem Entfernen (`GET /api/v1/stammtisch/members/{id}/removal`). */
export interface MemberRemovalPreview {
  userId: string;
  displayName: string;
  currency: string;
  /** Guthaben in dieser Gruppe als Dezimalzahl, negativ = Schulden. */
  creditBalance: string | number;
  upcomingInvitations: number;
  blockedReason: MemberRemovalBlock | null;
}

/** Query-Parameter der administrativen Benutzerliste (`GET /api/v1/users`). */
export interface UserListQuery {
  search?: string;
  role?: string;
  disabled?: boolean;
  page?: number;
  size?: number;
}

/** Wer einen Moment sieht: die ganze Gruppe oder nur die Teilnehmer des verknüpften Events. */
export type MomentVisibility = 'group' | 'event';

/** Gemeinschaftsmomente & Rituale DTOs (`/api/v1/moments`). */
export interface StartMomentRequest {
  /** Optional; leer übernimmt der Moment den Namen des Themas. */
  title?: string;
  topicType: string;
  message?: string;
  consent: boolean;
  latitude?: number;
  longitude?: number;
  durationMinutes?: number;
  /** Optionales Event, an das der Moment geknüpft wird. */
  eventId?: string;
  visibility?: MomentVisibility;
}

export interface SubmitMomentResponseRequest {
  /** Code einer Reaktion; optional, wenn Text oder Bilder/Videos mitkommen. */
  reaction?: string;
  statusText?: string;
  consent: boolean;
  latitude?: number;
  longitude?: number;
  /** Zuvor hochgeladene Bilder/Videos (`uploadMomentMedia`). */
  mediaIds?: string[];
}

export interface MomentSessionDto {
  id: string;
  eventId: string | null;
  eventTitle: string | null;
  visibility: MomentVisibility;
  creatorId: string;
  creatorName: string;
  conversationId: string | null;
  title: string;
  topicType: string;
  message: string | null;
  latitude: number | null;
  longitude: number | null;
  active: boolean;
  topicName: string;
  topicEmoji: string | null;
  responsesCount: number;
  expiresAt: string;
  createdAt: string;
  summary: string | null;
}

export interface MomentResponseDto {
  id: string;
  momentId: string;
  userId: string;
  userName: string;
  reaction: string | null;
  reactionName: string | null;
  reactionEmoji: string | null;
  statusText: string | null;
  latitude: number | null;
  longitude: number | null;
  createdAt: string;
  media: MomentMediaDto[];
}

export interface MomentMediaDto {
  id: string;
  kind: 'image' | 'video';
  contentType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  /** Berechtigungsgeprüfter Content-Endpunkt (Videos mit HTTP-Range). */
  url: string;
  canDelete: boolean;
}

/** Vom Vorstand gepflegter Moment-Typ (`/api/v1/moment-config`). */
export interface MomentTypeDto {
  id: string;
  code: string;
  name: string;
  emoji: string;
  description: string | null;
  active: boolean;
  allReactions: boolean;
  reactionIds: string[];
  /** Codes der Reaktionen, die in Moments dieses Typs gerade wählbar sind. */
  allowedReactionCodes: string[];
}

export interface MomentReactionDto {
  id: string;
  code: string;
  name: string;
  emoji: string;
  active: boolean;
}

export interface MomentMediaLimitsDto {
  maxImageBytes: number;
  maxVideoBytes: number;
  maxVideoSeconds: number;
  maxMediaPerResponse: number;
  imageTypes: string[];
  videoTypes: string[];
}

export interface MomentConfigDto {
  types: MomentTypeDto[];
  reactions: MomentReactionDto[];
  mediaLimits: MomentMediaLimitsDto;
}

export interface SaveMomentTypeRequest {
  name: string;
  emoji: string;
  description?: string;
  active: boolean;
  allReactions: boolean;
  reactionIds: string[];
}

export interface SaveMomentReactionRequest {
  name: string;
  emoji: string;
  active: boolean;
}

export interface GeoJsonGeometryDto {
  type: string;
  coordinates: [number, number];
}

export interface GeoJsonFeatureDto {
  type: string;
  geometry: GeoJsonGeometryDto;
  properties: Record<string, unknown>;
}

export interface MomentMapGeoJsonDto {
  type: string;
  features: GeoJsonFeatureDto[];
}

/** Ein Moment auf der Weltkarte aller Moments (`GET /api/v1/moments/map`). */
export interface MomentWorldMapPinDto {
  momentId: string;
  title: string;
  topicType: string;
  topicName: string;
  topicEmoji: string | null;
  active: boolean;
  eventId: string | null;
  eventTitle: string | null;
  creatorName: string;
  latitude: number;
  longitude: number;
  /** `initiator` (Standort des Starters) oder `response` (erster geteilter Beitrag). */
  locationSource: 'initiator' | 'response';
  responsesCount: number;
  locationsCount: number;
  createdAt: string;
  completedAt: string | null;
}

export interface MomentDetailDto {
  session: MomentSessionDto;
  responses: MomentResponseDto[];
  mapGeoJson: MomentMapGeoJsonDto;
}

export interface MomentSummaryDto {
  momentId: string;
  eventId: string | null;
  eventTitle: string | null;
  title: string;
  topicType: string;
  topicName: string;
  topicEmoji: string | null;
  totalResponses: number;
  uniqueParticipants: number;
  summary: string;
  completedAt: string;
}

// --- Chat (`/api/v1/conversations`) ---

export type ConversationType = 'club' | 'direct' | 'event' | 'moment';

export interface ChatReaction {
  emoji: string;
  count: number;
  reactedByMe: boolean;
}

/** Nachricht einer Konversation. `senderType` ist `member` oder `guest`. */
export interface ChatMessageDto {
  id: string;
  conversationId: string;
  senderType: 'member' | 'guest';
  senderId: string | null;
  senderName: string;
  message: string;
  imageUrl: string | null;
  createdAt: string;
  reactions?: ChatReaction[];
  /** Id, die die App beim Senden vergeben hat (nur eigene Nachrichten). */
  clientId?: string | null;
  /** Haken (nur eigene Nachrichten). */
  receipt?: MessageReceipt | null;
  /** Fotos und Videos der Nachricht. */
  media?: ChatMedia[];
  /** Hinweiszeile statt Nachricht: Zu- oder Absage. */
  kind?: ChatNoteKind | null;
  /** Bei Zu-/Absagen im Chat einer Serie: Beginn des Termins. */
  rsvpEventStartsAt?: string | null;
  /** Antwort der Absenderin auf den Termin, für den sie schrieb (bis er vorbei ist). */
  senderRsvp?: 'accepted' | 'declined' | null;
  /** Umfrage, wenn die Nachricht eine ist; `message` ist dann die Frage. */
  poll?: ChatPoll | null;
}

/** Umfrage einer Chatnachricht mit aktuellem Stand. */
export interface ChatPoll {
  options: ChatPollOption[];
  multipleChoice: boolean;
  /** Niemand sieht Namen, nur Zahlen. */
  anonymous: boolean;
  closesAt: string | null;
  closed: boolean;
  /** Wie viele Personen abgestimmt haben. */
  voters: number;
  /** Ob man selbst die Umfrage beenden darf. */
  canClose: boolean;
}

export interface ChatPollOption {
  index: number;
  label: string;
  votes: number;
  votedByMe: boolean;
  /** Wer diese Antwort gewählt hat; bei anonymen Umfragen leer. */
  voterNames?: string[];
}

/** Neue Umfrage; die Frage ist der Text der Nachricht. */
export interface NewChatPoll {
  options: string[];
  multipleChoice: boolean;
  anonymous: boolean;
  closesAt?: string | null;
}

/** Nachrichten-Info: Stand einer eigenen Nachricht je Person. */
export interface MessageInfo {
  messageId: string;
  recipients: MessageInfoRecipient[];
}

/** `read` = gelesen, `delivered` = zugestellt, `sent` = noch nicht zugestellt. */
export interface MessageInfoRecipient {
  userId: string;
  displayName: string;
  status: 'read' | 'delivered' | 'sent';
}

/** Zu- oder Absage als Hinweiszeile im Event-Chat. */
export type ChatNoteKind = 'rsvp_accepted' | 'rsvp_declined' | 'rsvp_series_accepted' | 'rsvp_series_declined';

/** Foto oder Video einer Chatnachricht; `url` ist der berechtigungsgeprüfte Abruf. */
export interface ChatMedia {
  id: string;
  kind: 'image' | 'video';
  contentType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  url: string;
}

/**
 * Stand einer eigenen Nachricht: `sent` ein Haken, `delivered` zwei Haken,
 * `read` zwei farbige Haken. In Gruppen erst, wenn alle Empfänger so weit sind.
 */
export interface MessageReceipt {
  status: 'sent' | 'delivered' | 'read';
  recipients: number;
  delivered: number;
  read: number;
}

export interface PinnedNote {
  text: string;
  authorName: string;
  pinnedAt: string;
}

/** Eintrag der Chat-Übersicht (`GET /api/v1/conversations`). */
export interface ConversationSummary {
  id: string;
  type: ConversationType;
  title: string;
  eventId: string | null;
  partnerId: string | null;
  partnerName: string | null;
  lastMessage: {
    senderName: string;
    message: string;
    createdAt: string;
    /** Foto/Video in der Nachricht (Vorschau „📷 Foto“). */
    mediaKind?: 'image' | 'video' | null;
    kind?: ChatNoteKind | null;
    /** Die Nachricht ist eine Umfrage (Vorschau „📊 Frage“). */
    poll?: boolean;
  } | null;
  unreadCount: number;
  pinned: PinnedNote | null;
  canWrite: boolean;
  /** Gruppe von Gruppen- und Event-Chats in der gemeinsamen Chat-Liste; Direktnachrichten haben keine. */
  stammtischId?: string | null;
  stammtischName?: string | null;
  /** Nur Moment-Chats: der Moment und wann sein Chat schließt. */
  momentId?: string | null;
  expiresAt?: string | null;
}

// --- Freunde (`/api/v1/friends`, gruppenübergreifend) ---

export type FriendStatus = 'friend' | 'incoming' | 'outgoing' | 'none';

/** Gemeinsame Gruppe; nur Gruppen, in denen man selbst Mitglied ist. */
export interface SharedGroup {
  id: string;
  name: string;
}

/** Person in Freundesliste oder Kontakten. */
export interface FriendContact {
  userId: string;
  displayName: string;
  friendStatus: FriendStatus;
  since: string | null;
  sharedGroups: SharedGroup[];
  /** Darf man der Person schreiben (Freunde oder gemeinsame Gruppe)? */
  canMessage: boolean;
}

export interface FriendsOverview {
  friends: FriendContact[];
  incoming: FriendContact[];
  outgoing: FriendContact[];
}

// --- Persönlicher Kalender (`GET /api/v1/calendar`, alle eigenen Gruppen) ---

export interface CalendarEntry {
  kind: 'event' | 'moment';
  id: string;
  eventId: string;
  title: string;
  startsAt: string;
  endsAt: string | null;
  /** Ort des Events; bei Moments der Titel des Events. */
  location: string | null;
  status: string;
  myRsvp: string | null;
  emoji: string | null;
  topicName: string | null;
  active: boolean;
  stammtischId: string;
  stammtischName: string;
  /** Serie, falls das Event ein Termin einer Wiederholung ist. */
  seriesId?: string | null;
}

export interface CalendarResponse {
  from: string;
  to: string;
  entries: CalendarEntry[];
}

// --- Statistik (`GET /api/v1/statistics…`, alle Mitglieder nach Zustimmung zu den AGB) ---

/** Zeitraum der Statistik: letzte 30 bzw. 90 Tage oder laufendes Kalenderjahr. */
export type StatisticsPeriodCode = '30' | '90' | 'year';

/** Feste Kategoriegruppen für „Wer trinkt was?“. */
export type DrinkCategoryGroup = 'beer' | 'nonAlcoholic' | 'spirits' | 'wineSparkling' | 'other';

export interface MemberCount {
  memberId: string;
  displayName: string;
  count: number;
}

/** Einstieg (`GET /api/v1/statistics?period=`). */
export interface ClubStatistics {
  period: StatisticsPeriodCode;
  from: string;
  days: number;
  totalItems: number;
  myItems: number;
  myRank: number | null;
  rankedMembers: number;
  topConsumers: MemberCount[];
  attendancePercent: number | null;
  recording?: StatisticsRecording;
}

export interface MemberDrinkStats {
  rank: number;
  memberId: string;
  displayName: string;
  count: number;
  kcal: number;
  liters: number;
  perEvent: number | null;
  perWeek: number;
  categories: { category: DrinkCategoryGroup; count: number }[];
  drinks: { name: string; volumeMl: number | null; count: number; kcal: number | null }[];
}

export interface DrinkTotals {
  rank: number;
  name: string;
  category: DrinkCategoryGroup;
  volumeMl: number | null;
  count: number;
  liters: number | null;
  kcal: number | null;
  members: number;
  perEvent: number | null;
}

/** Getränkestatistik (`GET /api/v1/statistics/drinks?period=&by=`). */
export interface DrinkStatistics {
  period: StatisticsPeriodCode;
  from: string;
  days: number;
  totalDrinks: number;
  liters: number;
  kcal: number;
  withoutVolume: number;
  withoutKcal: number;
  averages: { perEvent: number | null; perDay: number; perWeek: number; perMonth: number };
  by: 'member' | 'drink';
  members: MemberDrinkStats[];
  drinks: DrinkTotals[];
}

export interface StatisticsRecord {
  label: string;
  value: number;
}

/** Statistik-Übersicht (`GET /api/v1/statistics/overview?period=`). */
export interface StatisticsOverview {
  period: StatisticsPeriodCode;
  from: string;
  days: number;
  kpis: {
    members: number;
    activeMembers: number;
    newMembers: number;
    events: number;
    avgParticipants: number | null;
    attendancePercent: number | null;
    drinks: number;
    drinksPerEvent: number | null;
    liters: number;
    litersPerWeek: number;
    kcal: number;
    kcalPerMember: number | null;
    /** Nur für Vorstand/Kasse, sonst `null`. */
    revenue: number | null;
    revenuePerEvent: number | null;
    currency: string;
    drinksPerMonth: number;
    withoutVolume: number;
    withoutKcal: number;
  };
  rsvpByEvent: {
    eventId: string;
    title: string;
    startsAt: string;
    accepted: number;
    maybe: number;
    declined: number;
    noAnswer: number;
    invited: number;
  }[];
  rsvpByMember: {
    memberId: string;
    displayName: string;
    accepted: number;
    maybe: number;
    declined: number;
    attended: number;
    invited: number;
    quotePercent: number | null;
  }[];
  weekly: number[];
  weekdays: { key: string; count: number }[];
  hours: { key: string; count: number }[];
  whoDrinksWhat: MemberDrinkStats[];
  topDrinks: { name: string; count: number; perEvent: number | null }[];
  categories: { category: DrinkCategoryGroup; count: number; sharePercent: number; liters: number; kcal: number }[];
  roundGivers: MemberCount[];
  moments: { started: number; reactions: number; media: number };
  chat: { messages: number; mostActive: string | null; eventChats: number };
  records: {
    mostDrinksEvening: StatisticsRecord | null;
    longestStreak: StatisticsRecord | null;
    fastestRsvp: StatisticsRecord | null;
  };
}

/** Stand der AGB-Zustimmung (`GET/POST /api/v1/users/me/terms`). */
export interface TermsStatus {
  currentVersion: string;
  acceptedVersion: string | null;
  acceptedAt: string | null;
  accepted: boolean;
}

// --- Statistik-Ebenen und Schalter (Issue #104) ---

/** Stand der Schalter Nutzer > Gruppe > Event. */
export interface StatisticsRecording {
  userEnabled: boolean;
  /** `null` auf gruppenübergreifenden Seiten. */
  groupEnabled?: boolean | null;
  /** Nur auf der Event-Statistik. */
  eventEnabled?: boolean | null;
}

/** Funktionen, die die Statistik zählt. */
export type StatisticFeature =
  | 'purchase'
  | 'foreign_drink'
  | 'round'
  | 'top_up'
  | 'event'
  | 'rsvp'
  | 'moment'
  | 'moment_reaction'
  | 'moment_media'
  | 'chat_message'
  | 'chat_reaction'
  | 'invite_link'
  | 'invite_join';

export interface FeatureCount {
  feature: StatisticFeature;
  count: number;
}

/** Eigene Statistik (`GET /api/v1/statistics/me?zeitraum=`). */
export interface MyStatistics {
  period: StatisticsPeriodCode;
  from: string;
  days: number;
  recording: StatisticsRecording;
  total: number;
  counts: FeatureCount[];
  accepted: number;
  attended: number;
  groups: {
    stammtischId: string;
    stammtischName: string;
    groupEnabled: boolean;
    total: number;
    counts: FeatureCount[];
  }[];
}

/** Ein Event im Vergleich; gruppenübergreifend ohne Namen anderer Personen. */
export interface EventComparison {
  eventId: string;
  title: string;
  startsAt: string;
  status: string;
  statisticsEnabled: boolean;
  stammtischId?: string | null;
  stammtischName?: string | null;
  accepted: number;
  maybe: number;
  declined: number;
  noAnswer: number;
  invited: number;
  attendees: number;
  purchases: number;
  rounds: number;
  moments: number;
  reactions: number;
  chatMessages: number;
  myPurchases?: number | null;
  myRsvp?: string | null;
}

export interface EventTotals {
  events: number;
  attendances: number;
  avgAttendees: number | null;
  attendancePercent: number | null;
  purchases: number;
  purchasesPerEvent: number | null;
  moments: number;
}

/** Übergreifende Event-Statistik (`GET /api/v1/statistics/events?zeitraum=`). */
export interface CrossEventStatistics {
  period: StatisticsPeriodCode;
  from: string;
  days: number;
  recording: StatisticsRecording;
  totals: EventTotals;
  myAttended: number;
  myPurchases: number;
  events: EventComparison[];
}

/** Gruppen-Event-Statistik (`GET /api/v1/statistics/group-events?zeitraum=`). */
export interface GroupEventStatistics {
  period: StatisticsPeriodCode;
  from: string;
  days: number;
  recording: StatisticsRecording;
  totals: EventTotals;
  events: EventComparison[];
}

/** Event-Statistik (`GET /api/v1/events/{id}/statistics`). */
export interface EventStatistics {
  eventId: string;
  title: string;
  startsAt: string;
  recording: StatisticsRecording;
  accepted: number;
  maybe: number;
  declined: number;
  noAnswer: number;
  invited: number;
  attendees: number;
  purchases: number;
  rounds: number;
  moments: number;
  reactions: number;
  media: number;
  chatMessages: number;
  chatReactions: number;
  topConsumers: MemberCount[];
}

export interface FeatureStat {
  feature: StatisticFeature;
  triggered: number;
  responseFeature: string | null;
  responses: number;
  breakdown: { key: string; count: number }[];
}

/** Funktions-Statistik (`GET /api/v1/statistics/features?zeitraum=`). */
export interface FeatureStatistics {
  period: StatisticsPeriodCode;
  from: string;
  days: number;
  recording: StatisticsRecording;
  features: FeatureStat[];
}

/** Schalter (`/api/v1/me/statistics-settings`, `/api/v1/stammtisch/statistics-settings`). */
export interface StatisticsSettings {
  enabled: boolean;
}

export interface StatisticsDeleted {
  deleted: number;
}

/** Gründe für eine Meldung (#153). */
export type ReportReason = 'spam' | 'harassment' | 'inappropriate' | 'other';

export interface CreateReportPayload {
  reason: ReportReason;
  note?: string;
}

export interface ReportCreated {
  id: string;
  /** `group`: Verwaltung der Gruppe; `platform`: Anwendungs-Administration. */
  handledBy: 'group' | 'platform';
}

export interface BlockedUser {
  userId: string;
  displayName: string;
  since: string;
}

/** Meldung in der Liste der Verwaltung. */
export interface ContentReport {
  id: string;
  targetType: 'chat_message' | 'moment' | 'moment_response' | 'direct_message';
  targetId: string;
  contextId: string | null;
  targetUserId: string | null;
  targetUserName: string | null;
  reporterName: string;
  reason: ReportReason;
  note: string | null;
  excerpt: string | null;
  status: 'open' | 'resolved';
  resolution: 'removed' | 'dismissed' | null;
  resolvedByName: string | null;
  resolvedAt: string | null;
  createdAt: string;
  contentAvailable: boolean;
}

/** Eine Gruppe in der Vorschau der Kontolöschung. */
export interface AccountDeletionGroup {
  id: string;
  name: string;
}

/** Offenes Guthaben in einer Gruppe. */
export interface AccountDeletionBalance {
  groupId: string;
  groupName: string;
  currency: string;
  creditBalance: string;
}

/** `GET /api/v1/users/me/deletion`: was eine Kontolöschung bewirken würde. */
export interface AccountDeletionPreview {
  /** Gruppen, in denen man als Letzte verwaltet: Löschen erst nach Übergabe. */
  blockingGroups: AccountDeletionGroup[];
  /** Gruppen ohne weitere Mitglieder: werden archiviert. */
  archivedGroups: AccountDeletionGroup[];
  leftGroups: AccountDeletionGroup[];
  balances: AccountDeletionBalance[];
  /** Ob das Login gleich mit gelöscht wird. */
  loginDeletion: boolean;
  platformAdmin: boolean;
}

/** `POST /api/v1/users/me/deletion`. */
export interface AccountDeleted {
  loginDeleted: boolean;
}
