# Hilfe-Suche

Die Seite `/hilfe` beantwortet freie Fragen mit Abschnitten aus dem
Benutzerhandbuch. Sie erfindet nichts: Gezeigt wird nur Handbuchtext.

## Aufbau

| Teil | Ort | Aufgabe |
| :--- | :--- | :--- |
| Index-Skript | `scripts/help-search/build-index.mjs` | schneidet Handbuch und `docs/funktionen.md` an `##`/`###` in Abschnitte, macht aus „Auf einen Blick“ Kurzantworten, wandelt Bilder in WebP, ordnet Zielgruppe, Gruppenbereich und App-Seite zu |
| Index | `webservice/src/app/help/generated/help-index.de.json` | eingecheckt; eigener Lazy-Chunk (rund 400 kB, 70 kB übertragen) |
| Bilder | `webservice/public/handbuch/bilder/` | rund 4 MB, einzeln und erst beim Ansehen geladen; Hash im Namen, daher ein Jahr zwischenspeicherbar |
| Stichwortsuche | `webservice/src/app/help/keyword-search.ts`, `help-text.ts` | BM25F (Titel ungenormt, Fließtext nach Länge genormt), Stammformen nach CISTEM, Umlaut-Ersatz, Synonyme (auch englisch → deutsch), Wortanfänge, zusammengesetzte Wörter, Tippfehler, abtrennbare Verben („melde mich an“) |
| Sichtbarkeit | `webservice/src/app/help/help-audience.ts` | Zielgruppe (alle, Mitglied, Vorstand, Admin, Theke, Plattform) und Gruppenart; nur Übersicht, kein Schutz, das Handbuch ist öffentlich |
| Seite | `webservice/src/app/help/help.component.ts`, `help-article.component.ts` | Suche, häufige Fragen, Inhaltsverzeichnis, Abschnitt mit „Zur Seite in der App“ |

## Eigenschaften

- **Auf dem Gerät:** Die Frage verlässt den Browser nicht, es gibt keinen
  Server-Endpunkt und kein Protokoll.
- **Jedes Gerät:** reines TypeScript, keine WebAssembly, keine besonderen
  Browserfunktionen; eine Suche dauert unter einer Millisekunde.
- **Lazy:** Der Index wird erst beim Öffnen der Hilfe geladen. Er ist ein
  gehashter Chunk, der Service Worker legt ihn wie andere Skripte ab; danach
  geht die Hilfe offline (Bilder, soweit schon angesehen).
- **SSR:** Auf dem Server entsteht nur das Gerüst, Index und Suche laufen im
  Browser.
- **Sprache:** Oberfläche de/en, Handbuch nur deutsch. Englische Fragen finden
  über die Synonymliste die wichtigsten deutschen Begriffe.
- **Adresse:** `/hilfe?q=…` (Frage) und `/hilfe?abschnitt=…` (Abschnitt), damit
  „Zurück“ und geteilte Links funktionieren.

## Handbuch geändert?

Index neu bauen, siehe [scripts/help-search/README.md](../../scripts/help-search/README.md).
`help-index.spec.ts` vergleicht die Prüfsummen und schlägt sonst fehl.

## Qualität

`keyword-search.spec.ts` prüft zwei Fragenlisten aus `scripts/help-search`:
die abgestimmte Liste (mindestens 90 % richtig unter den ersten drei, Stand
72 von 75) und eine ungesehene (Stand 25 von 40, Untergrenze 60 %). Die Lücke
zeigt, wo reine Stichworte an Grenzen stoßen: Umschreibungen ohne gemeinsames
Wort („Trinkkönig“, „Kiste Wasser ist leer“).

## Suchmodell (Stufe 2): Versuch vom 2026-12-05

Geprüft wurde ein kleines Embedding-Modell im Browser (`multilingual-e5-small`,
auf Deutsch und Englisch gekürzt, int8), das die Treffer der Stichwortsuche
umsortiert. Skripte und Workflow: `scripts/help-search/modell`,
`.github/workflows/hilfe-modellversuch.yml`.

- Größe 31,6 MB statt 118 MB; die Vektoren bleiben fast gleich (Kosinus 0,98).
- Modell allein: 24 von 40 ungesehenen Fragen, also schlechter als die
  Stichwortsuche (25). Zusammen: 27 von 40.
- Das Original ohne Kürzen bringt zusammen keinen Gewinn (25 von 40).

Entscheidungsregel war: Stufe 2 nur bei mindestens 10 Prozentpunkten Gewinn auf
der ungesehenen Liste. Mit +5 Punkten (zwei Fragen) bleibt die Hilfe vorerst bei
der Stichwortsuche. Der Versuch lässt sich mit einem anderen Modell oder mehr
Fragen jederzeit wiederholen (Workflow von Hand starten).
