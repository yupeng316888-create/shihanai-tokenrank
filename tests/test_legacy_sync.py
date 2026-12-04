import copy
from pathlib import Path
import runpy
import sqlite3
import unittest

ROOT = Path(__file__).resolve().parents[1]
apply_batch = runpy.run_path(str(ROOT / "scripts/sync-legacy.py"))["apply_batch"]
TIME = "2026-12-04T18:32:15.26+08:00"


def snapshot(seq, amount, day="2026-12-04"):
    return {"format": 1, "memberId": "old", "devices": [{
        "id": "device-a", "seq": seq, "snapshot": f"snapshot-{seq}", "version": "0.4.0", "seen": TIME,
        "reports": [[day, "codex", "model", amount, 0, 0, 0, TIME]],
        "days": [[day, amount, amount, seq, TIME]]
    }]}


class SyncTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript((ROOT / "server/schema.sql").read_text())
        for name in ["old", "native"]:
            self.db.execute("""INSERT INTO rank_member
                (id,display_name,display_name_normalized,secret_hash,joined_at,created_at,updated_at)
                VALUES(?,?,?,'test',?,?,?)""", (name, name, name, TIME, TIME, TIME))
        self.db.commit()
        self.native = {"format": 1, "memberId": "native", "devices": []}

    def sync(self, record):
        apply_batch(self.db, ["old", "native"], [record, self.native])

    def test_replay_new_batch_empty_snapshot_and_older_history(self):
        old = snapshot(1, 7, "2026-12-01")
        self.sync(old)
        updated = snapshot(2, 11)
        self.sync(updated)
        changes = self.db.total_changes
        self.sync(updated)
        self.sync(old)
        self.assertEqual(changes, self.db.total_changes)
        self.assertEqual(self.db.execute("SELECT SUM(input_tokens) FROM token_report").fetchone()[0], 18)
        empty = snapshot(3, 0)
        empty["devices"][0]["reports"] = []
        self.sync(empty)
        self.assertEqual(self.db.execute("SELECT SUM(input_tokens) FROM token_report").fetchone()[0], 7)

    def test_newer_native_capture_wins_and_separate_member_stays_untouched(self):
        native = snapshot(20, 60)
        self.sync(native)
        self.db.execute("UPDATE collector_device SET synced_here=1")
        self.db.execute("UPDATE token_report SET source='collector'")
        self.db.commit()
        other = copy.deepcopy(native)
        other["memberId"] = "native"
        other["devices"][0]["id"] = "native-only"
        apply_batch(self.db, ["native"], [other])
        self.sync(snapshot(19, 200))
        self.assertEqual(self.db.execute("SELECT input_tokens,source FROM token_report WHERE member_id='old'").fetchone(), (60, "collector"))
        self.sync(snapshot(21, 70))
        self.assertEqual(self.db.execute("SELECT synced_here FROM collector_device WHERE device_key='device-a'").fetchone()[0], 1)
        self.assertEqual(self.db.execute("SELECT SUM(input_tokens) FROM token_report WHERE member_id='native'").fetchone()[0], 60)

    def test_collision_rolls_back_batch_and_wrong_members_rejected(self):
        self.sync(snapshot(2, 11))
        wrong_owner = copy.deepcopy(snapshot(5, 77))
        wrong_owner["memberId"] = "native"
        with self.assertRaises(ValueError):
            apply_batch(self.db, ["old", "native"], [snapshot(3, 99), wrong_owner])
        self.assertEqual(self.db.execute("SELECT SUM(input_tokens) FROM token_report").fetchone()[0], 11)
        with self.assertRaises(ValueError):
            apply_batch(self.db, ["native"], [snapshot(4, 8)])


if __name__ == "__main__":
    unittest.main()
