# Planung: UnableSet für Heiligabend

Laufende Notizen aus den Gesprächen mit Claude. Jede Entscheidung und jede
offene Frage kommt sofort hierher, damit nichts verloren geht, wenn eine
Sitzung abbricht. Die neuesten Einträge stehen oben im Verlauf.

## Ziel

Patrick ist an Heiligabend Musical Director. Pro Gottesdienst gibt es drei
Dinge: ein **Ableton-Projekt**, einen **Ablauf** (eine Tabelle, die er bekommt)
und die **Sheets**. Am Ende soll alles über UnableSet laufen:

1. **Ableton steuern**, also Setlist, Jumps und Transport wie mit AbleSet.
2. **Sheets auf dem iPad**, die dem laufenden Song folgen, über die lokale
   Seite des Hosts.
3. **Den Ablauf von Heiligabend einbinden**, damit die Infos zu jedem
   Programmpunkt rechtzeitig zu sehen sind (wer, was, Übergänge, Hinweise).

Hintergrund: UnableSet ist ein Fork (`larszu/UnableSet` → `patpatmedia/UnableSetPat`).
Ein Freund hat es gebaut, als Nachbau von AbleSet.

## Fragen

- [ ] **Funktioniert UnableSet schon so weit wie AbleSet?** Das muss mit dem
      echten Weihnachts-Projekt in Live getestet werden. Wichtig ist vor allem,
      ob die Jumps genau genug kommen und das System bühnenstabil läuft.
- [ ] **Ist das Ableton-Projekt passend angelegt?** UnableSet liest das
      **Arrangement mit Locators** (Song-ID `slug@startBeat`), nicht die
      Session-View-Szenen wie unser eigener Session Controller. Prüfen, sobald
      das Projekt da ist.
- [ ] **Wie kommt der Ablauf rein?** Kandidaten sind der vorhandene CSV-Import,
      Song-Notizen/Overrides und Clock-Aktionen. Hängt davon ab, wie die
      Tabelle aussieht.
- [x] **Ins bestehende Max-for-Live-Device integrieren?** Nein. Siehe die
      Entscheidung unten.
- [ ] **AbletonOSC (wie jetzt) oder ein eigenes Max-for-Live-Device?** Vorläufig
      AbletonOSC, siehe unten.

## Entscheidungen

### Nicht in unser M4L-Device (KeySwitcher / Session Controller) einbauen (27.11.2026)

Unser Device steuert **Session-View-Szenen** über die Web-App auf Railway.
UnableSet arbeitet auf dem **Arrangement mit Locators**, mit einem lokalen
Host im LAN. Das sind zwei verschiedene Datenmodelle und zwei verschiedene
Wege. Beides in ein Device zu stecken, würde keins von beiden besser machen.

### Bridge: vorerst bei AbletonOSC bleiben (vorläufig, 27.11.2026)

| | AbletonOSC (Remote Script, „Weg A“, jetzt) | Eigenes M4L-Device („Weg B“) |
|---|---|---|
| Voraussetzung | nur Live 11/12, kein Suite | Max for Live (Suite), Device muss im Set liegen |
| Position | wird gepollt (~10 Hz) | Observer, beat-genau möglich |
| Jumps | Timing muss der Host schätzen, außer Live quantisiert selbst | kann im Device auf den Beat warten |
| Wartung | Upstream-Projekt (MIT), mit dem Fork des Freundes kompatibel | alles selbst gebaut |
| Last auf Live | Python im Main-Thread | JS-LiveAPI im Main-Thread. Erfahrung vom 02.10.2026: zu viel Abfragen lässt Live hängen |

Begründung: Es funktioniert schon, die Architektur ist hinter dem
`AbletonBridge`-Interface austauschbar (siehe `umsetzungsplan.md`), und bis
Heiligabend bleiben vier Wochen. **Auf ein M4L-Device wechseln wir nur, wenn
der Test zeigt, dass die Jumps nicht sauber auf dem Takt landen.**
Vorher prüfen: Nutzt die Bridge für Jumps Lives eigene Quantisierung
(`jump_to_cue` respektiert die globale Quantisierung)? Wenn ja, ist das
Timing-Argument für M4L weitgehend weg. → Geklärt: Ja, die Jumps gehen jetzt
über `cue_point.jump()` und damit über Lives Quantisierung.

