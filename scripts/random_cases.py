"""
Random texts and options, with the result Python gives, for scripts/compare_rules.mjs.

The shared test cases cover every rule on its own. This mixes rules, odd characters and options
at random, which is where the two languages drift apart. The same seed always gives the same texts.

    make compare              # 5,000 texts
    make compare SEED=7 N=20000
"""

import json
import sys
from dataclasses import asdict
from hashlib import sha256
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from tools import transforms  # noqa: E402

WORDS = [
    *transforms.FILLER_PHRASES,
    *transforms.PLAIN_WORDS,
    *transforms.CONTRACTIONS,
    *transforms.SLIPS,
    *transforms.PARAPHRASES,
    *transforms.GRAMMAR_FIXES,
    *(
        "your",
        "its",
        "their",
        "good",
        "i",
        "i.e.",
        "for",
        "since",
        "2 years",
        "a week",
        "course",
        "the",
        "of",
    ),
    *("word", "Hello", "WORLD", "résumé", "İstanbul", "ıs", "diſcuſs", "Straße", "ΟΔΟΣ", "ﬁne", "ǆ", "Åb"),
    *("한글", "日本語", "کتاب", "می\u200cخواهم", "👩\u200d💻", "👨\u200d👩\u200d👧", "🇵🇰", "e\u0301"),
    *("½", "²", "Ⅷ", "3.5", "x²", "ª"),
]
SEPARATORS = [
    *(" ", " ", " ", "  ", "\n", "\n\n", "\r\n", "\r", "\t", "\x0b", "\x0c", "\x1c", "\x1f", "\x85"),
    *("\u00a0", "\u2003", "\u202f", "\u3000", "\u2028", "\u2029", "\ufeff", "\u200b", "\u00ad", "\u200e"),
    *("-\n", "\u00ad\n", ". ", "! ", "? ", ", ", " — ", "—", "–", "…", "/", ".", "-", "_", "", "\\n"),
    *("“", "”", "’", "'", '"', "(", ")", "\U0001d400", "\ue000", "\U0001f600"),
    *("<b>", "</b>", "<br>", "</p>", "</td><td>", "<!--", "-->", "<script>", "</script>"),
    *("&amp;", "&#39;", "&#x1F600;", "&nbsp;", "&eacute;"),
]


class Dice:
    """Repeatable choices: the same seed gives the same texts on every Python version."""

    def __init__(self, seed: str):
        self.seed = seed
        self.rolls = 0

    def below(self, limit: int) -> int:
        self.rolls += 1
        return int.from_bytes(sha256(f"{self.seed}/{self.rolls}".encode()).digest()[:8]) % limit

    def pick(self, items):
        return items[self.below(len(items))]


def random_text(dice: Dice) -> str:
    text = ""
    for _ in range(1 + dice.below(9)):
        word, style = dice.pick(WORDS), dice.below(100)
        text += word if style < 70 else word.upper() if style < 85 else word.title()
        text += dice.pick(SEPARATORS)
    return text


def random_case(dice: Dice) -> dict:
    text = random_text(dice)
    options = {
        "lineBreaks": dice.pick(transforms.LINE_BREAK_MODES),
        "textCase": dice.pick(transforms.CASE_MODES),
        "flags": [flag for flag in transforms.FLAGS if dice.below(4) == 0],
        "sort": dice.pick(transforms.SORT_MODES),
        "find": dice.pick(["", "", "", "a", "\\n", "👩"]),
        "replace": dice.pick(["", "b", "\\t"]),
    }
    output = transforms.apply(text, transforms.Options.build(*options.values()))
    expected = {
        "output": output,
        "stats": asdict(transforms.stats(output)),
        "details": asdict(transforms.details(output)),
    }
    return {"input": text, "options": options, "expected": expected}


def main(seed: str = "1", count: str = "5000") -> None:
    dice = Dice(seed)
    json.dump([random_case(dice) for _ in range(int(count))], sys.stdout)


if __name__ == "__main__":
    main(*sys.argv[1:])
