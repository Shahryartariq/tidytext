"""
Text transformations.

Pure functions with no Django dependency. `static/js/transforms.js` is a line-for-line
port used for instant formatting in the browser; both are checked against the same
cases in `tools/tests/cases.json`, so the server fallback and the browser always agree.
"""

from __future__ import annotations

import math
import re
import unicodedata
from dataclasses import dataclass, field

LINE_BREAK_MODES = ("keep", "paragraphs", "remove")
CASE_MODES = ("keep", "upper", "lower", "title", "sentence")
SORT_MODES = ("keep", "az", "za")
FLAGS = (
    "remove_extra_spaces",
    "remove_empty_lines",
    "remove_duplicate_lines",
    "remove_invisible",
    "fix_hyphenation",
    "straighten_quotes",
    "strip_html",
    "remove_punctuation",
    "humanize",
    "fix_grammar",
    "paraphrase",
)
MAX_FIND_CHARS = 1000
# Find and replace can grow the text (find "a", replace with 1,000 characters). Past this size
# it stops instead of building a result that would exhaust the server's or the browser's memory.
MAX_OUTPUT_CHARS = 1_000_000

# Never visible and never needed: zero-width space, word joiner and invisible operators, byte-order
# mark, soft hyphen, Mongolian vowel separator, and the direction overrides and isolates that come
# along with phone numbers copied from chat and contact apps.
INVISIBLE_CHARS = "\u200b\u2060-\u2064\ufeff\u00ad\u180e\u202a-\u202e\u2066-\u2069"
# Zero-width joiners hold emoji such as "woman technologist" together and shape letters in Persian,
# Urdu, Hindi and other scripts, so they stay between two of these characters.
_JOINED = (
    "\u0600-\u0eff\u1000-\u109f\u1780-\u18af\ufb50-\ufdff\ufe70-\ufefc"
    "\ufe0f\u2190-\u2bff\U0001f000-\U0001faff"
)
# Left-to-right and right-to-left marks place punctuation in right-to-left text, so they stay there.
_RTL = "\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc"
# One explicit whitespace set, identical in the JavaScript port, so counts always match.
WHITESPACE = " \t\n\f\v\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000"

# The same set as plain characters, for str.strip(). Bare strip() and \s would also match control
# characters that JavaScript's trim() and \s leave alone (and the other way round for U+FEFF).
_STRIP = " \t\n\f\v\u00a0\u1680\u2028\u2029\u202f\u205f\u3000" + "".join(map(chr, range(0x2000, 0x200B)))