Nachfrage Patrick (27.11.2026): „Wieso nicht gleich ein M4L-Device, dann muss
ich nichts installieren?“ Das ist ein echter Vorteil: Ein eingefrorenes Device
reist im Set mit, auch auf einen anderen Rechner. Eine mögliche Variante wäre
ein M4L-Device, das genau die ~30 AbletonOSC-Adressen spricht, die UnableSet
nutzt (`udpreceive`/`udpsend` plus JS-LiveAPI). Dann bliebe die Bridge
unverändert. Aufwand: etwa 1–2 Tage plus Test am echten Live. Risiko: Die
Erfahrung vom 02.10. (zu viel LiveAPI-Abfragen lassen Live hängen), und es ist
neuer Code, der so kurz vor Heiligabend nicht erprobt ist. Stand: Die
Entscheidung wartet auf Patrick. → Patrick: lieber so wie AbleSet,
nämlich dass der Host das Script selbst installiert. Umgesetzt (siehe Verlauf 6). Ein
M4L-Device ist damit vom Tisch.

## Stand

- **Sheets-View** ist gebaut (Commit `9da15b3`, 27.11.2026, noch nicht gepusht):
  PDFs aus `<data-dir>/sheets` werden über den Titel den Songs zugeordnet
  (im Setlist-Editor änderbar). Neue Song-Felder: Tonart, Ending, Sheet.
  Auf dem Tablet gibt es pdf.js-Ansicht, Vorladen des nächsten Songs,
  Pedal-Blättern und Vollbild.

## Material (27.11.2026)

- Projekt: `~/Downloads/AC_Heilig Abend 2026 Project/AC_Heilig Abend 2026.als` (Live 12.4.16)
- Sheets: `~/Downloads/SHEETS/` (6 PDFs)
- Ablauf: `~/Downloads/ABLAUF Heilig Abend 2026 - für Patrick.docx`

### Analyse des Ableton-Projekts

Das Projekt ist **im AbleSet-Schema** angelegt und wurde schon mit AbleSet
benutzt (es gibt einen Ordner `AbleSet/` mit Settings, Canvas und Script;
jumpMode `quantized`, Count-in an, Auto-Jump zum nächsten Song an).

- **23 Locators**: ein Locator pro Song bzw. Song-Teil (`01.1_I have decided`,
  `01.2 Hört die Engel`, …) und `SONG END` nach jedem Block. Die
  Gebetsteile (`06.2_Aufruf + Gebet`, `07.2. Aufruf + Gebet`) sind eigene
  Locators. Gesamt ca. Beat 64–5485.
- **Spur `SONG`**: Clips mit den Songnamen. Zwei Clips haben keinen Namen
  (bei 4028 = Macht hoch die Tür 1 und 5149 = Der König ist geboren). Für
  UnableSet egal, weil es die Locators liest, für AbleSet eventuell nicht.
- **Spur `Sections`**: 118 Clips mit den Teilen (Count in, Intro, Vers 1,
  Chorus, Bridge (slowly build) …). **Sections sind hier Clips, keine
  Locators.**
- Spuren `TEMPO` (Tempo-Clips), `CLICK`, `CUES +GUIDE`, dann eine Gruppe pro
  Song mit den Stems, 6 Returns.

Abgleich mit UnableSet:

- ✅ Songs aus Locators und `SONG END` versteht der Parser.
- ❌ **Sections fehlen.** UnableSet kennt Sections nur als `>Name`-Locators.
  Die Clips auf der Spur `Sections` liest es nicht (Arrangement-Clips liest es
  bisher nur für `lyrics*`-Spuren). → Die Spur `Sections` als Quelle für
  Sections einlesen. Das ist dasselbe Muster wie bei den Lyrics, also nicht
  viel Arbeit.
- ⚠️ **Jumps timt der Host selbst.** `setlistEngine` wartet, bis die gepollte
  Position (~10 Hz) die Grenze überschreitet, und setzt dann
  `current_song_time`. Dadurch kann ein Jump bis zu ~100 ms plus OSC-Latenz
  zu spät kommen. Bei 70 BPM ist ein Beat 857 ms lang, die Verspätung ist
  also hörbar. → Besser: früh `cue_point.jump` schicken und Live selbst mit
  der globalen Quantisierung auf den Takt warten lassen. Das ist sample-genau
  und geht weiterhin über AbletonOSC. Für Jumps zum Section-Ende muss dafür
  die Section ein Locator sein, oder der Befehl kommt einen Takt vorher.
  **Dieser Punkt entscheidet die Frage OSC oder M4L.** Klappt das, braucht
  es kein M4L-Device.

