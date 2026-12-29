#!/usr/bin/env python3
"""
All-in-one: Gmail-Adressen-Generator + Steam-Zugangsdaten-Generator.

What this single app does:
  1. Generates valid Gmail *address candidates* from a first/last name
     (format-checked: 6-30 chars, letters/digits/dots, no leading/trailing
      or consecutive dots). NOTE: it cannot check whether an address is free
      at Google - only Google's own signup form shows that.
  2. Generates a matching Steam username + strong password per candidate.
  3. Saves everything locally (records.json, gitignored), copies to clipboard.
  4. Opens the OFFICIAL signup pages (Google / Steam) in your browser.

What it deliberately does NOT do:
  - Create accounts at Google automatically (Google requires a phone number
    and interactive anti-bot checks; automated creation violates Google's
    and Steam's ToS and gets accounts banned).
  - Bypass CAPTCHAs or phone/email verification on either service.
  Those steps stay manual by design - the app prepares everything around them.

GUI:   python app.py
CLI:   python app.py --cli --first Max --last Mustermann --count 5
"""
from __future__ import annotations

import argparse
import json
import re
import secrets
import string
import sys
import webbrowser
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from steam_assistant import (  # reuse the tested generators
    STEAM_JOIN_URL, GMAIL_SIGNUP_URL, generate_password,
    generate_username, password_ok, copy_to_clipboard,
)

HERE = Path(__file__).resolve().parent
RECORDS_FILE = HERE / "records.json"


# ---------------------------------------------------------------- gmail ideas
def _clean_name(name: str) -> str:
    """'Max-Maria' -> 'maxmaria' (lowercase, only a-z0-9)."""
    name = name.lower()
    name = name.replace("ä", "ae").replace("ö", "oe").replace("ü", "ue").replace("ß", "ss")
    return re.sub(r"[^a-z0-9]", "", name)


def valid_gmail_local(local: str) -> bool:
    if not (6 <= len(local) <= 30):
        return False
    if local.startswith(".") or local.endswith(".") or ".." in local:
        return False
    return bool(re.fullmatch(r"[a-z0-9](?:\.?[a-z0-9])*", local))


def generate_gmail_candidates(first: str, last: str, count: int) -> list[str]:
    """Generate `count` unique, format-valid @gmail.com candidates from a name."""
    f, l = _clean_name(first), _clean_name(last)
    if not f and not l:
        raise ValueError("Vor- oder Nachname erforderlich")

    bases = []
    for cand in (f"{f}.{l}", f"{f}{l}", f"{f[0]}{l}" if f else l,
                 f"{f}_{l}".replace("_", "."), f"{l}.{f}"):
        cand = cand.strip(".")
        if valid_gmail_local(cand) and cand not in bases:
            bases.append(cand)

    out: list[str] = []
    seen: set[str] = set()

    def push(local: str) -> bool:
        if valid_gmail_local(local) and local not in seen:
            seen.add(local)
            out.append(f"{local}@gmail.com")
            return True
        return False

    for b in bases:
        if len(out) >= count:
            break
        push(b)

    # Fill up with numbered variants until count is reached (bounded tries).
    tries = 0
    while len(out) < count and tries < count * 100 + 100:
        tries += 1
        base = secrets.choice(bases) if bases else (f + l or f)
        ndigits = max(secrets.choice([2, 3, 4]), 6 - len(base))
        digits = "".join(secrets.choice(string.digits) for _ in range(ndigits))
        variant = f"{base}{digits}"
        if len(variant) > 30:
            variant = variant[: 30 - len(digits)] + digits
        push(variant)

    if len(out) < count:
        raise ValueError("Konnte nicht genug gültige Adressen erzeugen "
                         "(Name evtl. zu kurz - bitte längeren Namen nutzen)")
    return out


# ------------------------------------------------------- automatic name-picker
FIRST_NAMES = ["Max", "Leon", "Finn", "Jonas", "Felix", "Tim", "Paul", "Lukas",
               "Niklas", "Jan", "Mia", "Emma", "Hannah", "Sophia", "Emilia",
               "Mila", "Lea", "Lina", "Anna", "Sarah", "Ben", "Emil", "Elias",
               "Henry", "Oskar", "Anton", "Moritz", "Simon", "David", "Luca"]
LAST_NAMES = ["Mustermann", "Schmidt", "Schneider", "Fischer", "Weber",
              "Meyer", "Wagner", "Becker", "Hoffmann", "Schulz", "Koch",
              "Richter", "Klein", "Wolf", "Neumann", "Schwarz", "Zimmermann",
              "Kruger", "Hoffman", "Konig", "Fuchs", "Peters", "Lang",
              "Schmitt", "Werner", "Weiss", "Roth", "Frank", "Ludwig", "Simon"]