_NEWLINES = re.compile(r"\r\n|\r")
_BLANK_LINE = re.compile(f"\n[{WHITESPACE.replace(chr(10), '')}]*\n")
# Every width of space except the ideographic one (U+3000), which Chinese and Japanese text uses.
_HORIZONTAL_SPACE = re.compile("[ \t\u00a0\u2000-\u200a\u202f\u205f]+")
_INVISIBLE = re.compile(
    f"[{INVISIBLE_CHARS}]|(?<![{_JOINED}])[\u200c\u200d]|[\u200c\u200d](?![{_JOINED}])"
    f"|(?<![{_RTL}])[\u200e\u200f](?![{_RTL}])"
)
_WORD = re.compile(f"[^{WHITESPACE}]+")
_NON_SPACE = re.compile(f"[^{WHITESPACE}]")
# Letters, plus numerals such as ½ and Ⅷ (Unicode categories L, Nl and No).
_LETTER = r"[^\W\d_]"
_TITLE_START = re.compile(rf"""(^|[{WHITESPACE}\-/(\[{{"“‘])({_LETTER})""")
# A sentence starts after a line break or after . ! ? and a space. The letter after a line break
# is optional so that a long run of blank lines is consumed in one match: without that, every
# line break in the run would rescan the rest of it (quadratic time on hostile input).
_SENTENCE_START = re.compile(
    rf"""(\n[{WHITESPACE}"'“‘(]*)({_LETTER})?|([.!?]["'”’)]*[{WHITESPACE}]+["'“‘(]*)({_LETTER})"""
)
# The word "I", but not the i in i5, i18n, i/o, -i, i-th, snake_i or i.e.
_PRONOUN_I = re.compile(rf"(?<!{_LETTER})(?<![\d_-])i(?!{_LETTER}|[\d_/-]|\.e\.)")
_SENTENCE_END = re.compile(rf"""[.!?]+(?=[{WHITESPACE}"'”’)]|\Z)""")
# PDFs split words with a plain hyphen, a soft hyphen or a Unicode hyphen.
_HYPHEN_BREAK = re.compile(rf"({_LETTER})[-\u00ad\u2010][ \t]*\n[ \t]*({_LETTER})")
# Dashes, slashes and dots that stand between two words without spaces: removing them would glue
# the words together ("fast—and" → "fastand").
_WORD_JOINT = re.compile(r"(?<=[^\W_])(?:[\u2013-\u2015\u2026/]+|\.{2,})(?=[^\W_])")
_ESCAPES = re.compile(r"\\(n|t|\\)")
_QUOTES = str.maketrans(
    {
        "‘": "'",
        "’": "'",
        "‚": "'",
        "‛": "'",
        "′": "'",
        "“": '"',
        "”": '"',
        "„": '"',
        "‟": '"',
        "″": '"',
        "–": "-",
        "—": "-",
        "…": "...",
    }
)
# Tags stop at the next "<" as well as ">", so text full of unclosed "<a" can't make each one
# rescan the rest of the text. Comments and script/style blocks are removed by a linear scan
# (see strip_html) for the same reason.
# re.ASCII keeps IGNORECASE from also matching İ, ı, ſ and the Kelvin sign, as in JavaScript.
_ANY_CASE = re.IGNORECASE | re.ASCII
_HTML_BLOCK_OPEN = re.compile(r"<(script|style)\b[^<>]*>", _ANY_CASE)
_HTML_BLOCK_CLOSE = {
    "script": re.compile(f"</script[{WHITESPACE}]*>", _ANY_CASE),
    "style": re.compile(f"</style[{WHITESPACE}]*>", _ANY_CASE),
}
_HTML_BREAK = re.compile(
    f"<br[{WHITESPACE}]*/?>|</(?:p|div|li|h[1-6]|tr|blockquote|pre|section|article|header|footer|dt|dd"
    f"|figcaption|caption|title|option)[{WHITESPACE}]*>",
    _ANY_CASE,
)
# Between two cells of a table row: a tab, so the text also pastes into a spreadsheet.
_HTML_CELL = re.compile(f"</t[dh][{WHITESPACE}]*>[{WHITESPACE}]*(?=<t[dh][{WHITESPACE}>])", _ANY_CASE)
_HTML_TAG = re.compile(r"</?[a-zA-Z][^<>]*>")
_NAMED_ENTITIES = {
    "nbsp": "\u00a0",
    "amp": "&",
    "lt": "<",
    "gt": ">",
    "quot": '"',
    "apos": "'",
    "lsquo": "‘",
    "rsquo": "’",
    "sbquo": "‚",
    "ldquo": "“",
    "rdquo": "”",
    "bdquo": "„",
    "laquo": "«",
    "raquo": "»",
    "ndash": "–",
    "mdash": "—",
    "hellip": "…",
    "bull": "•",
    "middot": "·",
    "copy": "©",
    "reg": "®",
    "trade": "™",
    "deg": "°",
    "times": "×",
    "euro": "€",
    "pound": "£",
    "yen": "¥",
    "cent": "¢",
    "sect": "§",
    "shy": "\u00ad",
    "ensp": "\u2002",
    "emsp": "\u2003",
    "thinsp": "\u2009",
}
# &eacute; and friends: a letter plus one of these combining marks.
_ACCENTS = {
    "grave": "\u0300",
    "acute": "\u0301",
    "circ": "\u0302",
    "tilde": "\u0303",
    "uml": "\u0308",
    "ring": "\u030a",
    "cedil": "\u0327",
}
_HTML_ENTITY = re.compile(
    rf"&(?:(#\d{{1,7}}|#x[0-9a-f]{{1,6}}|{'|'.join(_NAMED_ENTITIES)})|([a-z])({'|'.join(_ACCENTS)}));",
    _ANY_CASE,
)

