# Sicherheit und Verschlüsselung

Diese Seite beschreibt, was die App selbst schützt und welche Schlüssel
offline gehören. Server, Proxy und Backups liegen beim Betreiber
([Vereint selbst betreiben](selbst-betreiben.md)).

## Verschlüsselung in Schichten

| Schicht | Wie |
| :--- | :--- |
| **Übertragung** | Von außen nur HTTPS über den Reverse Proxy (HSTS, HTTP leitet um). |
| **Inhalte in der App** | Chat-Nachrichten, Benachrichtigungen, Bilder sowie Fotos und Videos aus Moments verschlüsselt der baseservice mit **AES-256-GCM** (`DATA_ENCRYPTION_KEY`), bevor sie in PostgreSQL oder im Datei-Volume landen. Ein Datenbank-Dump oder eine Kopie des Volumes allein ist damit unlesbar. |
| **Web Push** | Pushes enthalten keine Inhalte. Das Gerät lädt die Mitteilung mit seiner Sitzung nach. |

Bilder und Videos gibt es nur über Endpunkte des baseservice, die vorher prüfen,
ob die Person sie sehen darf. Direkte Links auf Dateien gibt es nicht.

Bewusst **keine** Ende-zu-Ende-Verschlüsselung: Sie würde Suche und
Push-Vorschauen verhindern. Der Schlüssel liegt auf dem Server, nicht bei den
Mitgliedern.

## Trennung der Gruppen

