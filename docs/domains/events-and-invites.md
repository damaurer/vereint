# Fachdomäne: Event-Management & Gast-Einladungen

Das Event-Modul in **Vereint** verwaltet Veranstaltungen der Gruppe: von der Planung über Einladungen und Zusagen der Mitglieder bis zu tokenbasierten Einladungen für Gäste ohne Konto.

---

## 🎯 Fachliche Sicht (Business Domain)

### 1. Event-Lebenszyklus (`EventStatus`)
Events durchlaufen definierte Zustände:

```mermaid
stateDiagram-v2
    [*] --> draft : Event anlegen
    draft --> published : Veröffentlichen
    published --> active : Event starten / Theke öffnen
    active --> completed : Event abschließen & abrechnen
    published --> cancelled : Event absagen
    active --> cancelled : Vorzeitiger Abbruch
    completed --> archived : Archivierung
    cancelled --> archived : Archivierung
    archived --> [*]
```

- **`draft`**: Entwurf.
- **`published`**: Veröffentlicht; Eingeladene werden benachrichtigt (sofort oder zu `invitationNotifyAt`).
- **`active`**: Event läuft aktuell; Strichliste am Tablet und Kassenbuchungen sind möglich.
- **`completed`**: Event erfolgreich beendet und abgerechnet.
- **`cancelled`**: Event wurde abgesagt; Eingeladene erhalten eine Mitteilung.
- **`archived`**: Archiviertes Event für Statistiken.

Statusänderungen und Stammdatenaktualisierungen laufen über `PUT /api/v1/events/{id}` (`UpdateEventRequest`); das dürfen der Veranstalter (Owner) und wer `event.manage` hat. Der Fachservice erzwingt keine Reihenfolge der Zustände; das Diagramm zeigt die üblichen Übergänge der Oberfläche.

**Löschen:** `DELETE /api/v1/events/{id}` (Recht `event.delete`, Startwert nur Admin, dazu Plattform-Admins) löscht ein Event endgültig, solange es nicht begonnen hat: Status `draft`, `published` oder `cancelled`, `startsAt` in der Zukunft, `auto_activated_at` leer, keine Buchungen, Runden oder Moments (sonst `400`, dann nur absagen). Mit weg sind Teilnehmer, Gäste, Gast-Links, Getränke/Speisen, Event-Chat samt Medien (Dateien nach dem Commit), Statistik-Einträge des Events und Mitteilungen mit Link auf das Event. Bereits benachrichtigte Eingeladene ohne Absage bekommen die Absage-Mitteilung ohne Link. Bei Serien `scope=this` (Tag kommt in `excluded_dates`), `following` (Serie endet davor) oder `all` (alle noch nicht begonnenen Termine); Vergangene und der Serienchat bleiben. Audit: `EVENT_DELETED` je Termin. `EventDto.canDelete` sagt der Oberfläche, ob der Button erscheint (`EventDeletionRules`, `EventDeletionService`).

**Sichtbarkeit:** Ein Mitglied sieht die Events, die es selbst veranstaltet oder zu denen es eingeladen ist. Wer `event.manage` hat (Startwert: Vorstand und Admin), sieht alle Events der Gruppe. Anlegen darf, wer `event.create` hat.

### 2. Einladungen, Zusagen & Teilnehmer (`EventParticipantDto`)
- **Mitglieder einladen**: Beim Anlegen (`inviteUserIds`, `inviteAllMembers`) oder später über `POST /api/v1/events/{id}/invitations` (`userIds` oder `allMembers`). Die Mitteilung geht bei Veröffentlichung raus oder zum Zeitpunkt `invitationNotifyAt`.
- **Zusagen**: Eingeladene antworten mit `PUT /api/v1/events/{id}/rsvp` (`accepted`, `maybe`, `declined`), in der App oder direkt aus der Push-Benachrichtigung. Bei abgesagten, beendeten oder archivierten Events geht das nicht mehr. `EventDto` enthält die eigene Antwort (`myRsvp`) und die Zählung (`rsvpCounts`).
- **Ersteller**: Beim Anlegen eines Events bzw. jedes Serientermins wird der Owner als Teilnehmer mit `accepted` eingetragen (`EventOwnerParticipation`; `invitation_sent_at` gesetzt, also keine Einladungs-Mitteilung, kein Chat-Hinweis, kein Statistik-Eintrag). `inviteMembers`/`addParticipant` überspringen bzw. lehnen den Owner ab, `DELETE .../participants/{ownerId}` antwortet `400`. Ältere Events haben keinen solchen Eintrag.
- **Erinnerung**: `reminderHoursBefore` (1 bis 720 Stunden, `0` schaltet ab) erinnert Eingeladene vor Beginn.
- **Teilnehmer** verwalten Veranstalter und wer `event.manage` hat:
  - `GET /api/v1/events/{id}/participants`: Teilnehmerliste (für alle, die das Event sehen).
  - `POST /api/v1/events/{id}/participants`: fügt ein Mitglied (`AddParticipantRequest`) mit einer Rolle (z. B. `participant`) hinzu.
  - `DELETE /api/v1/events/{id}/participants/{userId}`: entfernt einen Teilnehmer.