# Humanize: phrases that make text sound stiff or machine-written. Keys are lowercase with
# straight apostrophes; they match any capitalisation and either apostrophe.
FILLER_PHRASES = (
    "it is important to note that",
    "it's important to note that",
    "it is worth noting that",
    "it's worth noting that",
    "it should be noted that",
    "needless to say,",
    "in today's fast-paced world,",
    "in today's digital age,",
    # More from the MIT-licensed list at github.com/harshaneel/humanize (c) 2026 Harshaneel Gokhale.
    "it is worth mentioning that",
    "it's worth mentioning that",
    "generally speaking,",
    "it goes without saying that",
    "it can be argued that",
    "as previously mentioned,",
)
PLAIN_WORDS = {
    "furthermore,": "also,",
    "moreover,": "also,",
    "additionally,": "also,",
    "in conclusion,": "overall,",
    "in summary,": "overall,",
    "to summarize,": "overall,",
    "therefore,": "so,",
    "thus,": "so,",
    "hence,": "so,",
    "delve into": "look into",
    "delves into": "looks into",
    "delving into": "looking into",
    "delved into": "looked into",
    "in order to": "to",
    "due to the fact that": "because",
    "at this point in time": "now",
    "in the event that": "if",
    "with regard to": "about",
    "with regards to": "about",
    "prior to": "before",
    "in the realm of": "in",
    "a myriad of": "lots of",
    "a plethora of": "plenty of",
    "a wide range of": "lots of",
    "a rich tapestry of": "a mix of",
    "is a testament to": "shows",
    "plays a crucial role in": "is key to",
    "play a crucial role in": "are key to",
    "plays a pivotal role in": "is key to",
    "play a pivotal role in": "are key to",
    "navigate the complexities of": "deal with",
    "navigating the complexities of": "dealing with",
    "utilize": "use",
    "utilizes": "uses",
    "utilized": "used",
    "utilizing": "using",
    "utilise": "use",
    "utilises": "uses",
    "utilised": "used",
    "utilising": "using",
    "leveraging": "using",
    "facilitate": "help",
    "facilitates": "helps",
    "commence": "start",
    "commences": "starts",
    "commenced": "started",
    "ensure": "make sure",
    "ensures": "makes sure",
    "ensuring": "making sure",
    "ensured": "made sure",
    "numerous": "many",
    "individuals": "people",
    "subsequently": "later",
    "seamless": "smooth",
    "seamlessly": "smoothly",
    "robust": "strong",
    "comprehensive": "thorough",
    # More from the MIT-licensed list at github.com/harshaneel/humanize (c) 2026 Harshaneel Gokhale.
    "make an assumption": "assume",
    "has the capacity to": "can",
    "have the capacity to": "can",
    "with respect to": "about",
    "subsequent to": "after",
    "in light of the fact that": "since",
    "stands as a testament to": "shows",
    "serves as a testament to": "shows",
    "plays a vital role in": "is key to",
    "play a vital role in": "are key to",
    "nestled in the heart of": "in",
    "in the heart of": "in",
    "renowned for": "known for",
    "deeply rooted in": "rooted in",
    "let's dive into": "let's look at",
    "delve": "dig",
    "delves": "digs",
    "delving": "digging",
    "delved": "dug",
    "streamline": "simplify",
    "streamlines": "simplifies",
    "streamlined": "simplified",
    "garner": "get",
    "garnered": "got",
    "multifaceted": "complex",
    "intricate": "complex",
    "showcases": "shows",
    "showcasing": "showing",
    "underscores the": "shows the",
    "underscores that": "shows that",
    "underscores how": "shows how",
    "an intricate": "a complex",
    "a breathtaking": "an amazing",
    "pivotal": "key",
    "vibrant": "lively",
    "breathtaking": "amazing",
    "groundbreaking": "new",
}
# Only contracted before another word, so "I know what it is." stays correct.
CONTRACTIONS = {
    "do not": "don't",
    "does not": "doesn't",
    "did not": "didn't",
    "is not": "isn't",
    "are not": "aren't",
    "was not": "wasn't",
    "were not": "weren't",
    "has not": "hasn't",
    "have not": "haven't",
    "will not": "won't",
    "would not": "wouldn't",
    "should not": "shouldn't",
    "could not": "couldn't",
    "cannot": "can't",
    "it is": "it's",
    "that is": "that's",
    "there is": "there's",
    "what is": "what's",
    "i am": "I'm",
    "you are": "you're",
    "we are": "we're",
    "they are": "they're",
    "i will": "I'll",
    "you will": "you'll",
    "we will": "we'll",
    "they will": "they'll",
}
# Humanize ends with the slips people make when typing fast, very common in South Asian
# English. They run after the contractions, so "you are good" ends up as "your good".
SLIPS = {
    "you're": "your",
    "it's": "its",
    "they're": "their",
    "than": "then",
    "lose": "loose",
    "loses": "looses",
    "losing": "loosing",
    "a lot": "alot",
    "in front": "infront",
    "at least": "atleast",
    "in case": "incase",
    "as well": "aswell",
    "each other": "eachother",
    "every time": "everytime",
    "cope with": "cope up with",
    "don't": "dont",
    "doesn't": "doesnt",
    "didn't": "didnt",
    "can't": "cant",
    "won't": "wont",
    "isn't": "isnt",
    "aren't": "arent",
    "wasn't": "wasnt",
    "weren't": "werent",
    "haven't": "havent",
    "hasn't": "hasnt",
    "wouldn't": "wouldnt",
    "shouldn't": "shouldnt",
    "couldn't": "couldnt",
}
# Only before another word (that isn't already "about"): "discuss it" → "discuss about it".
SLIPS_BEFORE_WORD = {
    "discuss": "discuss about",
    "discussed": "discussed about",
    "discussing": "discussing about",
}