### Sheets ↔ Songs (automatische Zuordnung getestet)

| Locator | Sheet |
|---|---|
| 01.1 I have decided | ✅ IHaveDecided-HörtIhrEngel_Sheet_A |
| 01.2 Hört die Engel | ❌ (Datei heißt „HörtIhr**Engel**“, Titel „Hört **die** Engel“) |
| 02 O holy Night | ❌ (Datei „**Oh**HolyNight“) |
| 03 Joy to the World | ✅ |
| 04.1 Im Stall | ✅ |
| 04.2 Würdig | ❌ (kein eigenes Sheet, gehört zu Im Stall) |
| 05.1 / 05.3 Wie schön du bist | ✅ |
| 05.2 Dein Thron | ❌ (gehört zu Wie schön du bist) |
| 06–08 Macht hoch die Tür | — (es gibt kein PDF) |
| 08.2 I Have decided | ✅ (Opener-Sheet, passt) |
| 09 Der König ist geboren | ✅ |

→ Verbesserung: Song-Teile `NN.x` übernehmen das Sheet ihres Blocks `NN`.
Damit wären Würdig und Dein Thron gelöst. Hört die Engel und O holy Night
lassen sich im Editor einmal von Hand zuordnen. **Offen: Sheet für Macht
hoch die Tür?**

### Ablauf (docx) → UnableSet

Die Tabelle hat pro Programmpunkt: Programm, Songtitel, Tonart,
Arrangement-Hinweise und ENDING. Dazwischen stehen die Nicht-Song-Punkte
(Begrüßung, Predigt, Übergabegebet, Fürbitte, Abmoderation) mit
Begleit-Hinweisen.

Vorschlag für die Zuordnung zu den Song-Feldern, die es seit der
Sheets-View gibt:

- Tonart → `musicalKey`
- ENDING → `ending`
- Arrangement-Hinweis → Notizen
- Nicht-Song-Punkte → als **Hinweis am Ende des vorherigen Songs** bzw. als
  eigener Eintrag zwischen den Songs, z. B. „Danach: BEGRÜSSUNG – emotional
  begleiten, schon in der nächsten Tonart (G)“. Er muss in der Performance-
  und der Sheets-View rechtzeitig zu sehen sein, spätestens ab der letzten
  Section des Songs.

Auffälligkeiten im Ablauf:

- Song 6–8 „Macht hoch die Tür“ in **H-Dur + Ton F** (vermutlich ein Pad- bzw.
  Drone-Ton). Abklären.
- Predigt: mit Graziano klären, ob er Begleitung will.
- Song 8 → Cut in a cappella „I have decided“ steht auch im Projekt
  (08.2-Locator).

Notizen pro Section (Wunsch vom 28.11.2026): siehe [`section-notes.md`](section-notes.md).

## Umgesetzt (27.11.2026, noch nicht committet)

1. **Sections-Spur:** Clips auf `Sections` (oder `+SECTIONS`) werden zu
   Sections. Dabei kam ein Fehler ans Licht: UnableSet fragte
   `/live/track/get/arrangement_clips` ab, eine Adresse, die es in AbletonOSC
   nicht gibt (der Simulator hatte sie erfunden). Damit hätten auch die
   Lyrics-Spuren gegen echtes Live nie funktioniert. Jetzt laufen die echten
   Adressen `…/arrangement_clips/name` und `…/start_time`.
2. **Jumps über Lives Quantisierung:** Steht die globale Quantisierung auf
   **1 Bar** und liegt am Ziel ein Locator, schickt der Host
   `cue_point/jump` im letzten Takt vor der Grenze (bei *quantized* sofort).
   Live springt dann selbst sample-genau. Das gilt auch für Autoplay über die
   `SONG END`-Lücken. Springt Live nicht, springt der Host ½ Beat nach der
   Grenze selbst. Ebenfalls behoben: Sprünge nutzen jetzt Lives eigenen
   Locator-Index statt der nach Zeit sortierten Position.
   Grund für den Umbau: Das Projekt hat Taktartwechsel (4/4, 6/8, 3/8, 3/4)
   und eine Tempo-Map. Die Takt-Rechnung des Hosts nahm eine feste Taktart
   ab Beat 0 an und lag deshalb daneben.
