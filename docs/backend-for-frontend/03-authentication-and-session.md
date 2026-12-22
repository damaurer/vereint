# 🔑 03. Authentifizierung, Session & OIDC

Dieses Kapitel beschreibt die serverseitige Authentifizierung über OpenID Connect (OIDC) und PKCE gegen Keycloak, das kryptografische Session-Management mit AES-256-GCM und HKDF, den automatischen Token-Refresh, den Logout-Ablauf sowie Sicherheitsmechanismen gegen Open Redirects und Token-Leaks.

---

## 🔄 OIDC Authorization Code Flow mit PKCE

Um Tokens vor dem Zugriff im Browser zu schützen, wickelt der Express-Server den OIDC Authorization Code Flow nach RFC 7636 (*Proof Key for Code Exchange*) vollständig serverseitig ab.

```mermaid
sequenceDiagram
  autonumber
  actor User as Benutzer / Browser
  participant BFF as Express BFF (/api/auth)
  participant Keycloak as Keycloak IDP
  participant Spring as Spring Boot Backend

  User->>BFF: GET /api/auth/login?returnTo=/app
  Note over BFF: 1. pkce.generateCodeVerifier(32) -> 43 Zeichen<br/>2. pkce.generateCodeChallenge(verifier, 'S256')<br/>3. pkce.generateOAuthState(24) & random Nonce<br/>4. setOidcStateCookie(__oidc_state, 10 Min)
  BFF-->>User: 302 Redirect zu Keycloak Auth URL
  
  User->>Keycloak: Login im Keycloak Web-Formular
  Keycloak-->>User: 302 Redirect zu BFF /api/auth/callback?code=...&state=...
  
  User->>BFF: GET /api/auth/callback?code=...&state=...
  Note over BFF: 5. State-Vergleich gegen __oidc_state Cookie<br/>6. exchangeCodeForTokens(code, verifier)
  BFF->>Keycloak: POST /protocol/openid-connect/token (code + code_verifier + client_secret)
  Keycloak-->>BFF: 200 OK (access_token, id_token, refresh_token)
  
  Note over BFF: 7. verifyIdToken(id_token, nonce) via jose & JWKS<br/>8. createSessionFromTokens -> encryptSessionData (AES-256-GCM)<br/>9. setSessionCookie (vereint_session)<br/>10. clearOidcStateCookie
  BFF-->>User: 302 Redirect zu /app (mit HttpOnly Cookie)
```

### Die Phasen des Ablaufs im Detail:

1. **Login-Start (`handleLogin`)**:
   - `resolveSafeReturnTo`: Prüft das Ziel gegen `KNOWN_APP_PREFIXES`.
   - `generateCodeVerifier(32)`: Erzeugt 32 Bytes Zufallsdaten, base64url-kodiert (43 Zeichen, RFC 7636).
   - `generateCodeChallenge(verifier, 'S256')`: Berechnet den SHA-256-Hash des Verifiers.
   - `generateOAuthState(24)` & `nonce`: Schutz gegen CSRF und Replay-Angriffe.
   - `setOidcStateCookie`: Legt den State (`OidcTransactionState`) verschlüsselt/geschützt im Cookie `__oidc_state` ab (Lebensdauer: 10 Minuten = 600 Sekunden).
   - `302 Redirect` auf Keycloaks `/protocol/openid-connect/auth`.

2. **Callback-Verarbeitung (`handleCallback`)**:
   - Liest `code` und `state` aus Query oder Body.
   - Liest `__oidc_state` aus dem Cookie und validiert:
     - Übereinstimmung von `state`.
     - Gültigkeitsdauer (`OIDC_STATE_MAX_AGE_MS = 600.000 ms`).
   - `exchangeCodeForTokens`: Sendet `code` und `code_verifier` an Keycloaks Token-Endpunkt unter Verwendung des `KEYCLOAK_CLIENT_SECRET`.
   - `verifyIdToken`: Prüft Signatur gegen Keycloaks JWKS-Zertifikate (`/protocol/openid-connect/certs`), validiert `iss`, `aud` (Client-ID), `exp` und gleicht den `nonce`-Claim ab.
   - `createSessionFromTokens`: Verschlüsselt die Tokens und Identitätsdaten, setzt das Session-Cookie und löscht das State-Cookie.
   - Leitet den Benutzer auf das sichere Ziel (`returnTo`) weiter.

