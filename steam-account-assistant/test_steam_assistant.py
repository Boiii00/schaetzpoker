import unittest
from steam_assistant import (
    valid_email, gmail_alias, generate_password, generate_username,
    password_ok, build_credentials,
)

class TestAssistant(unittest.TestCase):
    def test_valid_email(self):
        self.assertTrue(valid_email("name@gmail.com"))
        self.assertFalse(valid_email("name@"))
        self.assertFalse(valid_email("name gmail"))

    def test_gmail_alias(self):
        self.assertEqual(gmail_alias("Name@Gmail.com"), "name+steam@gmail.com")
        self.assertEqual(gmail_alias("name+old@gmail.com"), "name+steam@gmail.com")
        with self.assertRaises(ValueError):
            gmail_alias("kaputt")

    def test_password_rules(self):
        for _ in range(50):
            pw = generate_password()
            self.assertTrue(password_ok(pw), pw)
            self.assertEqual(len(pw), 20)

    def test_username(self):
        u = generate_username("Mein-Name!")
        self.assertRegex(u, r"^meinnamed?\d{5}$|^[a-z0-9_]+\d{5}$")

    def test_build_credentials(self):
        c = build_credentials("name+steam@gmail.com", "player")
        self.assertTrue(valid_email(c["email"]))
        self.assertTrue(password_ok(c["password"]))
        self.assertTrue(c["steam_username"].startswith("player"))

if __name__ == "__main__":
    unittest.main(verbosity=2)
