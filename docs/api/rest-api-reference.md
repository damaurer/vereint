# REST API-Referenz & Endpunktkatalog

Die **Vereint Backend API** (`baseservice`) folgt REST-Prinzipien, verwendet JSON als Austauschformat und nutzt Standard-HTTP-Statuscodes sowie RFC-7807-Fehlerantworten (`application/problem+json`). Die maschinenlesbare Beschreibung liefert springdoc direkt am Fachservice unter `/v3/api-docs` und `/swagger-ui.html`, wenn `API_DOCS_ENABLED=true` gesetzt ist (Standard: aus).

---

## 🔐 Authentifizierung & Header

- **Authorization**: `Bearer <Keycloak_OIDC_JWT>` (bei geschützten Endpunkten). Im Browser setzt der BFF den Header; das Token verlässt den Server nicht.
- **X-Stammtisch-Id**: gewählte Gruppe. Der BFF setzt ihn aus dem HttpOnly-Cookie `vereint.stammtisch`; Rollen und Berechtigungen gelten immer für diese Gruppe.
- **Idempotency-Key**: Pflicht bei allen Buchungen (Käufe, Rückgängig, Aufladungen, Auszahlungen, Korrekturen, Tablet-Buchungen), höchstens 128 Zeichen. Details: [Fehlerbehandlung & Idempotenz](error-handling-and-idempotency.md).
- **X-Guest-Token**: Gast-Token für die Gast-Endpunkte des Event-Chats (`/api/v1/events/{eventId}/chat/guest/**`).
- **X-Request-Id**: Korrelations-ID (wird in Problem Details als `traceId` zurückgegeben).

