# Vereint selbst betreiben

Dieses Repository liefert zwei Container-Images. Wie und wo sie laufen,
entscheidet der Betreiber; das Repository rollt nichts aus.

| Image | Inhalt | Port |
| :--- | :--- | :--- |
| `ghcr.io/damaurer/vereint-baseservice` | Fachservice (Spring Boot), REST-API, Liquibase-Migrationen | 8081 |
| `ghcr.io/damaurer/vereint-webservice` | Oberfläche (Angular SSR) und BFF mit Session-Cookie | 8080 |

Gebaut und mit Trivy geprüft werden beide nach jedem Merge auf `develop`,
`qs` oder `main` und bei Pull Requests nach `qs` und `main`. Nach einem
Merge auf `qs` oder `main` landen sie für `linux/amd64` und `linux/arm64` in
GitHub Packages, getaggt mit dem Commit (`<sha>`) und dem Branch-Namen
(`:main`, `:qs`). Ein Image wird nur neu gebaut, wenn sich sein Ordner
geändert hat; `:main` zeigt also immer auf den neuesten Stand beider Dienste,
der `<sha>`-Tag nur auf den Commit, der das Image gebaut hat.
Die Branch-Tags sind mit cosign signiert und lassen sich vor dem Ausrollen
prüfen ([Signierte Images](branches-und-ci.md#signierte-images)).

Bis November 2026 hießen die Images `ghcr.io/damaurer/baseservice` und
`ghcr.io/damaurer/webservice`. Unter den alten Namen kommen keine neuen
Versionen mehr; wer sie noch zieht, stellt auf die neuen Namen um.

Ein komplettes, lauffähiges Beispiel aller Dienste ist
[`local/compose.yaml`](../../local/compose.yaml) (lokaler Stack und E2E-Tests).

## Was dazugehört

| Baustein | Anforderung |
| :--- | :--- |
| **Keycloak** | Realm aus [`keycloak/realm-export.json`](../../keycloak/realm-export.json) mit Login-Theme [`keycloak/themes/vereint`](../../keycloak/themes/vereint); Platzhalter siehe [keycloak/README.md](../../keycloak/README.md). Eigener Keycloak oder ein vorhandener mit eigenem Realm. |
| **PostgreSQL** | Ab Version 17. Der baseservice verbindet sich als eigener Benutzer **ohne** Superuser-Rechte, dem die Datenbank gehört, sonst greift die Trennung der Gruppen per Row-Level-Security nicht ([`local/postgres/init-databases.sh`](../../local/postgres/init-databases.sh), [stammtische.md](../domains/stammtische.md#trennung)). |
| **Dateien** | `STORAGE_BACKEND=filesystem` mit einem dauerhaften Volume unter `STORAGE_DIRECTORY` (das Image legt `/data/files` für Benutzer 10001 an), oder S3 mit `STORAGE_BACKEND=s3`. |
| **Reverse Proxy mit HTTPS** | Leitet alles an den webservice. Anfragen höchstens 8 MB, außer auf den Upload-Pfaden für Fotos und Videos `/api/v1/moments/<id>/media`, `/api/v1/conversations/<id>/media` und `/api/v1/direct-conversations/<id>/media` (bis 110 MB, ungepuffert). Die Live-Verbindung `/api/v1/live` (Server-Sent Events) läuft ungepuffert und unkomprimiert durch und darf mindestens 10 Minuten offen bleiben; ein Proxy, der Antworten puffert (z. B. Traefik-Middleware `buffering`), braucht dafür eine eigene Route ohne diese Middleware. Ohne das funktioniert die App weiter, Chats aktualisieren sich dann aber nur alle 10 Sekunden. Kamera und Standort per `Permissions-Policy` nur für die eigene Seite. Vorbild: [`local/Caddyfile`](../../local/Caddyfile). |
| **Arbeitsspeicher** | baseservice mindestens 896 MB Container-Limit mit `JAVA_TOOL_OPTIONS=-XX:MaxRAMPercentage=50 -XX:+ExitOnOutOfMemoryError`: Neben dem Heap braucht die JVM gut 300 MB (Metaspace, Code-Cache, Threads). Mit 70 % von 640 MB kann der Kernel den Container unter Last beenden; die API antwortet dann bis zum Neustart mit 503. Werte wie in [`local/compose.yaml`](../../local/compose.yaml). |
| **Backups** | Datenbank und Datei-Volume regelmäßig und außer Haus sichern, am besten auch direkt vor jedem Update. |

## Konfiguration

**baseservice**

| Variable | Bedeutung |
| :--- | :--- |
| `VEREINT_DB_URL`, `VEREINT_DB_USERNAME`, `VEREINT_DB_PASSWORD` | Datenbank (Benutzer ohne Superuser-Rechte) |
| `EV_LIQUIBASE_ENABLED=true`, `EV_LIQUIBASE_CONTEXTS=prod` | Migrationen beim Start |
| `KEYCLOAK_ISSUER_URI`, optional `KEYCLOAK_JWK_SET_URI` | Öffentliche Adresse des Realms, interne Adresse der Schlüssel |
| `VEREIN_CORS_ALLOWED_ORIGINS` | Öffentliche Adresse der App |
| `STORAGE_BACKEND`, `STORAGE_DIRECTORY` | Dateispeicher |
| `DATA_ENCRYPTION_ENABLED=true`, `DATA_ENCRYPTION_KEY`, optional `DATA_ENCRYPTION_KEY_PREVIOUS` | Verschlüsselung von Chat, Mitteilungen, Bildern und Videos |
| `REGISTRATION_ENABLED=true`, `KEYCLOAK_ADMIN_BASE_URL`, `KEYCLOAK_REGISTRATION_CLIENT_SECRET` | Konten über Einladungslinks anlegen |
| `SIGNUP_ENABLED`, `SIGNUP_MAX_OWNED` | Eigene Gruppen eröffnen, Standard aus (`false`). Erst mit `true` einschalten, wenn Impressum, AGB und Datenschutzerklärung fertig sind; Einladungslinks funktionieren auch ohne |
| `VAPID_ENABLED`, `VAPID_SUBJECT`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Mitteilungen an Browser, PWA und Android-App (optional), siehe [unten](#domain-und-mitteilungen) |
| `FCM_ENABLED`, `FCM_PROJECT_ID`, `FCM_SERVICE_ACCOUNT` | Mitteilungen an die iOS-App, nur für deren Herausgeber (optional, siehe [mobile/README.md](../../mobile/README.md)) |
| `PUSH_RELAY_URL` | Statt eines eigenen Firebase: Server des App-Herausgebers, der Mitteilungen an die iOS-App verschlüsselt weiterreicht (optional) |
| `PUSH_RELAY_ENABLED` | Nur beim Herausgeber der App: Mitteilungen anderer Server weiterreichen, Standard aus |

**webservice**

| Variable | Bedeutung |
| :--- | :--- |
| `PUBLIC_BASE_URL` | Öffentliche Adresse der App |
| `SPRING_API_BASE_URL` | Interne Adresse des baseservice |
| `APP_LINK_IOS_APP_ID`, `APP_LINK_ANDROID_PACKAGE`, `APP_LINK_ANDROID_SHA256` | Links in die nativen Apps öffnen, nur für den Server, dessen Host beim Bauen in der App steht (optional, siehe [mobile/README.md](../../mobile/README.md)) |
| `KEYCLOAK_ISSUER_URI`, `KEYCLOAK_REALM`, `KEYCLOAK_CLIENT_ID`, `KEYCLOAK_CLIENT_SECRET` | Login über den Client `vereint-web` |
| `SESSION_SECRET`, optional `SESSION_SECRET_PREVIOUS`, `SESSION_COOKIE_SECURE=true` | Sitzungs-Cookie |
| `APP_STAGE` | `prod` (Standard) oder `qs`: QS zeigt als installierte App eigenes Icon und den Namen „Vereint QS“. Im `:qs`-Image schon gesetzt |

Angemeldet bleibt man 30 Tage ohne Nutzung (gleitend, höchstens 365 Tage ab
Login). Ändern lässt sich das mit `SESSION_DURATION_DAYS` und
`SESSION_MAX_LIFESPAN_DAYS`; die Keycloak-Werte `ssoSessionIdleTimeout` und
`ssoSessionMaxLifespan` müssen dazu passen. Keycloak importiert den Realm nur
beim ersten Start: In einem bestehenden Realm die Werte unter *Realm settings →
Sessions* von Hand setzen, siehe
[Sitzungsdauer](../backend-for-frontend/03-authentication-and-session.md#-sitzungsdauer-30-tage-ohne-nutzung).

Alle Secrets mindestens 32 Zeichen, zum Beispiel `openssl rand -hex 32`;
`DATA_ENCRYPTION_KEY` mit `openssl rand -base64 32`. Weitere Variablen:
[baseservice](../baseservice/01-overview-and-setup.md),
[webservice](../backend-for-frontend/README.md).

### Startprüfungen

Mit `EV_LIQUIBASE_CONTEXTS=prod` (Standard) oder dem Spring-Profil `prod`
bricht der baseservice den Start mit einer Meldung samt Abhilfe ab, wenn

- `DATA_ENCRYPTION_ENABLED` nicht `true` ist. Wer Inhalte bewusst im Klartext
  speichern will, setzt `DATA_ENCRYPTION_ALLOW_PLAINTEXT=true`;
- der Datenbankbenutzer Superuser ist oder `BYPASSRLS` hat. Dann wäre die
  Trennung der Gruppen in der Datenbank wirkungslos.

Mit anderen Kontexten (lokal `dev`) gibt es dafür nur Warnungen im Log.

## Domain und Mitteilungen

Vereint braucht eine eigene Domain mit HTTPS, zum Beispiel
`verein.example.org` für die App und `auth.example.org` für Keycloak:

1. Beide Namen per DNS auf die öffentliche Adresse des Servers zeigen lassen. An
   einem Heimanschluss mit wechselnder Adresse hält ein DynDNS-Dienst sie aktuell.
2. Ports 80 und 443 zum Reverse Proxy durchlassen. Caddy oder Traefik holen und
   erneuern damit die Zertifikate von Let's Encrypt selbst.
3. `PUBLIC_BASE_URL` auf die Adresse der App setzen. Mitglieder geben diese Domain
   in der Android- oder iOS-App ein; die App merkt sie sich.

Mitteilungen verschickt jeder Server selbst, nach dem offenen Standard Web Push:

1. Einmal ein Schlüsselpaar erzeugen: `npx web-push generate-vapid-keys`. Danach
   nicht mehr wechseln, sonst müssen alle Geräte Mitteilungen neu einschalten.
2. Am baseservice `VAPID_ENABLED=true`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`
   und `VAPID_SUBJECT` (`mailto:` und eine eigene Adresse) setzen.
3. Ausgehende HTTPS-Verbindungen zu den Zustelldiensten erlauben, vor allem
   `fcm.googleapis.com`, `*.push.apple.com` und `*.push.services.mozilla.com`.

| Gerät | Mitteilungen vom eigenen Server |
| :--- | :--- |
| Browser und PWA | ja; auf iPhone und iPad nur vom Home-Bildschirm |
| Android-App | ja, über die Google-Play-Dienste oder ohne Google über eine App wie [ntfy](https://unifiedpush.org/users/distributors/) |
| iOS-App | nicht direkt, weil Apple nur vom Herausgeber der App etwas annimmt. Stattdessen die PWA nehmen; mit `PUSH_RELAY_URL` nur, wenn der Herausgeber die Weiterleitung anbietet |

Der Inhalt ist immer für das Gerät verschlüsselt. Zustelldienste sehen nur, an
welches Gerät wann etwas geht.

## Erster Start

1. Keycloak mit dem Realm starten. Er enthält keine Benutzer.
2. In der Keycloak-Verwaltung im Realm `vereint` einen Benutzer anlegen
   (Passwort mit *Temporary*, *Email verified* an) und ihm die Realm-Rolle
   `admin` geben. Das macht ihn zur **Plattform-Admin** (Gruppen unter
   `/plattform` anlegen, umbenennen, archivieren).
3. baseservice und webservice starten und mit diesem Benutzer anmelden. Er
   wird Admin der noch nie genutzten Gruppe „Meine Gruppe“ und benennt sie
   unter *Gruppeneinstellungen* um. Alle weiteren Mitglieder kommen per
   Einladungslink; Rollen vergibt jede Gruppe in der App, Realmrollen wie
   `board` oder `member` wirken nicht.
4. „Passwort vergessen“ ist im Realm aus, weil Vereint keine E-Mails
   verschickt. Ein neues Passwort setzt die Keycloak-Verwaltung
   (*Users → Benutzer → Credentials → Reset password*, *Temporary* an).

## Updates

Neue Images ziehen und die Container neu starten; Liquibase migriert die
Datenbank beim Start des baseservice. Migrationen gehen beim Zurückrollen auf
ein älteres Image nicht automatisch rückwärts. Passt eine ältere Version nicht
zur neueren Datenbank, die Datenbank aus dem Backup vor dem Update
zurückholen. Beide Images sollten aus demselben Stand von `main` stammen.

## Schlüssel offline sichern

`DATA_ENCRYPTION_KEY` zusätzlich außerhalb des Servers aufbewahren. Ohne ihn
sind Chat, Bilder und Videos auch aus einem intakten Backup nicht lesbar.
Mehr: [Sicherheit und Schlüssel](sicherheit-und-schluessel.md).
