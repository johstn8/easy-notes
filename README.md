# EasyNotes

Kleines Notiztool für den Mac: Zettel, die frei auf einem Block schweben. Aufmachen, lostippen.

## Installieren

```bash
git clone https://github.com/johstn8/easy-notes.git
cd easy-notes
./build.sh --install
```

Braucht nur die Xcode-Werkzeuge (`swiftc`) und macOS 15 oder neuer. Ohne `--install` liegt die App in `build/`.

## Bedienen

Ein **Block** ist ein Tab oben, darauf liegen beliebig viele **Zettel**. Jeder Zettel hat eine Überschrift und darunter Text und Listen. Ein Block heißt wie sein ältester Zettel.

- **Zettel verschieben:** oben anfassen und herausziehen, die übrigen füllen den Platz. An der Stelle, wo du ihn ansetzt, rücken sie auseinander. Ganz am Rand geht es über die volle Höhe oder Breite, auf einem Tab wandert der Zettel in diesen Block. Esc bricht ab.
- **Zettel anlegen:** ⌘N, oder mit der Maus kurz am Rand eines Zettels bleiben und auf das Plus klicken.
- **Größe ändern:** die Fuge zwischen zwei Zetteln ziehen.
- **Verlauf:** links stehen alle Zettel, umrahmt sind die, die zusammen auf einem Block liegen. Ein Klick öffnet den Block wieder, Ziehen legt den Zettel auf den aktuellen Block.

| Absatz | am Zeilenanfang tippen | Menü | Kürzel |
| --- | --- | --- | --- |
| To-Do-Liste | `[]` + Leertaste | `/to` | ⌥⌘4 |
| Stichpunkte | `-` + Leertaste | `/sti` | ⌥⌘5 |
| Aufzählung | `1.` + Leertaste | `/auf` | ⌥⌘6 |
| Hervorhebung | `>` + Leertaste | `/her` | ⌥⌘7 |
| Text | | `/text` | ⌥⌘0 |

| Kürzel (Cmd) | | auch mit Strg |
| --- | --- | --- |
| ⌘N | neuer Zettel auf diesem Block | ja |
| ⇧⌘N | neuer Block | ja |
| ⌘W, ⇧⌘W | Zettel schließen, Block schließen | ja |
| ⌘1 bis ⌘9, ⌃Tab | Block wechseln | ja |
| ⌘B, ⌘I, ⌘U, ⇧⌘S | fett, kursiv, unterstrichen, durchgestrichen | ja |
| ⇧⌘H | markieren | ja |
| ⌘Z, ⇧⌘Z | widerrufen, wiederholen | ja |
| ⌘Enter | To-Do abhaken | ja |
| Tab, ⇧Tab | Liste ein- und ausrücken | |
| ⌥⌘S | Seitenleiste ein- und ausblenden | |

## Daten

Alles bleibt auf dem Mac: eine JSON-Datei pro Zettel in `~/Library/Application Support/EasyNotes/notes`, die Blöcke in `state.json` daneben. Gelöschte Zettel landen im Papierkorb.

## Aufbau

- `main.swift`: Fenster, Menü, Dateien
- `web/editor.js`: Texteditor eines Zettels
- `web/layout.js`: Anordnung der Zettel
- `web/app.js`: Zettel, Blöcke, Ziehen, Verlauf, Kürzel
- `VERSION`: Versionsnummer, zugleich Commit-Nachricht (`vX.X.X`)

## Lizenz

[MIT](LICENSE)