Die Spalte „Berechtigung“ nennt die Permission, die der Fachservice in der gewählten Gruppe prüft (Startwerte je Rolle: [Rollen & Berechtigungen](../architecture/security-and-auth.md#startwerte-der-systemrollen)). „Mitglied“ heißt: aktives Mitglied der gewählten Gruppe.

---

## 📋 Endpunktkatalog nach Modulen

### 1. Authentifizierung & Zugangsauflösung (`AuthController`, `AccessResolverController`, `ApiInfoController`, `HealthController`)
| Methode | Pfad | Beschreibung | Berechtigung |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/auth/me` | Subject, Anzeigename, Rollen, Vorstandsrolle und Permissions in der gewählten Gruppe (`AuthContextDto`) | Angemeldet |
| `GET` | `/api/v1/auth/access` | Vollständige Zugriffsentscheidung mit Gruppen, Permissions und erlaubten App-Kontexten | Angemeldet |
| `GET` | `/api/v1/auth/access/matrix` | Rollen der gewählten Gruppe mit ihren Permissions (ohne Gruppe die Startwerte), Matrix-Version und bekannte Permissions | Angemeldet |
| `POST` | `/api/v1/auth/access/check` | Prüft einen App-Kontext oder ein Event | Angemeldet |
| `POST` | `/api/v1/auth/access/guest` | Prüft ein Gast-Token für ein Event (je IP begrenzt) | Öffentlich |
| `GET` | `/api/v1/info` | API-Metadaten und Version | Öffentlich |
| `GET` | `/api/v1/health` | Einfacher Gesundheitsstatus | Öffentlich |

### 2. Mitglieder (`UserController`)
| Methode | Pfad | Beschreibung | Berechtigung |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/users/me` | Eigenes Profil (`UserProfileDto`) | Angemeldet |
| `PUT` | `/api/v1/users/me` | Eigenes Profil ändern (`UpdateProfileRequest`) | Angemeldet |
| `GET` | `/api/v1/users/me/deletion` | Vorschau der Kontolöschung (`AccountDeletionPreviewDto`) | Angemeldet |
| `POST` | `/api/v1/users/me/deletion` | Eigenes Konto löschen (`{"confirm": true}`, Antwort `AccountDeletedDto`; `409 account_deletion_blocked`, solange man irgendwo letzte Verwaltung ist) | Angemeldet |
| `GET` | `/api/v1/users` | Mitgliederliste mit Paging (`page`, `size`, `sort`) und Filtern `role`, `disabled`, `search` | `members.read` |
| `GET` | `/api/v1/users/directory` | Aktive Mitglieder für Auswahllisten | Mitglied |
| `GET` | `/api/v1/users/{id}` | Profil eines Mitglieds | eigenes Profil oder `members.manage` |
| `PUT` | `/api/v1/users/{id}` | Mitglied bearbeiten (`AdminUpdateUserRequest`); Rollen und Berechtigungen darin brauchen zusätzlich `roles.manage`, Name und E-Mail ändert nur die Plattform-Administration | `members.manage` |
| `PUT` | `/api/v1/users/{id}/roles` | Rollen der Gruppe zuweisen (`AssignRolesRequest`) | `roles.manage` |
| `PUT` | `/api/v1/users/{id}/permissions` | Einzelne Berechtigungen zuweisen (`AssignPermissionsRequest`) | `roles.manage` |
| `PUT` | `/api/v1/users/{id}/status` | Mitglied sperren oder entsperren (`UpdateUserStatusRequest`) | `members.manage` |

Für die eigene Person lehnt der Fachservice Rollen-, Berechtigungs- und Statusänderungen mit `403 self_privilege_change_denied` ab. Eine Änderung, die der Gruppe die letzte Person mit `members.manage` oder `roles.manage` nähme, endet mit `403 last_role_manager_protected`.

### 3. Kassenbuch & Finanzen (`LedgerController`)
| Methode | Pfad | Beschreibung | Berechtigung |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/ledger/balances` | Guthaben aller Mitglieder | `ledger.read` |
| `GET` | `/api/v1/ledger/members/{memberId}/balance` | Guthaben und Kennzahlen eines Mitglieds (`MemberBalanceDto`) | eigenes Konto oder `ledger.read` |
| `GET` | `/api/v1/ledger/members/{memberId}/entries` | Buchungen eines Mitglieds (`List<LedgerEntryDto>`) | eigenes Konto oder `ledger.read` |
| `GET` | `/api/v1/ledger/events` | Aktive und abgeschlossene Events der Kasse mit Zahl der Buchungen (`TreasuryEventDto`) | `ledger.read` oder `event.manage` |
| `GET` | `/api/v1/ledger/events/{eventId}/summary` | Abrechnung eines Events (`EventLedgerSummaryDto`) | `ledger.read` oder `event.manage` |
| `GET` | `/api/v1/ledger/purchases/catalog` | Getränke des Gruppenkatalogs, die man statt zu scannen wählen und bezahlen kann (freigegeben, aktiv, mit Preis): `id`, `name`, `category`, `unitPrice`, `currency` (Issue #122) | `purchase.self` |
| `POST` | `/api/v1/ledger/purchases/preview` | Preis und Event zu einem Barcode oder einem aus dem Katalog gewählten Getränk (`drinkId` statt `barcode`, genau eines von beiden) vorab ermitteln; ohne laufendes Event mit Selbstbedienung stattdessen `creditPurchase` (Katalogpreis oder `null`) und `foreignDrink` (Fremdgetränk möglich), `drinkId` ist `null` bei Getränken nur aus der Getränkedatenbank | `purchase.self` |
| `POST` | `/api/v1/ledger/purchases` | Barcode-Kauf ausführen (`PurchaseRequest` mit `barcode` oder `drinkId` + `Idempotency-Key`) | `purchase.self` |
| `POST` | `/api/v1/ledger/purchases/credit` | Guthabenkauf ohne Event zum Katalogpreis (`{ barcode` oder `drinkId, recordStatistics }` + `Idempotency-Key`); `409 credit_purchase_at_event` bei Teilnahme an einem laufenden Event mit Selbstbedienung, `404 no_catalog_price` ohne Preis | `purchase.self` |
| `POST` | `/api/v1/ledger/purchases/{entryId}/undo` | Eigenen Barcode-Kauf innerhalb von 10 Minuten zurücknehmen (+ `Idempotency-Key`) | `purchase.self` |
| `POST` | `/api/v1/ledger/topups` | Guthaben aufladen (`TopupRequest` + `Idempotency-Key`) | `ledger.correct` |
| `POST` | `/api/v1/ledger/payouts` | Guthaben auszahlen (`PayoutRequest` + `Idempotency-Key`) | `ledger.correct` |
| `POST` | `/api/v1/ledger/corrections` | Gegenbuchung zu einer Buchung (`CorrectionRequest` + `Idempotency-Key`) | `ledger.correct` |

### 4. Tablet-Strichliste (`TabletRecorderController`)
| Methode | Pfad | Beschreibung | Berechtigung |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/tablet/events` | Aktive Events für die Auswahl | `purchase.tablet` |
| `GET` | `/api/v1/tablet/events/{eventId}/members` | Teilnehmende für die Touch-Ansicht | `purchase.tablet` |
| `GET` | `/api/v1/tablet/events/{eventId}/drinks` | Getränke des Events | `purchase.tablet` |
| `GET` | `/api/v1/tablet/events/{eventId}/food` | Speisen des Events | `purchase.tablet` |
| `GET` | `/api/v1/tablet/events/{eventId}/board` | Strichliste des Abends (`TabletBoardDto`): Spalten je Strich-Kategorie mit Preis und Getränken, je Mitglied die Striche pro Spalte und unter „Sonstiges“, dazu Zahl der Striche und Umsatz | `purchase.tablet` |
| `GET` | `/api/v1/tablet/events/{eventId}/items` | Getränke und Speisen zusammen (`TabletItemsDto`) | `purchase.tablet` |
| `POST` | `/api/v1/tablet/events/{eventId}/purchases` | Buchung für Getränk oder Speise (`TabletPurchaseRequest` + `Idempotency-Key`) | `purchase.tablet` |
| `POST` | `/api/v1/tablet/events/{eventId}/purchases/{entryId}/undo` | Tablet-Buchung innerhalb von 10 Minuten zurücknehmen (+ `Idempotency-Key`) | `purchase.tablet` |

Ein Strich für eine Person, die in einer laufenden Runde eingeladen ist, geht automatisch auf den Geber der Runde (siehe [Thekenterminal](../domains/tablet-strichliste-recorder.md)). Die früheren Endpunkte `…/rounds` und `…/evening` am Terminal gibt es nicht mehr.

**Runden am eigenen Handy (`RoundController`)**

| Methode | Pfad | Beschreibung | Berechtigung |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/events/{eventId}/rounds` | Runden des Events mit Höchstsumme, Verbrauch, Stand und Eingeladenen (`RoundDto`) | Person des Events, Event-Verwaltung oder `purchase.tablet` |
| `GET` | `/api/v1/events/{eventId}/rounds/options` | Eigenes Guthaben, Getränke mit Preis und Personen für das Formular (`RoundOptionsDto`) | Person des laufenden Events |
| `POST` | `/api/v1/events/{eventId}/rounds` | Runde oder ganzen Abend ausgeben (`CreateRoundRequest`); abgebucht wird erst an der Theke | Person des laufenden Events |
| `POST` | `/api/v1/events/{eventId}/rounds/{roundId}/end` | Eigene Runde vorzeitig beenden | Geber oder `event.manage` |

**Kiosk-Modus (`KioskController`)**

| Methode | Pfad | Beschreibung | Berechtigung |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/kiosk/sessions` | Kiosk-Modus auf einem Gerät starten (`{ "pin": "4 bis 8 Ziffern", "label": "Gerätename" }`); die PIN wird nur als BCrypt-Hash gespeichert | `purchase.tablet` oder `kiosk.manage` |
| `GET` | `/api/v1/kiosk/sessions/{sessionId}` | Zustand der Sitzung (`KioskSessionDto`), damit das Gerät eine Fernentsperrung bemerkt | `purchase.tablet` oder `kiosk.manage` |
| `POST` | `/api/v1/kiosk/sessions/{sessionId}/unlock` | Mit der PIN verlassen (`KioskUnlockResultDto`); nach 5 Fehlversuchen gesperrt (1, 5, 15, dann 60 Min.) | `purchase.tablet` oder `kiosk.manage` |
| `GET` | `/api/v1/kiosk/sessions` | Laufende Kiosk-Geräte | `kiosk.manage` |
| `POST` | `/api/v1/kiosk/sessions/{sessionId}/end` | Gerät aus der Ferne entsperren, ohne PIN | `kiosk.manage` |

### 5. Getränkekatalog & Sublisten (`DrinkCatalogController`, `DrinkSublistController`, `EventDrinkController`)
| Methode | Pfad | Beschreibung | Berechtigung |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/drinks` | Getränke der Gruppe (Filter `status`); ohne `catalog.approve` nur freigegebene und eigene Vorschläge | Mitglied |
| `GET` | `/api/v1/drinks/{id}` | Ein Getränk | Mitglied |
| `GET` | `/api/v1/drinks/barcode/{barcode}` | Getränk zu einem Barcode | Mitglied |
| `POST` | `/api/v1/drinks` | Getränk vorschlagen (`ProposeDrinkRequest`); mit `catalog.approve` sofort freigegeben | `catalog.propose` |
| `PUT` | `/api/v1/drinks/{id}` | Getränk ändern (`UpdateDrinkRequest`); `tallyCategoryId` ordnet eine Strich-Kategorie zu (`""` = keine) und braucht `catalog.approve` | `catalog.approve` oder eigener Vorschlag |
| `POST` | `/api/v1/drinks/{id}/approve` | Vorschlag freigeben | `catalog.approve` |
| `POST` | `/api/v1/drinks/{id}/reject` | Vorschlag ablehnen | `catalog.approve` |
| `POST` | `/api/v1/drinks/{id}/barcodes` | Barcode zuweisen (`AddBarcodeRequest`) | `catalog.approve` oder eigener Vorschlag |
| `DELETE` | `/api/v1/drinks/{id}/barcodes/{barcodeId}` | Barcode entfernen | `catalog.approve` oder eigener Vorschlag |
| `GET` | `/api/v1/tally-categories` | Strich-Kategorien der Gruppe in Spaltenreihenfolge, mit zugeordneten Getränken (`TallyCategoryDto`) | `catalog.propose`, `catalog.approve` oder `purchase.tablet` |
| `POST` | `/api/v1/tally-categories` | Strich-Kategorie anlegen (`CreateTallyCategoryRequest`: `name`, `price`); `409`, wenn der Name vergeben ist | `catalog.approve` |
| `PUT` | `/api/v1/tally-categories/order` | Reihenfolge festlegen (`{ "ids": [...] }`) | `catalog.approve` |
| `PUT` | `/api/v1/tally-categories/{id}` | Name oder Preis ändern (`UpdateTallyCategoryRequest`) | `catalog.approve` |
| `DELETE` | `/api/v1/tally-categories/{id}` | Kategorie archivieren; ihre Getränke stehen danach ohne Kategorie da | `catalog.approve` |
| `GET` | `/api/v1/sublists` | Sublisten | Mitglied |
| `GET` | `/api/v1/sublists/{id}` | Eine Subliste | Mitglied |
| `POST` | `/api/v1/sublists` | Subliste anlegen (`CreateSublistRequest`) | Mitglied |
| `PUT` | `/api/v1/sublists/{id}` | Subliste ändern (`UpdateSublistRequest`) | `catalog.approve` oder Ersteller |
| `DELETE` | `/api/v1/sublists/{id}` | Subliste löschen | `catalog.approve` oder Ersteller |
| `POST` | `/api/v1/sublists/{id}/items` | Getränk mit optionalem `defaultPrice` hinzufügen | `catalog.approve` oder Ersteller |
| `DELETE` | `/api/v1/sublists/{id}/items/{itemId}` | Eintrag entfernen | `catalog.approve` oder Ersteller |
| `GET` | `/api/v1/events/{eventId}/drinks` | Getränke des Events | Teilnehmende, Veranstalter, `event.manage` |
| `POST` | `/api/v1/events/{eventId}/drinks` | Getränk zum Event hinzufügen (`AddEventDrinkRequest` mit `price`, `costPrice`) | `event.manage` oder Veranstalter |
| `POST` | `/api/v1/events/{eventId}/drinks/assign-sublist` | Subliste dem Event zuweisen (`AssignSublistRequest`) | `event.manage` oder Veranstalter |
| `PUT` | `/api/v1/events/{eventId}/drinks/{eventDrinkId}` | Eventgetränk ändern (`UpdateEventDrinkRequest`) | `event.manage` oder Veranstalter |
| `DELETE` | `/api/v1/events/{eventId}/drinks/{eventDrinkId}` | Eventgetränk entfernen | `event.manage` oder Veranstalter |

### 5.1. Speisenkatalog (`FoodCatalogController`)
| Methode | Pfad | Beschreibung | Berechtigung |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/food` | Speisen der Gruppe (Filter `active`); ohne `catalog.approve` nur aktive | Mitglied |
| `GET` | `/api/v1/food/{id}` | Eine Speise (`FoodDto`) | Mitglied |
| `POST` | `/api/v1/food` | Speise anlegen (`CreateFoodRequest`) | `catalog.approve` |
| `PUT` | `/api/v1/food/{id}` | Speise ändern (`UpdateFoodRequest`) | `catalog.approve` |

### 5.2. Eventspeisen (`EventFoodController`)
| Methode | Pfad | Beschreibung | Berechtigung |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/events/{eventId}/food` | Speisen des Events (`List<EventFoodDto>`) | Teilnehmende, Veranstalter, `event.manage` |
| `POST` | `/api/v1/events/{eventId}/food` | Speise zum Event hinzufügen (`AddEventFoodRequest` mit `price`, `costPrice`, `tabletEnabled`) | `event.manage` oder Veranstalter |
| `PUT` | `/api/v1/events/{eventId}/food/{eventFoodId}` | Eventspeise ändern (`UpdateEventFoodRequest`) | `event.manage` oder Veranstalter |
| `DELETE` | `/api/v1/events/{eventId}/food/{eventFoodId}` | Speise aus dem Event entfernen | `event.manage` oder Veranstalter |

### 5.3. Moments & Rituale (`MomentController`, `MomentConfigController`)
| Methode | Pfad | Beschreibung | Berechtigung |
| :--- | :--- | :--- | :--- |
Wer einen Moment sieht: Sichtbarkeit `group` (Standard, ohne Event immer) alle Mitglieder der Gruppe; `event` nur Teilnehmende und Veranstalter des verknüpften Events. `event.manage` sieht alle Moments.

| Methode | Pfad | Beschreibung | Berechtigung |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/moments` | Laufende Moments; `?eventId=` nur die eines Events | Mitglied; Liste nach Sichtbarkeit gefiltert |
| `POST` | `/api/v1/moments` | Moment starten (`StartMomentRequest`: `topicType` Pflicht, `title` optional, optional `eventId` und `visibility`) | Mitglied; mit Event: Teilnehmende, Veranstalter, `event.manage` |
| `GET` | `/api/v1/moments/{momentId}` | Moment mit Antworten | sieht den Moment |
| `POST` | `/api/v1/moments/{momentId}/responses` | Antwort oder Reaktion abgeben (`SubmitMomentResponseRequest`) | wie oben |
| `GET` | `/api/v1/moments/{momentId}/map` | GeoJSON FeatureCollection mit freigegebenen Standorten (RFC 7946) | wie oben |
| `POST` | `/api/v1/moments/{momentId}/complete` | Moment abschließen | Ersteller, Veranstalter des Events, `event.manage` |
| `GET` | `/api/v1/moments/history` | Abgeschlossene Moments; `?eventId=` nur die eines Events | Mitglied; Liste nach Sichtbarkeit gefiltert |
| `POST` | `/api/v1/moments/{momentId}/media` | Foto (JPEG/PNG/GIF, bis 10 MB) oder Video (MP4/MOV, bis 60 s, bis 100 MB) als rohen Request-Körper hochladen (`Content-Type`, `Content-Length` Pflicht) | sieht den Moment |
| `GET` | `/api/v1/moments/{momentId}/media/{mediaId}/content` | Datei entschlüsselt abrufen, mit HTTP-Range (`206`) | wie oben |
| `DELETE` | `/api/v1/moments/{momentId}/media/{mediaId}` | Datei entfernen | Eigentümer; fremde Beiträge Veranstalter oder `event.manage` |
| `GET` | `/api/v1/moment-config` | Themen, Reaktionen (inkl. ausgemusterter) und Upload-Grenzen | Mitglied |
| `POST` / `PUT` | `/api/v1/moment-config/types`, `/types/{id}` | Thema (Moment-Typ) anlegen bzw. ändern oder ausmustern | `moments.manage` |
| `POST` / `PUT` | `/api/v1/moment-config/reactions`, `/reactions/{id}` | Reaktion anlegen bzw. ändern oder ausmustern | `moments.manage` |

### 6. Events & Gast-Einladungen (`EventController`, `InviteController`)
| Methode | Pfad | Beschreibung | Berechtigung |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/events` | Eigene und eingeladene Events mit eigener Zusage; mit `event.manage` alle Events der Gruppe | Mitglied |
| `POST` | `/api/v1/events` | Event anlegen (`CreateEventRequest`) | `event.create` |
| `GET` | `/api/v1/events/{id}` | Event-Details | Teilnehmende, Veranstalter, `event.manage` |
| `PUT` | `/api/v1/events/{id}` | Event ändern, Statuswechsel (`UpdateEventRequest`) | `event.manage` oder Veranstalter |
| `DELETE` | `/api/v1/events/{id}?scope=this\|following\|all` | Event endgültig löschen, nur vor Beginn (Entwurf, Veröffentlicht, Abgesagt) und ohne Buchungen, Runden oder Moments; `scope` nur bei Serien. Antwort `{ "deleted": n }` | `event.delete` oder Plattform-Admin |
| `GET` | `/api/v1/events/{id}/participants` | Teilnehmerliste | Teilnehmende, Veranstalter, `event.manage` |
| `POST` | `/api/v1/events/{id}/participants` | Teilnehmer hinzufügen (`AddParticipantRequest`) | `event.manage` oder Veranstalter |
| `POST` | `/api/v1/events/{id}/invitations` | Mitglieder einladen (`InviteMembersRequest`: `userIds` oder `allMembers`) | `event.manage` oder Veranstalter |
| `PUT` | `/api/v1/events/{id}/rsvp` | Eigene Antwort `accepted`, `maybe` oder `declined` (`RsvpRequest`) | Eingeladene |
| `DELETE` | `/api/v1/events/{id}/participants/{userId}` | Teilnehmer entfernen | `event.manage` oder Veranstalter |
| `GET` | `/api/v1/events/{eventId}/invites` | Gast-Einladungen des Events | `event.invites.manage` oder Veranstalter |
| `POST` | `/api/v1/events/{eventId}/invites` | Gast-Einladungslink erzeugen (`CreateInviteRequest`) | `event.invites.manage` oder Veranstalter |
| `DELETE` | `/api/v1/events/{eventId}/invites/{inviteId}` | Gast-Einladung widerrufen | `event.invites.manage` oder Veranstalter |
| `POST` | `/api/v1/invites/accept` | Gast-Einladung einlösen (`AcceptInviteRequest`) | Öffentlich |

### 6.1. Einladungslinks in die Gruppe (`MemberInviteController`)
| Methode | Pfad | Beschreibung | Berechtigung |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/member-invites` | Einladungslink erzeugen (`CreateMemberInviteRequest`) | `members.invite` |
| `GET` | `/api/v1/member-invites` | Einladungslinks der Gruppe | `members.invite` |
| `DELETE` | `/api/v1/member-invites/{inviteId}` | Einladungslink widerrufen | `members.invite` |
| `POST` | `/api/v1/member-invites/preview` | Gruppe und Gültigkeit eines Links prüfen | Öffentlich |
| `POST` | `/api/v1/member-invites/register` | Neues Konto anlegen und beitreten (mit AGB-Zustimmung) | Öffentlich |
| `POST` | `/api/v1/member-invites/join` | Mit bestehendem Konto beitreten | Angemeldet |

Fachlich: [Einladungslinks](../domains/member-invites.md).

### 7. Chat & Benachrichtigungen (`ChatController`, `ConversationController`, `NotificationController`)
| Methode | Pfad | Beschreibung | Berechtigung |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/events/{eventId}/chat` | Event-Chat (`ConversationDto`) | Teilnehmende, Veranstalter, `event.manage`, `chat.moderate` |
| `GET` / `POST` | `/api/v1/events/{eventId}/chat/messages` | Nachrichten lesen bzw. senden (`SendMessageRequest`) | wie oben |
| `GET` | `/api/v1/events/{eventId}/chat/conversations/{conversationId}` | Einzelne Unterhaltung des Events | wie oben |
| `GET` / `POST` | `/api/v1/events/{eventId}/chat/conversations/{conversationId}/messages` | Nachrichten dieser Unterhaltung | wie oben |
| `GET` / `POST` | `/api/v1/events/{eventId}/chat/guest/messages` | Nachrichten als Gast lesen bzw. senden | Gast (`X-Guest-Token`) |
| `GET` | `/api/v1/chats` | Alle eigenen Chats in einer Liste: Gruppen-, Event- und laufende Moment-Chats (24 h, mit `momentId`, `expiresAt`) aller eigenen Gruppen (mit `stammtischId`, `stammtischName`) und Direktnachrichten, neueste Nachricht zuerst; `lastMessage.mediaKind` (`image`/`video`) bei Fotos/Videos; ohne gewählte Gruppe | Angemeldet |
| `GET` | `/api/v1/chats/unread-count` | Ungelesene Nachrichten über alle Chats dieser Liste | Angemeldet |
| `GET` | `/api/v1/conversations` | Eigene Unterhaltungen der Gruppe (Gruppenchat, Event-Chats) | Mitglied |
| `GET` | `/api/v1/conversations/unread-count` | Ungelesene Nachrichten der Gruppe plus aller Direktnachrichten | Mitglied |
| `GET` | `/api/v1/conversations/club` | Gruppenchat | Mitglied |
| `PUT` | `/api/v1/conversations/club/pin` | Infotafel im Gruppenchat setzen (`PinNoteRequest`) | `chat.moderate` oder `event.manage` |
| `GET` / `POST` | `/api/v1/conversations/{conversationId}/messages` | Nachrichten lesen bzw. senden; `SendMessageRequest.mediaIds` (bis 4) hängt hochgeladene Fotos/Videos an, Text ist dann freiwillig; Antwort mit `media` | Mitglied der Unterhaltung |
| `POST` | `/api/v1/conversations/{conversationId}/media` | Foto (JPEG/PNG/GIF, 10 MB) oder Video (MP4/MOV, 60 s, 100 MB) als rohen Körper hochladen (`Content-Type`, `Content-Length`); `201` mit `ChatMediaDto`; bis zum Senden nur für den Eigentümer sichtbar, ungesendet nach 6 h gelöscht | Mitglied der Unterhaltung |
| `GET` | `/api/v1/conversations/{conversationId}/media/{mediaId}/content` | Foto/Video entschlüsselt, mit HTTP-Range (`206`) | Mitglied der Unterhaltung |
| `POST` | `/api/v1/conversations/{conversationId}/read` | Als gelesen markieren | Mitglied der Unterhaltung |
| `POST` | `/api/v1/conversations/{conversationId}/typing` | „schreibt gerade…“ an die anderen Lesenden (`204`, höchstens alle 2 s je Person) | Mitglied der Unterhaltung |
| `POST` | `/api/v1/conversations/{conversationId}/messages/{messageId}/reactions` | Reaktion setzen oder entfernen | Mitglied der Unterhaltung |
| `GET` | `/api/v1/direct-conversations` | Eigene Direktnachrichten über alle Gruppen | Angemeldet |
| `GET` | `/api/v1/direct-conversations/unread-count` | Ungelesene Direktnachrichten | Angemeldet |
| `POST` | `/api/v1/direct-conversations` | Gespräch beginnen oder bestehendes liefern (`StartDirectConversationRequest`) | Freunde oder gemeinsame Gruppe |
| `GET` / `POST` | `/api/v1/direct-conversations/{conversationId}/messages` | Nachrichten lesen bzw. senden (senden nur mit Freundschaft oder gemeinsamer Gruppe); `mediaIds` wie oben | Beteiligte |
| `POST` | `/api/v1/direct-conversations/{conversationId}/media` | Foto oder Video hochladen, Grenzen wie oben | Beteiligte mit Schreibrecht |
| `GET` | `/api/v1/direct-conversations/{conversationId}/media/{mediaId}/content` | Foto/Video entschlüsselt, mit HTTP-Range | Beteiligte |
| `POST` | `/api/v1/direct-conversations/{conversationId}/read` | Als gelesen markieren | Beteiligte |
| `POST` | `/api/v1/direct-conversations/{conversationId}/typing` | „schreibt gerade…“ an das Gegenüber (`204`) | Beteiligte mit Schreibrecht |
| `POST` | `/api/v1/direct-conversations/{conversationId}/messages/{messageId}/reactions` | Reaktion setzen oder entfernen | Beteiligte |
| `GET` | `/api/v1/notifications` | Eigene Mitteilungen | Angemeldet |
| `GET` | `/api/v1/personal-notifications` | Alles Ungelesene über alle eigenen Gruppen für Push: Mitteilungen, Gruppen- und Event-Chats, Direktnachrichten, Freundschaftsanfragen, frisch angenommene Anfragen; Einträge aus Gruppen tragen `stammtischId` (ohne Gruppe) | Angemeldet |
| `GET` | `/api/v1/live` | Live-Verbindung (`text/event-stream`): Signale `ready`, `ping`, `chat`, `direct`, `read`, `notification` ohne Inhalt; endet nach 10 Minuten (ohne Gruppe) | Angemeldet |
| `GET` | `/api/v1/notifications/unread-count` | Anzahl ungelesener Mitteilungen | Angemeldet |
| `POST` | `/api/v1/notifications/read-all` | Alle als gelesen markieren | Angemeldet |
| `POST` | `/api/v1/notifications/{notificationId}/read` | Eine Mitteilung als gelesen markieren | Angemeldet |
| `GET` | `/api/v1/notifications/vapid-public-key` | Öffentlicher VAPID-Schlüssel | Angemeldet |
| `GET` / `POST` | `/api/v1/notifications/subscriptions` | Eigene Web-Push-Abos lesen bzw. anlegen | Angemeldet |
| `DELETE` | `/api/v1/notifications/subscriptions/{subscriptionId}` | Web-Push-Abo entfernen | Angemeldet |
| `GET` | `/api/v1/notifications/devices/service` | Ob der Server die iOS-App erreicht (`enabled`) und über welches Firebase-Projekt (`projectId`; `null` bei Weiterleitung) | Angemeldet |
| `POST` | `/api/v1/notifications/devices` | Gerät mit der iOS-App für Mitteilungen anmelden oder auffrischen (`platform` `ios`, `token`, `p256dh`, `auth`, `appVersion`) | Angemeldet |
| `POST` | `/api/v1/push-relay` | Verschlüsselte Mitteilung eines anderen Servers an ein Gerät weiterreichen (`fid`, `enc`, `topic`, `ttlSeconds`); nur mit `PUSH_RELAY_ENABLED`. `202` angenommen, `410` Gerät gibt es nicht mehr, `502` Firebase lehnt ab | Öffentlich |
| `POST` | `/api/v1/notifications/devices/remove` | Eigenes Gerät abmelden (`token` im Rumpf) | Angemeldet |
| `POST` | `/api/v1/notifications` | Mitteilung an ein Mitglied senden (`SendNotificationRequest`) | `notifications.broadcast` |
| `POST` | `/api/v1/notifications/broadcast` | Mitteilung an alle Mitglieder der Gruppe (`BroadcastNotificationRequest`) | `notifications.broadcast` |

Neue Nachrichten meldet `GET /api/v1/live` sofort; ohne Live-Verbindung fragt die App regelmäßig ab.


### 7a. Kalender und Freunde (`CalendarController`, `FriendController`)
Gruppenübergreifend und ohne gewählte Gruppe, siehe [Kalender, Freunde und Direktnachrichten](../domains/kalender-freunde-direktnachrichten.md).

| Methode | Pfad | Beschreibung | Berechtigung |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/calendar?from=…&to=…` | Sichtbare Events und Moments aller eigenen Gruppen (`CalendarDto`), höchstens 400 Tage | Angemeldet |
| `GET` | `/api/v1/friends` | Freunde und offene Anfragen (`FriendsOverviewDto`) | Angemeldet |
| `GET` | `/api/v1/friends/contacts` | Personen aus den eigenen Gruppen und Freunde (`FriendContactDto`) | Angemeldet |
| `POST` | `/api/v1/friends/requests` | Freundschaftsanfrage senden (`FriendRequestRequest`) | gemeinsame Gruppe |
| `POST` | `/api/v1/friends/requests/{userId}/accept` | Anfrage annehmen | Angefragte Person |
| `DELETE` | `/api/v1/friends/{userId}` | Anfrage ablehnen oder zurückziehen, Freundschaft beenden | Beteiligte |
### 7b. Melden und Blockieren (`ModerationController`)
Siehe [Melden und Blockieren](../domains/melden-und-blockieren.md). `/api/v1/blocks` läuft ohne gewählte Gruppe.

| Methode | Pfad | Beschreibung | Berechtigung |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/blocks` | Eigene blockierte Personen (`BlockedUserDto`) | Angemeldet |
| `PUT` | `/api/v1/blocks/{userId}` | Person blockieren; beendet eine Freundschaft | Person bekannt (gemeinsame Gruppe, Freundschaft oder Direktchat) |
| `DELETE` | `/api/v1/blocks/{userId}` | Blockierung aufheben | Angemeldet |
| `POST` | `/api/v1/conversations/{conversationId}/messages/{messageId}/report` | Chatnachricht melden (`CreateReportRequest`) | Chat lesbar, fremde Nachricht |
| `POST` | `/api/v1/moments/{momentId}/report` | Moment melden | Moment sichtbar, fremder Moment |
| `POST` | `/api/v1/moments/{momentId}/responses/{responseId}/report` | Antwort auf einen Moment melden | Moment sichtbar, fremde Antwort |
| `POST` | `/api/v1/direct-conversations/{conversationId}/messages/{messageId}/report` | Direktnachricht melden | Teilnehmende, fremde Nachricht |
| `GET` | `/api/v1/reports?all=` | Meldungen der Gruppe (`ReportDto`), mit `all=true` auch erledigte | `chat.moderate` oder `members.manage` |
| `GET` | `/api/v1/reports/open-count` | Zahl offener Meldungen (`{ open }`, sonst 0) | Angemeldet |
| `POST` | `/api/v1/reports/{reportId}/resolve` | Erledigen (`ResolveReportRequest`: `removed` oder `dismissed`) | `chat.moderate` oder `members.manage` |
| `GET` | `/api/v1/platform/reports?all=` | Meldungen zu Direktnachrichten | Plattform-Admin |
| `POST` | `/api/v1/platform/reports/{reportId}/resolve` | Meldung zu einer Direktnachricht erledigen | Plattform-Admin |

### 8. Bilder, Statistik & Audit-Logs (`ImageController`, `StatisticsController`, `AuditLogController`)
| Methode | Pfad | Beschreibung | Berechtigung |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/images` | Bilder nach `purpose` und `targetId` | Mitglied |
| `POST` | `/api/v1/images` | Bild hochladen (`multipart/form-data`, `purpose`, `targetId`); wird verschlüsselt gespeichert | Mitglied |
| `GET` | `/api/v1/images/{id}` | Bildmetadaten; die URL zeigt auf `/content`, nicht direkt auf S3 | Mitglied |
| `GET` | `/api/v1/images/{id}/content` | Entschlüsselte Bilddaten | Mitglied |
| `DELETE` | `/api/v1/images/{id}` | Bild löschen | Eigentümer, `event.manage` oder `catalog.approve` |
| `GET` | `/api/v1/statistics` | Kennzahlen der Gruppe im Zeitraum (`period=30\|90\|year` oder `zeitraum=30\|90\|jahr`, Standard 90), eigene Platzierung | Mitglied |
| `GET` | `/api/v1/statistics/me` | Eigene Statistik über alle eigenen Gruppen (`zeitraum`); ohne gewählte Gruppe | angemeldet |
| `GET` | `/api/v1/statistics/events` | Übergreifende Event-Statistik über alle sichtbaren Events der eigenen Gruppen, ohne fremde Namen (`zeitraum`); ohne gewählte Gruppe | angemeldet |
| `GET` | `/api/v1/statistics/group-events` | Events der Gruppe zusammengefasst und im Vergleich (`zeitraum`) | Mitglied |
| `GET` | `/api/v1/statistics/features` | Je Funktion ausgelöst und beantwortet (`zeitraum`) | Mitglied |
| `POST` | `/api/v1/statistics/foreign-drinks` | Fremdgetränk nur für die Statistik erfassen, ohne Buchung und ohne Event (`{ barcode }` oder `{ drinkId }` + `Idempotency-Key`); `409 statistics_disabled` bei ausgeschalteter Statistik, `409 credit_purchase_at_event` bei Teilnahme an einem laufenden Event mit Selbstbedienung | `purchase.self` |
| `DELETE` | `/api/v1/statistics/foreign-drinks/{id}` | Eigenes Fremdgetränk innerhalb von 10 Minuten entfernen (`204`) | `purchase.self` |
| `GET` | `/api/v1/events/{id}/statistics` | Statistik eines Events | wer das Event sehen darf |
| `GET`, `PUT` | `/api/v1/me/statistics-settings` | Schalter „Meine Statistik erfassen“ (`{ "enabled": true }`) | angemeldet |
| `DELETE` | `/api/v1/me/statistics` | Eigene Statistikdaten in allen Gruppen löschen; Audit-Eintrag | angemeldet |
| `GET` | `/api/v1/stammtisch/statistics-settings` | Schalter „Statistik in dieser Gruppe“ lesen | Mitglied |
| `PUT` | `/api/v1/stammtisch/statistics-settings` | Schalter der Gruppe setzen; Audit-Eintrag | `stammtisch.manage` |
| `DELETE` | `/api/v1/stammtisch/statistics` | Statistikdaten der Gruppe löschen; Audit-Eintrag | `stammtisch.manage` |
| `GET` | `/api/v1/audit-logs` | Revisionsprotokoll mit Filtern `targetEntity`, `action`, `actorId`, `targetId`; sichtbare Bereiche hängen von `audit.read`, `audit.read.all` und der Vorstandsrolle ab | `audit.read` |

### 9. Gruppen, Datenexport & Getränkedatenbank (`StammtischController`, `StammtischExportController`, `DrinkLibraryController`)

Alle fachlichen Endpunkte oben gelten für die gewählte Gruppe. Der BFF setzt dafür
den Header `X-Stammtisch-Id` aus dem HttpOnly-Cookie `vereint.stammtisch`; fehlt
er bei mehreren Mitgliedschaften, antwortet der Fachservice mit
`409 stammtisch_required`, ohne Mitgliedschaft mit `403 stammtisch_access_denied`.
Fachlich: [Gruppen](../domains/stammtische.md).

| Methode | Pfad | Beschreibung | Berechtigung |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/stammtische` | Eigene Gruppen auflisten | Angemeldet |
| `POST` | `/api/v1/stammtische` | Weitere eigene Gruppe eröffnen (höchstens `SIGNUP_MAX_OWNED`) | Angemeldet |
| `POST` | `/api/v1/signup` | Gruppe und Konto in einem Schritt eröffnen (öffentlich, je IP begrenzt, `SIGNUP_ENABLED`) | Öffentlich |
| `GET` | `/api/v1/stammtisch` | Gewählte Gruppe mit eigenen Rechten | Mitglied |
| `PUT` | `/api/v1/stammtisch` | Gruppe umbenennen | `stammtisch.manage` |
| `POST` | `/api/v1/stammtisch/leave` | Gruppe verlassen | Mitglied |
| `GET` | `/api/v1/stammtisch/members/{id}/removal` | Vorschau vor dem Entfernen: Guthaben, kommende Einladungen, `blockedReason` (`self`, `managerProtected`, `lastManager`) | `members.remove` oder `members.manage` |
| `POST` | `/api/v1/stammtisch/members/{id}/removal` | Person aus der Gruppe entfernen; Body `{ "confirmBalance": true }` nötig bei offenem Guthaben (sonst `400 member_removal_balance_open`) | `members.remove` oder `members.manage` |
| `PUT` / `DELETE` | `/api/v1/stammtisch/image` | Bild der Gruppe setzen oder entfernen (PNG/JPEG/GIF bis 5 MB) | `stammtisch.manage` |
| `GET` | `/api/v1/stammtische/{id}/image` | Bild einer Gruppe | Mitglied dieser Gruppe |
| `GET` | `/api/v1/stammtisch/roles` | Rollen der Gruppe | `roles.manage` oder `members.read` |
| `POST` / `PUT` / `DELETE` | `/api/v1/stammtisch/roles`, `/api/v1/stammtisch/roles/{id}` | Eigene Rollen anlegen, ändern, löschen (Systemrollen nicht löschbar) | `roles.manage` |
| `GET` | `/api/v1/stammtisch/export` | Alle Daten der Gruppe als JSON (ohne Bilder und Videos) | `stammtisch.manage` |
| `GET` | `/api/v1/drink-library` | Gemeinsame Getränkedatenbank durchsuchen (Name oder Barcode) | Angemeldet |
| `GET` | `/api/v1/drink-library/{id}` | Eintrag der Getränkedatenbank | Angemeldet |
| `PUT` / `DELETE` | `/api/v1/drink-library/{id}` | Eintrag ändern oder löschen | Plattform-Admin |
| `POST` | `/api/v1/drinks/{id}/share-to-library` | Eigenes freigegebenes Getränk in die Datenbank teilen | `catalog.approve` |
| `GET` / `POST` | `/api/v1/platform/stammtische` | Alle Gruppen auflisten, Gruppe anlegen | Plattform-Admin |
| `PUT` | `/api/v1/platform/stammtische/{id}` | Gruppe umbenennen oder archivieren | Plattform-Admin |
