# UnableSet – Protokoll-Referenz

Dieses Dokument beschreibt die drei Schnittstellen des Hosts:

1. **WebSocket-Protokoll** Host ↔ Browser-Clients (`packages/shared/src/protocol.ts`)
2. **OSC-Protokoll** Host ↔ Ableton Live (`packages/shared/src/oscAddresses.ts`)
3. **OSC-Fernsteuerung** des Hosts (TouchOSC, Open Stage Control, Bitfocus Companion)

Grundsatz: **Der Host ist die einzige Wahrheitsquelle.** Clients sind
synchronisierte Ansichten. Jeder State-Change wird an alle Clients
gebroadcastet; ein (re)verbundener Client bekommt sofort einen vollen
Snapshot.

---

## 1. WebSocket-Protokoll

- Endpoint: `ws://<host>:<port>/ws`
- Frames: JSON (UTF-8), ein Objekt pro Frame, Feld `type` diskriminiert.
- Ungültige Frames werden **ignoriert** (geloggt), niemals ein Grund für einen
  Verbindungsabbruch — auf der Bühne darf nichts crashen.

### Client → Host

| `type` | Payload | Bedeutung |
|---|---|---|
| `hello` | `role?`, `deviceName?` | Selbstauskunft nach Connect |
| `ping` | `id`, `sentAt` | Latenz-Messung; Host antwortet mit `pong` |
| `command` | `command: TransportCommand` | Play / Stop / Continue / `jumpToLocator` |
| `refreshLocators` | – | Cue Points neu aus Live lesen |
| `queue` | `songId`, `entryId?`, `sectionId?` | Song/Section cuen; bei stehendem Transport sofortiger Sprung |
| `selectEntry` | `entryId` | Programmpunkt auswählen (nur bei Stop, bewegt Live nicht); Play startet danach den nächsten Song |
| `clearQueue` | – | Queue verwerfen |
| `jumpNow` | – | Gequeueten Sprung sofort ausführen (Safe Mode blockiert bei Playback) |
| `nextSong` / `prevSong` | – | Nächsten/vorherigen Song-Eintrag cuen (Programmpunkte werden übersprungen) |
| `setJumpMode` | `mode: JumpMode` | quantized / endOfSection / endOfSong / dynamic / manual |
| `setSafeMode` | `enabled` | Safe Mode an/aus |
| `setPreRoll` | `bars` | Pre-Roll (Count-in) für Section-Sprünge, 0–8 Takte |
| `setHidePlayed` | `enabled` | Gespielte Songs ausblenden |
| `markPlayed` | `entryId`, `played` | Eintrag abhaken |
| `loopSection` | `songId`, `sectionId`, `enabled` | Ableton-Loop-Bracket um die Section |
| `setlistUpdate` | `setlist: Setlist` | Komplette Setlist ersetzen (Reorder, Overrides, Sets) |
| `setlistCreate` | `name`, `copyFromId?` | Neue Setlist (optional als Kopie) |
| `setlistDelete` | `setlistId` | Setlist löschen (`default` nicht löschbar) |
| `setlistActivate` | `setlistId` | Aktive Setlist wechseln |
| `setlistImportText` | `name`, `text` | Plaintext-Import (eine Zeile = ein Song, `# Set` als Trenner, `! Titel – Notizen` = Programmpunkt) |
| `mixerRefresh` | – | Tracks neu aus Live lesen |
| `mixerSet` | `trackIndex`, `field`, `value` | `volume` (0..1) / `mute` / `solo` |
| `clockRulesUpdate` | `rules: ClockRule[]` | Uhrzeit-Aktionen ersetzen |
| `refreshLyrics` | – | Lyric-Zeilen aus MIDI-Clips (Lyrics-Tracks) neu lesen |
| `midiLearnStart` | `action` | Learn-Modus starten (nächstes MIDI-Event wird gemappt) |
| `midiLearnCancel` | – | Learn-Modus abbrechen |
| `midiMappingDelete` | `index` | MIDI-Mapping entfernen |
| `setlistImportCsv` | `name`, `csv`, `resolutions?` | Import aus CSV/BandHelper-Export oder Ablauf-Tabelle (`PROGRAMM`/`SONGTITEL`/`TONART`/`ARRANGEMENT`). `resolutions` = Entscheidungen für unsichere Zeilen (Schlüssel = Zeile in `planSetlistImport`): `{action:'songs', songIds}` / `{action:'program'}` / `{action:'skip'}`. Unentschiedene Zeilen werden markierte Programmpunkte, nie still verworfen |
| `projectOpen` | `path` | Registrierte Live-Projektdatei öffnen (Multi-File) |
| `refreshSheets` | – | Sheets-Ordner neu einlesen (sonst automatisch per Datei-Watcher) |
| `sendOsc` | `message: OscMessage` | Canvas: OSC an die Out-Ziele senden |
| `sharedSet` | `key`, `value` | Canvas: geteilten Script-Wert setzen |

