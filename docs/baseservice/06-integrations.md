# 🔌 Integrationen, Objektspeicher & Push-Dienste

In diesem Kapitel erfährst du, wie der `baseservice` mit externen Systemen integriert ist: Dateispeicher (ein Verzeichnis, optional S3), Web-Push-Zustellung über das VAPID-Protokoll, Kontoanlage in Keycloak sowie die zugehörigen Feature-Toggles.

---

## 🗄️ Objektspeicher (`ObjectStorage.kt`)

Der `baseservice` speichert Binärdaten (Bilder sowie Fotos und Videos aus Moments) nicht in der relationalen Datenbank, sondern in einem S3-kompatiblen Objektspeicher.

```mermaid
graph LR
  Client[Browser / PWA] -->|1. Multipart Upload| Ctrl[ImageController]
  Ctrl --> Svc[ImageService]
  Svc --> Store{S3_ENABLED?}
  Store -- true --> S3[S3ObjectStorage - S3-kompatibel]
  Store -- false --> Mem[InMemoryObjectStorage]
  Svc --> DB[(PostgreSQL: image_assets)]

  Client -->|2. GET /api/v1/images/id/content| Ctrl
  Ctrl --> Svc
  Svc -->|3. Berechtigung prüfen, Chiffretext lesen| Store
  Svc -->|4. Entschlüsseln| Ctrl
  Ctrl -->|5. Bilddaten, Cache-Control: no-store| Client
```

### 1. Schnittstelle `ObjectStorage`
Die Fachschicht (`ImageService`, `MomentMediaService`) interagiert ausschließlich über das Interface `ObjectStorage`:

```kotlin
interface ObjectStorage {
    fun store(key: String, data: ByteArray, contentType: String)
    fun read(key: String): ByteArray?
    fun storeStream(key: String, data: InputStream, length: Long, contentType: String)
    fun readRange(key: String, start: Long, endInclusive: Long): InputStream?
    fun delete(key: String)
    fun presignedGetUrl(key: String, ttl: Duration): URI
}
```

### 2. Implementierungen & Konfiguration (`StorageConfig.kt`)
- **`FileSystemObjectStorage`**: Aktiviert mit `STORAGE_BACKEND=filesystem`. Legt die (verschlüsselten) Dateien im Verzeichnis `STORAGE_DIRECTORY` ab, schreibt atomar und prüft Pfade gegen Ausbruch. So läuft Vereint lokal, in den E2E-Tests und empfohlen auch in Produktion ([Vereint selbst betreiben](../betrieb/selbst-betreiben.md)).
- **`S3ObjectStorage`**: Aktiviert mit `STORAGE_BACKEND=s3` oder, ohne `STORAGE_BACKEND`, mit `S3_ENABLED=true`. Spricht die S3-REST-API mit selbst signierten Anfragen (SigV4) an, optional mit Path-Style-Access (`/bucket/key`). Weder Produktion noch der lokale Stack nutzen es; es bleibt für Betreiber, die lieber einen S3-Dienst verwenden.
- **`InMemoryObjectStorage`**: Fallback für lokale Entwicklung und Tests (`STORAGE_BACKEND=memory` oder nichts gesetzt und `S3_ENABLED=false`). Hält Binärdaten im Prozessspeicher; `presignedGetUrl` liefert eine Pseudo-URL mit derselben Vertragsform.
- **Sicherheitsgarantie**: S3-Credentials gelangen **niemals** an den Client. Der Browser lädt Bilder nie direkt aus S3, sondern nur über `GET /api/v1/images/{id}/content`: Der `ImageService` prüft die Berechtigung bei jedem Abruf, liest den Chiffretext und liefert die entschlüsselten Daten mit `Cache-Control: private, no-store` aus. Presigned URLs nutzt der Service nur noch intern für den eigenen Zugriff auf S3 (Lebensdauer `S3_URL_TTL_SECONDS`).

### 3. Anwendungsverschlüsselung (`crypto/DataEncryptor.kt`)
Bilddateien, Fotos und Videos aus Moments (in 64-KiB-Blöcken, damit Videos gestreamt werden können), Chat-Nachrichten (`chat_messages.message`) sowie Titel und Text von Benachrichtigungen (`notifications.title`, `notifications.body`) werden vor dem Speichern mit **AES-256-GCM** verschlüsselt. Ein geleakter Datenbank-Dump oder Bucket-Inhalt ist ohne den Schlüssel unlesbar; GCM erkennt zusätzlich jede Manipulation.

