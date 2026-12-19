# Zettel

Kleines Notiztool für den Mac: ein Fenster, mehrere Felder, sofort lostippen.

## Installieren

```bash
./build.sh --install
```

Braucht nur die Xcode-Werkzeuge (`swiftc`) und macOS 15 oder neuer. Ohne `--install` liegt die App in `build/`.

## Bedienen

Jedes Feld hat eine Überschrift und darunter Blöcke. Links steht der Verlauf.

- **Felder anordnen:** Feld oben an der Leiste anfassen und an den Rand eines anderen Felds ziehen (links, rechts, oben, unten). In der Mitte loslassen tauscht die beiden. Ganz am Fensterrand geht es über die volle Höhe oder Breite.
- **Notiz dazuholen:** aus dem Verlauf ins Fenster ziehen.
- **Größe ändern:** Trennlinie ziehen, Doppelklick macht beide gleich groß.

| Block | am Zeilenanfang tippen | Menü | Kürzel |
| --- | --- | --- | --- |
| To-Do-Liste | `[]` + Leertaste | `/to` | ⌥⌘4 |
| Stichpunkte | `-` + Leertaste | `/sti` | ⌥⌘5 |
| Aufzählung | `1.` + Leertaste | `/auf` | ⌥⌘6 |
| Hervorhebung | `>` + Leertaste | `/her` | ⌥⌘7 |
| Text | | `/text` | ⌥⌘0 |

| Kürzel (Cmd) | | auch mit Strg |
| --- | --- | --- |
| ⌘N | neue Notiz im gleichen Feld | ja |
| ⇧⌘N | neues Feld daneben | ja |
| ⌘W | Feld schließen | ja |
| ⌘B, ⌘I, ⌘U, ⇧⌘S | fett, kursiv, unterstrichen, durchgestrichen | ja |
| ⇧⌘H | markieren | ja |
| ⌘Z, ⇧⌘Z | widerrufen, wiederholen | ja |
| ⌘Enter | To-Do abhaken | ja |
| Tab, ⇧Tab | Liste ein- und ausrücken | |
| ⌥⌘S | Seitenleiste ein- und ausblenden | |

## Daten

Alles bleibt auf dem Mac: eine JSON-Datei pro Notiz in `~/Library/Application Support/Zettel/notes`. Gelöschte Notizen landen im Papierkorb.

## Aufbau

- `main.swift`: Fenster, Menü, Dateien
- `web/editor.js`: Blockeditor
- `web/layout.js`: Anordnung der Felder
- `web/app.js`: Felder, Verlauf, Kürzel
- `VERSION`: Versionsnummer, zugleich Commit-Nachricht (`vX.X.X`)