def random_person() -> tuple[str, str]:
    """Pick a random (first, last) pair - the app names everything itself."""
    return secrets.choice(FIRST_NAMES), secrets.choice(LAST_NAMES)


FEEDBACK_WORDS = ["fox", "wolf", "nova", "pixel", "shadow", "storm", "ghost",
                  "byte", "cobra", "tiger", "eagle", "zero", "volt", "ace"]


def make_random_records(count: int) -> list[dict]:
    """Fully automatic naming: per record a random person name, a Gmail
    address derived from it, a Steam username (person- or word-based) and a
    strong password. Nothing needs to be typed in by the user."""
    records: list[dict] = []
    used_gmail: set[str] = set()
    for _ in range(count):
        first, last = random_person()
        gmail = generate_gmail_candidates(first, last, 1)[0]
        tries = 0
        while gmail in used_gmail and tries < 20:  # keep batch unique
            gmail = generate_gmail_candidates(first, last, 1)[0]
            tries += 1
        used_gmail.add(gmail)
        pw = generate_password()
        assert password_ok(pw)
        steam_user = (generate_username(_clean_name(first) or "player")
                      if secrets.choice([True, False])
                      else generate_username(secrets.choice(FEEDBACK_WORDS)))
        records.append({
            "anzeigename": f"{first} {last}",   # auto-assigned name
            "gmail_vorschlag": gmail,          # still to create at Google (manually)
            "steam_benutzername": steam_user,
            "steam_passwort": pw,
            "status": "neu",
            "hinweis": "Gmail bei Google manuell erstellen, dann CAPTCHA + "
                       "E-Mail-Bestätigung bei Steam manuell abschließen.",
        })
    return records


# ------------------------------------------------------------------- records
def make_records(first: str, last: str, count: int) -> list[dict]:
    records = []
    for gmail in generate_gmail_candidates(first, last, count):
        pw = generate_password()
        assert password_ok(pw)
        records.append({
            "anzeigename": f"{first} {last}",
            "gmail_vorschlag": gmail,          # still to create at Google (manually)
            "steam_benutzername": generate_username(_clean_name(first) or "player"),
            "steam_passwort": pw,
            "status": "neu",
            "hinweis": "Gmail bei Google manuell erstellen, dann CAPTCHA + "
                       "E-Mail-Bestätigung bei Steam manuell abschließen.",
        })
    return records


def save_records(records: list[dict], path: Path = RECORDS_FILE) -> Path:
    existing = []
    if path.exists():
        try:
            existing = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            existing = []
    existing.extend(records)
    path.write_text(json.dumps(existing, indent=2, ensure_ascii=False), encoding="utf-8")
    return path


# ----------------------------------------------------------------------- CLI
def run_cli(args) -> int:
    count = max(1, min(args.count, 100))
    if getattr(args, "random_names", False):
        records = make_random_records(count)  # names are picked automatically
    else:
        first = args.first or input("Vorname: ")
        last = args.last or input("Nachname: ")
        records = make_records(first, last, count)

    print(f"\n{count} Vorschlagskonto(s) (Gmail-Adresse + Steam-Zugangsdaten):\n")
    for i, r in enumerate(records, 1):
        print(f"{i}. Name: {r['anzeigename']}")
        print(f"   Gmail: {r['gmail_vorschlag']}")
        print(f"   Steam: {r['steam_benutzername']} / {r['steam_passwort']}")

    if not args.no_save:
        save_records(records)
        print(f"\nGespeichert in {RECORDS_FILE} (danach in Passwort-Manager übertragen)")

    if args.open == "gmail":
        webbrowser.open(GMAIL_SIGNUP_URL)
        print("Google-Signup geöffnet - dort die Adresse manuell mit Telefonbestätigung anlegen.")
    elif args.open == "steam":
        webbrowser.open(STEAM_JOIN_URL)
        print("Steam-Signup geöffnet - CAPTCHA & E-Mail-Bestätigung manuell abschließen.")
    return 0


