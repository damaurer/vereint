# Handbuch-Screenshots

`capture.mjs` erzeugt alle Bilder in `docs/handbuch/bilder` neu. Es legt in einer
frischen lokalen Umgebung Demo-Daten an (`seed.mjs`: Gruppe „Stammtisch Isartal“,
Mitglieder, Getränke mit Füllmenge, Kalorien und Bestand, Events mit Zusagen, eine
wöchentliche Serie mit Serienchat, Guthaben, Kassenbuch, Striche und Runden, Gruppen-,
Event- und Direktchats mit Umfrage und einer gemeldeten Nachricht, Moments mit
gezeichneten Fotos und Standort, Rundbrief und Infotafel, eine Gasteinladung, eine
zweite Gruppe mit Einladungslink) und
fotografiert jede Ansicht als die Person, die sie im Alltag nutzt: Handy
(390 × 844), Thekentablet quer (1180 × 820) oder Rechner (1280 × 860).

Nur lokal verwenden: Das Skript ändert Benutzer im Keycloak-Entwicklungsrealm.

## Ablauf

1. Lokale Umgebung mit **leeren** Datenbanken starten (der Seed legt bei jedem
   Lauf neue Daten an):

   ```bash
   docker compose down -v            # löscht nur die lokalen Entwicklungsdaten
   docker compose up -d --wait keycloak-db vereint-db keycloak
   ```

2. Fachservice starten (`baseservice`, Port 8081) und den Webservice als
   Produktions-Build auf Port 4200 starten, damit die Keycloak-Weiterleitung
   des Entwicklungsrealms passt:

   ```bash
   cd webservice && npx ng build
   PORT=4200 PUBLIC_BASE_URL=http://localhost:4200 node dist/webservice/server/server.mjs
   ```

   `PORT` und `PUBLIC_BASE_URL` müssen dafür auch in `.env` auf 4200 stehen.

3. Bilder aufnehmen:

   ```bash
   cd scripts/handbook
   npm install
   set -a && . ../../.env && set +a   # Keycloak-Admin und Seed-Passwörter
   npm run capture                    # alle Bilder
   node capture.mjs t-runde m-guthaben  # nur einzelne Bilder (legt neue Demo-Daten an)
   node capture.mjs --reuse m-chat      # einzelne Bilder mit den Daten des letzten Laufs
   ```

Neue Bilder ergänzt man als Eintrag in `SHOTS` in `capture.mjs`.

Ist für die Playwright-Version kein eigener Browser installiert (etwa in einer
Cloud-Umgebung), zeigt `HANDBOOK_CHROMIUM` auf ein vorhandenes Chromium, zum Beispiel
`HANDBOOK_CHROMIUM=/opt/pw-browsers/chromium-1243/chrome-linux64/chrome`.

Der Startdialog „Vereint einrichten“ gilt in allen Sitzungen des Skripts als schon
gesehen (`newContext` in `seed.mjs`); nur das Bild `start-einrichten` zeigt ihn.
Schlägt ein Bild fehl, nimmt das Skript die übrigen trotzdem auf und nennt am Ende die
fehlenden; die holt man mit `--reuse` einzeln nach.

### Karten ohne Zugriff auf OpenStreetMap

Ist `tile.openstreetmap.org` nicht erreichbar (etwa in Cloud-Umgebungen), zeichnet
`HANDBOOK_OFFLINE_TILES=1` die Kartenkacheln selbst: Land, Wasser und Ländergrenzen aus
Natural Earth (`world-atlas`) in den Farben von OpenStreetMap, ohne Straßen, Orte und
Seen ([`ersatz-kacheln.mjs`](ersatz-kacheln.mjs)). Betrifft nur `m-moments-weltkarte`.

```bash
HANDBOOK_OFFLINE_TILES=1 node capture.mjs --reuse m-moments-weltkarte
```

Die App hält eine Live-Verbindung offen (`/api/v1/live`). Deshalb warten die Skripte
nicht auf `networkidle`, sondern mit `waitForSettled` aus `seed.mjs`, bis 500 ms lang
keine andere Anfrage mehr läuft.

### Mit dem lokalen Stack aufnehmen

Es geht auch mit dem Stack aus [`local/`](../../local/README.md), ohne Java auf dem
Rechner. Mit `HANDBOOK_SEED_FILE` legt dessen Seed die IDs der Demo-Daten für
`--reuse` ab. Playwright läuft im Container im Netz des Webservice:

```bash
node local/vereint.mjs down --clean
HANDBOOK_SEED_FILE=/work/scripts/handbook/.seed.json node local/vereint.mjs up
(cd scripts/handbook && npm install)
set -a && . local/.env.local && set +a
docker run --rm --network container:vereint-local-webservice-1 \
  -v "$PWD":/work -w /work/scripts/handbook \
  -e HANDBOOK_APP_URL=http://localhost:4200 -e HANDBOOK_KEYCLOAK_URL=http://keycloak:8080/kc \
  -e KEYCLOAK_ADMIN=admin -e KEYCLOAK_ADMIN_PASSWORD \
  -e KEYCLOAK_SEED_ADMIN_PASSWORD="$SEED_ADMIN_PASSWORD" \
  -e KEYCLOAK_SEED_BOARD_PASSWORD="$SEED_BOARD_PASSWORD" \
  -e KEYCLOAK_SEED_MEMBER_PASSWORD="$SEED_MEMBER_PASSWORD" \
  mcr.microsoft.com/playwright:v1.56.1-noble node capture.mjs --reuse   # einzelne IDs anhängen geht auch
```

Der Moment des Seeds läuft vier Stunden; danach zeigen die Moment-Bilder ihn nicht
mehr als aktiv, dann neu aufsetzen.

Die Kiosk-Bilder (`t-kiosk-start`, `t-kiosk-entsperren`, `v-kiosk-geraete`) stehen am Ende
von `SHOTS`, weil das Demo-Terminal danach im Kiosk-Modus bleibt. Wer sie einzeln
mit `--reuse` aufnimmt, setzt die Umgebung danach am besten neu auf.

## Handbuch als PDF

`pdf.mjs` setzt `docs/handbuch` als gestaltetes A4-PDF: Deckblatt, Inhaltsverzeichnis
mit Seitenzahlen, eine Titelseite je Kapitel, Kopf- und Fußzeilen, nummerierte
Abbildungen in Vereint-Farben. Es nutzt nur die vorhandenen Markdown-Dateien und
Bilder; eine laufende App braucht es nicht.

```bash
cd scripts/handbook
npm install
npx playwright install chromium   # einmalig, falls noch kein Browser da ist
npm run pdf                        # -> dist/vereint-handbuch.pdf
node pdf.mjs ~/Desktop/handbuch.pdf  # anderer Ablageort
```

- Gestaltung steht in `pdf.css`, Kapitelreihenfolge und Untertitel oben in `pdf.mjs`.
- Die Ausgabe (Monat/Jahr auf Deckblatt und Fußzeile) ist das aktuelle Datum;
  `HANDBOOK_DATE=2026-11-01 npm run pdf` setzt ein festes.
- `HANDBOOK_CHROMIUM=/pfad/zu/chrome` nimmt einen vorhandenen Chromium statt des
  von Playwright installierten.
- Der Abschnitt „Bilder neu erzeugen“ der Handbuch-README und Links auf
  Entwicklerdateien kommen nicht ins PDF.