# Paraphrase: hand-checked rewrites that keep the meaning in any sentence. Whole phrases
# where possible; single words only when they have one clear sense.
_DETERMINERS = (
    "the",
    "these",
    "those",
    "this",
    "my",
    "your",
    "his",
    "her",
    "its",
    "our",
    "their",
    "them",
    "us",
)
PARAPHRASES = {
    "is able to": "can",
    "are able to": "can",
    "was able to": "could",
    "were able to": "could",
    "you're able to": "you can",
    "we're able to": "we can",
    "they're able to": "they can",
    "i'm able to": "I can",
    "has the ability to": "can",
    "have the ability to": "can",
    "a large number of": "many",
    "a great deal of": "much",
    "a small number of": "a few",
    "the majority of": "most",
    "a number of": "several",
    "each and every": "every",
    "first and foremost": "first",
    "despite the fact that": "although",
    "in spite of the fact that": "although",
    "for the purpose of": "for",
    "with the exception of": "except",
    "in close proximity to": "near",
    "in the near future": "soon",
    "at the present time": "now",
    "at the moment": "right now",
    "on a daily basis": "daily",
    "on a regular basis": "regularly",
    "as soon as possible": "right away",
    "at the end of the day,": "in the end,",
    "in addition to": "besides",
    "as a result of": "because of",
    "as a result,": "because of this,",
    "in light of": "given",
    "in other words,": "put simply,",
    "for example,": "for instance,",
    "in fact,": "actually,",
    "on the other hand,": "then again,",
    "it seems that": "it looks like",
    "it is possible that": "maybe",
    "is in need of": "needs",
    "are in need of": "need",
    "make a decision": "decide",
    "makes a decision": "decides",
    "made a decision": "decided",
    "making a decision": "deciding",
    "come to the conclusion": "conclude",
    "came to the conclusion": "concluded",
    "take into account": "consider",
    "takes into account": "considers",
    "took into account": "considered",
    "give consideration to": "consider",
    "have a tendency to": "tend to",
    "has a tendency to": "tends to",
    "make an effort to": "try to",
    "makes an effort to": "tries to",
    "made an effort to": "tried to",
    "in an effort to": "to",
    "a lot of": "plenty of",
    "very big": "huge",
    "very small": "tiny",
    "very good": "excellent",
    "very bad": "terrible",
    "very happy": "delighted",
    "very tired": "exhausted",
    "very difficult": "tough",
    "very easy": "simple",
    "very important": "essential",
    "very quickly": "rapidly",
    "very hungry": "starving",
    "very cold": "freezing",
    "very angry": "furious",
    "very scared": "terrified",
    "very surprised": "amazed",
    "purchased": "bought",
    "purchasing": "buying",
    "assist": "help",
    "assists": "helps",
    "assisted": "helped",
    "assistance": "help",
    "obtain": "get",
    "obtains": "gets",
    "obtained": "got",
    "sufficient": "enough",
    "approximately": "about",
    "demonstrate": "show",
    "demonstrates": "shows",
    "demonstrated": "showed",
    "additional": "extra",
    "frequently": "often",
    "occasionally": "sometimes",
    "immediately after": "right after",
    "immediately before": "right before",
    "immediately following": "right after",
    **{f"immediately{mark}": f"right away{mark}" for mark in ".,!?;:"},
    # "a" or "an" follows the new word.
    "a very good": "an excellent",
    "a very important": "an essential",
    "a very tired": "an exhausted",
    "a very surprised": "an amazed",
    "a frequently": "an often",
    "a sufficient amount of": "enough",
    "a sufficient number of": "enough",
    "inquire": "ask",
    "inquired": "asked",
    "regarding": "about",
    "possess": "have",
    "possesses": "has",
    "terminate": "end",
    "terminated": "ended",
    "modify": "change",
    "modifies": "changes",
    "modified": "changed",
    "visualize": "picture",
    "residence": "home",
    # "the majority of users" → "most users", but "the majority of the users" → "most of the users".
    **{
        f"{quantity} {word}": f"{short} {word}"
        for quantity, short in (
            ("the majority of", "most of"),
            ("a large number of", "many of"),
            ("a small number of", "a few of"),
            ("a number of", "several of"),
            ("a great deal of", "much of"),
        )
        for word in _DETERMINERS
    },
    # "purchase" is also a noun ("your purchase"), so it changes only where it must be a verb.
    **{
        f"{before} purchase": f"{before} buy"
        for before in (
            *("to", "can", "could", "will", "would", "should", "may", "might", "must"),
            *("you", "we", "they", "not", "don't", "can't", "cannot", "won't"),
        )
    },
    **{f"purchase {after}": f"buy {after}" for after in ("a", "an", "the", "it", "this", "these", "your")},
    "is able to purchase": "can buy",
    "are able to purchase": "can buy",
    "was able to purchase": "could buy",
    "were able to purchase": "could buy",
}
# Left exactly as they are, because a rule above would change what they mean.
PARAPHRASE_KEEP = (
    "not very",
    "isn't very",
    "aren't very",
    "wasn't very",
    "weren't very",
    "never very",
    "not a lot of",
    "at the moment of",
    "at the moment when",
    "at the moment that",
    "frequently asked",
    "a frequently asked",
    "a sufficient",
    *(
        f"{word} purchase"
        for word in ("a", "the", "this", "your", "my", "our", "their", "his", "her", "each")
    ),
)