Daten einer Gruppe sieht nur, wer Mitglied dieser Gruppe ist. Das sichern zwei
unabhängige Schichten: Hibernate hängt an jede Abfrage die Gruppe an, und
PostgreSQL erzwingt dieselbe Grenze per Row-Level-Security auf allen fachlichen
Tabellen. Das greift nur, wenn sich der baseservice als Benutzer `vereint`
verbindet (kein Superuser), wie ihn `local/postgres/init-databases.sh` anlegt. Details: [stammtische.md](../domains/stammtische.md#trennung).

Zahlungsdaten gibt es in Vereint nicht; die App ist frei nutzbar.

## Schlüssel, die offline gesichert sein müssen

> **Wichtig:** `DATA_ENCRYPTION_KEY` zusätzlich außerhalb des Servers
> aufbewahren, zum Beispiel im Passwort-Manager und ausgedruckt. Ohne ihn sind
> Chat-Nachrichten, Benachrichtigungen, Bilder und Videos **auch aus einem
> intakten Backup** nicht mehr lesbar. Der Wert gehört nie in die
> Dokumentation, ins Repository oder in einen Chat.

**`DATA_ENCRYPTION_KEY` rotieren:** den bisherigen Wert als
`DATA_ENCRYPTION_KEY_PREVIOUS` setzen, einen neuen `DATA_ENCRYPTION_KEY`
erzeugen (`openssl rand -base64 32`) und den baseservice neu starten. Alte
Inhalte bleiben mit dem vorherigen Schlüssel lesbar. `SESSION_SECRET`
rotiert man ebenso mit `SESSION_SECRET_PREVIOUS`.

## Secrets

- Im Repository stehen keine echten Secrets. Der Betreiber gibt sie den
  Containern als Umgebungsvariablen ([Konfiguration](selbst-betreiben.md#konfiguration)).
- Lokal und in den E2E-Tests erzeugen `local/vereint.mjs` und `e2e/stack.sh`
  Wegwerf-Secrets in nicht versionierten Dateien.

## Härtung

**Anmeldung**

- Login über den BFF mit OIDC und PKCE; der Browser sieht nie ein Token, nur ein
  HttpOnly-Cookie.
- Die Cookies heißen unter HTTPS `__Host-…` (`__Host-vereint_session`,
  `__Host-oidc_state`, `__Host-vereint.stammtisch`). Andere Anwendungen unter
  derselben Domain (etwa `*.maurercloud.de`) können sie nicht setzen und Nutzer
  damit nicht aussperren. Ein Cookie mit kaputter Kodierung zählt als nicht
  vorhanden statt einen Fehler 500 auszulösen.
- **Zwei-Faktor-Anmeldung freiwillig:** Im Profil führt „Zwei-Faktor und Passkeys
  verwalten“ zur Keycloak-Kontoverwaltung. Wer eine Authenticator-App
  hinterlegt, wird beim Login nach dem Code gefragt. Für Vorstand und
  Administration empfohlen, Pflicht für niemanden.
- **Passkeys freiwillig:** „Passkey einrichten“ im Profil startet die
  Keycloak-Aktion `webauthn-register-passwordless` (WebAuthn, auffindbarer
  Schlüssel, Nutzerprüfung per Biometrie oder Geräte-PIN Pflicht). Danach meldet
  die Anmeldeseite ohne Passwort an. Der Passkey ist an die Domain von Keycloak
  gebunden (Relying Party), Phishing-Seiten können ihn nicht nutzen. Das
  Passwort bleibt bestehen; Brute-Force-Schutz und Passwortregeln gelten weiter.
- Passwörter mit 10 bis 128 Zeichen, nicht gleich Benutzername oder E-Mail,
  nicht eines der letzten drei. Nach 5 Fehlversuchen wachsende Sperre.
- Keine offene Selbstregistrierung in Keycloak (Konten entstehen nur über
  Einladungslinks oder „Gruppe eröffnen“, nur mit `SIGNUP_ENABLED=true`),
  kein „Passwort vergessen“ ohne Mailserver, keine Wildcard-Redirects, keine Direct
  Access Grants, Refresh-Token-Rotation. Login- und Admin-Ereignisse werden 90
  Tage gespeichert.
- Einladungslinks: 32 zufällige Byte, nur der Hash gespeichert, das Token steht
  im URL-Fragment und landet nie in Server-Logs.

**Anwendung**

- Fremde Seiten können nichts auslösen: Der webservice lehnt schreibende
  Anfragen ab, die nicht von der eigenen Seite kommen.
- Rate-Limits: Einladungs-, Gast-Token- und Registrierungs-Endpunkte 30 Versuche je IP in
  15 Minuten, Login-Start 120 je IP in 5 Minuten, übrige API 600 Anfragen je
  Sitzung und Minute.
- Der webservice reicht nur `/api/v1` weiter; die API-Beschreibung (Swagger) ist
  in Produktion abgeschaltet.
- Fotos und Videos ohne Standort: EXIF/XMP-Daten aus Bildern und Orts- und
  Geräteangaben aus Videos werden entfernt, bevor sie verschlüsselt gespeichert
  werden.

**Container**

- Beide Images laufen als unprivilegierter Benutzer (UID 10001), ohne
  Paketmanager zur Laufzeit; sie vertragen ein schreibgeschütztes Dateisystem
  (nur `/tmp` und beim baseservice das Datei-Volume beschreibbar).
- Empfohlen und in `local/compose.yaml` umgesetzt: keine Linux-Capabilities,
  `no-new-privileges`, Prozess- und Speicherlimits, Datenbank und baseservice
  ohne direkten Zugang von außen.
- Der Proxy weist Anfragen über 8 MB ab (Fotos und Videos in Moments und Chats bis 110 MB) und
  erlaubt Kamera und Standort nur für die eigene Seite; die
  Keycloak-Verwaltung ist von außen nicht erreichbar.

**Lieferkette**

- Jeder Stand auf `develop`, `qs` und `main` und jeder Pull Request nach `qs`
  und `main` wird auf eingecheckte Secrets (Gitleaks) und bekannte
  Schwachstellen (Trivy) geprüft.
- GitHub Actions sind auf Commit-SHAs gepinnt, Images auf genaue Versionen
  (teils zusätzlich auf Digests); Dependabot hält beides aktuell.
- Die Images `:main` und `:qs` werden nach dem Push mit cosign signiert
  ([Signierte Images](branches-und-ci.md#signierte-images)). Den privaten
  Schlüssel `cosign.key` und sein Passwort offline aufbewahren; wer sie hat,
  kann Images signieren, die ein prüfender Server ausrollt.

Mehr: [docs/architecture/security-and-auth.md](../architecture/security-and-auth.md)
