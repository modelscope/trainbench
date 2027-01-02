import io
import json
import runpy
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[1] / "challenger-templates" / "judge.py"


class JudgeTest(unittest.TestCase):
    def grade(self, rows, replies=None):
        with tempfile.TemporaryDirectory() as directory:
            pred, rubric, out = [Path(directory) / name for name in ("pred.jsonl", "rubric", "scores.jsonl")]
            pred.write_text("\n".join(json.dumps(r) for r in rows), encoding="utf-8")
            rubric.write_text('{"expect":"gold","predict":"answer"}', encoding="utf-8")
            args = [str(SCRIPT), "--pred", str(pred), "--rubric", str(rubric), "--out", str(out)]
            if replies is not None:
                args += ["--mode", "llm", "--api-base", "http://localhost", "--model", "fake"]
            responses = [
                io.BytesIO(json.dumps({"choices": [{"message": {"content": text}}]}).encode())
                for text in replies or []
            ]
            with patch.object(sys, "argv", args), patch("urllib.request.urlopen", side_effect=responses):
                runpy.run_path(str(SCRIPT), run_name="__main__")
            return [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines()]

    def test_rule_requires_both_fields_but_accepts_zero(self):
        rows = self.grade([{}, {"gold": None, "answer": None}, {"gold": 0, "answer": " 0 "},
                           {"gold": "yes", "answer": "no"}])
        self.assertEqual([r["score"] for r in rows[:-1]], [None, None, 1.0, 0.0])
        self.assertEqual(rows[-1], {"overall": 0.5, "n": 2})

    def test_nonfinite_judgments_do_not_count(self):
        rows = self.grade([{}] * 4, ["nan", "inf", "-inf", "0.25"])
        self.assertEqual([r["score"] for r in rows[:-1]], [None, None, None, 0.25])
        self.assertEqual(rows[-1], {"overall": 0.25, "n": 1})

    def test_all_invalid_is_an_error(self):
        for replies in (None, ["NaN"]):
            with self.subTest(replies=replies):
                with self.assertRaises(SystemExit) as error:
                    self.grade([{}], replies)
                self.assertEqual(error.exception.code, 2)