---

## 🗺️ Auth-Routen & Endpunkte

Alle Routen werden in `webservice/src/server/routes/auth.routes.ts` definiert und sind in `server.ts` unter drei Präfixen gemountet:
- `/api/auth`
- `/oauth2/authorization`
- `/login/oauth2/code`

| Methode | Pfad | Beschreibung | Statuscodes & Verhalten |
| :--- | :--- | :--- | :--- |
| `GET` | `/login` | Startet den OIDC/PKCE Login-Flow. | `302 Redirect` zur Keycloak Login-Maske. |
| `GET`, `POST` | `/callback` | Verarbeitet den Authorization-Code von Keycloak. | `302 Redirect` zum `returnTo`-Pfad (bei HTML-Accept) oder `200 OK` JSON; `400` / `302 /auth/error?error=...` bei ungültigem State/Code. |
| `GET` | `/keycloak` | Kombinierter Endpunkt: Verarbeitet Callback bei Vorhandensein von `code`/`error`, sonst Login-Start. | `302 Redirect`. |
| `GET` | `/me` | Liefert die Identität der aktuellen Session samt gewählter Gruppe. | `200 OK` mit JSON `{ authenticated: true, identity: { subject, displayName, roles, boardRole, permissions, stammtisch, memberships, platformAdmin, appContexts } }` oder `401 Unauthorized` (`oidc_session_expired`). Rollen und Rechte stammen aus der Gruppe (`/api/v1/auth/access`); ein Gruppen-Cookie ohne Mitgliedschaft wird gelöscht. |
| `POST` | `/stammtisch` | Wählt die Gruppe der Session (`{ stammtischId }`, `null` hebt die Wahl auf). | `204` und Cookie `vereint.stammtisch`; `403 stammtisch_access_denied` ohne Mitgliedschaft; `400` bei ungültiger Id; `503`, wenn der Fachservice nicht antwortet. |
| `GET` | `/session` | Alias für `/me`. | Identisch zu `/me`. |
| `POST` | `/session` | **Legacy-Endpunkt**: Früherer Firebase-Session-Endpunkt. | **`410 Gone`** (`legacy_session_endpoint`). Token-Austausch erfolgt ausschließlich über OIDC. |
| `GET`, `POST` | `/logout` | Beendet die Session, invalidiert Caches und stößt Backchannel-Logout an. | `302 Redirect` zu Keycloak End-Session URL mit Weiterleitung auf `/auth/logged-out` (bei `?redirect=true` oder HTML GET) bzw. `200 OK` JSON `{ success: true, backchannelLogout: boolean }`. |

---

## 🍪 Session-Cookie & Verschlüsselung (`session.service.ts`)

Der BFF speichert Session-Zustände **ausschließlich** serverseitig verschlüsselt im Cookie des Browsers.

```text
[Key-Version (k + 8 Hex)]:[IV (12 Byte Base64URL)]:[AuthTag (16 Byte Base64URL)]:[Ciphertext (Base64URL)]
```

### Kryptografische Details:
1. **Algorithmus**: `AES-256-GCM` (authentifizierte Verschlüsselung).
2. **Schlüsselableitung (HKDF)**:
   - Hash-Funktion: `SHA-256`
   - Info-String: `vereint.session.cookie.v1`
   - Salt: `vereint.session.hkdf.salt`
   - Schlüssellänge: 32 Byte (256 Bit)
3. **Schlüsselversionierung & Rotation**:
   - Die Version wird deterministisch aus dem Secret abgeleitet: `k` gefolgt von den ersten 8 Zeichen des SHA-256-Hashes (`sessionKeyVersion`).
   - Beim Entschlüsseln wird zuerst der aktuelle Schlüssel (`SESSION_SECRET_CURRENT`) geprüft.
   - Falls `SESSION_SECRET_PREVIOUS` konfiguriert ist, werden Cookies mit dem vorherigen Schlüssel ebenfalls transparent entschlüsselt. So können Secrets ohne Sessionverlust für eingeloggte Benutzer rotiert werden.

