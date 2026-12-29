#!/usr/bin/env python3
"""
Steam Account Assistant (semi-automated, for your OWN single account)

Does:
  - generates a username + strong password
  - optionally builds a Gmail +-alias from YOUR existing Gmail address
  - saves the credentials locally (credentials.json, gitignored)
  - opens the official Steam / Gmail signup pages in your browser
  - copies username/password/e-mail to the clipboard (Windows, via tkinter)

Does NOT:
  - create Gmail accounts automatically (Google requires phone + anti-bot checks)
  - bypass CAPTCHAs, phone verification, or Steam's bot protection
  - create accounts in bulk

Those steps are deliberately left manual: you solve the CAPTCHA and click
the verification link in your own inbox. Everything around it is automated.
"""
from __future__ import annotations

import argparse
import json
import random
import re
import secrets
import string
import sys
import webbrowser
from pathlib import Path

STEAM_JOIN_URL = "https://store.steampowered.com/join/"
GMAIL_SIGNUP_URL = "https://accounts.google.com/signup"
HERE = Path(__file__).resolve().parent
OUT_FILE = HERE / "credentials.json"

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def valid_email(email: str) -> bool:
    return bool(EMAIL_RE.match(email.strip()))


def gmail_alias(base_email: str, tag: str = "steam") -> str:
    """
    "name@gmail.com" -> "name+steam@gmail.com" (mail still arrives in your inbox).
    Only makes sense for YOUR OWN Gmail address.
    """
    base_email = base_email.strip().lower()
    if not valid_email(base_email):
        raise ValueError(f"Ungültige E-Mail-Adresse: {base_email!r}")
    local, domain = base_email.split("@", 1)
    local = local.split("+", 1)[0]  # strip any existing alias
    tag = re.sub(r"[^a-z0-9]", "", tag.lower()) or "steam"
    return f"{local}+{tag}@{domain}"


def generate_password(length: int = 20) -> str:
    alphabet = string.ascii_letters + string.digits + "!@#%^&*"
    # Guarantee at least one of each class, then shuffle.
    chars = [
        secrets.choice(string.ascii_uppercase),
        secrets.choice(string.ascii_lowercase),
        secrets.choice(string.digits),
        secrets.choice("!@#%^&*"),
    ]
    chars += [secrets.choice(alphabet) for _ in range(length - 4)]
    random.SystemRandom().shuffle(chars)
    return "".join(chars)


def generate_username(prefix: str = "player") -> str:
    prefix = re.sub(r"[^a-z0-9_]", "", prefix.lower()) or "player"
    suffix = "".join(secrets.choice(string.digits) for _ in range(5))
    return f"{prefix}{suffix}"


def password_ok(pw: str) -> bool:
    return (
        len(pw) >= 14
        and any(c.isupper() for c in pw)
        and any(c.islower() for c in pw)
        and any(c.isdigit() for c in pw)
        and any(c in "!@#%^&*" for c in pw)
    )


def copy_to_clipboard(text: str) -> bool:
    """Best-effort clipboard via tkinter (stdlib). Returns success."""
    try:
        import tkinter as tk

        root = tk.Tk()
        root.withdraw()
        root.clipboard_clear()
        root.clipboard_append(text)
        root.update()
        root.destroy()
        return True
    except Exception:
        return False


def build_credentials(email: str, username_prefix: str) -> dict:
    pw = generate_password()
    assert password_ok(pw), "Generiertes Passwort erfüllt die Regeln nicht"
    return {
        "email": email,
        "steam_username": generate_username(username_prefix),
        "password": pw,
        "steam_join_url": STEAM_JOIN_URL,
        "notes": (
            "Du musst auf der Steam-Seite selbst: CAPTCHA lösen, "
            "E-Mail bestätigen (Link in deiner Inbox anklicken)."
        ),
    }


def save_credentials(data: dict, path: Path = OUT_FILE) -> Path:
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    return path


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Legitimer Steam-Account-Assistent (eigenes Konto)")
    ap.add_argument("--email", help="Deine vorhandene E-Mail (z. B. deine Gmail-Adresse)")
    ap.add_argument("--use-gmail-alias", action="store_true",
                    help="Aus --email eine +steam-Adresse bilden (nur eigene Gmail-Adresse)")
    ap.add_argument("--username-prefix", default="player")
    ap.add_argument("--open", choices=["steam", "gmail", "none"], default="steam",
                    help="Welche Seite im Browser öffnen (Standard: steam)")
    ap.add_argument("--no-save", action="store_true", help="Nicht in credentials.json speichern")
    ap.add_argument("--dry-run", action="store_true",
                    help="Nur Generierung testen, nichts öffnen/speichern (für Tests)")
    args = ap.parse_args(argv)

    email = (args.email or "").strip()
    if not email and not args.dry_run:
        email = input("Deine vorhandene E-Mail-Adresse: ").strip()

    if args.dry_run:
        email = email or "test@gmail.com"
    if not valid_email(email):
        print(f"Fehler: ungültige E-Mail {email!r}", file=sys.stderr)
        return 2

    if args.use_gmail_alias:
        email = gmail_alias(email, "steam")

    creds = build_credentials(email, args.username_prefix)

    if args.dry_run:
        # Never print a real password in tests; show shape only.
        print(json.dumps({**creds, "password": f"<{len(creds['password'])} Zeichen, Regeln OK>"}, indent=2))
        return 0

    if not args.no_save:
        save_credentials(creds)
        print(f"Gespeichert: {OUT_FILE}")

    copied = copy_to_clipboard(creds["password"])
    print("\n=== Deine Zugangsdaten (eigenes Konto) ===")
    print(f"E-Mail:           {creds['email']}")
    print(f"Steam-Benutzer:   {creds['steam_username']}")
    print(f"Passwort:         {creds['password']}")
    print(f"In Zwischenablage kopiert: {copied}")
    print("\nManuelle Schritte (bewusst nicht automatisiert):")
    print("  1. Steam-Seite öffnen, Felder ausfüllen (Passwort ist kopiert).")
    print("  2. CAPTCHA selbst lösen und 'Join' klicken.")
    print("  3. Bestätigungsmail in deiner Inbox öffnen und Link anklicken.")
    print("  4. Danach Passwort in einen Passwort-Manager übernehmen,")
    print("     danach credentials.json löschen.")

    if args.open == "steam":
        webbrowser.open(STEAM_JOIN_URL)
    elif args.open == "gmail":
        # Only OPENS Google's official signup; account creation itself stays manual
        # (phone verification / anti-bot are mandatory there).
        webbrowser.open(GMAIL_SIGNUP_URL)
        print("\nHinweis: Gmail-Anmeldung ist manuell — Google verlangt Telefon-Bestätigung.")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
