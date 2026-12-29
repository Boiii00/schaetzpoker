import unittest
from app import (valid_gmail_local, generate_gmail_candidates, make_records,
                 _clean_name, make_random_records, random_person, FIRST_NAMES, LAST_NAMES)
from steam_assistant import password_ok

class TestGmailGenerator(unittest.TestCase):
    def test_clean_name(self):
        self.assertEqual(_clean_name("Max-Maria"), "maxmaria")
        self.assertEqual(_clean_name("Jürgen"), "juergen")

    def test_valid_gmail_local(self):
        self.assertTrue(valid_gmail_local("max.mustermann"))
        self.assertTrue(valid_gmail_local("mmustermann42"))
        self.assertFalse(valid_gmail_local("max..mustermann"))   # consecutive dots
        self.assertFalse(valid_gmail_local(".maxmustermann"))    # leading dot
        self.assertFalse(valid_gmail_local("maxm."))             # trailing dot
        self.assertFalse(valid_gmail_local("max"))               # too short (<6)
        self.assertFalse(valid_gmail_local("a" * 31))            # too long (>30)

    def test_candidates_unique_and_valid(self):
        cands = generate_gmail_candidates("Max", "Mustermann", 10)
        self.assertEqual(len(cands), 10)
        self.assertEqual(len(set(cands)), 10)  # unique
        for c in cands:
            self.assertTrue(c.endswith("@gmail.com"), c)
            self.assertTrue(valid_gmail_local(c.split("@")[0]), c)

    def test_make_records(self):
        recs = make_records("Max", "Mustermann", 3)
        self.assertEqual(len(recs), 3)
        for r in recs:
            self.assertTrue(r["gmail_vorschlag"].endswith("@gmail.com"))
            self.assertTrue(password_ok(r["steam_passwort"]))
            self.assertEqual(r["status"], "neu")

    def test_random_person_from_lists(self):
        for _ in range(30):
            f, l = random_person()
            self.assertIn(f, FIRST_NAMES)
            self.assertIn(l, LAST_NAMES)

    def test_make_random_records_auto_names(self):
        recs = make_random_records(8)
        self.assertEqual(len(recs), 8)
        gmails = [r["gmail_vorschlag"] for r in recs]
        self.assertEqual(len(set(gmails)), 8)  # unique within batch
        for r in recs:
            self.assertIn(" ", r["anzeigename"])                     # auto name present
            self.assertTrue(valid_gmail_local(r["gmail_vorschlag"].split("@")[0]))
            self.assertTrue(password_ok(r["steam_passwort"]))
            self.assertTrue(r["steam_benutzername"])

    def test_short_name_direct_bases_invalid_but_filled(self):
        # "a.b" style bases are <6 chars -> must be padded with digits to be valid
        cands = generate_gmail_candidates("Al", "Bo", 3)
        self.assertEqual(len(cands), 3)
        for c in cands:
            self.assertTrue(valid_gmail_local(c.split("@")[0]), c)

if __name__ == "__main__":
    unittest.main(verbosity=2)
