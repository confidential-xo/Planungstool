# SongFusion – der intelligente MP3-Song-Editor

SongFusion ist eine Webanwendung, mit der du mehrere Versionen desselben Songs vergleichen kannst. Du bewertest Passagen beim Anhören mit den Tasten **1–6**. Per Klick setzt die App aus den am besten bewerteten Passagen eine neue finale Songversion zusammen.

Alles läuft **lokal im Browser**. Es werden keine Audiodateien an externe Dienste übertragen.

## Schnellstart

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # Produktions-Build in dist/
npm test           # Unit-Tests (Analyse, Bewertung, Komposition, Rendering)
npm run test:e2e   # End-to-End-Test im Browser (benötigt ffmpeg + Playwright/Chromium)
```

## Bedienung

| Aktion | So geht's |
|---|---|
| Versionen laden | „MP3 hochladen“ oder Dateien ins Fenster ziehen |
| Abspielen | Leertaste oder ▶ (die aktive Version ist links markiert) |
| Live bewerten | Während der Wiedergabe **1–6** drücken. Eine Note gilt ab diesem Moment bis zur nächsten Taste, bis **0**, Pause oder Ende. |
| Bewertung bearbeiten | Fläche anklicken: Note, Beginn und Ende im Inspektor ändern, teilen oder löschen. Ziehen verschiebt die Fläche, die Ränder ändern ihre Länge. |
| Bereich bewerten | **Shift** + Ziehen in einer Spur, dann 1–6 drücken (Entf löscht) |
| A/B-Vergleich | **Tab** wechselt an derselben musikalischen Stelle zur anderen Version (A/B-Paar in der Player-Leiste wählbar) |
| Spur manuell ausrichten | **Alt** + Ziehen der Spur oder Versatz im Inspektor (±0,01 / 0,1 / 1 s). Eine automatische Tempozuordnung bleibt erhalten und wird nur verschoben. |
| Struktur bearbeiten | Abschnitt anklicken: umbenennen, Typ wählen, teilen, verbinden oder löschen. Ränder und Abschnitt lassen sich ziehen, Doppelklick fügt einen Abschnitt hinzu. |
| Kommentar | **K** oder „Kommentar“ setzt einen Kommentar an der aktuellen Position |
| Besten Song erstellen | Button oben rechts. Danach erscheint ein Ergebnisbericht mit Gleichständen und Warnungen. |
| Finalen Song bearbeiten | Passage anklicken: andere Version wählen (mit Vorhören), Schnittpunkt ziehen, Crossfade und Pegel einstellen, teilen, verbinden. **F** spielt den finalen Song ab. |
| Rückgängig | Strg+Z / Strg+Umschalt+Z |
| Export | „Exportieren“: MP3 mit 320 oder 192 kbit/s, WAV mit 16 oder 24 bit |

## Architektur

```
src/
  types.ts                 Datenmodell (Projekt, Version, Bewertung, Abschnitt, finaler Clip)
  analysis/                Audioanalyse (läuft in einem Web Worker)
    dsp.ts                 FFT, STFT, Mel-Filterbank, Chroma, MFCC, Onset-Stärke
    rhythm.ts              Tempo (Autokorrelation + Prior), Beat-Tracking (DP nach Ellis), Tonart (Krumhansl)
    structure.ts           Self-Similarity-Matrix, Foote-Novelty, Segment-Clustering, Labeling (Intro/Part/Pre-Hook/Hook/Bridge/Outro)
    sync.ts                Dynamic Time Warping mit offenem Anfang/Ende -> Zeitzuordnung zwischen Versionen
    client.ts              Worker-Anbindung, Resampling auf 22,05 kHz per OfflineAudioContext
  lib/
    ratings.ts             Bewertungen eintragen/überschreiben/teilen/verschieben, zeitgewichtete Mittelwerte
    timemap.ts             Referenzzeit <-> lokale Zeit (stückweise linear, aus DTW oder manuellem Versatz)
    compose.ts             „Besten Song erstellen“: Viterbi-Auswahl, Gleichstände, Warnungen, Bearbeitungsfunktionen
  audio/
    engine.ts              Wiedergabe (Web Audio API), A/B-Wechsel mit Mikro-Crossfade
    render.ts              Sample-genauer Renderer des finalen Songs (Equal-Power-Crossfades, Pegel, Anti-Klick-Fades)
    wav.ts                 WAV-Encoder (16/24 bit)
  workers/                 Analyse-Worker und MP3-Encoder-Worker (lamejs)
  state/                   Zustand (zustand + immer, Undo/Redo), IndexedDB-Persistenz
  components/              Oberfläche (React + Tailwind)