### Cookie-Chunking (`cookie.service.ts`):
Browser begrenzen einzelne Cookies auf maximal 4 KB. Da Access-, Refresh- und ID-Tokens zusammen diese Grenze überschreiten können:
- **Chunk-Größe (`SESSION_COOKIE_CHUNK_SIZE`)**: `3072` Zeichen.
- **Max. Chunks (`MAX_SESSION_COOKIE_CHUNKS`)**: `6`.
- **Max. Gesamtkapazität (`MAX_SESSION_COOKIE_BYTES`)**: `18.432` Bytes (18 KB).
- **Namensschema**: `vereint_session` (Teil 0), `vereint_session.1`, `vereint_session.2` bis `vereint_session.5`.
- **Cookie-Attribute**: `Path=/; HttpOnly; SameSite=Lax; Secure (in Prod); Max-Age=...`, nie `Domain`.

### Cookie-Namen mit `__Host-`

Mit `SESSION_COOKIE_SECURE=true` und einer `PUBLIC_BASE_URL` mit `https://`
(Produktion, E2E) tragen alle Cookies des BFF das Präfix `__Host-`:
`__Host-vereint_session` (und `.1` bis `.5`), `__Host-oidc_state` und
`__Host-vereint.stammtisch`. Browser nehmen solche Cookies nur mit `Secure`,
`Path=/` und ohne `Domain` an. Andere Anwendungen unter derselben Domain können
sie daher weder setzen noch überschreiben. Lokal unter `http://localhost`
bleiben die Namen ohne Präfix (`vereint_session`, `__oidc_state`,
`vereint.stammtisch`).

- **Ungültige Kodierung**: Ein Cookie mit kaputter Prozent-Kodierung (etwa
  `vereint_session=%E0`) zählt als nicht vorhanden. Die Anfrage läuft ohne
  Session weiter (Login-Seite bzw. `401`), nicht in einen `500`.
- **Umstellung bestehender Sitzungen**: Fehlt `__Host-vereint_session`, liest
  `verifyRequestSession` einmalig die Session unter dem alten Namen, schreibt sie
  unter dem neuen Namen und löscht die alten Teil-Cookies. Ebenso übernimmt
  `attachIdentity` ein altes `vereint.stammtisch` nach `__Host-vereint.stammtisch`.
  Ein Cookie unter dem alten Namen zählt nur, solange kein neues existiert.
  Ein laufender Login (`__oidc_state`) wird nicht übernommen: Wer genau während
  der Umstellung auf der Keycloak-Seite stand, meldet sich erneut an.

---

## ⏳ Sitzungsdauer: 30 Tage ohne Nutzung

Angemeldet bleibt, wer Vereint mindestens einmal in 30 Tagen nutzt. Erst nach
30 Tagen ohne Nutzung (oder spätestens 365 Tage nach dem Login) ist eine neue
Anmeldung nötig. Abmelden beendet die Session sofort.

| Ebene | Wert | Wirkung |
| :--- | :--- | :--- |
| BFF `SESSION_DURATION_DAYS` | `30` | `expiresAt` der Session und `Max-Age` des Cookies. Bei jedem Token-Refresh neu berechnet: `min(jetzt + 30 Tage, Login + 365 Tage)` (`sessionExpiresAt`). |
| BFF `SESSION_MAX_LIFESPAN_DAYS` | `365` | Obergrenze ab `createdAt`, auch bei täglicher Nutzung. |
| Keycloak `ssoSessionIdleTimeout` (+ `…RememberMe`) | `2592000` s (30 Tage) | Gültigkeit des Refresh-Tokens ohne Nutzung. Jede Erneuerung setzt sie zurück. |
| Keycloak `ssoSessionMaxLifespan` (+ `…RememberMe`) | `31536000` s (365 Tage) | Absolutes Ende der Keycloak-Session. |
| Keycloak `clientSessionIdleTimeout` / `clientSessionMaxLifespan` | `0` | Erben die SSO-Werte. |
| Keycloak `rememberMe` | `false` | Kein Häkchen „Angemeldet bleiben“ auf der Anmeldeseite: Das App-Cookie ist immer dauerhaft, das Häkchen hätte nur Keycloaks eigenes Cookie betroffen. |
| Keycloak `accessTokenLifespan` | `300` s | Unverändert kurz; der BFF erneuert es bei Nutzung im Hintergrund. |