- **Schlüssel:** `DATA_ENCRYPTION_KEY` (32 Byte, Base64), in Produktion vom Betreiber gesetzt und offline gesichert ([Sicherheit und Schlüssel](../betrieb/sicherheit-und-schluessel.md)). Mit `DATA_ENCRYPTION_ENABLED=true` startet der Service ohne gültigen Schlüssel nicht, mit dem Kontext `prod` ohne `DATA_ENCRYPTION_ENABLED=true` ebenfalls nicht (Ausweg nur bewusst: `DATA_ENCRYPTION_ALLOW_PLAINTEXT=true`, siehe `config/StartupSafetyChecks.kt`). Lokal (`.env.example`, Kontext `dev`) ist die Verschlüsselung aus; Tests laufen mit einem festen Testschlüssel.
- **Textspalten** nutzen den JPA-Konverter `EncryptedStringConverter` und speichern `enc:v1:` + Base64. Diese Spalten lassen sich nicht mehr per SQL durchsuchen oder sortieren.
- **Bestandsdaten** ohne Kennung werden unverändert gelesen und beim nächsten Schreiben verschlüsselt.
- **Rotation:** Neuen Schlüssel als `DATA_ENCRYPTION_KEY`, den alten als `DATA_ENCRYPTION_KEY_PREVIOUS` setzen. Jeder Chiffretext trägt eine Schlüssel-ID, daher bleiben alte Daten lesbar; neue werden mit dem neuen Schlüssel geschrieben.

---

## 📲 Web-Push-Zustellung (`PushSender.kt`)

Benachrichtigungen (z. B. Event-Einladungen und Erinnerungen, Rundnachrichten) werden über das standardisierte Web-Push-Protokoll (VAPID / RFC 8292) an Browser und PWA-Clients zugestellt. Der Push trägt Titel, Text, Ziel-Link und Gruppe als JSON, verschlüsselt nach RFC 8291 (`aes128gcm`) mit den Schlüsseln des Abonnements; der Push-Dienst sieht nur Chiffretext. Gesendet wird mit `Urgency: high`, damit Android-Geräte im Ruhemodus nicht verzögern. Push-Abonnements gehören zum Konto, nicht zu einer Gruppe.

```mermaid
sequenceDiagram
  autonumber
  actor User as Browser / ServiceWorker
  participant Base as NotificationService
  participant Push as VapidPushSender
  participant Gateway as Browser Push Service (Mozilla/Google/Apple)

  User->>Base: POST /api/v1/notifications/subscriptions (Endpoint, p256dh, auth)
  Note over Base: Speichert PushSubscriptionEntity in PostgreSQL
  Note over Base: Ein Ereignis tritt ein (z. B. Event-Einladung)
  Base->>Push: send(target, message)
  Push->>Gateway: POST <endpoint> (VAPID JWT Header, verschlüsselte Nutzlast)
  alt Zustellung erfolgreich
    Gateway-->>Push: 201 Created
    Push-->>Base: PushDeliveryResult(success=true)
  else Subscription abgelaufen / deinstalliert
    Gateway-->>Push: 410 Gone / 404 Not Found
    Push-->>Base: PushDeliveryResult(gone=true)
    Note over Base: Entfernt ungültige Subscription automatisch aus DB
  end
```

