# PROJECT_CONTEXT – UnableSet
Stand 2026-12-16 · erzeugt aus Issues, PRs, Doku, git log, Memory (keine Chats) · Verifikationsstatus je Punkt: getestet / nur gebaut / unklar

## Zweck, Zielgruppe, Reife, Version
- Browserbasierter Setlist- und Playback-Controller für Ableton Live: aus Locators eine live umsortierbare Setlist, steuerbar von Handy, Tablet, Laptop, Fußcontroller im LAN, offline, quelloffen (README).
- Zielgruppe: MD/Playback-Engineer, Musiker, Solo-Acts; konkreter Anlass Heiligabend 2026 mit Musical Director Patrick (docs/planung-heiligabend.md).
- Eigenständige Neuimplementierung im Stil von AbleSet (README). Das Repo ist laut Planungsdokument ein Fork eines Freundes-Projekts (patpatmedia/UnableSetPat); der Ursprung ist nur dort belegt (docs/planung-heiligabend.md, Issue #6).
- Architektur: Host (Node/TS, einzige Wahrheitsquelle) – WebSocket – React-PWA; Ableton-Anbindung per AbletonOSC (Weg A), optional Electron-Hülle (README, docs/umsetzungsplan.md).
- Version: neuestes Release v1.1.1 (2026-12-10). Memory-Dateien zu diesem Repo: keine.

## Entscheidungen (Datum, Quelle, wer: Nutzer/KI)
- 2026-07-05: Bridge Weg A (OSC gegen AbletonOSC, MIT), M4L als späterer Weg B hinter dem AbletonBridge-Interface (docs/umsetzungsplan.md, PR #1; KI-Architektur).
- 2026-07-05: Zustand als Client-State, Express 4 + ws, Ports 4400/11000/11001, Song-IDs `slug@startBeat` (docs/umsetzungsplan.md).
- 2026-11-27: Nicht in das eigene M4L-Device (KeySwitcher/Session Controller) einbauen, da anderes Datenmodell (Szenen vs. Arrangement-Locators) (docs/planung-heiligabend.md).
- 2026-11-27: AbletonOSC wird vom Host selbst installiert; Patrick wollte keine Handinstallation, M4L-Device damit "vom Tisch" (docs/planung-heiligabend.md, Commits 3bb445e, 690e982; Nutzerwunsch Patrick).
- 2026-11-27/28: Jumps über Lives Quantisierung (`cue_point.jump()`), Rückwärtssprünge über Lives Loop-Klammer (docs/planung-heiligabend.md, Commits 0bab1f8, 1b56729).
- 2026-12-01: Programmpunkte im Ablauf (Variante M), Ablauf-Import aus Google-Doc/CSV (Commit a565a80).
- 2026-12-02: Probemodus, Section-Notizen, Rückschreiben in Ablauf-CSV, "Nächster Takt" (Commits 07c0720, 8bc86f3, b37faaa).
- 2026-12-04: Cross-Origin-WebSocket-Upgrades werden abgelehnt (Commit c5f72b8, SECURITY.md).
- Bedrohungsmodell: vertrauenswürdiges Backstage-LAN, Host nicht ins Internet stellen (SECURITY.md).

## Abgelehnt oder verworfen (mit Grund)
- M4L-Device als Bridge und Einbau ins eigene Device: verworfen, Host installiert AbletonOSC selbst; zudem Live-Hänger bei vielen LiveAPI-Abfragen (Erfahrung 02.10.2026) (docs/planung-heiligabend.md).
- Redux Toolkit: nur Zeremonie, Zustand gewählt (docs/umsetzungsplan.md).
- Eigenes Host-zu-Host-Protokoll für Redundanz: bewusst nicht, Backup-Rig braucht nur Live + AbletonOSC (docs/umsetzungsplan.md).
- Pinch-Zoom (`user-scalable=no`) und sichtbare Canvas-Edit-Controls im Editiermodus: bewusst so belassen (docs/ux-audit.md).
- Keine geschlossenen Issues mit "not planned".

## Bekannte Bugs und Grenzen
- Issue #6: Auf macOS kommt die cue_points-Antwort über 9216 Byte (UDP `maxdgram`) nicht an; `e2e/big-session.spec.ts` (400 Songs/2000 Cue Points) scheitert lokal auf macOS, Linux-CI grün; betrifft vermutlich echtes AbletonOSC mit vielen Locators. Möglicher Weg: Cue Points stückweise abfragen (Issue #6).
- Position wird mit ca. 10 Hz gepollt, nicht beat-genau (docs/umsetzungsplan.md).
- Die Live-Session wird nie verändert; Live-Namen müssen der Locator-Notation folgen (README).

## Verifikationsstand je Kernfunktion
| Funktion | Stand | Beleg |
| --- | --- | --- |
| Unit-/Integrationstests | getestet | README: 122 Vitest-Tests; ci.yml |
| E2E der Bühnen-Flows | getestet (Linux) | README: 8 Playwright-E2E; auf macOS scheitert big-session (Issue #6) |
| 2000+ Marker | getestet (Linux/Simulator) | README "E2E-getestet", Issue #6 |
| Loop-Sprung an echtem Live | getestet | Commit 00ef7f1 "Loop-Sprung am echten Live bestätigt" |
| Gesamtlauf mit Heiligabend-Projekt | unklar | docs/planung-heiligabend.md: Fragen noch offen angehakt, Testanleitung Commit fab5873 |
| Redundanz (--mirror) | nur gebaut/Unit | docs/umsetzungsplan.md M6, kein Hardware-Test belegt |
| MIDI-Mapping/Fußcontroller | unklar | README: "Hardware optional", kein Hardwarebeleg |
| Electron-Desktop-Release (Mac/Win) | nur gebaut | release.yml, Releases v1.1.0/v1.1.1 |
| CI auf main | unklar | ci.yml läuft auf Dependabot-PRs grün (2026-12-16); Dependabot-Updates auf main teils failure |

## Abhängigkeiten zu anderen LZ-Repos
- Keine Code-Abhängigkeit belegt. Abgrenzung zum eigenen M4L-KeySwitcher/Session Controller (docs/planung-heiligabend.md; Repo-Name dort nicht genannt). Zustand-Wahl "konsistent mit cable-planner" (docs/umsetzungsplan.md).
- Extern: AbletonOSC (MIT, mitgeliefert), Bitfocus-Companion-Modul `companion-module-leolabs-ableset` (reine Kompatibilität).

## Offene Punkte (Issues)
- #6 Große Sessions auf macOS: cue_points-Antwort über 9216 Byte.
- Offene Dependabot-PRs #7 (vite), #8 (ws), #9 (vitest); CI dort grün.
- Aus docs/planung-heiligabend.md: Test mit echtem Weihnachtsprojekt, Passung der Projektanlage, Ablauf-Einbindung (Stand dort unabgehakt).

## Widersprüche Doku/Code
- package.json und apps/desktop/package.json: 1.1.0; neuestes Release/Tag ist v1.1.1 (gh release). Release übernimmt Version laut Commit 5254750 aus dem Tag.
- docs/section-notes.md: "Notizen pro Section gibt es noch nicht"; Commit 07c0720 (2026-12-02) setzt sie um. Dokument veraltet.
- docs/umsetzungsplan.md führt Canvas/Scripting, Electron-Hülle, Multi-File, Lyrics aus MIDI als "offen"; README beschreibt sie als vorhanden. Plan veraltet.
- docs/planung-heiligabend.md: Sheets-View "noch nicht gepusht"; Commit 9da15b3 ist in main.