```

### Zeitachsen
* Jede Bewertung wird in der **lokalen Zeit** ihrer Version gespeichert.
* Die Songstruktur liegt auf der Zeitachse der **Referenzversion** (standardmäßig die erste hochgeladene, änderbar über ★).
* Für jede weitere Version berechnet die DTW eine **stückweise lineare Zeitzuordnung**. Damit funktionieren auch längere Intros, abweichende Tempi und verschobene Songteile. Die Anzeige verschiebt jede Spur so, dass der erste Hook übereinanderliegt.
* Manuelles Ausrichten verschiebt die automatische Zuordnung als Ganzes. Optional („Nur festen Versatz verwenden“) wird sie durch einen festen Versatz ersetzt.

### Zusammenstellung des besten Songs
1. Alle Bewertungs-, Abschnitts- und Verfügbarkeitsgrenzen aller Versionen werden auf die Referenzzeit abgebildet und ergeben Elementarsegmente.
2. Für jedes Segment werden die Kosten je Version aus der zeitgewichteten Note berechnet. Die Kosten steigen nichtlinear (1 → 0, 6 → 9), unbewertete Bereiche liegen neutral bei 3.
3. Ein Viterbi-Durchlauf wählt die günstigste Folge. Jeder Versionswechsel kostet eine einstellbare Strafe, sodass keine Mikroschnitte entstehen. Zu kurze Passagen werden dem besseren Nachbarn zugeschlagen.
4. Schnittpunkte rasten auf Beats der Referenz ein. Danach werden die Quellbereiche über die Zeitzuordnung in die lokale Zeit jeder Version umgerechnet.
5. Die App markiert, was eine Entscheidung braucht:
   * **Gleichstände** entscheidest du selbst.
   * **Note 5/6** wird ersetzt, sobald eine andere Version dort besser bewertet ist, auch bei kurzen Stellen. Beim Beat-Einrasten rutscht keine 5/6-Stelle in den Song.
   * Gibt es keine bessere Alternative, bleibt die Passage drin und wird markiert. Sie wird nie entfernt.
   * **Unbewertete Passagen** werden ebenfalls markiert.
6. Der Renderer setzt die Passagen zusammen:
   * symmetrische Equal-Power-Crossfades um den Schnittpunkt
   * Pegelausgleich auf die Lautheit der Referenz
   * 4-ms-Notfall-Fades, wenn für einen Crossfade kein Material vorhanden ist
7. Jeder Übergang wird geprüft auf Tempo- und Tonart-Unterschiede, unsichere Synchronisierung und gemessene Pegelsprünge. Gemessen wird der Sprung relativ zum musikalisch erwarteten Verlauf.

Wiedergabe und Export nutzen denselben deterministischen Renderer. Der Export entspricht daher exakt dem, was du hörst.

### Hinweis zu FFmpeg
Für Schnitt, Crossfades und Export wird kein FFmpeg benötigt:
* Schnitte und Crossfades rechnet der eigene, getestete Renderer direkt auf den PCM-Daten.
* WAV schreibt ein eigener Encoder.
* MP3 kodiert `lamejs` in einem Web Worker.

So bleibt die App vollständig offline nutzbar, ohne ca. 30 MB WebAssembly nachzuladen und ohne spezielle COOP/COEP-Header. `ffmpeg` wird nur in den Tests verwendet, um MP3-Testdateien zu erzeugen und Exporte zu prüfen.

## Qualitätssicherung

* `tests/core.test.ts` prüft:
  * Bewertungslogik inkl. des Beispiels aus der Spezifikation (15–32 s Note 1, 32–48 s Note 5, ab 48 s Note 2)
  * Komposition nach der Beispieltabelle, versetzte Versionen und Teilpassagen
  * Gleichstand und fehlende Alternativen
  * Bearbeitungsfunktionen
  * Sample-Genauigkeit und Klickfreiheit des Renderers
* `tests/fuzz.test.ts` prüft 400 Zufallsprojekte: Jede verbleibende Note-5/6-Stelle ist markiert, es entstehen keine Splitter-Clips.
* `tests/analysis.test.ts` prüft an einem synthetischen Song Tempo, Abschnittsgrenzen, Hook-Erkennung und die Synchronisierung bei längerem Intro und bei anderem Tempo.
* `e2e/run-e2e.mjs` testet im echten Browser mit drei erzeugten MP3-Versionen:
  * Upload, Analyse und Sync
  * Live-Bewertung: Beginn und Ende exakt am Tastendruck, Farben, live wachsende Fläche
  * Bereichsbewertung
  * „Besten Song erstellen“
  * Wiedergabe, Ersetzen und Undo im finalen Song
  * WAV- und MP3-Export: Inhalt sample-genau gegen den Renderpuffer, MP3 per `ffprobe`
  * Kommentar und Persistenz nach Neuladen

## Grenzen
* Die Strukturerkennung ist heuristisch. Erkannte Abschnitte sind als **Vorschlag** schraffiert markiert und sollten geprüft werden.
* Inhalte, die nur in einer Nicht-Referenzversion vorkommen (z. B. eine zusätzliche Strophe), haben keine Entsprechung auf der Referenzachse. In diesem Fall die längste Version als Referenz wählen.
* Unterschiedliche Tempi werden erkannt und gewarnt, aber nicht per Time-Stretching angeglichen.
* Dekodierte Audiodaten liegen im Arbeitsspeicher. Etwa 4–6 Versionen à 5 Minuten sind unproblematisch.
