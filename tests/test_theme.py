import json
from pathlib import Path
import tempfile
import unittest

from scripts.claude_theme import SELECTION, apply, read_object, restore, write_object


class NativeThemeTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.home = Path(self.tmp.name)
        self.preferences = self.home/".claude/settings.json"

    def tearDown(self):
        self.tmp.cleanup()

    def test_activation_changes_only_theme_and_restore_keeps_later_changes(self):
        original = {"theme": "light", "model": "existing-model", "unrelated": {"kept": True}}
        write_object(self.preferences, original)
        apply(self.home, activate=True)
        data = read_object(self.preferences)
        self.assertEqual(data, {**original, "theme": SELECTION})
        self.assertEqual(read_object(self.home/".claude/themes/metax-purple.json")["overrides"]["claude"], "#b79af7")
        apply(self.home, activate=True)
        data["later_setting"] = "keep"
        write_object(self.preferences, data)
        restore(self.home)
        self.assertEqual(read_object(self.preferences), {**original, "later_setting": "keep"})

    def test_restore_removes_previously_absent_selection(self):
        apply(self.home, activate=True)
        restore(self.home)
        self.assertNotIn("theme", read_object(self.preferences))

    def test_install_without_activation_preserves_preferences(self):
        write_object(self.preferences, {"theme": "dark"})
        apply(self.home)
        self.assertEqual(read_object(self.preferences), {"theme": "dark"})

    def test_restore_respects_subsequent_user_theme_selection(self):
        apply(self.home, activate=True)
        write_object(self.preferences, {"theme": "light"})
        with self.assertRaises(ValueError):
            restore(self.home)
        self.assertEqual(read_object(self.preferences)["theme"], "light")

    def test_invalid_json_is_preserved(self):
        self.preferences.parent.mkdir(parents=True, exist_ok=True)
        self.preferences.write_text("invalid")
        with self.assertRaises(json.JSONDecodeError):
            apply(self.home, activate=True)
        self.assertEqual(self.preferences.read_text(), "invalid")


if __name__ == "__main__":
    unittest.main()
