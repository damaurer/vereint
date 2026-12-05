# Modellversuch der Hilfe-Suche (Phase 0)

Klärt, ob ein kleines Suchmodell im Browser die Hilfe messbar besser macht als
die Stichwortsuche allein, und wie groß und schnell es ist. Ergebnis
entscheidet über Stufe 2 (siehe [docs/frontend/hilfe-suche.md](../../../docs/frontend/hilfe-suche.md)).

1. `kuerzen.py` nimmt `intfloat/multilingual-e5-small` (MIT), behält die
   Wortteile, die Handbuch, Oberflächentexte und je 20 000 Wikipedia-Artikel
   auf Deutsch und Englisch brauchen (Standard 24 576 statt rund 250 000),
   exportiert nach ONNX und quantisiert auf int8. Es prüft selbst, wie nah die
   Vektoren am Original liegen.
2. `messen.mjs` misst auf `../fragen.json` und `../fragen-ungesehen.json`:
   Stichwortsuche (Code der App), Modell allein und beides zusammen, dazu
   Ladezeit, Zeit je Frage mit einem Thread und Speicher. Das Modell läuft
   über transformers.js, dieselbe Bibliothek wie später im Browser.

## Laufen lassen

Am einfachsten in GitHub Actions: Workflow **Hilfe-Suche Modellversuch**
(von Hand oder automatisch bei Änderungen hier). Ergebnis in der
Zusammenfassung des Laufs, Modell als Artefakt.

Lokal (braucht Zugriff auf huggingface.co):

```bash
python3 -m venv .venv
.venv/bin/pip install --index-url https://download.pytorch.org/whl/cpu torch==2.15.0
.venv/bin/pip install -r requirements.txt
.venv/bin/python kuerzen.py --out modelle --vokabular 0 --name original
.venv/bin/python kuerzen.py --out modelle
npm install && node messen.mjs modelle ergebnis
```

Was die Zahlen nicht zeigen: Verhalten auf echten Handys (Speichergrenzen in
iOS Safari, alte Android-Geräte). Das prüfen die Gerätetests in Phase 3.