### 1. Schnittstelle `PushSender` & Konfiguration (`PushConfig.kt`)
- **`VapidPushSender`**: Aktiviert, wenn `vereint.push.enabled=true` (`VAPID_ENABLED=true`). Authentifiziert sich beim Push-Dienst mit einem ES256-signierten VAPID-Token.
- **`NoOpPushSender`**: Fallback bei `VAPID_ENABLED=false`. Benachrichtigungen werden weiterhin in der Tabelle `notifications` persistiert, der externe HTTP-Versand wird jedoch stumm übersprungen.
- **`FcmPushSender`** (`DevicePushSender`): Versand an die iOS-App (`mobile/`) über Firebase Cloud Messaging, unabhängig schaltbar mit `FCM_ENABLED=true`. Das kann nur der Herausgeber der App, weil Apple von anderen nichts annimmt; `GET /api/v1/notifications/devices/service` sagt der App deshalb, ob und über welches Firebase-Projekt der Server sie erreicht. Geräte stehen in `device_push_tokens` und werden bei `UNREGISTERED` entfernt. Der Inhalt ist wie beim Web Push nach RFC 8291 für das Gerät verschlüsselt (Feld `enc`); Google und Apple sehen nur „Neue Mitteilung“. Das Zugriffstoken holt der Service mit dem Schlüssel des Dienstkontos (`FCM_SERVICE_ACCOUNT`).
- **Android-App**: braucht keinen eigenen Sender. Sie abonniert über [UnifiedPush](https://unifiedpush.org) mit dem VAPID-Schlüssel des Servers und steht wie ein Browser in `push_subscriptions`.
- **`RelayPushSender`** (`DevicePushSender`): für Server ohne eigenes Firebase. Apple nimmt Mitteilungen für eine App nur von deren Herausgeber an; der Server schickt sie deshalb mit `PUSH_RELAY_URL` an dessen `POST /api/v1/push-relay` (`PushRelayController`, dort `PUSH_RELAY_ENABLED=true`). Verschlüsselt wird vorher, die Weiterleitung sieht nur Kennung der Installation, Größe und Zeitpunkt und speichert nichts. `410` heißt: Gerät gibt es nicht mehr. Grenzen im webservice: 3000 je Absender und 60 je Gerät pro Minute.
- **Subscription-Bereinigung**: Meldet ein Push-Gateway HTTP `404` oder `410 Gone`, markiert der `PushSender` das Ergebnis mit `gone = true`, und der `NotificationService` bereinigt den Eintrag automatisch aus der Datenbank.

---

## 💬 Chat (`ChatService.kt`, `ConversationService.kt`)

Chats laufen über REST. Änderungen meldet der Server sofort über die Live-Verbindung `GET /api/v1/live` (Server-Sent Events, `LiveUpdateHub`); die Signale tragen keinen Inhalt, die Oberfläche lädt danach über REST nach. Steht keine Live-Verbindung, fragt die Oberfläche geöffnete Chats wie bisher alle 10 Sekunden ab (`CHAT_POLL_INTERVAL_MS`). Neue Nachrichten im Gruppen- und Event-Chat lösen außerdem einen Web Push aus (`ChatNotifier`). Details in [Kommunikation & Push](../domains/chat-and-push-notifications.md#3-live-verbindung-server-sent-events).

- **Gruppenchat und Direktchats**: `/api/v1/conversations` (Lesestand, Reaktionen, Infotafel).
- **Event-Chat**: `/api/v1/events/{eventId}/chat` für Owner, Teilnehmer sowie Personen mit `chat.moderate` oder `event.manage`.
- **Gast-Chat-Besonderheit**: Externe Gäste mit gültigem `X-Guest-Token` können ohne Keycloak-Login am Chat ihres Events teilnehmen (`/api/v1/events/*/chat/guest/**`).

---

## 🪪 Kontoanlage in Keycloak (`identity/`)

Für Einladungslinks und das Eröffnen einer Gruppe legt der `baseservice` Konten über die Keycloak-Admin-API an (`KeycloakIdentityProvisioner`). Er meldet sich dafür mit dem vertraulichen Client `vereint-registration` an, der nur `manage-users` hat. Ohne `REGISTRATION_ENABLED=true` und `KEYCLOAK_REGISTRATION_CLIENT_SECRET` antworten diese Wege mit `503 registration_unavailable`.

---

## 🎛️ Feature-Toggles im Überblick

| Toggle (Umgebungsvariable) | Default | Bei `true` | Bei `false` (Fallback) |
| :--- | :---: | :--- | :--- |
| **`S3_ENABLED`** | `false` | Verwendet S3 für Bilder und Moment-Medien, wenn `STORAGE_BACKEND` leer ist | `InMemoryObjectStorage` (In-Memory Data URIs) |
| **`VAPID_ENABLED`** | `false` | Sendet echte Web-Push-Nachrichten via VAPID, auch an die Android-App | `NoOpPushSender` (Persistenz ohne Versand) |
| **`FCM_ENABLED`** | `false` | Sendet Mitteilungen an die iOS-App über Firebase | Die iOS-App bekommt keine Mitteilungen |
| **`PUSH_RELAY_ENABLED`** | `false` | Leitet verschlüsselte Mitteilungen anderer Server an Firebase weiter | Endpunkt gibt es nicht (`404`) |
| **`EV_LIQUIBASE_ENABLED`** | `true` | Führt Schema-Migrationen beim Start aus | Migrationen deaktiviert (z. B. für externe Tools) |
| **`DATA_ENCRYPTION_ENABLED`** | `false` | Verschlüsselt Chat, Benachrichtigungen und Dateien | Klartext (nur lokal); mit Kontext `prod` startet der Service nicht, außer `DATA_ENCRYPTION_ALLOW_PLAINTEXT=true` |
| **`REGISTRATION_ENABLED`** | `false` | Kontoanlage über Keycloak | Registrierung antwortet mit `503` |
| **`SIGNUP_ENABLED`** | `false` | Öffentliches Eröffnen von Gruppen | Nur Einladungslinks und Plattform-Administration |
| **`API_DOCS_ENABLED`** | `false` | OpenAPI und Swagger UI | abgeschaltet |

Durch diese Toggles kann der gesamte `baseservice` lokal ohne Objektspeicher oder Push-Infrastruktur voll funktionsfähig betrieben und getestet werden.

---

## 🔗 Querverweise

- Weiter zu [07. Service erweitern & Rezepte](07-extending-the-service.md)
- Zurück zu [05. Fehlerbehandlung & Observability](05-error-handling-and-observability.md)
- [Fachdomäne: Chat & Push-Benachrichtigungen](../domains/chat-and-push-notifications.md)
- [Betrieb: Keycloak & Objektspeicher](../operations/keycloak-and-storage.md)