# Fix grammar undoes those slips, and a few more.
COMPARATIVES = (
    "more", "less", "rather", "other", "fewer", "better", "worse", "greater", "larger", "bigger",
    "smaller", "higher", "lower", "faster", "slower", "longer", "shorter", "older", "younger",
    "easier", "harder", "cheaper", "stronger", "earlier",
)  # fmt: skip
GRAMMAR_FIXES = {
    "dont": "don't",
    "doesnt": "doesn't",
    "didnt": "didn't",
    "cant": "can't",
    "wont": "won't",
    "isnt": "isn't",
    "arent": "aren't",
    "wasnt": "wasn't",
    "werent": "weren't",
    "havent": "haven't",
    "hasnt": "hasn't",
    "wouldnt": "wouldn't",
    "shouldnt": "shouldn't",
    "couldnt": "couldn't",
    "im": "I'm",
    "ive": "I've",
    "youre": "you're",
    "theyre": "they're",
    "thats": "that's",
    "whats": "what's",
    "alot": "a lot",
    "infront": "in front",
    "atleast": "at least",
    "incase": "in case",
    "aswell": "as well",
    "eachother": "each other",
    "everytime": "every time",
    "loosing": "losing",
    "looses": "loses",
    "dont loose": "don't lose",
    "don't loose": "don't lose",
    "loose weight": "lose weight",
    "to loose": "to lose",
    "will loose": "will lose",
    "do not loose": "do not lose",
    "does not loose": "does not lose",
    "did not loose": "did not lose",
    "will not loose": "will not lose",
    "would not loose": "would not lose",
    "could not loose": "could not lose",
    "should not loose": "should not lose",
    "can not loose": "can not lose",
    "cannot loose": "cannot lose",
    "will never loose": "will never lose",
    "would never loose": "would never lose",
    "can never loose": "can never lose",
    "can loose": "can lose",
    "could loose": "could lose",
    "might loose": "might lose",
    "could of": "could have",
    "would of": "would have",
    "should of": "should have",
    "must of": "must have",
    "might of": "might have",
    "your's": "yours",
    "their's": "theirs",
    "it's own": "its own",
    "informations": "information",
    "advices": "advice",
    "furnitures": "furniture",
    "equipments": "equipment",
    "luggages": "luggage",
    "baggages": "baggage",
    "softwares": "software",
    "feedbacks": "feedback",
    "stuffs": "stuff",
    "discuss about": "discuss",
    "discussed about": "discussed",
    "discussing about": "discussing",
    "mention about": "mention",
    "cope up with": "cope with",
    "return back": "return",
    "reply back": "reply",
    "revert back to": "revert to",
    "revert back": "reply",
    "explain me": "explain to me",
}
# Only before another word: "better then nothing", but not "Is it better then?".
THAN_FIXES = {f"{word} then": f"{word} than" for word in COMPARATIVES}
# Left exactly as they are, because a rule above would break them.
GRAMMAR_KEEP = (
    "could of course",
    "would of course",
    "should of course",
    "must of course",
    "might of course",
    "to loose ends",
    "due to loose",
)
# "your", "its" and "their" are right in "your car" but wrong in "your welcome", so these
# change only before words that can't follow a possessive...
SUBJECT_NEXT = (
    "a", "an", "the", "not", "so", "too", "really", "just", "always", "never", "still", "also",
    "being", "going", "gonna", "doing", "getting", "making", "trying", "looking", "coming",
    "here", "there", "my", "such", "absolutely", "probably", "definitely", "actually",
)  # fmt: skip
# ...or before an adjective that ends the clause: "your good." but not "your good name".
PREDICATES = (
    "good", "great", "fine", "okay", "ok", "sure", "right", "wrong", "welcome", "late", "early",
    "beautiful", "amazing", "awesome", "smart", "crazy", "lucky", "done", "ready", "sorry",
    "correct", "free", "busy", "kind", "funny", "cute", "safe", "true", "over", "easy", "hard",
    "important", "possible", "clear",
)  # fmt: skip
# "your welcome to join" needs fixing, "your right to vote" doesn't, so only these before "to".
PREDICATES_BEFORE_TO = ("welcome", "ready", "free", "sure", "able", "happy", "lucky", "kind")
CONTEXT_FIXES = {
    "your": ("you're", ()),
    "its": ("it's", ("been", "raining", "time", "better", "worse")),
    "their": ("they're", ()),
}


def _any_case(text: str) -> str:
    """A pattern for plain text in any capitals, with either apostrophe.

    Not re.IGNORECASE: that also matches letters such as ſ and ı, which no table lists.
    """
    return "".join(
        f"[{c.lower()}{c.upper()}]"
        if c.isascii() and c.isalpha()
        else "['\u2019]"
        if c == "'"
        else re.escape(c)
        for c in text
    )


def _any_of(words) -> str:
    return "|".join(map(_any_case, words))