### Setlist-Einträge

`SetlistEntry.kind` ist `'song'` (Standard, fehlt in alten Setlists) oder
`'program'`. Programmpunkte (`{ entryId, kind: 'program', title, notes? }`)
haben keinen `songId`, sind nie spielbar, nie Sprung- oder Autoplay-Ziel und
zählen nicht zur Dauer. Nach einem `STOP` vor einem Programmpunkt steht
`engine.currentEntryId` auf dem Programmpunkt, Lives Playhead schon am
nächsten Song; Play/Continue startet diesen Song.

### Host → Client

| `type` | Payload | Wann |
|---|---|---|
| `snapshot` | `state: HostState` | direkt nach Connect/Reconnect |
| `transport` | `transport` | bei jeder Transport-Änderung (~10 Hz bei Playback) |
| `songs` | `songs` | Locators neu geparst |
| `setlists` | `setlists`, `activeSetlistId` | Setlist-Änderungen |
| `engine` | `engine: EngineState` | Queue/Jump-Modus/Safe-Mode/Played geändert |
| `tracks` | `tracks: TrackInfo[]` | Mixer-Zustand gelesen |
| `clockRules` | `rules` | Clock-Regeln geändert |
| `bridge` | `bridge` | Verbindungsstatus zur Ableton-Bridge |
| `mirrors` | `mirrors` | Status der Backup-Rigs (M6) |
| `midi` | `midi: MidiState` | MIDI-Zustand, Mappings, Learn-Modus |
| `projects` | `projects` | Registrierte Live-Projektdateien |
| `sheets` | `sheets` | PDFs im Sheets-Ordner (`{file, size, mtimeMs}`) |
| `shared` | `values` | Geteilter Key-Value-Store (Canvas-Scripting) |
| `pong` | `id`, `sentAt`, `serverTime` | Antwort auf `ping` |

### REST (ergänzend)

| Route | Zweck |
|---|---|
| `GET /api/health` | Liveness (`{ok, version}`) |
| `GET /api/state` | Voller Host-State als JSON |
| `GET /api/info` | LAN-URLs des Hosts (QR-Code-Quelle) |
| `GET /api/setlist/export.txt` | Plaintext-Export der aktiven Setlist |
| `GET /api/sheets/<datei>` | Sheet-PDF (siehe unten) |

`GET /api/sheets/<datei>` liefert ein Sheet-PDF aus — nur Dateinamen aus der
eingelesenen Liste (Allowlist), der URL-Teil wird nie als Pfad benutzt. Clients
hängen `?v=<mtimeMs>` als Cache-Buster an (`sheetUrl()`).

Songs tragen dazu die optionalen Felder `musicalKey`, `ending` und `sheet`
(meist als Setlist-Override). `sheet` fehlt → Zuordnung über den Titel
(`matchSheet()`), `''` → ausdrücklich kein Sheet.

---

## 2. OSC-Protokoll zur Ableton-Bridge (Weg A)