3. **Sheets:** Song-Teile erben das Sheet ihres Blocks, und „H-Dur“ im
   Dateinamen gilt als Tonart. 15 von 16 Locators finden ihr Sheet
   automatisch. Für „O holy Night“ setzt das Ablauf-CSV das Sheet.
4. **Ablauf:** Der CSV-Import liest zusätzlich die Spalten `Tonart`,
   `Ending`, `Notizen`, `Danach` und `Sheet`. Neues Song-Feld `afterwards`
   („Danach“): Es steht auf dem iPad und in der Performance-Ansicht und wird
   ab der letzten Section (mindestens 32 Beats vor Songende) groß
   eingeblendet. Fertige Datei:
   `~/Downloads/AC_Heilig Abend 2026 Project/UnableSet/ablauf-heiligabend-2026.csv`
   (alle 16 Locators zugeordnet, mit dem echten Set geprüft).
5. Macht hoch die Tür: Sheet in H-Dur (`SHEETS/Macht hoch die Tür H-Dur.pdf`)
   Akkord für Akkord gegen die C-Fassung geprüft, passt. „Ton F“ =
   Tuning-Hinweis, steht als Tonart „H-Dur + Ton F“ bei 06–08.

Tests: shared 90, bridge 47, server 65, alle grün; Typecheck und Lint sauber.

## Offen / am echten Live testen

- [ ] In Live: globale Quantisierung auf **1 Bar** prüfen (Pflicht für die
      sample-genauen Sprünge).
- [x] AbletonOSC installiert: bringt UnableSet jetzt mit und kopiert es
      beim Start selbst (am 27.11. auf Patricks Mac geschehen). Offen: in
      Live einmal als Control Surface wählen.
- [ ] Mit dem Set testen: Autoplay über `SONG END` (z. B. 604 → 848),
      quantized-Sprung im 6/8-Teil (Im Stall), Jump zum Section-Ende.
- [ ] Prüfen, ob Live einen schon übergebenen Sprung verwirft, wenn man
      danach „Jetzt springen“ drückt. Bis das geklärt ist: Safe Mode an.
- [x] **Autoplay-Frage (27.11.2026):** Patrick: stoppen, wo es laut Ablauf
      Sinn ergibt. Umgesetzt über die neue CSV-Spalte `Stop`:
      - **Stopp** nach 01.2 (→ Begrüßung), 05.3 (→ Predigt), 08.2
        (→ Abmoderation) und 09 (Ende). Nach dem Stopp steht der Playhead
        schon am nächsten Song, Play startet ihn.
      - **Weiter ohne Stopp** 02 → 03 → 04 → 05: Im Ablauf steht dazwischen
        kein Programmpunkt. Live springt über die `SONG END`-Lücken.
        ⚠️ Am echten Ablauf prüfen, ob dort wirklich direkt weitergespielt
        wird.
      - **Übergabegebet und Fürbitte:** Das Set hat dafür schon die Sections
        `Aufruf + Gebet +LOOPFULL` (4514–4538 und 4703–4727). UnableSet
        startet solche Auto-Loops jetzt wie AbleSet von selbst. „Loop beenden“
        (auf der Bühne und auf dem iPad) lässt den Durchlauf zu Ende laufen,
        danach geht es nahtlos in Macht hoch die Tür 2 bzw. 3. Ein gequeueter
        Sprung wartet bei `+LOOPFULL` immer das Loop-Ende ab.
- [ ] Start: `--data-dir` auf `…/AC_Heilig Abend 2026 Project/UnableSet`,
      `--sheets-dir ~/Downloads/SHEETS`, dann im Setlist-Editor CSV
      importieren.

## Testanleitung (27.11.2026)

Voraussetzungen: AbleSet beenden (Port 39051 und Steuerung von Live).
Globale Quantisierung im Set: schon 1 Bar ✅. AbletonOSC liegt schon in
`Remote Scripts` (der Host installiert es selbst, wie AbleSet sein Script).

1. Live neu starten, unter Einstellungen → Link/Tempo/MIDI → Control
   Surface „AbletonOSC“ wählen (einmalig).
2. Starten:
   `npx pnpm@10.33.0 install && npx pnpm@10.33.0 build`, dann
   `node packages/server/dist/index.js --data-dir "$HOME/Downloads/AC_Heilig Abend 2026 Project/UnableSet" --sheets-dir "$HOME/Downloads/SHEETS"`