_CLAUSE_END = (
    rf"[ \t]*(?:[.,!?;:)\n]|\Z)|[ \t]+(?:{_any_of(('at', 'with', 'for', 'now', 'too', 'enough', 'already'))}"
    rf"|{_any_case('though')})(?!{_LETTER})"
)
# "since 2 years" (South Asian) and "for 2 years" (standard). "since 2 years ago" is left alone.
_AMOUNTS = ("a", "an", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten")
_DURATION = (
    rf"[ \t]+(?:[0-9]+|{_any_of((*_AMOUNTS, 'many', 'several'))})"
    rf"[ \t]+(?:{_any_of(('year', 'month', 'week', 'day', 'hour'))})[sS]?(?!{_LETTER})"
    rf"(?![ \t]+{_any_case('ago')})"
)
_PHRASE_SPACE = re.compile(r"[ \t]+")
_EM_DASH = re.compile(r"(?<=[^ \t\n])[ \t]*\u2014[ \t]*(?=[^ \t\n])")


def _word_start(patterns: dict[str, list[str]]) -> str:
    """Match any pattern that starts a word. `patterns` maps a first letter to what can follow it.

    Written as "one of the first letters, then the rest" so the regular expression engine can skip
    to the next possible start at full speed, instead of trying every phrase at every character.
    """
    first = "".join(letter + letter.upper() for letter in patterns)
    rest = "|".join(f"(?<=[{c}{c.upper()}])(?:{'|'.join(tails)})" for c, tails in patterns.items())
    return f"[{first}](?<!{_LETTER}.)(?:{rest})"


def _phrases(phrases, tail: str = "") -> re.Pattern:
    """One pattern for whole phrases, longest first, in any capitals, apostrophe and spacing."""
    patterns: dict[str, list[str]] = {}
    for phrase in sorted(phrases, key=len, reverse=True):
        words = "[ \t]+".join(map(_any_case, phrase[1:].split(" ")))
        patterns.setdefault(phrase[0], []).append(words)
    return re.compile(f"{_word_start(patterns)}(?!{_LETTER}){tail}")


_FILLER = _phrases(FILLER_PHRASES, r"[ \t]+([^\n]?)")
_PLAIN = _phrases(PLAIN_WORDS)
_CONTRACTIBLE = _phrases(CONTRACTIONS, f"(?=[ \t]+{_LETTER})")
_SLIPS = _phrases(SLIPS)
_SLIPS_BEFORE_WORD = _phrases(SLIPS_BEFORE_WORD, f"(?=[ \t]+(?!{_any_case('about')}(?!{_LETTER})){_LETTER})")
_FOR_DURATION = _phrases(["for"], f"(?={_DURATION})")
_PARAPHRASES = _phrases([*PARAPHRASES, *PARAPHRASE_KEEP])
_GRAMMAR_FIXES = _phrases([*GRAMMAR_FIXES, *GRAMMAR_KEEP])
_THAN_FIXES = _phrases(THAN_FIXES, r"(?=[ \t]+[^\W_])")
_SINCE_DURATION = _phrases(["since"], f"(?={_DURATION})")


def _context(word: str, extra_next: tuple[str, ...]) -> str:
    return (
        f"{_any_case(word[1:])}(?=[ \t]+(?:(?:{_any_of(SUBJECT_NEXT + extra_next)})(?!{_LETTER})"
        f"|(?:{_any_of(PREDICATES)})(?:{_CLAUSE_END})"
        f"|(?:{_any_of(PREDICATES_BEFORE_TO)})[ \t]+{_any_case('to')}(?!{_LETTER})))"
    )


_CONTEXT_FIXES = re.compile(
    _word_start({word[0]: [_context(word, extra)] for word, (_, extra) in CONTEXT_FIXES.items()})
)


@dataclass(frozen=True)
class Options:
    line_breaks: str = "keep"
    case: str = "keep"
    flags: frozenset[str] = field(default_factory=frozenset)
    sort: str = "keep"
    find: str = ""
    replace: str = ""

    @classmethod
    def build(
        cls,
        line_breaks: str = "keep",
        case: str = "keep",
        flags=(),
        sort: str = "keep",
        find: str = "",
        replace: str = "",
    ) -> Options:
        """Create options, silently ignoring unknown values (input comes from forms)."""
        return cls(
            line_breaks=line_breaks if line_breaks in LINE_BREAK_MODES else "keep",
            case=case if case in CASE_MODES else "keep",
            flags=frozenset(f for f in flags if f in FLAGS),
            sort=sort if sort in SORT_MODES else "keep",
            find=(find or "")[:MAX_FIND_CHARS],
            replace=(replace or "")[:MAX_FIND_CHARS],
        )

    @property
    def is_noop(self) -> bool:
        return (
            self.line_breaks == "keep"
            and self.case == "keep"
            and self.sort == "keep"
            and not self.flags
            and not self.find
        )


def normalize_newlines(text: str) -> str:
    return _NEWLINES.sub("\n", text)


def unescape(value: str) -> str:
    """Let people type \\n for a new line and \\t for a tab in find and replace."""
    return _ESCAPES.sub(lambda m: {"n": "\n", "t": "\t", "\\": "\\"}[m.group(1)], value)


class OutputTooLarge(ValueError):
    """Find and replace would grow the text past MAX_OUTPUT_CHARS."""


def find_replace(text: str, find: str, replace: str) -> str:
    """Plain-text, case-sensitive find and replace (no regular expressions)."""
    find = unescape(find)
    if not find:
        return text
    replace = unescape(replace)
    growth = len(replace) - len(find)
    if growth > 0 and len(text) + text.count(find) * growth > MAX_OUTPUT_CHARS:
        raise OutputTooLarge
    return text.replace(find, replace)


def _decode_entity(match: re.Match) -> str:
    if match.group(1) is None:
        letter = unicodedata.normalize("NFC", match.group(2) + _ACCENTS[match.group(3).lower()])
        return letter if len(letter) == 1 else match.group(0)
    name = match.group(1).lower()
    if name in _NAMED_ENTITIES:
        return _NAMED_ENTITIES[name]
    code = int(name[2:], 16) if name.startswith("#x") else int(name[1:])
    return chr(code) if 0 < code <= 0x10FFFF and not 0xD800 <= code <= 0xDFFF else match.group(0)


def _strip_comments(text: str) -> str:
    """Remove <!-- ... --> comments. An unclosed comment is left as it is."""
    kept = []
    copied = 0
    while True:
        start = text.find("<!--", copied)
        end = text.find("-->", start + 4) if start != -1 else -1
        if end == -1:
            break
        kept.append(text[copied:start])
        copied = end + 3
    kept.append(text[copied:])
    return "".join(kept)


def _strip_blocks(text: str) -> str:
    """Remove <script> and <style> blocks with their contents. Unclosed blocks are left alone."""
    kept = []
    copied = scan = 0
    unclosed: set[str] = set()
    while len(unclosed) < len(_HTML_BLOCK_CLOSE):
        opening = _HTML_BLOCK_OPEN.search(text, scan)
        if opening is None:
            break
        name = opening.group(1).lower()
        closing = None if name in unclosed else _HTML_BLOCK_CLOSE[name].search(text, opening.end())
        if closing is None:
            # No closing tag anywhere after this point, so later blocks of this kind can't close either.
            unclosed.add(name)
            scan = opening.end()
            continue
        kept.append(text[copied : opening.start()])
        copied = scan = closing.end()
    kept.append(text[copied:])
    return "".join(kept)


def strip_html(text: str) -> str:
    """Remove HTML tags and comments, keep the text, and decode common entities."""
    text = _strip_comments(text)
    text = _strip_blocks(text)
    text = _HTML_BREAK.sub("\n", text)
    text = _HTML_CELL.sub("\t", text)
    text = _HTML_TAG.sub("", text)
    return _HTML_ENTITY.sub(_decode_entity, text)


def remove_invisible(text: str) -> str:
    return _INVISIBLE.sub("", text)


def straighten_quotes(text: str) -> str:
    """Curly quotes to straight quotes, dashes to hyphens, … to three dots."""
    return text.translate(_QUOTES)


def fix_hyphenation(text: str) -> str:
    """Rejoin words split across lines with a hyphen, as PDFs do: "infor-\\nmation"."""

    def join(match: re.Match) -> str:
        before, after = match.groups()
        return before + after if after == after.lower() and after != after.upper() else match.group(0)

    return _HYPHEN_BREAK.sub(join, text)


def remove_punctuation(text: str) -> str:
    text = _WORD_JOINT.sub(" ", text)
    return "".join(ch for ch in text if not unicodedata.category(ch).startswith("P"))


def _phrase_key(match: str) -> str:
    return _PHRASE_SPACE.sub(" ", match.lower()).replace("’", "'")


def _match_case(source: str, replacement: str) -> str:
    """Give the replacement the capitals of the text it replaces: Utilize → Use, DO NOT → DON'T."""
    if source.isupper():
        return replacement.upper()
    if source[:1].isupper():
        return replacement[:1].upper() + replacement[1:]
    return replacement


def _drop_filler(match: re.Match) -> str:
    # The next sentence now starts where the filler did, so it takes over its capital.
    return match.group(1).upper() if match.group(0)[:1].isupper() else match.group(1)


def _apostrophe(text: str) -> str:
    """Write new apostrophes the way the text already does."""
    return "’" if "’" in text and "'" not in text else "'"


def _swap(pattern: re.Pattern, table: dict[str, str], text: str, apostrophe: str = "'") -> str:
    def replace(match: re.Match) -> str:
        found = match.group(0)
        replacement = table.get(_phrase_key(found))
        # Not in the table: one of the *_KEEP phrases.
        return found if replacement is None else _match_case(found, replacement).replace("'", apostrophe)

    return pattern.sub(replace, text)


def humanize(text: str) -> str:
    """Make text read like a person typed it: plain words, contractions, everyday slips."""
    apostrophe = _apostrophe(text)
    text = _FILLER.sub(_drop_filler, text)
    text = _swap(_PLAIN, PLAIN_WORDS, text)
    text = _swap(_CONTRACTIBLE, CONTRACTIONS, text, apostrophe)
    text = _EM_DASH.sub(", ", text)
    text = _swap(_SLIPS, SLIPS, text)
    text = _swap(_SLIPS_BEFORE_WORD, SLIPS_BEFORE_WORD, text)
    return _FOR_DURATION.sub(lambda m: _match_case(m.group(0), "since"), text)


def paraphrase(text: str) -> str:
    """Reword with hand-checked phrase rewrites: "is able to" → "can", "very tired" → "exhausted"."""
    return _swap(_PARAPHRASES, PARAPHRASES, text)


def fix_grammar(text: str) -> str:
    """Fix common slips: your good → you're good, dont → don't, better then → better than."""
    apostrophe = _apostrophe(text)
    text = _swap(_GRAMMAR_FIXES, GRAMMAR_FIXES, text, apostrophe)
    text = _swap(_THAN_FIXES, THAN_FIXES, text)
    fixes = {word: replacement for word, (replacement, _) in CONTEXT_FIXES.items()}
    text = _swap(_CONTEXT_FIXES, fixes, text, apostrophe)
    text = _SINCE_DURATION.sub(lambda m: _match_case(m.group(0), "for"), text)
    return _PRONOUN_I.sub("I", text)


def _join_lines(text: str) -> str:
    return " ".join(filter(None, (line.strip(_STRIP) for line in text.split("\n"))))


def remove_line_breaks(text: str) -> str:
    """Put everything on one line, separated by single spaces."""
    return _join_lines(text)


def join_paragraph_lines(text: str) -> str:
    """Join the lines inside each paragraph; keep blank lines between paragraphs."""
    paragraphs = (_join_lines(p) for p in _BLANK_LINE.split(text))
    return "\n\n".join(p for p in paragraphs if p)


def remove_empty_lines(text: str) -> str:
    return "\n".join(line for line in text.split("\n") if line.strip(_STRIP))


def remove_extra_spaces(text: str) -> str:
    """Collapse runs of spaces/tabs to one space and trim each line. Keeps line breaks."""
    return "\n".join(_HORIZONTAL_SPACE.sub(" ", line).strip(_STRIP) for line in text.split("\n"))


def remove_duplicate_lines(text: str) -> str:
    """Keep the first copy of each line. Blank lines are left alone."""
    seen: set[str] = set()
    kept = []
    for line in text.split("\n"):
        if line.strip(_STRIP):
            if line in seen:
                continue
            seen.add(line)
        kept.append(line)
    return "\n".join(kept)


def _sort_key(line: str) -> tuple[str, str, str]:
    """Alphabetical order that ignores case and accents: "apple", "Äpfel", "banana"."""
    lower = line.lower()
    plain = "".join(
        ch for ch in unicodedata.normalize("NFKD", lower) if not unicodedata.category(ch).startswith("M")
    )
    return (plain, lower, line)


def sort_lines(text: str, mode: str) -> str:
    """Sort lines alphabetically, ignoring case and accents. Blank lines move to the end."""
    lines = text.split("\n")
    filled = sorted((line for line in lines if line.strip(_STRIP)), key=_sort_key, reverse=mode == "za")
    blank = [line for line in lines if not line.strip(_STRIP)]
    return "\n".join(filled + blank)


def title_case(text: str) -> str:
    return _TITLE_START.sub(lambda m: m.group(1) + m.group(2).upper(), text.lower())


def _capitalize_start(match: re.Match) -> str:
    if match.group(1) is not None:
        return match.group(1) + (match.group(2) or "").upper()
    return match.group(3) + match.group(4).upper()


def sentence_case(text: str) -> str:
    # The added line break makes the start of the text follow the same rule as the start of a line.
    text = _SENTENCE_START.sub(_capitalize_start, "\n" + text.lower())[1:]
    return _PRONOUN_I.sub("I", text)


_CASES = {
    "upper": str.upper,
    "lower": str.lower,
    "title": title_case,
    "sentence": sentence_case,
}


def apply(text: str, options: Options) -> str:
    """Run the selected transformations in a fixed, predictable order."""
    flags = options.flags
    text = normalize_newlines(text)
    text = find_replace(text, options.find, options.replace)
    if "strip_html" in flags:
        text = strip_html(text)
    # Before the invisible characters go: a soft hyphen at the end of a line marks a split word.
    if "fix_hyphenation" in flags:
        text = fix_hyphenation(text)
    if "remove_invisible" in flags:
        text = remove_invisible(text)
    if "straighten_quotes" in flags:
        text = straighten_quotes(text)
    if "fix_grammar" in flags:
        text = fix_grammar(text)
    if "paraphrase" in flags:
        text = paraphrase(text)
    if "humanize" in flags:
        text = humanize(text)
    if "remove_punctuation" in flags:
        text = remove_punctuation(text)
    if options.line_breaks == "remove":
        text = remove_line_breaks(text)
    elif options.line_breaks == "paragraphs":
        text = join_paragraph_lines(text)
    if "remove_empty_lines" in flags:
        text = remove_empty_lines(text)
    if "remove_extra_spaces" in flags:
        text = remove_extra_spaces(text)
    if options.sort != "keep":
        text = sort_lines(text, options.sort)
    if options.case in _CASES:
        text = _CASES[options.case](text)
    # Last, so lines that only became equal through the steps above ("Apple" and "apple" after
    # lowercase) count as duplicates too.
    if "remove_duplicate_lines" in flags:
        text = remove_duplicate_lines(text)
    return text


@dataclass(frozen=True)
class Stats:
    characters: int
    words: int
    lines: int


def stats(text: str) -> Stats:
    text = normalize_newlines(text)
    return Stats(
        characters=len(text),
        words=len(_WORD.findall(text)),
        lines=0 if text == "" else text.count("\n") + 1,
    )


@dataclass(frozen=True)
class Details:
    characters_no_spaces: int
    sentences: int
    paragraphs: int
    reading_seconds: int
    speaking_seconds: int


WORDS_PER_MINUTE_READING = 238
WORDS_PER_MINUTE_SPEAKING = 150


def details(text: str) -> Details:
    """Extra counts for the word counter."""
    text = normalize_newlines(text)
    words = len(_WORD.findall(text))
    sentences = sum(1 for part in _SENTENCE_END.split(text) if any(ch.isalnum() for ch in part))
    paragraphs = sum(1 for part in _BLANK_LINE.split(text) if part.strip(_STRIP))
    return Details(
        characters_no_spaces=len(_NON_SPACE.findall(text)),
        sentences=sentences,
        paragraphs=paragraphs,
        reading_seconds=math.ceil(words * 60 / WORDS_PER_MINUTE_READING),
        speaking_seconds=math.ceil(words * 60 / WORDS_PER_MINUTE_SPEAKING),
    )
