import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


TEMPLATES = Path(__file__).resolve().parents[1] / "challenger-templates"


class ScalarTargetsTest(unittest.TestCase):
    def convert(self, template, *args):
        destination = self.root / template
        subprocess.run(
            [sys.executable, str(TEMPLATES / template), *args, "--out", str(destination)],
            check=True, capture_output=True,
        )
        lines = (destination / "train.jsonl").read_text(encoding="utf-8").splitlines()
        return [json.loads(line)["messages"][-1]["content"] for line in lines]

    def test_scalar_answers_survive_both_conversion_paths(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.root = Path(tmp)
            empty = self.root / "baseline.jsonl"
            empty.touch()
            source = self.root / "data.jsonl"
            rows = [
                {"question": "sum", "expected": 0, "response": 0, "answer": "fallback"},
                {"question": "valid", "answer": False},
                {"question": "missing", "expected": None, "response": "", "answer": "ok"},
                {"question": "skip", "answer": None},
            ]
            source.write_text("".join(json.dumps(row) + "\n" for row in rows), encoding="utf-8")
            for script, args in (
                ("error_driven.py", ["--train-data", empty, "--failures", source]),
                ("synthesize_from_raw.py", ["--raw", source]),
            ):
                with self.subTest(script=script):
                    self.assertEqual(self.convert(script, *args), ["0", "False", "ok"])