3. `http://localhost:4400` öffnen → Setlist → „⇧ Import“ → Inhalt von
   `ablauf-heiligabend-2026.csv` einfügen → Name „Heiligabend 2026“.
4. iPad im selben WLAN: QR-Code unter Settings → Tab „Sheets“.
5. Prüfliste:
   - [ ] Sections im Fortschrittsbalken (Performance) für alle Songs
   - [ ] Sheets wechseln mit dem Song, O holy Night zeigt OhHolyNight
   - [ ] DANACH-Banner groß im Outro/Big Ending von Hört die Engel
   - [ ] Stopp: ab Outro von Hört die Engel spielen → stoppt bei SONG END,
         Playhead steht auf O holy Night
   - [ ] Autoplay über Lücke: ab „Outro“ von O holy Night → springt auf dem
         Takt in Joy to the World (Host-Log: „Locator-Sprung an Live übergeben“)
   - [ ] Quantized in 6/8: in Im Stall „Next“ → Sprung auf der Taktgrenze
   - [ ] Loop: ab „Tag“ von Macht hoch die Tür 1 → bei „Aufruf + Gebet
         +LOOPFULL“ loopt es, Banner da; „Loop beenden“ → läuft in Macht
         hoch die Tür 2
   - [ ] Section-Jump während Playback (Klick auf eine Section): kommt der
         Sprung pünktlich? Diese Sections sind Clips ohne Locator, deshalb
         springt hier der Host (bis ~100 ms spät).
   - [ ] Sprung übergeben, dann „Jetzt“: springt Live danach trotzdem noch?
         (Bis das geklärt ist: Safe Mode an)

## Verlauf

