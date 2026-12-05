# Hilfe-Suche: Index aus dem Handbuch

Baut den Suchindex der Hilfe in der App (`/hilfe`) aus `docs/handbuch/01` bis
`07` und `docs/funktionen.md`. Aufbau und Gründe stehen in
[docs/frontend/hilfe-suche.md](../../docs/frontend/hilfe-suche.md).

## Index neu bauen

Nach jeder Änderung am Handbuch oder an `docs/funktionen.md`:

```bash
cd scripts/help-search
npm ci        # einmalig (marked, sharp)
node build-index.mjs
```

Das schreibt

- `webservice/src/app/help/generated/help-index.de.json` (Abschnitte, Kurzantworten, Prüfsummen der Quellen),
- `webservice/public/handbuch/bilder/*.webp` (Bilder, verkleinert, mit Hash im Namen; nur geänderte werden neu umgewandelt).

Beides gehört in denselben Commit wie die Änderung am Handbuch. Vergisst man es,
schlägt im webservice der Test `help-index.spec.ts` fehl.

Eine neue Datei in `docs/handbuch` muss in `SOURCES` in `build-index.mjs`
eingetragen werden (mit Zielgruppe); auch das prüft der Test.

## Fragenlisten

- `fragen.json`: typische Fragen mit den erwarteten Abschnitten. Daran wurden
  Synonyme und Gewichte abgestimmt; der Test verlangt mindestens 90 % Treffer
  unter den ersten drei.
- `fragen-ungesehen.json`: Fragen, an denen **nicht** abgestimmt wurde. Sie
  zeigen ehrlich, wie gut die Suche bei neuen Formulierungen ist (Stand
  2026-12-05: 25 von 40), und dienen dem Vergleich mit einem Suchmodell. Bitte
  nicht zum Nachjustieren benutzen.

Neue Fragen gern ergänzen, am besten so, wie Mitglieder wirklich fragen. Die
Kennungen der Abschnitte stehen im Index (`sections[].id`, `quick[].id`).