# ----------------------------------------------------------------------- GUI
def run_gui() -> int:
    import tkinter as tk
    from tkinter import messagebox, ttk

    root = tk.Tk()
    root.title("Gmail-Adressen + Steam-Account Generator (Assistent)")
    root.geometry("760x540")

    records: list[dict] = []

    frm = ttk.Frame(root, padding=12)
    frm.pack(fill="both", expand=True)

    ttk.Label(frm, text="Vorname:").grid(row=0, column=0, sticky="e")
    e_first = ttk.Entry(frm, width=28); e_first.grid(row=0, column=1, sticky="w")
    ttk.Label(frm, text="Nachname:").grid(row=0, column=2, sticky="e")
    e_last = ttk.Entry(frm, width=28); e_last.grid(row=0, column=3, sticky="w")

    ttk.Label(frm, text="Anzahl:").grid(row=1, column=0, sticky="e")
    spin = ttk.Spinbox(frm, from_=1, to=20, width=6)
    spin.set("3"); spin.grid(row=1, column=1, sticky="w")

    lst = tk.Listbox(frm, width=110, height=12)
    lst.grid(row=3, column=0, columnspan=4, sticky="nsew", pady=8)
    frm.rowconfigure(3, weight=1)

    def render(new):
        records.extend(new)
        lst.delete(0, tk.END)
        for i, r in enumerate(records, 1):
            lst.insert(tk.END, f"{i}. {r['anzeigename']} | {r['gmail_vorschlag']}  |  Steam: {r['steam_benutzername']}  |  Passwort: •••••")
        save_records(new)

    def generate():
        try:
            n = int(spin.get())
        except ValueError:
            messagebox.showerror("Fehler", "Anzahl muss eine Zahl sein."); return
        try:
            new = make_records(e_first.get(), e_last.get(), n)
        except ValueError as ex:
            messagebox.showerror("Fehler", str(ex)); return
        render(new)
        messagebox.showinfo("Fertig", f"{n} Einträge generiert & in records.json gespeichert.\n"
                                      "Passwort per Doppelklick auf einen Eintrag in die Zwischenablage "
                                      "(vollständige Zugangsdaten stehen in records.json).")

    def generate_random():
        try:
            n = int(spin.get())
        except ValueError:
            messagebox.showerror("Fehler", "Anzahl muss eine Zahl sein."); return
        new = make_random_records(n)  # names picked automatically
        render(new)
        messagebox.showinfo("Fertig", f"{n} Einträge mit Zufallsnamen generiert & gespeichert.")

    def copy_selected(_event=None):
        sel = lst.curselection()
        if not sel:
            return
        r = records[sel[0]]
        text = (f"Name: {r['anzeigename']}\n"
                f"Gmail-Vorschlag: {r['gmail_vorschlag']}\n"
                f"Steam-Benutzer: {r['steam_benutzername']}\n"
                f"Steam-Passwort: {r['steam_passwort']}")
        if copy_to_clipboard(text):
            messagebox.showinfo("Kopiert", "Zugangsdaten in Zwischenablage kopiert.")
        else:
            messagebox.showwarning("Hinweis", text)

    btns = ttk.Frame(frm)
    btns.grid(row=4, column=0, columnspan=4, sticky="w", pady=4)
    ttk.Button(btns, text="Generieren", command=generate).pack(side="left", padx=2)
    ttk.Button(btns, text="Zufall generieren (Namen automatisch)", command=generate_random).pack(side="left", padx=2)
    ttk.Button(btns, text="Auswahl kopieren", command=copy_selected).pack(side="left", padx=2)
    ttk.Button(btns, text="Gmail-Signup öffnen (manuell)",
               command=lambda: webbrowser.open(GMAIL_SIGNUP_URL)).pack(side="left", padx=2)
    ttk.Button(btns, text="Steam öffnen (manuell)",
               command=lambda: webbrowser.open(STEAM_JOIN_URL)).pack(side="left", padx=2)

    ttk.Label(frm, text="Hinweis: Die App legt keine Google-/Steam-Konten automatisch an - "
                        "Telefonbestätigung & CAPTCHA machst du auf den offiziellen Seiten selbst.",
              foreground="#888").grid(row=5, column=0, columnspan=4, sticky="w")
    lst.bind("<Double-Button-1>", copy_selected)
    root.mainloop()
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="All-in-one Gmail-/Steam-Assistent")
    ap.add_argument("--cli", action="store_true", help="Kommandozeilen-Modus statt GUI")
    ap.add_argument("--random-names", action="store_true",
                    help="Namen werden automatisch gewürfelt (kein --first/--last nötig)")
    ap.add_argument("--first", help="Vorname (für Gmail-Vorschläge)")
    ap.add_argument("--last", help="Nachname")
    ap.add_argument("--count", type=int, default=3)
    ap.add_argument("--open", choices=["gmail", "steam", "none"], default="none")
    ap.add_argument("--no-save", action="store_true")
    args = ap.parse_args(argv)
    return run_cli(args) if args.cli else run_gui()


if __name__ == "__main__":
    raise SystemExit(main())