- **01.12.2026 (COD-43, Variante M):** Programmpunkte als eigene
  Setlist-Zeilen (`kind: 'program'`, Titel + Notizen, kein Playback).
  Import der Doc-Tabelle (`PROGRAMM`/`SONGTITEL`/`TONART`/`ARRANGEMENT`):
  `ENDING:` wird abgetrennt, „A + B" ergibt einen Eintrag pro Locator
  („Song N" ↔ Locators `NN.x`), Stopps vor Begrüßung, Predigt,
  Abmoderation und nach dem letzten Song, nie um Übergabegebet/Fürbitte.
  Das bisherige Ablauf-CSV legt aus `Danach` zusätzlich den Programmpunkt
  an, die `Stop`-Spalte gilt unverändert. Unsichere Titel werden im Import
  bestätigt. Nach einem Stopp bleibt die Anzeige auf dem Programmpunkt,
  Play startet den nächsten Song. Next/Prev und Autoplay überspringen
  Programmpunkte, Loops bleiben unberührt. Am echten Live zu testen: siehe
  PR.
- **28.11.2026 (7):** Die Setlist startet jetzt gesperrt. Mit
  „✎ Bearbeiten“ / „✓ Fertig“ (pro Gerät, wird nicht gespeichert, nach dem
  Neuladen wieder gesperrt) lassen sich Reihenfolge, Eintrag-Editor,
  Bibliothek, Neu/Löschen/Import ändern. Cuen und Springen gehen immer.
  Nebenbei aufgefallen: Der E2E-Test `big-session` (2000 Cue Points) schlägt
  schon vorher fehl (0 Songs). Das hat nichts mit dieser Änderung zu tun und
  ist noch nicht untersucht.
- **28.11.2026 (6):** Patrick hat die Rückwärts-Sprünge über die
  Loop-Klammer am echten Live getestet: „funktioniert perfekt“. Offen bleibt
  nur die Frage zu den Vorwärts-Sprüngen (siehe (5)).
- **28.11.2026 (5):** Test: Das Timing stimmt jetzt. Durch das verschobene
  Ziel hört man aber kurz den Backing-Track vor der Section. Neu für
  **Rückwärts-Sprünge ohne Locator**: Im letzten Takt vor der Grenze (mit
  Luft für zwei Meldeschritte) legt der Host Lives Loop-Klammer
  Ziel → Grenze. Live springt sample-genau selbst, und nach dem Rücksprung
  nimmt der Host die Klammer wieder weg. Neu queuen oder Stop nimmt sie
  zurück. Springt Live nicht, springt der Host selbst. Vorwärts-Sprünge
  bleiben beim verschobenen Ziel. Offen: Sollen Vorwärts-Sprünge lieber
  minimal später einsetzen (ohne Vorlauf), oder dort Locators setzen?
- **28.11.2026 (4):** Mit Lives Klick solo war beim Section-Sprung die 1
  doppelt zu hören, weil der Host-Sprung kurz nach der Grenze ankam. Section-
  Sprünge (Clips, kein Locator) kann Live nicht selbst quantisieren. AbleSet
  springt laut Doku zu solchen Sections nur im Stopp. Neu: Der Host verschiebt
  das Ziel um den Abstand zwischen der Position, an der Live den Befehl
  ausführt (aktuelle Meldung + ein Meldeschritt), und der Grenze. Damit läuft
  das Raster nahtlos weiter. Am echten Live mit Klick prüfen. Klappt es nicht,
  gibt es zwei Alternativen: Locators an den wichtigen Sections setzen, oder
  wie AbleSet Section-Sprünge nur über Locators zulassen.
- **28.11.2026 (3):** Startsymbol `~/Desktop/UnableSet Heiligabend.command`
  (liegt nicht im Repo). Es baut nur neu, wenn sich der Code geändert hat
  (Stempel `packages/server/dist/.build-commit`), startet den Host mit
  Datenordner und Sheets und öffnet den Browser. Läuft der Host schon, öffnet
  es nur die Seite.
- **28.11.2026 (2):** Erster Test am echten Live: Sprünge kamen vor dem
  Takt, und der Zähler hing hinterher. Befehle an Live kommen ohne spürbare
  Latenz an, Remote-Geräte laufen synchron zur Host-Ansicht. Ursachen und Fixes:
  - Das Taktraster lief ab Beat 0. Nach den 3/8- und 6/8-Takten liegt es
    versetzt (z. B. Gebet bei 4514, kein Vielfaches von 4), deshalb kamen
    Sprünge, die der Host selbst ausführt, bis zu zwei Schläge zu früh. Das
    Raster läuft jetzt ab Section- bzw. Songanfang und nie über das
    Section-Ende hinaus.
  - Der Zähler zeigt Takte ab Songanfang (statt absolut). Er läuft zwischen
    den ~100-ms-Meldungen von AbletonOSC selbst weiter (Extrapolation im
    Client).
  - Sprünge, die der Host selbst ausführt, schickt er jetzt 80 ms vorher los.
    Sprünge auf Locators macht weiterhin Live selbst, auf den Takt genau.
- **28.11.2026:** AbletonOSC tauchte in Live nicht auf, weil Patricks User
  Library in OneDrive liegt (`~/OneDrive/Musik/Ableton/User Library`). Der Host
  liest den Ort jetzt aus Lives `Library.cfg` (alle Live-11+-Versionen) und
  hat AbletonOSC dorthin installiert. Die Kopie unter `~/Music/Ableton/...`
  ist überflüssig, schadet aber nicht.
- **27.11.2026 (6):** AbletonOSC (Upstream `0ca6821`) liegt im Repo
  unter `packages/server/remote-script/`. Der Host kopiert es beim Start nach
  `User Library/Remote Scripts` (nur bei lokalem Live, nie über eine selbst
  installierte Kopie). Die Desktop-App packt es mit ein. Auf Patricks Mac
  installiert.
- **27.11.2026 (5):** Frage AbletonOSC vs. M4L-Device ohne Installation
  besprochen (siehe Entscheidungen → Bridge).

- **27.11.2026 (4):** Stopps laut Ablauf (CSV-Spalte `Stop`), Auto-Loops
  `+LOOP`/`+LOOPFULL` mit Knopf „Loop beenden“. Commits `0bab1f8`/`ac0f548`
  sind gepusht, dieser Stand ist lokal committet.
- **27.11.2026 (3):** Schritte 1–4 umgesetzt (siehe „Umgesetzt“). Sheet für
  Macht hoch die Tür in H-Dur geliefert und geprüft.
- **27.11.2026 (2):** Ableton-Projekt, Sheets und Ablauf analysiert. Ergebnisse
  siehe „Material“.

- **27.11.2026:** Ein Gespräch ging verloren (VS Code wurde geschlossen),
  vermutlich das zur Sheets-View, deren Commit noch lokal liegt. Diese Datei
  angelegt. Entscheidungen: nicht ins M4L-Device; AbletonOSC vorerst behalten.