### 3. Event-Verpflegungsangebot (Getränke & Speisen)
- Veranstalter und wer `event.manage` hat verwalten das Angebot der Veranstaltung:
  - **Event-Getränke (`event_drinks`)**: Zuweisung über Sublisten oder Einzelauswahl (`EventDrinkController`) mit eventbezogener Preisanpassung (`price`, `costPrice`) und Freischaltung für Tablet-Strichliste (`tabletEnabled`).
  - **Event-Speisen (`event_food`)**: Zuweisung aus dem Katalog der Gruppe (`EventFoodController`) mit individuellen Verkaufspreisen, Wareneinsatz-Kosten (`costPrice`) und Kiosk-Steuerung (`tabletEnabled`).
- Im Zustand `active` werden diese Artikel über die Kiosk-API (`/api/v1/tablet/events/{eventId}/items`) für das Thekenteam bereitgestellt.

### 4. Gast-Einladungen via Krypto-Token
- Für Gäste ohne Konto erzeugen Veranstalter und wer `event.invites.manage` hat über `POST /api/v1/events/{eventId}/invites` Einladungslinks mit zufälligen Tokens.
- **Sicherheitskonzept**:
  - Im Antwort-Payload (`CreateInviteResponse`) wird das einmalig einsehbare Klartext-Token (`token`) und der `acceptPath` übergeben.
  - In der Datenbank wird ausschließlich der kryptografische **SHA-256 Hash** (`token_hash`) gespeichert (`SecureTokens.kt`).
  - Einladungen unterstützen Nutzungsbegrenzungen (`maxUses`, 1 bis 10000) und Gültigkeitsdauer (`expiresInMinutes`, Standard 7 Tage, höchstens 90 Tage).
- **Gast-Erlebnis**:
  - Der Gast löst die Einladung über `POST /api/v1/invites/accept` (`AcceptInviteRequest`) mit seinem Anzeigenamen ein.
  - Die Antwort (`AcceptInviteResponse`) enthält ein temporäres Gast-Session-Token (`guestToken`), das für nachfolgende Gast-Chat-Aufrufe (`X-Guest-Token`) genutzt wird.

---

### 5. Wiederkehrende Events (Serien)

- `event_series` speichert Vorlage (Titel, Ort, Beschreibung, Uhrzeit `start_time` in `time_zone`, Dauer, Erinnerung, Statistik, Einladungsvorlauf `invite_lead_days`, Status neuer Termine) und Rhythmus als RFC-5545-`RRULE` (`FREQ`, `INTERVAL`, `BYDAY` mit Position, `BYMONTHDAY`, `BYMONTH`, `COUNT`, `UNTIL`; leer = nur eigene Termine). Zusätzliche und ausgelassene Termine stehen in `extra_dates` / `excluded_dates`. Eingeladene neuer Termine in `event_series_invitees` oder `invite_all_members`. Beide Tabellen haben `stammtisch_id` und Row-Level-Security.
- Jeder Termin ist ein normales `events`-Eintrag mit `series_id`, `series_date` (ursprünglicher Tag, je Serie eindeutig) und `series_detached` (einzeln geändert).
- `EventSeriesService.reconcile` legt Termine der nächsten 365 Tage an (höchstens 26 kommende), passt nicht einzeln geänderte kommende Termine an die Vorlage an und entfernt wegfallende: löschen, wenn unberührt, sonst absagen (Antwort, Chatnachricht im alten Termin-Chat, Buchung, Runde, Moment oder Gast vorhanden). Vergangene und laufende Termine bleiben unangetastet. Ein Job (`vereint.events.series-check-interval`, Standard `PT6H`) legt nach.
- `PUT /events/{id}` mit `scope` `this` (Standard, löst den Termin von der Serie), `following` (teilt die Serie am Termin; mit `status=cancelled` endet sie dort) oder `all` (alle kommenden Termine); `recurrence` nur mit `following`/`all`. Bei einem einzelnen Event macht `following` + `recurrence` eine Serie daraus.
- `POST /events/recurrence-preview` rechnet die nächsten Termine vor, `POST /events/{id}/series/copy-menu` übernimmt Getränke und Speisen in die folgenden Termine, `POST /events/{id}/invitations` mit `scope=following` lädt zu allen folgenden ein.
- Alle Termine einer Serie teilen sich einen Event-Chat (`conversations.series_id`, Schlüssel `series:{id}`, `SeriesChats`). Beim Teilen merkt sich die neue Serie in `chat_root_id` die erste, deren Chat weiterläuft. Changeset 371 hat Chats einzelner Termine, die es vorher gab, zum Serienchat zusammengeführt (ältester bleibt, Nachrichten, Fotos/Videos und Mitglieder ziehen um).
- Die Eventliste (`/events`) und die Vorstandsübersicht fassen Termine einer Serie im Frontend zusammen (`webservice/src/app/events/series-list.ts`): je Reiter nur der aktuellste Termin (laufend, sonst nächster kommender, sonst zuletzt vergangener) mit Hinweis „Wiederkehrend“. `GET /events` liefert weiterhin jeden Termin; der Kalender zeigt alle.

