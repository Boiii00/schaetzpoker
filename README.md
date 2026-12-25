# ♠ Schätzpoker

Multiplayer-Spiel aus Poker und Schätzfragen – komplett im Browser auf Handy, Tablet, PC und Fernseher. Keine Kamera, kein Video, keine App, kein eigener Server. Geräte verbinden sich per WebRTC (PeerJS); der Host ist gleichzeitig Spielleiter und Server.

## Spielen

1. **Host:** Namen + Avatar wählen, Modus wählen („Ich spiele mit“ oder „Ich moderiere nur“), *Raum erstellen*. Es erscheint ein **6-stelliger Code**, ein QR-Code und ein Einladungslink.
2. **Spieler (2–8):** Code eingeben (oder QR/Link verwenden), Namen + Avatar wählen, *Beitreten*.
3. **Zuschauer:** *Zuschauer (TV)* – reine Anzeige für Fernseher/Beamer, groß lesbar, mit Pfeiltasten + OK (Enter) der Fernbedienung bedienbar, Vollbild-Knopf ⛶.
4. Host startet die Runde. Nach Abbruch/Reconnect kommt jeder Spieler an seinen Platz zurück (der Host kann seinen Raum nach dem Neuladen über *↻ Raum fortsetzen* wieder aufnehmen).

### Regeln

- Start: **10.000 Chips**, Blinds **10/20**; Runden 1–5: 10/20, **ab Runde 6 verdoppeln die Blinds jede Runde** (20/40, 40/80, …).
- Dealer/SB/BB rotieren jede Runde (Heads-up: Dealer = Small Blind).
- Ablauf: Schätzphase (2:00, danach gesperrt) → Blinds → Setzrunde 1 → Hinweis 1 → Setzrunde 2 → Hinweis 2 → Setzrunde 3 → Lösung → Setzrunde 4 → Showdown.
- No-Limit Texas Hold'em (Fold/Check/Call/Raise/All-in) mit **korrekten Side Pots**, 60 s pro Zug (danach automatisch Check oder Fold).
- Wer keine Schätzung abgibt, ist für die Runde raus. Beim Showdown gewinnt die **kleinste Differenz** zur Lösung; Gleichstand teilt. Schätzungen bleiben bis zum Showdown geheim (bluffen erlaubt).
- 0 Chips = ausgeschieden. Letzter gewinnt. Scheidet ein spielender Host aus, moderiert er weiter.

### Host-Modi

- **„Ich spiele mit“**: gleiche Sicht wie jeder Spieler + kleine Steuerleiste (Runde starten, Hinweise/Lösung aufdecken, Pause, Runde abbrechen). Keine fremden Schätzungen oder Lösungen vorab.
- **„Ich moderiere nur“**: sieht alle Schätzungen und Lösungen, startet/deckt auf, kann Chips (nur vor Spielstart) anpassen und Spieler entfernen.

### Fragen-Editor

Über *✎ Fragen-Editor* in der Lobby: eigene Fragen hinzufügen, per JSON importieren/exportieren. Eigene Fragen liegen **nur im lokalen Browser (localStorage)** und werden nie ins GitHub-Projekt hochgeladen. Der Editor ist während eines laufenden Spiels gesperrt. Mitgeliefert sind **100 geprüfte Standardfragen**; in einer Partie wiederholt sich keine Frage.

## Lokal entwickeln

```bash
npm install
npm run dev      # Entwicklung
npm run test     # automatische Tests (Side Pots, Showdown, Blinds, Geheimhaltung)
npm run build    # Produktionsbuild nach dist/
```

Nur für dich allein testen? In der Lobby „Test-Bots hinzufügen“ anhaken – dann spielen 3 Computergegner mit.

## Auf GitHub Pages veröffentlichen (empfohlen)

Das Projekt enthält eine fertige GitHub-Actions-Pipeline (`.github/workflows/deploy.yml`), die bei jedem Push auf `main` automatisch baut und veröffentlicht.

1. Auf [github.com](https://github.com) ein neues **öffentliches** Repository mit dem Namen **`schaetzpoker`** anlegen (ohne README-Initialisierung).
2. Code hochladen – am einfachsten im Terminal in diesem Ordner:
   ```bash
   git init
   git add .
   git commit -m "Schätzpoker v1"
   git branch -M main
   git remote add origin https://github.com/DEIN-USERNAME/schaetzpoker.git
   git push -u origin main
   ```
   Alternativ in GitHub: Repository → *Add file → Upload files* → alle Dateien (außer `node_modules`) hineinziehen.
3. Im Repository: **Settings → Pages** → bei *Build and deployment* die Quelle **„GitHub Actions“** wählen.
4. Im Tab **Actions** den Lauf *GitHub Pages deployed* abwarten (grünes Häkchen). Die Seite ist dann unter `https://DEIN-USERNAME.github.io/schaetzpoker/` erreichbar – genau diese URL gibst du den Spielern weiter (`?code=XXXXXX` kommt automatisch dazu, wenn der Host den Link teilt).

> Wichtig: GitHub Pages ist kostenlos für öffentliche Repositories. Die PeerJS-Verbindung (WebRTC) läuft dabei direkt zwischen den Browsern – es wird kein eigener Server gebraucht, aber eine Internetverbindung auf allen Geräten.

## Technik

- Vite + TypeScript, kein Framework (DOM-Rendering)
- PeerJS (WebRTC) – Host ist autoritativ; Lösungen und fremde Schätzungen werden nie vorzeitig an Spieler/Zuschauer gesendet (`sanitizeFor` in `src/core/game.ts`, per Test abgesichert)
- Host-Spielstand im Browser gespeichert (localStorage), Neuladen möglich
- Responsive: Handy (< 600 px, Aktionsknöpfe fest unten, mind. 48 px), Tablet (600–1199 px), PC/TV (≥ 1200 px, 3 Spalten 25 %/50 %/25 %), Fernseher mit 5 % Sicherheitsrand und großer Schrift
- Töne per Web Audio (abschaltbar), Animationen: Balken-Flip (0,6 s), fliegende Chips, hochzählender Pot, Konfetti beim Showdown

## Projektstruktur

```
index.html
src/
  main.ts            UI, Lobby, Host-Steuerung, Editor
  styles.css         Design-System (Mitternachtsblau/Kupfer), alle Layouts
  types.ts
  core/game.ts       Spielzustandsmaschine + Geheimhaltung
  core/poker.ts      Blinds, Dealer-Rotation, Side Pots, Showdown
  core/questions.ts  100 Standardfragen
  core/network.ts    PeerJS-Räume, Reconnect
  ui/sound.ts        Töne
tests/poker.test.ts  Vitest-Tests
.github/workflows/deploy.yml  GitHub Pages
```

## Lizenz

MIT
