# Native Apps für Android und iOS

Eine schlanke Hülle mit [Capacitor](https://capacitorjs.com): Sie lädt die
Web-App des gewählten Servers und ergänzt, was ein Browser nicht kann. Neue
Funktionen der Web-App sind damit sofort in beiden Apps. Eine neue Version für
die Stores braucht es nur, wenn sich etwas in diesem Ordner ändert.

| Thema | Android | iOS |
| :--- | :--- | :--- |
| Server wählen und merken | `ServerStore.kt`, `VereintServerPlugin.kt` | `ServerStore.swift`, `VereintServerPlugin.swift` |
| Angemeldet bleiben | Cookies werden beim Verlassen sofort gespeichert (`MainActivity.kt`) | Session-Cookies liegen zusätzlich im Schlüsselbund (`SessionVault.swift`) |
| Anmeldung bei Keycloak samt Passkeys | in der App, ohne Zugriff auf die Plugins (`AuthHostPlugin`) | ebenso |
| Mitteilungen | [UnifiedPush](https://unifiedpush.org): `PushDevice.kt`, `VereintPushService.kt` | Firebase: `PushCenter.swift`, Erweiterung `NotificationService` entschlüsselt |
| Barcode scannen | Scanner der Google-Play-Dienste | VisionKit; ohne Unterstützung scannt die Seite selbst |
| Links in die App | `AndroidManifest.xml` | `App.entitlements` |

Wie lange eine Anmeldung gilt, bestimmt allein der Server
([Sitzungsdauer](../docs/backend-for-frontend/03-authentication-and-session.md#-sitzungsdauer-30-tage-ohne-nutzung)).
Die Gegenseite in der Web-App liegt in `webservice/src/app/native/`. Ältere
App-Versionen laden dieselbe Web-App; neue Plugin-Aufrufe müssen deshalb damit
rechnen, dass es sie auf dem Gerät noch nicht gibt.

## Server wählen

Eine App reicht für alle Server. Beim ersten Start fragt sie nach der Adresse
(`www/index.html`), auch ein ganzer Einladungslink geht. Sie prüft die Adresse
über `GET /api/server-info`, zeigt Server und Anmelde-Host zur Bestätigung und
merkt sich beides. Wechseln kann man über *Anderen Server verwenden* auf der
Anmeldeseite, auf der Offline-Seite oder mit einem Link zu einem anderen Server.

- Es gilt immer HTTPS mit gültigem Zertifikat. Verbinden kann nur die Seite in der
  App selbst; die Web-App eines Servers kann die Auswahl nur öffnen.
- Beim Wechsel löscht die App Anmeldung, Website-Daten und die Kennung für
  Mitteilungen. Der alte Server erreicht das Gerät dann nicht mehr.
- Ein Server braucht dafür nichts einzurichten, nur eine Version mit
  `/api/server-info`.

Einiges legen Apple und Google beim Bauen fest. Das gilt nur für den Server
aus `VEREINT_APP_URL` und `VEREINT_AUTH_HOST`:

| | Server aus dem Build | Alle anderen Server |
| :--- | :--- | :--- |
| Einladungslink antippen | öffnet die App | öffnet den Browser; in der App lässt er sich einfügen |
| Mitteilungen auf iOS | ja, mit Firebase | nein, dort die PWA nehmen |
| Mitteilungen auf Android | ja | ja |
| Passkeys auf iOS | ja | nein, Anmeldung mit Passwort |
| Passkeys auf Android | ja, mit `assetlinks.json` | ja, mit `assetlinks.json` |

## Bauen

Nötig sind Node.js 24, für Android JDK 21 und Android Studio, für iOS ein Mac
mit Xcode 26.2 oder neuer.

```bash
cd mobile
npm ci
export VEREINT_APP_ID=org.example.vereint
export VEREINT_APP_URL=https://app.example.org     # optional
export VEREINT_AUTH_HOST=auth.example.org          # optional
npm run sync

(cd android && ./gradlew assembleDebug)   # oder den Ordner in Android Studio öffnen
open ios/App/App.xcodeproj
```

| Variable | Pflicht | Bedeutung |
| :--- | :---: | :--- |
| `VEREINT_APP_ID` | ja | App-ID in beiden Stores. Lässt sich nach der ersten Veröffentlichung nicht mehr ändern |
| `VEREINT_APP_URL`, `VEREINT_AUTH_HOST` | nein | Eigener Server des Herausgebers, beide oder keine: Vorschlag in der Auswahl, Links und Passkeys (siehe oben). Nur `https://` und Host bzw. nur Host |
| `VEREINT_APP_NAME` | nein | Name unter dem Icon, Standard `Vereint` |
| `VEREINT_APP_VERSION`, `VEREINT_BUILD_NUMBER` | nein | Version (`1.2.0`) und fortlaufende Nummer |
| `VEREINT_FIREBASE_PROJECT_ID`, `…_SENDER_ID`, `…_API_KEY`, `…_APP_ID` | nein | Firebase für iOS, alle vier oder keine. Ohne sie bietet die iOS-App keine Mitteilungen an |

`npm run sync` schreibt daraus Dateien, die in `.gitignore` stehen. Im Repo
stehen keine Adressen.

## Auf dem Server einrichten

1. **Links in die App** (nur Server aus dem Build): am webservice `APP_LINK_IOS_APP_ID`,
   `APP_LINK_ANDROID_PACKAGE` und `APP_LINK_ANDROID_SHA256` setzen. Er liefert
   dann beide Dateien unter `/.well-known/` aus.
2. **Passkeys:** auf dem Keycloak-Host zwei Dateien ohne Umleitung und mit
   `Content-Type: application/json` ausliefern. Ohne sie geht in der App nur
   die Anmeldung mit Passwort. Bei allen anderen Servern wirkt nur die Datei
   für Android.

   `/.well-known/apple-app-site-association`:

   ```json
   { "webcredentials": { "apps": ["TEAMID.org.example.vereint"] } }
   ```

   `/.well-known/assetlinks.json`:

   ```json
   [{
     "relation": ["delegate_permission/common.get_login_creds"],
     "target": {
       "namespace": "android_app",
       "package_name": "org.example.vereint",
       "sha256_cert_fingerprints": ["AA:BB:…"]
     }
   }]
   ```

   Der Fingerabdruck ist der des **App-Signaturschlüssels** aus der Play
   Console, nicht der des Upload-Schlüssels.
3. **Mitteilungen auf Android:** nur `VAPID_*` am baseservice, wie für Browser und
   PWA ([Anleitung](../docs/betrieb/selbst-betreiben.md#domain-und-mitteilungen)).
   Das geht mit jedem Server. Zugestellt wird über eine App wie ntfy, falls
   installiert, sonst über die Google-Play-Dienste. Ein Firebase-Projekt ist nicht
   nötig.
4. **Mitteilungen auf iOS** kann nur der Herausgeber der App schicken: In Firebase
   ein Projekt mit einer iOS-App anlegen, den APNs-Schlüssel (`.p8`) hinterlegen
   und am baseservice `FCM_ENABLED=true`, `FCM_PROJECT_ID` und
   `FCM_SERVICE_ACCOUNT` setzen (Dienstkonto mit der Rolle „Firebase Cloud
   Messaging API-Administrator“). Auf anderen Servern sagt die App, dass
   Mitteilungen dort über die PWA kommen. Bietet der Herausgeber eine
   Weiterleitung an (`PUSH_RELAY_ENABLED=true`, Standard aus), setzen sie
   stattdessen `PUSH_RELAY_URL` auf seine Adresse.

Google, Apple oder ntfy sehen nur verschlüsselten Inhalt und eine Kennung des
Geräts; das gehört in die Datenschutzerklärung.

## Veröffentlichen

Die Workflows `mobile Android` und `mobile iOS` prüfen jede Änderung an diesem
Ordner. Von Hand gestartet (*Run workflow*, mit Version) bauen sie zusätzlich
das signierte Paket. Android liegt danach als `.aab` am Lauf zum Hochladen in
die Play Console, iOS geht direkt zu TestFlight.

Dafür braucht es in GitHub das Environment `mobile-release`, am besten mit
Freigabe und nur für `main`:

| Art | Namen |
| :--- | :--- |
| Variablen | `VEREINT_APP_URL`, `VEREINT_AUTH_HOST`, `VEREINT_APP_ID`, `APPLE_TEAM_ID` |
| Variablen für Mitteilungen (iOS) | `VEREINT_FIREBASE_PROJECT_ID`, `VEREINT_FIREBASE_SENDER_ID`, `VEREINT_FIREBASE_IOS_API_KEY`, `VEREINT_FIREBASE_IOS_APP_ID` |
| Secrets Android | `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` |
| Secrets iOS | `ASC_API_KEY` (Inhalt der `.p8`), `ASC_API_KEY_ID`, `ASC_API_ISSUER_ID` |

Den Upload-Schlüssel für Android einmal anlegen und offline sichern:

```bash
keytool -genkeypair -v -keystore upload.jks -alias upload -keyalg RSA -keysize 4096 -validity 10000
base64 -w0 upload.jks
```

## Vor der ersten Veröffentlichung auf echten Geräten prüfen

- Server eingeben, bestätigen, App beenden und öffnen: Der Server ist gemerkt.
- Android: Mitteilungen einmal nur mit Google-Play-Diensten und einmal mit ntfy.
- Zu einem zweiten Server wechseln: Keine Mitteilungen vom ersten mehr.
- Einladungslink in die Auswahl einfügen: Die Registrierung öffnet sich.
- Anmelden mit Passwort und Passkey, App beenden, am nächsten Tag öffnen.
- Abmelden, App beenden, öffnen: Die Anmeldeseite erscheint.
- Mitteilung bei geschlossener App, Tipp öffnet den richtigen Chat, auch in
  einer anderen Gruppe.
- Einladungslink aus einer Nachricht öffnet die App.
- Barcode scannen, Foto und Video im Chat, Standort im Moment.
- Flugmodus: Die Offline-Seite erscheint und lädt danach wieder.

## Versionen anheben

Dependabot meldet npm- und Gradle-Pakete. Nach einem Capacitor-Update
`npm run sync` ausführen und geänderte Dateien einchecken. Von Hand: Firebase
für iOS in `App.xcodeproj` und die Werte in `android/variables.gradle`.