Die Bridge spricht das Adressschema von
[AbletonOSC](https://github.com/ideoforms/AbletonOSC) (MIT-Lizenz), einem
quelloffenen MIDI-Remote-Script für Live 11/12. Installation siehe README.

- Transport: UDP. Live lauscht auf Port **11000**, Antworten kommen auf Port
  **11001** zurück (beides konfigurierbar via CLI-Flags des Hosts).
- Antworten tragen dieselbe OSC-Adresse wie die Anfrage.

### Vom Host verwendete Adressen

| Adresse | Richtung | Zweck |
|---|---|---|
| `/live/test` | → / ← | Handshake + Heartbeat (alle 2 s; 5 s Timeout ⇒ „getrennt") |
| `/live/application/get/version` | → / ← | Live-Version für Statusanzeige |
| `/live/song/get/tempo` | → / ← | Tempo (BPM) |
| `/live/song/get/is_playing` | → / ← | Transport läuft? |
| `/live/song/get/current_song_time` | → / ← | Position in Beats; Polling ~10 Hz solange verbunden |
| `/live/song/set/current_song_time` | → | Position setzen (Basis aller Setlist-Jumps) |
| `/live/song/get/song_length` | → / ← | Arrangement-Länge in Beats |
| `/live/song/get/cue_points` | → / ← | Locator-Liste (`name`, `time` alternierend) |
| `/live/song/get/signature_numerator` / `_denominator` | → / ← | Taktart |
| `/live/song/get/num_tracks` | → / ← | Track-Anzahl |
| `/live/song/start_listen/<prop>` / `stop_listen` | → | Change-Listener (`tempo`, `is_playing`, Taktart) |
| `/live/song/stop_playing` / `continue_playing` | → | Transport (Play sendet `continue_playing`: `start_playing` würde an Lives Einfügemarke starten, nicht am Playhead) |
| `/live/song/cue_point/jump` | → | Sprung auf Cue Point (Lives Index aus `cue_points`, nicht die nach Zeit sortierte Position); bei laufendem Transport quantisiert Live selbst |
| `/live/song/get/clip_trigger_quantization` | → / ← | Globale Quantisierung (4 = 1 Bar), auch per Listener |
| `/live/song/get/track_names` | → / ← | Spurnamen (Lyrics- und Sections-Spuren finden) |
| `/live/track/get/arrangement_clips/name` · `/start_time` | → / ← | Arrangement-Clips einer Spur, Antwort `track_id, [wert, …]` |
| `/live/song/set/loop` / `loop_start` / `loop_length` | → | Loop-Bracket (Section-Loops) |
| `/live/track/get|set/name·volume·mute·solo` | → / ← | Mixer (Argument: Track-Index) |

**Quantisierung:** Liegt am Sprungziel ein Locator und steht Lives globale
Quantisierung auf 1 Bar, schickt der Host `cue_point/jump` im letzten Takt vor
der Grenze (Modus *quantized*: sofort) und Live springt selbst sample-genau an
der Taktgrenze. Das gilt auch für Autoplay über eine `SONG END`-Lücke. Bleibt
der Sprung aus, setzt der Host die Position ½ Beat nach der Grenze selbst.
Ohne Locator am Ziel (z. B. Section aus der Sections-Spur) oder bei anderer
Quantisierung bleibt es bei der Host-Rechnung aus Tempo + Position
(`packages/shared/src/jump.ts`), die bis ~100 ms Polling-Verzug hat. Ein an
Live übergebener Sprung lässt sich nicht mehr zurücknehmen (nur Stop
verwirft ihn).

---

## 3. OSC-Fernsteuerung des Hosts (OSC-In)

Der Host lauscht selbst auf UDP (Default-Port **9000**, `--osc-remote-port`,
`0` = deaktiviert). Kompatibel mit TouchOSC, Open Stage Control und dem
generischen OSC-Modul von **Bitfocus Companion**.

| Adresse | Argument | Aktion |
|---|---|---|
| `/unableset/play` | – | Play |
| `/unableset/stop` | – | Stop |
| `/unableset/continue` | – | Continue |
| `/unableset/next` | – | nächsten Setlist-Eintrag cuen |
| `/unableset/prev` | – | vorherigen Setlist-Eintrag cuen |
| `/unableset/jump` | – | gequeueten Sprung sofort ausführen |
| `/unableset/queue` | int: Eintrags-Index (0-basiert) | Song aus der aktiven Setlist cuen |
| `/unableset/safemode` | int: 0/1 | Safe Mode setzen |

**MIDI-Fernsteuerung:** Mapping-Datei `<data-dir>/midi-map.json` (Note/CC/
Program-Change → Aktion); Hardware-Anbindung optional via `@julusian/midi`
(siehe `packages/server/src/midiMapping.ts`).

### OSC-Out-Feed (Floor-Displays, Licht, Video)

Mit `--osc-out host:port[,host2:port2]` sendet der Host einen herstellerneutralen
Status-Feed (plus die `oscOnEnter`-Nachrichten des jeweiligen Songs, editierbar
im Setlist-Editor, Zeilen-Notation `/adresse arg1 arg2 …`):

| Adresse | Argumente | Wann |
|---|---|---|
| `/unableset/out/song` | `index` (int, 0-basiert), `titel` | Songwechsel |
| `/unableset/out/next` | `titel` | Songwechsel (nächster Eintrag) |
| `/unableset/out/section` | `name` | Section-Wechsel |
| `/unableset/out/playing` | `0/1` | Play/Stop |

### Redundanz (M6, `--mirror`)

Mit `--mirror host:port[,…]` spiegelt der Host alle Transport-/Mixer-Kommandos
an weitere AbletonOSC-Rigs (Backup-Rechner). Pro Ziel laufen Heartbeat und
Drift-Messung (`current_song_time`); Abweichungen über 0,25 Beats werden bei
laufendem Playback automatisch korrigiert — unterhalb der Schwelle greift
nichts mehr ein. Status (verbunden/Drift/Korrekturen) erscheint im Snapshot
(`mirrors`) und in den Settings.

### Discovery

Der Host announced sich per mDNS als `_unableset._tcp` (und `_http._tcp`),
abschaltbar mit `--no-mdns`. Zusätzlich liefert `GET /api/info` die LAN-URLs
für den QR-Code.

---

## 5. AbleSet-Companion-Kompatibilität (OSC)

UnableSet bedient zusätzlich den OSC-Adressraum, den das quelloffene
Bitfocus-Companion-Modul
[`companion-module-leolabs-ableset`](https://github.com/bitfocus/companion-module-leolabs-ableset)
(MIT) mit AbleSet spricht. Damit steuert das **vorhandene** AbleSet-Modul
UnableSet ohne Anpassung — reine Interoperabilität (Clean-Room, kein
AbleSet-/Modul-Code übernommen). Implementierung:
`packages/server/src/ablesetCompat.ts`.

- Port: UDP **39051** (Default; `--ableset-port N`, `0` = aus).
- Handshake wie im Modul: Client sendet
  `/subscribe ['auto', <clientPort>, 'Companion', <fineUpdates>]`, dann
  `/getValues`; UnableSet sendet alle Werte an `<clientIP>:<clientPort>`.
  Ohne Traffic wird ≥ 1×/s ein Keepalive gesendet (Modul-Timeout 3 s).
  `/unsubscribe` beendet.

### Vom Modul gesendete Commands → UnableSet

| Adresse | Wirkung in UnableSet |
|---|---|
| `/global/play` | Play |
| `/global/pause`, `/global/stop` | Stop |
| `/setlist/jumpToSong <int\|name\|RANDOM>` | Song cuen (Position 1-basiert) |
| `/setlist/jumpBySongs <int> [force]` | um n Songs weiter/zurück cuen; `force` = sofort |
| `/setlist/jumpToSection <int\|name>` | Section cuen |
| `/setlist/jumpBySections <int> [force]` | um n Sections weiter/zurück |
| `/setlist/playCuedSong` | gequeueten Sprung sofort ausführen |
| `/setlist/enableLoop`, `/setlist/escapeLoop` | aktuelle Section loopen / Loop verlassen |
| `/settings/jumpMode <string>` | Jump-Modus (`quantized`/`end-of-section`/`end-of-song`/`dynamic`/`manual`) |
| `/settings/safeMode`, `/settings/removePlayedSongs` | Safe Mode / gespielte ausblenden |

Record- und Audio-Interface-/Mixer-Adressen haben in UnableSet keine
1:1-Entsprechung und werden still ignoriert.

### Von UnableSet zurückgemeldete Werte (Feedbacks/Variablen des Moduls)

`/global/beatsPosition`, `/global/humanPosition`, `/global/currentMeasure`,
`/global/tempo`, `/global/isPlaying`, `/global/isRecording`,
`/global/timeSignature`; `/setlist/name`, `/setlist/songs`,
`/setlist/sections`, `/setlist/sectionColors`, `/setlist/activeSongName`,
`/setlist/activeSongIndex`, `/setlist/activeSongStart|End`,
`/setlist/activeSectionName|Index|Start|End`, `/setlist/queuedName`,
`/setlist/queuedIndex`, `/setlist/loopEnabled|Start|End`,
`/setlist/remainingTimeInSong`, `/setlist/remainingTimeInSet`;
`/settings/jumpMode|safeMode|removePlayedSongs`;
`/timecode/tc|fps|stale`.

**Kalibrier-Hinweis:** Song-/Section-*Positionen* für `jumpTo…` sind
1-basiert, die zurückgemeldeten *Indizes* 0-basiert (AbleSet-Konvention).
Beides sind explizite Konstanten in `ablesetCompat.ts` — der einzige Punkt,
der gegen echtes AbleSet final zu bestätigen ist (der OSC-Adressraum selbst
ist gegen die Modul-Quelle verifiziert).

---

## 4. Locator-Notation (Cue-Point-Namen → Setlist)

Der Parser (`packages/bridge/src/locatorParser.ts`) versteht:

| Notation | Bedeutung |
|---|---|
| `Songtitel` | startet einen Song an der Locator-Position |
| `Songtitel {Beschreibung}` | Beschreibung (in der Setlist sichtbar, nicht Teil des Titels) |
| `>Section-Name` | Section innerhalb des laufenden Songs (z. B. `>Chorus`) |
| `*Irgendwas` | Locator wird komplett ignoriert (kein Song, kein Marker) |
| `SONG END` | beendet den laufenden Song; bis zum nächsten Locator ist „kein Song" |
| `STOP` | wie `SONG END`, zusätzlich `stopAfter` für den beendeten Song |
| `+STOP` (Token im Songnamen) | Playback soll am Songende anhalten |
| `+LOOP` / `+LOOP:4` (Token an einer Section) | Auto-Loop: beim Betreten setzt der Host das Loop-Bracket; mit Zahl nach n Durchläufen gelöst, sonst bis „Loop beenden" |
| `+LOOPFULL` | wie `+LOOP`; solange der Loop läuft, warten Sprünge (*quantized*/*dynamic*) bis zum Ende des Durchlaufs |
| `+KEY` / `+KEY:VALUE` | generische Flags — geparst, weitere Auswertung folgt |

**Sections-Spur:** Clips auf einer Spur namens `Sections` (oder mit
`+SECTIONS` im Namen) zählen wie `>Section`-Locators (Clip-Name = Section,
`*…` ignoriert); bei gleicher Position gewinnt der Locator.

Groß-/Kleinschreibung ist bei Markern und Flags egal. Ein Song endet am
nächsten Song-/Marker-Locator (Sections zählen nicht), der letzte Song an der
Arrangement-Länge.
