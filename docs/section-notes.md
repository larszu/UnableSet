# Notizen pro Section (Entwurf)

Stand: 29.11.2026. Nur ein Entwurf, noch nichts umgesetzt. Die offenen
Fragen am Ende muss Patrick entscheiden, bevor jemand mit dem Bauen anfängt.

## Wunsch (Patrick, Sprachnachricht 28.11.2026)

Patrick möchte zu einzelnen Song-Sections (den Cue- bzw. Q-Sections wie
„Chorus“ oder „Bridge“) Notizen schreiben, die ihm dann **immer angezeigt**
werden. Außerdem fragte er, wo die Tabelle eingebunden ist, die er vorher
geschickt hat. Wie die Oberfläche genau aussieht, ist noch offen. Erst
einmal soll der Wunsch hier festgehalten werden.

## Was es schon gibt

**Notizen pro Section gibt es noch nicht**, auch keinen Entwurf dafür.

- `Section` (`packages/shared/src/types.ts`) hat `id`, `name`, `startBeat`,
  `lengthBeats` und optional `color`, `loop`, `guideTracks`. Ein Feld für
  Notizen oder eine Beschreibung fehlt.
- Sections entstehen aus `>Chorus`-Locators und aus Clips auf einer Spur
  `Sections` / `+SECTIONS` (`packages/bridge/src/locatorParser.ts`,
  `packages/bridge/src/songBuilder.ts`).
- `{…}` im Locator-Namen liest der Parser als `description`, auch bei
  `>Section`-Locators. `songBuilder` übernimmt das aber nur beim Song
  (`song.description`). **Bei Sections wird die Beschreibung heute
  verworfen.**
- **Auf Song-Ebene** gibt es schon:
  - `Song.notes` („Notizen“), im Setlist-Editor bearbeitbar
    (`packages/client/src/views/SetlistView.tsx`, als Setlist-Override).
    Die Notizen stehen in der Performance-Ansicht immer unter Titel, Tonart
    und Ending und in der Sheets-Ansicht im Kopf.
  - `musicalKey` (Tonart), `ending` (Ending) und `afterwards` („Danach“).
    „Danach“ wird gegen Songende groß eingeblendet.

### Wo ist die Tabelle?

Die Tabelle ist der **Ablauf Heiligabend 2026** (Programm, Songtitel, Tonart,
Arrangement-Hinweise, ENDING, dazu Nicht-Song-Punkte wie Begrüßung oder
Predigt). Beschrieben ist sie in [`planung-heiligabend.md`](planung-heiligabend.md),
Abschnitte „Ablauf (docx) → UnableSet“ und „Umgesetzt“.

Eingebunden wird sie über den CSV-/BandHelper-Import
(`packages/shared/src/csvImport.ts`). Die Spalten `Tonart`, `Ending`,
`Notizen`, `Danach`, `Sheet` und `Stop` werden zu Overrides am
Setlist-Eintrag. Die fertige Datei liegt auf Patricks Mac (nicht im Repo):
`~/Downloads/AC_Heilig Abend 2026 Project/UnableSet/ablauf-heiligabend-2026.csv`.

Das alles gilt **pro Song, nicht pro Section**. Die Arrangement-Hinweise aus
der Tabelle landen heute in den Song-Notizen.

## Ziel

- Eine kurze Notiz pro Section, die während des Spielens sichtbar bleibt.
- Mindestens in der **Performance-Ansicht**. Zu klären sind außerdem:
  - **Sheets-Ansicht** (iPad): im Kopf neben den Song-Notizen?
  - **Section-Leiste** (`SongProgress`): kleines Symbol oder Text an der
    Section?
  - **Setlist-Editor**: Liste der Sections mit ihren Notizen zum Bearbeiten.
- Song-Notizen, „Danach“ und den Ablauf-CSV **nicht ersetzen**.
  Section-Notizen kommen als zusätzliche Ebene dazu.

## Speichern: Notizen müssen ein Neuladen der Locators überstehen