## ⚙️ Technische Sicht (Architecture & Implementation)

### 1. Relevante Komponenten & Klassen
- **Controller**:
  - `EventController`: Anlegen, Lesen und Ändern (`/api/v1/events`, `PUT /api/v1/events/{id}`), Teilnehmer (`/api/v1/events/{id}/participants`), Einladungen (`POST /{id}/invitations`), Zusagen (`PUT /{id}/rsvp`).
  - `InviteController`: Event-Einladungsverwaltung (`/api/v1/events/{eventId}/invites`), Einlösen von Gasttokens (`POST /api/v1/invites/accept`).
- **Services**: `EventService`, `EventInvitationService` (Einladungs-, Erinnerungs- und Absage-Mitteilungen), `InviteService`.
- **Sicherheit & Krypto**: `SecureTokens.kt` (Generierung von 256-Bit Zufalls-Tokens und SHA-256 Hashing).
- **Entitäten**: `EventEntity`, `EventParticipantEntity`, `EventInviteEntity`, `EventGuestEntity`.

---

## 📋 Datenstrukturen & DTOs

```kotlin
data class EventDto(
    val id: String,
    val title: String,
    val description: String?,
    val location: String?,
    val startsAt: Instant,
    val endsAt: Instant?,
    val status: String,
    val ownerId: String,
    val ownerDisplayName: String,
    val participantCount: Int,
    val createdAt: Instant,
    val updatedAt: Instant,
    val invitationNotifyAt: Instant? = null,
    val reminderHoursBefore: Int? = null,
    val myRsvp: String? = null,
    val rsvpCounts: RsvpCountsDto = RsvpCountsDto(),
    val canManage: Boolean = false
)

data class UpdateEventRequest(
    val title: String? = null,
    val description: String? = null,
    val location: String? = null,
    val startsAt: Instant? = null,
    val endsAt: Instant? = null,
    val status: String? = null,              // draft, published, active, completed, cancelled, archived
    val invitationNotifyAt: Instant? = null,
    val inviteOnPublish: Boolean? = null,
    @field:Min(0) @field:Max(720) val reminderHoursBefore: Int? = null
)

data class CreateInviteRequest(
    @field:Min(1) @field:Max(10000) val maxUses: Int? = null,
    @field:Min(1) @field:Max(129600) val expiresInMinutes: Long? = null,
    @field:Pattern(regexp = "^(guest)?$") val role: String? = null
)

data class AcceptInviteRequest(
    val token: String? = null,
    val displayName: String? = null
)

data class AcceptInviteResponse(
    val guestToken: String,
    val eventId: String,
    val eventTitle: String,
    val displayName: String,
    val status: String,
    val expiresAt: Instant
)
```

---

## 🔄 Sequenzablauf: Gast-Einladung & Einlösung

```mermaid
sequenceDiagram
    autonumber
    actor Board as Veranstalter / Vorstand
    actor Guest as Gast
    participant Spring as InviteController / Service
    participant DB as PostgreSQL (event_invites / event_guests)

    Board->>Spring: POST /api/v1/events/{eventId}/invites (maxUses: 10, expiresInMinutes: 1440)
    Note over Spring: Generiert token = "sec_abc123..."<br/>Berechnet SHA-256(token)
    Spring->>DB: INSERT INTO event_invites (token_hash, max_uses = 10, uses_count = 0)
    Spring-->>Board: 201 Created (CreateInviteResponse: token, acceptPath)

    Board->>Guest: Teilt Einladungs-Link
    Guest->>Spring: POST /api/v1/invites/accept (token: "sec_abc123...", displayName: "Max Mustermann")
    Note over Spring: Validiert SHA-256(token), Frist & Limit
    Spring->>DB: UPDATE event_invites SET uses_count = uses_count + 1
    Spring->>DB: INSERT INTO event_guests (event_id, invite_id, display_name, status = 'active')
    Spring-->>Guest: 201 Created (AcceptInviteResponse mit guestToken)
```