Weil das Access-Token nur fünf Minuten gilt, erneuert der BFF es bei jeder
Nutzung nach spätestens fünf Minuten. Dabei schreibt er das Cookie mit neuem
`Max-Age` und schiebt das Ende um 30 Tage nach hinten. Ohne Nutzung läuft das
Cookie im Browser und das Refresh-Token in Keycloak nach 30 Tagen ab. Liegen
BFF- und Keycloak-Werte auseinander, gilt der kürzere: Ist Keycloak kürzer
eingestellt, scheitert der Refresh und die Person wird früher abgemeldet.

Sicherheit: Tokens liegen weiter nur verschlüsselt im `HttpOnly`-,
`Secure`-, `SameSite=Lax`-Cookie (`__Host-` unter HTTPS); Refresh-Tokens werden
bei jeder Erneuerung rotiert (`revokeRefreshToken`, `refreshTokenMaxReuse` 0).
Wer Rollen verliert oder in Keycloak deaktiviert wird, verliert den Zugang
spätestens beim nächsten Refresh nach fünf Minuten. Sitzungen einer Person
beendet die Keycloak-Verwaltung unter *Users → Sessions* sofort.

Kiosk-Geräte (`/tablet`) nutzen dieselbe Session. Ein Thekengerät, das
mindestens einmal im Monat läuft, bleibt angemeldet; nach 365 Tagen meldet es
sich einmal neu an.

---

## ⚡ Token-Refresh & Nebenläufigkeitssperre

Der Access-Token-Ablauf wird bei jeder Anfrage in `attachIdentity` / `verifyRequestSession` geprüft.

```mermaid
graph TD
  A[Request trifft ein] --> B{Access-Token abgelaufen oder in Grace Period?}
  B -- Nein --> C[Session gültig -> Request weiterleiten]
  B -- Ja (Restlaufzeit <= 30s) --> D{Läuft bereits ein Refresh für diese sessionId?}
  D -- Ja --> E[Warte auf bestehenden Refresh Promise]
  D -- Nein --> F[inFlightRefreshes.set: Refresh Token an Keycloak senden]
  F --> G[Keycloak liefert neue Tokens]
  G --> H[Session verschlüsseln & Set-Cookie aktualisieren]
  H --> I[inFlightRefreshes.delete]
  E --> J[Aktualisierte Session übernehmen]
  I --> C
  J --> C
```

- **Karenzzeit (`REFRESH_GRACE_MS`)**: `30.000 ms` (30 Sekunden). Läuft das Access-Token innerhalb der nächsten 30 Sekunden ab, wird es vorzeitig erneuert.
- **Serialisierung via `inFlightRefreshes`**: Parallele Anfragen derselben Session teilen sich denselben Refresh-Vorgang über eine `Map<string, Promise<SessionData>>`. Dadurch werden Race Conditions und abgewiesene Refresh-Token-Rotationen in Keycloak zuverlässig verhindert.
- **Puffer für das gerade rotierte Token (`RECENT_REFRESH_TTL_MS`, 60 s)**: Anfragen, die der Browser noch mit dem alten Cookie losgeschickt hat (zweiter Tab, abgebrochene Antwort), bekommen 60 Sekunden lang die bereits erneuerte Session statt eines zweiten Refreshs, den Keycloak ablehnen würde. Schlüssel ist `sessionId` plus SHA-256 des alten Refresh-Tokens; Abmelden leert den Puffer der Session sofort.

---