Songs und Sections werden bei jedem Refresh aus den Locators und Clips in
Live neu gebaut. Was man nur am `Section`-Objekt speichert, ist danach weg.

Was das schwierig macht:

- Overrides sind heute `Partial<Song>` am Setlist-Eintrag (`SetlistEntry`).
  Ein Override pro Section gibt es nicht. `sections` mit zu überschreiben
  wäre falsch, weil dann Positionen und Längen aus Live eingefroren würden.
- Section-IDs sind `${song.id}#${index}` (bzw. `#intro`). Kommt vorne eine
  Section dazu, rutschen alle Indizes weiter, und die Notizen hingen an der
  falschen Section.
- Auch die Song-ID (`slug@startBeat`) ändert sich, wenn der Song im
  Arrangement verschoben wird.

Mögliche Wege (noch nicht entschieden):

1. **Eigene Override-Map am Setlist-Eintrag**, z. B.
   `sectionNotes?: Record<string, string>`. Der Schlüssel darf nicht der
   Index sein, sondern etwas Stabileres, etwa der Section-Name plus das
   wievielte Vorkommen („Chorus#2“). Das übersteht neue Sections an anderer
   Stelle und verschobene Songs, aber kein Umbenennen in Live.
   Vorteil: in UnableSet bearbeitbar, gilt pro Setlist (wie die
   Song-Notizen).
2. **Locator-Syntax als Quelle:** `>Chorus {nur Klavier, leise}`. Der Parser
   kann das schon. Man müsste `description` nur in `attachSections` an die
   Section hängen (bei Section-Clips steht es im Clip-Namen). Vorteil: Die
   Notiz reist mit dem Live-Set und kann nicht verrutschen. Nachteil: nur in
   Live bearbeitbar, und lange Texte in Locator-Namen sind unhandlich.
3. **Beides:** Locator-`{…}` als Vorgabe, UnableSet-Override hat Vorrang.

Vorläufige Empfehlung: Weg 3. Der Locator-Teil ist klein, und der Override
deckt das Bearbeiten in der App ab. Das ist aber noch keine Entscheidung.

## Bearbeiten

- **Wer:** vermutlich nur Patrick bzw. wer den Host bedient. Andere Geräte
  (iPad, Smartphones der Band) zeigen nur an.
- **Wo:** im Setlist-Editor beim Song (aufklappbare Section-Liste) oder
  direkt in der Performance-Ansicht an der aktuellen Section.
- **Sperre:** Seit dem letzten Commit ist die Setlist standardmäßig gesperrt
  und hat einen Bearbeiten-Modus. Section-Notizen sollten sich daran halten.
  Bearbeiten nur, wenn entsperrt, damit auf der Bühne nichts aus Versehen
  geändert wird.

## Offene Fragen an Patrick

1. **Was heißt „immer angezeigt“?** Alle Section-Notizen des Songs auf
   einmal, oder nur die Notiz der aktuellen Section (und vielleicht die der
   nächsten als Vorschau)?
2. **Wo genau?** Reicht die Performance-Ansicht, oder auch Sheets (iPad) und
   die Section-Leiste?
3. **Länge:** Stichwort („2x“, „nur Klavier“) oder auch mehrzeiliger Text?
4. **Bezeichnung in der App:** „Notiz“, „Hinweis“, „Cue“ …?
5. **Pro Setlist oder pro Song?** Soll eine Notiz für denselben Song in
   allen Setlists gelten oder nur im jeweiligen Gottesdienst?
6. **Locator-Syntax als Quelle?** Will er Notizen auch direkt in Live
   schreiben (`>Chorus {…}`)?
7. **Ablauf-CSV:** Sollen Arrangement-Hinweise aus der Tabelle auch auf
   Sections verteilt werden können, z. B. über eine eigene Spalte oder
   Zeilen pro Section? Oder bleibt die CSV auf Song-Ebene?
8. **Bearbeiten wo:** im Setlist-Editor, direkt in der Performance-Ansicht
   oder an beiden Stellen?
9. **Gilt das schon für Heiligabend 2026**, oder ist es für danach?
