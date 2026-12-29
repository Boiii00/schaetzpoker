# All-in-one: Gmail-Adressen- + Steam-Account-Assistent

## Die eine Anwendung (`app.py`)
GUI (Standard) oder CLI — beides in einem Programm:

```powershell
python app.py                                    # GUI-Fenster
python app.py --cli --first Max --last Mustermann --count 5 --open gmail
python app.py --cli --random-names --count 5     # Namen werden automatisch gewürfelt
```

Die App generiert pro Eintrag:
1. einen **Gmail-Adressen-Vorschlag** (formatgeprüft: 6–30 Zeichen, keine
   führenden/abschließenden/doppelten Punkte; ob die Adresse bei Google frei
   ist, zeigt nur Googles eigenes Formular),
2. einen **Steam-Benutzernamen** und ein **starkes Passwort** (20 Zeichen),

…speichert alles in `records.json` (gitignored) und öffnet auf Knopfdruck die
offiziellen Signup-Seiten von Google/Steam. Telefonbestätigung bei Google
sowie CAPTCHA + E-Mail-Bestätigung bei Steam bleiben manuelle Schritte auf
diesen offiziellen Seiten — die App legt keine Konten bei Google/Steam an.

---

# Steam Account Assistant (halbautomatisch, eigenes Konto)

## Was das Tool tut
- Generiert Steam-Benutzernamen + starkes Passwort (20 Zeichen, alle Zeichenk Klassen)
- Bildet optional eine `+steam`-Alias-Adresse aus **deiner eigenen** Gmail-Adresse
  (Bestätigungsmail landet trotzdem in deiner Inbox)
- Speichert Zugangsdaten lokal in `credentials.json` (bitte danach in einen
  Passwort-Manager übertragen und Datei löschen)
- Kopiert das Passwort in die Zwischenablage und öffnet die offizielle Steam-Seite

## Was es bewusst NICHT tut
- Keine automatische Gmail-Kontoerstellung — Google erzwingt Telefonnummer +
  Anti-Bot-Prüfungen; automatisierte Erstellung verstößt gegen Googles/Steams ToS
  und die Konten werden üblicherweise gesperrt.
- Kein CAPTCHA-Bypass, keine Massen-Erstellung.

## Manuelle Schritte, die übrig bleiben
1. Auf der Steam-Join-Seite Felder ausfüllen (Passwort ist in Zwischenablage).
2. CAPTCHA selbst lösen, "Join" klicken.
3. Bestätigungs-Link in deiner E-Mail anklicken.

## Nutzung
```powershell
cd steam-account-assistant
python steam_assistant.py --email deine@gmail.com --use-gmail-alias
# nur testen (nichts öffnen/speichern):
python steam_assistant.py --email du@gmail.com --dry-run
python -m unittest -v
```

Nur Standardbibliothek — keine Installation nötig (Python 3.11+ getestet).