## 🚪 Session-Zerstörung & Logout (`destroySession`)

Beim Aufruf von `/api/auth/logout`:
1. **Cache-Invalidierung**: `invalidateAccessDecision(sessionId)` verwirft sofort gecachte Rollenberechtigungen.
2. **Backchannel-Logout**: Der BFF sendet einen `POST`-Request an Keycloaks `/protocol/openid-connect/logout` mit `client_id`, `client_secret` und dem `refresh_token`.
3. **Cookie-Löschung**: Alle Session-Chunks (`vereint_session.*`, in Produktion `__Host-vereint_session.*` und die alten Namen) und State-Cookies werden mit `Max-Age=0` gelöscht. Das Gruppen-Cookie `vereint.stammtisch` bleibt bestehen; es gewährt ohne Session nichts.
4. **End-Session-Redirect**: Bei Browseraufrufen leitet der Server mit `id_token_hint` und `post_logout_redirect_uri` (`/auth/logged-out`) zu Keycloak weiter, um auch die Keycloak-SSO-Sitzung im Browser zu beenden. *Hinweis*: Bestehende Keycloak-Realms müssen die Redirect-URI `/auth/logged-out` erlauben (`post.logout.redirect.uris`), andernfalls lehnt Keycloak den End-Session-Redirect ab.

---

## 📱 Sitzung in der nativen App

Die Apps (`mobile/`, User-Agent `VereintApp/<Version>`) nutzen dieselben Cookies
und dieselbe Sitzungsdauer. iOS verwirft Cookies von WebViews gelegentlich;
deshalb legt die iOS-App die Session-Cookies zusätzlich in den Schlüsselbund und
schreibt sie beim Start zurück, wenn sie fehlen. Damit das eine beendete Sitzung
nicht wiederbelebt, setzt `clearSessionCookie` für diese User-Agents das Cookie
`vereint.signed-out=1` (ohne vertraulichen Inhalt): Steht es da, löscht die App
ihre Sicherung. Die nächste Anmeldung entfernt es wieder.

---

## 🛡️ Open-Redirect-Schutz (`redirect.ts`)

Rücksprungziele (`returnTo`, `returnUrl`) werden vor jedem Redirect strikt validiert:

- **Maximale Länge**: 512 Zeichen.
- **Erlaubte Zeichen**: Keine Whitespaces, Steuerzeichen oder Backslashes (`/[\\\s\u0000-\u0008\u000e-\u001f\u007f]/`).
- **Keine absoluten oder protokollrelativen URLs**: URLs wie `https://evil.com`, `//evil.com` oder `/\evil.com` werden abgewiesen.
- **Keine URL-Encoding-Tricks**: `%2f`, `%5c` etc. werden verworfen.
- **Positivliste (`KNOWN_APP_PREFIXES`)**: Der Pfad muss mit einem bekannten Anwendungspräfix beginnen (`/app`, `/dashboard`, `/profile`, `/wallet`, `/purchases`, `/scan`, `/events`, `/guest`, `/catalog`, `/sublists`, `/chat`, `/notifications`, `/moments`, `/board`, `/admin`, `/tablet`, `/invite/accept`, `/403`, `/404`). Statusseiten (`/auth/error`, `/auth/logged-out`) sind bewusst ausgeschlossen.

---

## 📝 Sicherheits-Logging (`security-log.ts`)

Sicherheitsrelevante Ereignisse werden strukturiert als JSON protokolliert:

- **Ereignistypen**: `oidc_callback`, `legacy_session_endpoint`, `auth_access_resolver`, etc.
- **Outcomes**: `'allowed' | 'denied' | 'failed'`.
- **Korrelations-ID**: Jedes Ereignis erhält eine UUIDv4 (`createCorrelationId`), die als `X-Request-Id` und `traceId` durchgereicht wird.
- **Leckschutz**: Die Funktion `sanitizeDetail` maskiert vertrauliche Daten (`access_token`, `refresh_token`, `id_token`, `code_verifier`, `client_secret`, `nonce`, etc.) automatisch mit `[redacted]`.
