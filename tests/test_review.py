import base64
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from split_expenses import review

CARD = """Date,Description,Amount
01/02/2026,STARBUCKS #1234,-5.25
01/09/2026,STARBUCKS #5678,-6.10
01/05/2026,COSTCO WHSE,-120.00
01/06/2026,ACME PAYROLL,2500.00
"""


class ReviewTest(unittest.TestCase):
    """Going through statements on the page, with split-statements' files and memory."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        (self.root / "statements").mkdir()
        (self.root / "statements" / "card.csv").write_text(CARD)
        self.cache = self.root / "desktop-data" / "statement-transactions.json"

    def tearDown(self):
        self.tmp.cleanup()

    def pending(self, person="me"):
        return review.pending(self.root, person, "me", self.cache)

    def answer(self, group, choice, once=False, ids=None):
        body = {"ids": ids or [i["id"] for i in group["items"]], "choice": choice, "once": once}
        return review.answer(self.root, "me", "me", self.cache, body)

    def group(self, key, result=None):
        return next(g for g in (result or self.pending())["groups"] if g["key"] == key)

    def state(self):
        return json.loads((self.root / ".split_state.json").read_text())

    def rows(self, name):
        path = self.root / name
        return path.read_text().splitlines()[1:] if path.exists() else []

    def test_grouped_by_merchant_with_suggestions(self):
        p = self.pending()
        self.assertEqual([g["key"] for g in p["groups"]], ["out|starbucks", "out|costco whse", "in|acme payroll"])
        self.assertEqual(self.group("out|starbucks", p)["hint"]["choice"], {"self": "dining"})
        self.assertEqual(p["people"], ["me"])

    def test_an_answer_is_written_remembered_and_done(self):
        after = self.answer(self.group("out|starbucks"), {"split": "dining"})
        self.assertEqual(len(self.rows("split_transactions.csv")), 2)
        self.assertEqual(self.state()["vendor_rules"]["starbucks"], {"split": "dining"})
        self.assertNotIn("out|starbucks", [g["key"] for g in after["groups"]])

    def test_this_time_only_and_some_lines(self):
        g = self.group("out|starbucks")
        after = self.answer(g, {"self": "groceries"}, once=True, ids=[g["items"][0]["id"]])
        self.assertEqual(self.state()["vendor_rules"], {}, "not remembered")
        self.assertEqual(len(self.group("out|starbucks", after)["items"]), 1, "the other line is still to do")

    def test_remembered_next_time(self):
        self.answer(self.group("out|starbucks"), {"split": "dining"})
        (self.root / "statements" / "card2.csv").write_text("Date,Description,Amount\n02/02/2026,STARBUCKS #9,-4.00\n")
        hint = self.group("out|starbucks")["hint"]
        self.assertEqual((hint["choice"], hint["remembered"]), ({"split": "dining"}, True))

    def test_undo(self):
        self.answer(self.group("in|acme payroll"), "income")
        after = review.undo(self.root, "me", "me", self.cache)
        self.assertEqual(after["undone"], "ACME PAYROLL")
        self.assertEqual(self.rows("personal_transactions.csv"), [])
        self.assertEqual(self.state(), {"done": [], "vendor_rules": {}})
        with self.assertRaises(ValueError):
            review.undo(self.root, "me", "me", self.cache)

    def test_undo_keeps_only_the_last_steps(self):
        with mock.patch.object(review, "MAX_UNDO", 2):
            self.answer(self.group("out|starbucks"), "exclude")
            self.answer(self.group("out|costco whse"), "exclude")
            self.answer(self.group("in|acme payroll"), "exclude")
            self.assertEqual(review.undo(self.root, "me", "me", self.cache)["undone"], "ACME PAYROLL")
            self.assertEqual(review.undo(self.root, "me", "me", self.cache)["undone"], "COSTCO WHSE")
            with self.assertRaises(ValueError):
                review.undo(self.root, "me", "me", self.cache)

    def test_already_recorded_isnt_added_twice(self):
        (self.root / "personal_transactions.csv").write_text(
            "date,amount,vendor,category,id\n2026-01-05,120.00,COSTCO WHSE,groceries,old-id\n"
        )
        after = self.answer(self.group("out|costco whse"), {"self": "groceries"})
        self.assertEqual(after["skipped"], 1)
        self.assertEqual(len(self.rows("personal_transactions.csv")), 1)

    def test_wrong_answers_are_refused(self):
        with self.assertRaises(ValueError):
            self.answer(self.group("in|acme payroll"), {"self": "dining"})  # money in isn't spending
        with self.assertRaises(ValueError):
            self.answer(self.group("out|starbucks"), {"self": "not-a-category"})
        g = self.group("out|starbucks")
        self.answer(g, "exclude")
        with self.assertRaises(ValueError):
            self.answer(g, "exclude")  # already done
        with self.assertRaises(ValueError):
            review.pending(self.root, "../x", "me", self.cache)

    def test_someone_elses_statements(self):
        (self.root / "statements" / "jordan").mkdir()
        (self.root / "statements" / "jordan" / "card.csv").write_text(CARD)
        self.assertEqual(self.pending()["people"], ["me", "jordan"])
        g = self.group("in|acme payroll", self.pending("jordan"))
        review.answer(self.root, "jordan", "me", self.cache, {"ids": [g["items"][0]["id"]], "choice": "income"})
        self.assertTrue((self.root / "data" / "jordan" / "personal_transactions.csv").exists())
        self.assertEqual(self.rows("personal_transactions.csv"), [], "not in your files")

    def test_finish_summarizes_and_files_away(self):
        self.answer(self.group("in|acme payroll"), "income")
        self.answer(self.group("out|starbucks"), {"split": "dining"})
        self.assertEqual(self.pending()["unfinished"], 3)
        done = review.finish(self.root, "me", "me", self.cache)
        summary = self.root / done["finished"]
        self.assertTrue(done["finished"].startswith("archive/"))
        self.assertEqual(json.loads(summary.read_text())["shared"]["total_cents"], 1135)
        self.assertFalse((self.root / "split_transactions.csv").exists(), "moved to the archive")
        self.assertEqual(done["unfinished"], 0)
        self.assertFalse(done["undo"], "nothing to undo once it's filed")
        self.assertNotIn("out|starbucks", [g["key"] for g in done["groups"]], "still remembered as done")

    def test_accept_all_remembered(self):
        self.answer(
            self.group("out|starbucks"), {"split": "dining"}, ids=[self.group("out|starbucks")["items"][0]["id"]]
        )
        self.answer(self.group("out|costco whse"), {"self": "groceries"})
        self.answer(self.group("in|acme payroll"), "income")
        more = "Date,Description,Amount\n02/02/2026,COSTCO WHSE,-80.00\n02/03/2026,ACME PAYROLL,2500.00\n"
        (self.root / "statements" / "feb.csv").write_text(more)
        before = self.rows("personal_transactions.csv")
        done = review.accept_remembered(self.root, "me", "me", self.cache)
        self.assertEqual(done["accepted"], 3, "the other Starbucks line, and February's Costco and payroll")
        self.assertEqual(done["groups"], [])
        self.assertEqual(len(self.rows("personal_transactions.csv")), len(before) + 2)
        review.undo(self.root, "me", "me", self.cache)
        self.assertEqual(self.rows("personal_transactions.csv"), before, "one undo for all of it")
        self.assertEqual(review.to_go(self.root, "me", self.cache), 3)

    def test_a_bigger_than_usual_line_is_left_to_look_at(self):
        self.answer(self.group("out|costco whse"), {"self": "groceries"})
        lines = "".join(f"0{m}/05/2026,COSTCO WHSE,-{a}\n" for m, a in ((2, "80.00"), (3, "90.00"), (4, "650.00")))
        (self.root / "statements" / "more.csv").write_text("Date,Description,Amount\n" + lines)
        with self.assertRaisesRegex(ValueError, "nothing remembered"):
            review.accept_remembered(self.root, "me", "me", self.cache)

    def test_count_to_go(self):
        self.assertEqual(review.to_go(self.root, "me", self.cache), 4)
        self.answer(self.group("out|starbucks"), "exclude")
        self.assertEqual(review.to_go(self.root, "me", self.cache), 2)

    def add(self, name, data, person="me"):
        body = {"name": name, "data": base64.b64encode(data).decode()}
        return review.add_file(self.root, person, "me", self.cache, body)

    def test_dropped_files_are_added_never_overwritten_or_doubled(self):
        more = b"Date,Description,Amount\n02/02/2026,REI 1234,-42.00\n"
        added = self.add("C:\\Users\\me\\Downloads\\card.csv", more)
        self.assertEqual(added["added"], "card-2.csv", "a different file with the same name")
        self.assertIn("out|rei", [g["key"] for g in added["groups"]])
        self.assertEqual(self.add("copy.csv", more)["same"], "card-2.csv", "already there under another name")
        self.assertEqual(sorted(p.name for p in (self.root / "statements").iterdir()), ["card-2.csv", "card.csv"])
        self.assertEqual(self.add("jan.pdf", b"%PDF-1.7 ...", "jordan")["added"], "jan.pdf")
        self.assertTrue((self.root / "statements" / "jordan" / "jan.pdf").exists())

    def test_dropped_files_that_arent_statements(self):
        for name, data in (("notes.txt", b"x"), ("fake.pdf", b"not a pdf"), (".hidden.csv", b"x"), ("a.csv", b"")):
            with self.assertRaises(ValueError, msg=name):
                self.add(name, data)
        with self.assertRaises(ValueError):
            review.add_file(self.root, "me", "me", self.cache, {"name": "a.csv", "data": "not base64!"})

    def test_nothing_to_finish(self):
        with self.assertRaisesRegex(ValueError, "Nothing to summarize"):
            review.finish(self.root, "me", "me", self.cache)


if __name__ == "__main__":
    unittest.main()
