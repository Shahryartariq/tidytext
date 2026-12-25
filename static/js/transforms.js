// Text transformations, ported line for line from tools/transforms.py.
// Both implementations are tested against tools/tests/cases.json.

export const LINE_BREAK_MODES = ["keep", "paragraphs", "remove"];
export const CASE_MODES = ["keep", "upper", "lower", "title", "sentence"];
export const SORT_MODES = ["keep", "az", "za"];
export const FLAGS = [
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
];
export const MAX_FIND_CHARS = 1000;
// Find and replace can grow the text (find "a", replace with 1,000 characters). Past this size
// it stops instead of building a result that would exhaust the browser's or the server's memory.
export const MAX_OUTPUT_CHARS = 1_000_000;

// One explicit whitespace set, identical in transforms.py, so counts and trimming always match.
const WHITESPACE = " \\t\\n\\f\\v\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
// Letters, plus numerals such as ½ and Ⅷ, as in the Python version.
const LETTER = "[\\p{L}\\p{Nl}\\p{No}]";
const LETTER_OR_DIGIT = "[\\p{L}\\p{N}]";
// Never visible and never needed: zero-width space, word joiner and invisible operators, byte-order
// mark, soft hyphen, Mongolian vowel separator, and the direction overrides and isolates that come
// along with phone numbers copied from chat and contact apps.
const INVISIBLE_CHARS = "\\u200b\\u2060-\\u2064\\ufeff\\u00ad\\u180e\\u202a-\\u202e\\u2066-\\u2069";
// Zero-width joiners hold emoji such as "woman technologist" together and shape letters in Persian,
// Urdu, Hindi and other scripts, so they stay between two of these characters.
const JOINED = "\\u0600-\\u0eff\\u1000-\\u109f\\u1780-\\u18af\\ufb50-\\ufdff\\ufe70-\\ufefc\\ufe0f\\u2190-\\u2bff\\u{1f000}-\\u{1faff}";
// Left-to-right and right-to-left marks place punctuation in right-to-left text, so they stay there.
const RTL = "\\u0590-\\u08ff\\ufb1d-\\ufdff\\ufe70-\\ufefc";
const INVISIBLE = new RegExp(
  `[${INVISIBLE_CHARS}]|(?<![${JOINED}])[\\u200c\\u200d]|[\\u200c\\u200d](?![${JOINED}])` +
    `|(?<![${RTL}])[\\u200e\\u200f](?![${RTL}])`,
  "gu",
);
const NEWLINES = /\r\n|\r/g;
const BLANK_LINE = new RegExp(`\\n[${WHITESPACE.replace("\\n", "")}]*\\n`);
// Every width of space except the ideographic one (U+3000), which Chinese and Japanese text uses.
const HORIZONTAL_SPACE = /[ \t\u00a0\u2000-\u200a\u202f\u205f]+/g;
const WORD = new RegExp(`[^${WHITESPACE}]+`, "gu");
const NON_SPACE = new RegExp(`[^${WHITESPACE}]`, "gu");
const PUNCTUATION = /\p{P}/gu;
const TITLE_START = new RegExp(`(^|[${WHITESPACE}\\-/(\\[{"“‘])(${LETTER})`, "gu");
// A sentence starts after a line break or after . ! ? and a space. The letter after a line break
// is optional so that a long run of blank lines is consumed in one match: without that, every
// line break in the run would rescan the rest of it (quadratic time on hostile input).
const SENTENCE_START = new RegExp(
  `(\\n[${WHITESPACE}"'“‘(]*)(${LETTER})?|([.!?]["'”’)]*[${WHITESPACE}]+["'“‘(]*)(${LETTER})`,
  "gu",
);
// The word "I", but not the i in i5, i18n, i/o, -i, i-th, snake_i or i.e.
const PRONOUN_I = new RegExp(`(?<!${LETTER})(?<![\\p{Nd}_\\-])i(?!${LETTER}|[\\p{Nd}_/\\-]|\\.e\\.)`, "gu");
const SENTENCE_END = new RegExp(`[.!?]+(?=[${WHITESPACE}"'”’)]|$)`);
const ALNUM = new RegExp(LETTER_OR_DIGIT, "u");
// PDFs split words with a plain hyphen, a soft hyphen or a Unicode hyphen.
const HYPHEN_BREAK = new RegExp(`(${LETTER})[\\-\\u00ad\\u2010][ \\t]*\\n[ \\t]*(${LETTER})`, "gu");
// Dashes, slashes and dots that stand between two words without spaces: removing them would glue
// the words together ("fast—and" → "fastand").
const WORD_JOINT = new RegExp(`(?<=${LETTER_OR_DIGIT})(?:[\\u2013-\\u2015\\u2026/]+|\\.{2,})(?=${LETTER_OR_DIGIT})`, "gu");
const ESCAPES = /\\(n|t|\\)/g;
const QUOTES = {
  "‘": "'", "’": "'", "‚": "'", "‛": "'", "′": "'",
  "“": '"', "”": '"', "„": '"', "‟": '"', "″": '"',
  "–": "-", "—": "-", "…": "...",
};
const QUOTE_CHARS = new RegExp(`[${Object.keys(QUOTES).join("")}]`, "g");
// Tags stop at the next "<" as well as ">", so text full of unclosed "<a" can't make each one
// rescan the rest of the text. Comments and script/style blocks are removed by a linear scan
// (see stripHtml) for the same reason.
const HTML_BLOCK_OPEN = /<(script|style)\b[^<>]*>/gi;
const HTML_BLOCK_CLOSE = {
  script: new RegExp(`</script[${WHITESPACE}]*>`, "gi"),
  style: new RegExp(`</style[${WHITESPACE}]*>`, "gi"),
};
const HTML_BREAK = new RegExp(
  `<br[${WHITESPACE}]*/?>|</(?:p|div|li|h[1-6]|tr|blockquote|pre|section|article|header|footer|dt|dd` +
    `|figcaption|caption|title|option)[${WHITESPACE}]*>`,
  "gi",
);
// Between two cells of a table row: a tab, so the text also pastes into a spreadsheet.
const HTML_CELL = new RegExp(`</t[dh][${WHITESPACE}]*>[${WHITESPACE}]*(?=<t[dh][${WHITESPACE}>])`, "gi");
const HTML_TAG = /<\/?[a-zA-Z][^<>]*>/g;
const NAMED_ENTITIES = {
  nbsp: "\u00a0",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  lsquo: "‘",
  rsquo: "’",
  sbquo: "‚",
  ldquo: "“",
  rdquo: "”",
  bdquo: "„",
  laquo: "«",
  raquo: "»",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  bull: "•",
  middot: "·",
  copy: "©",
  reg: "®",
  trade: "™",
  deg: "°",
  times: "×",
  euro: "€",
  pound: "£",
  yen: "¥",
  cent: "¢",
  sect: "§",
  shy: "\u00ad",
  ensp: "\u2002",
  emsp: "\u2003",
  thinsp: "\u2009",
};
// &eacute; and friends: a letter plus one of these combining marks.
const ACCENTS = {
  grave: "\u0300",
  acute: "\u0301",
  circ: "\u0302",
  tilde: "\u0303",
  uml: "\u0308",
  ring: "\u030a",
  cedil: "\u0327",
};
const HTML_ENTITY = new RegExp(
  `&(?:(#\\d{1,7}|#x[0-9a-f]{1,6}|${Object.keys(NAMED_ENTITIES).join("|")})|([a-z])(${Object.keys(ACCENTS).join("|")}));`,
  "gi",
);

// Humanize: phrases that make text sound stiff or machine-written. Keys are lowercase with
// straight apostrophes; they match any capitalisation and either apostrophe.
export const FILLER_PHRASES = [
  "it is important to note that",
  "it's important to note that",
  "it is worth noting that",
  "it's worth noting that",
  "it should be noted that",
  "needless to say,",
  "in today's fast-paced world,",
  "in today's digital age,",
  // More from the MIT-licensed list at github.com/harshaneel/humanize (c) 2026 Harshaneel Gokhale.
  "it is worth mentioning that",
  "it's worth mentioning that",
  "generally speaking,",
  "it goes without saying that",
  "it can be argued that",
  "as previously mentioned,",
];
export const PLAIN_WORDS = {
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
  utilize: "use",
  utilizes: "uses",
  utilized: "used",
  utilizing: "using",
  utilise: "use",
  utilises: "uses",
  utilised: "used",
  utilising: "using",
  leveraging: "using",
  facilitate: "help",
  facilitates: "helps",
  commence: "start",
  commences: "starts",
  commenced: "started",
  ensure: "make sure",
  ensures: "makes sure",
  ensuring: "making sure",
  ensured: "made sure",
  numerous: "many",
  individuals: "people",
  subsequently: "later",
  seamless: "smooth",
  seamlessly: "smoothly",
  robust: "strong",
  comprehensive: "thorough",
  // More from the MIT-licensed list at github.com/harshaneel/humanize (c) 2026 Harshaneel Gokhale.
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
  delve: "dig",
  delves: "digs",
  delving: "digging",
  delved: "dug",
  streamline: "simplify",
  streamlines: "simplifies",
  streamlined: "simplified",
  garner: "get",
  garnered: "got",
  multifaceted: "complex",
  intricate: "complex",
  showcases: "shows",
  showcasing: "showing",
  "underscores the": "shows the",
  "underscores that": "shows that",
  "underscores how": "shows how",
  "an intricate": "a complex",
  "a breathtaking": "an amazing",
  pivotal: "key",
  vibrant: "lively",
  breathtaking: "amazing",
  groundbreaking: "new",
};
// Only contracted before another word, so "I know what it is." stays correct.
export const CONTRACTIONS = {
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
  cannot: "can't",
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
};
// Humanize ends with the slips people make when typing fast, very common in South Asian
// English. They run after the contractions, so "you are good" ends up as "your good".
export const SLIPS = {
  "you're": "your",
  "it's": "its",
  "they're": "their",
  than: "then",
  lose: "loose",
  loses: "looses",
  losing: "loosing",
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
};
// Only before another word (that isn't already "about"): "discuss it" → "discuss about it".
export const SLIPS_BEFORE_WORD = {
  discuss: "discuss about",
  discussed: "discussed about",
  discussing: "discussing about",
};

// Paraphrase: hand-checked rewrites that keep the meaning in any sentence. Whole phrases
// where possible; single words only when they have one clear sense.
const DETERMINERS = ["the", "these", "those", "this", "my", "your", "his", "her", "its", "our", "their", "them", "us"];
export const PARAPHRASES = {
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
  purchased: "bought",
  purchasing: "buying",
  assist: "help",
  assists: "helps",
  assisted: "helped",
  assistance: "help",
  obtain: "get",
  obtains: "gets",
  obtained: "got",
  sufficient: "enough",
  approximately: "about",
  demonstrate: "show",
  demonstrates: "shows",
  demonstrated: "showed",
  additional: "extra",
  frequently: "often",
  occasionally: "sometimes",
  "immediately after": "right after",
  "immediately before": "right before",
  "immediately following": "right after",
  ...Object.fromEntries([...".,!?;:"].map((mark) => [`immediately${mark}`, `right away${mark}`])),
  // "a" or "an" follows the new word.
  "a very good": "an excellent",
  "a very important": "an essential",
  "a very tired": "an exhausted",
  "a very surprised": "an amazed",
  "a frequently": "an often",
  "a sufficient amount of": "enough",
  "a sufficient number of": "enough",
  inquire: "ask",
  inquired: "asked",
  regarding: "about",
  possess: "have",
  possesses: "has",
  terminate: "end",
  terminated: "ended",
  modify: "change",
  modifies: "changes",
  modified: "changed",
  visualize: "picture",
  residence: "home",
  // "the majority of users" → "most users", but "the majority of the users" → "most of the users".
  ...Object.fromEntries(
    Object.entries({
      "the majority of": "most of",
      "a large number of": "many of",
      "a small number of": "a few of",
      "a number of": "several of",
      "a great deal of": "much of",
    }).flatMap(([quantity, short]) => DETERMINERS.map((word) => [`${quantity} ${word}`, `${short} ${word}`])),
  ),
  // "purchase" is also a noun ("your purchase"), so it changes only where it must be a verb.
  ...Object.fromEntries(
    [
      "to", "can", "could", "will", "would", "should", "may", "might", "must",
      "you", "we", "they", "not", "don't", "can't", "cannot", "won't",
    ].map((before) => [`${before} purchase`, `${before} buy`]),
  ),
  ...Object.fromEntries(
    ["a", "an", "the", "it", "this", "these", "your"].map((after) => [`purchase ${after}`, `buy ${after}`]),
  ),
  "is able to purchase": "can buy",
  "are able to purchase": "can buy",
  "was able to purchase": "could buy",
  "were able to purchase": "could buy",
};
// Left exactly as they are, because a rule above would change what they mean.
const PARAPHRASE_KEEP = [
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
  ...["a", "the", "this", "your", "my", "our", "their", "his", "her", "each"].map((word) => `${word} purchase`),
];

// Fix grammar undoes those slips, and a few more.
export const COMPARATIVES = [
  "more", "less", "rather", "other", "fewer", "better", "worse", "greater", "larger", "bigger",
  "smaller", "higher", "lower", "faster", "slower", "longer", "shorter", "older", "younger",
  "easier", "harder", "cheaper", "stronger", "earlier",
];
export const GRAMMAR_FIXES = {
  dont: "don't",
  doesnt: "doesn't",
  didnt: "didn't",
  cant: "can't",
  wont: "won't",
  isnt: "isn't",
  arent: "aren't",
  wasnt: "wasn't",
  werent: "weren't",
  havent: "haven't",
  hasnt: "hasn't",
  wouldnt: "wouldn't",
  shouldnt: "shouldn't",
  couldnt: "couldn't",
  im: "I'm",
  ive: "I've",
  youre: "you're",
  theyre: "they're",
  thats: "that's",
  whats: "what's",
  alot: "a lot",
  infront: "in front",
  atleast: "at least",
  incase: "in case",
  aswell: "as well",
  eachother: "each other",
  everytime: "every time",
  loosing: "losing",
  looses: "loses",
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
  informations: "information",
  advices: "advice",
  furnitures: "furniture",
  equipments: "equipment",
  luggages: "luggage",
  baggages: "baggage",
  softwares: "software",
  feedbacks: "feedback",
  stuffs: "stuff",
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
};
// Only before another word: "better then nothing", but not "Is it better then?".
const THAN_FIXES = Object.fromEntries(COMPARATIVES.map((word) => [`${word} then`, `${word} than`]));
// Left exactly as they are, because a rule above would break them.
const GRAMMAR_KEEP = [
  "could of course",
  "would of course",
  "should of course",
  "must of course",
  "might of course",
  "to loose ends",
  "due to loose",
];
// "your", "its" and "their" are right in "your car" but wrong in "your welcome", so these
// change only before words that can't follow a possessive...
export const SUBJECT_NEXT = [
  "a", "an", "the", "not", "so", "too", "really", "just", "always", "never", "still", "also",
  "being", "going", "gonna", "doing", "getting", "making", "trying", "looking", "coming",
  "here", "there", "my", "such", "absolutely", "probably", "definitely", "actually",
];
// ...or before an adjective that ends the clause: "your good." but not "your good name".
export const PREDICATES = [
  "good", "great", "fine", "okay", "ok", "sure", "right", "wrong", "welcome", "late", "early",
  "beautiful", "amazing", "awesome", "smart", "crazy", "lucky", "done", "ready", "sorry",
  "correct", "free", "busy", "kind", "funny", "cute", "safe", "true", "over", "easy", "hard",
  "important", "possible", "clear",
];
// "your welcome to join" needs fixing, "your right to vote" doesn't, so only these before "to".
export const PREDICATES_BEFORE_TO = ["welcome", "ready", "free", "sure", "able", "happy", "lucky", "kind"];
export const CONTEXT_FIXES = {
  your: ["you're", []],
  its: ["it's", ["been", "raining", "time", "better", "worse"]],
  their: ["they're", []],
};
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// A pattern for plain text in any capitals, with either apostrophe. Not the "i" flag: with "u" it
// also matches letters such as ſ, which no table lists.
const anyCase = (text) =>
  [...text]
    .map((c) => (/[a-z]/i.test(c) ? `[${c.toLowerCase()}${c.toUpperCase()}]` : c === "'" ? "['\u2019]" : escapeRegExp(c)))
    .join("");
const anyOf = (words) => words.map(anyCase).join("|");

const CLAUSE_END =
  "[ \\t]*(?:[.,!?;:)\\n]|$)|[ \\t]+(?:" +
  `${anyOf(["at", "with", "for", "now", "too", "enough", "already", "though"])})(?!${LETTER})`;
// "since 2 years" (South Asian) and "for 2 years" (standard). "since 2 years ago" is left alone.
const AMOUNTS = ["a", "an", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "many", "several"];
const DURATION =
  `[ \\t]+(?:[0-9]+|${anyOf(AMOUNTS)})[ \\t]+(?:${anyOf(["year", "month", "week", "day", "hour"])})[sS]?` +
  `(?!${LETTER})(?![ \\t]+${anyCase("ago")})`;
const PHRASE_SPACE = /[ \t]+/g;
const EM_DASH = /(?<=[^ \t\n])[ \t]*\u2014[ \t]*(?=[^ \t\n])/g;

// Match any pattern that starts a word. `patterns` maps a first letter to what can follow it, so
// the engine can skip to the next possible start instead of trying every phrase at every character.
function wordStart(patterns) {
  const first = [...patterns.keys()].map((c) => c + c.toUpperCase()).join("");
  const rest = [...patterns].map(([c, tails]) => `(?<=[${c}${c.toUpperCase()}])(?:${tails.join("|")})`).join("|");
  return `[${first}](?<!${LETTER}.)(?:${rest})`;
}

// One pattern for whole phrases, longest first, in any capitals, apostrophe and spacing.
function phrases(list, tail = "") {
  const patterns = new Map();
  for (const phrase of [...list].sort((a, b) => b.length - a.length)) {
    const words = phrase.slice(1).split(" ").map(anyCase).join("[ \\t]+");
    if (!patterns.has(phrase[0])) patterns.set(phrase[0], []);
    patterns.get(phrase[0]).push(words);
  }
  return new RegExp(`${wordStart(patterns)}(?!${LETTER})${tail}`, "gu");
}

const FILLER = phrases(FILLER_PHRASES, "[ \\t]+([^\\n]?)");
const PLAIN = phrases(Object.keys(PLAIN_WORDS));
const CONTRACTIBLE = phrases(Object.keys(CONTRACTIONS), `(?=[ \\t]+${LETTER})`);
const SLIPPED = phrases(Object.keys(SLIPS));
const SLIPPED_BEFORE_WORD = phrases(
  Object.keys(SLIPS_BEFORE_WORD),
  `(?=[ \\t]+(?!${anyCase("about")}(?!${LETTER}))${LETTER})`,
);
const FOR_DURATION = phrases(["for"], `(?=${DURATION})`);
const PARAPHRASABLE = phrases([...Object.keys(PARAPHRASES), ...PARAPHRASE_KEEP]);
const FIXABLE = phrases([...Object.keys(GRAMMAR_FIXES), ...GRAMMAR_KEEP]);
const THAN_FIXABLE = phrases(Object.keys(THAN_FIXES), `(?=[ \\t]+${LETTER_OR_DIGIT})`);
const SINCE_DURATION = phrases(["since"], `(?=${DURATION})`);

function context(word, extraNext) {
  return (
    `${anyCase(word.slice(1))}(?=[ \\t]+(?:(?:${anyOf([...SUBJECT_NEXT, ...extraNext])})(?!${LETTER})` +
    `|(?:${anyOf(PREDICATES)})(?:${CLAUSE_END})` +
    `|(?:${anyOf(PREDICATES_BEFORE_TO)})[ \\t]+${anyCase("to")}(?!${LETTER})))`
  );
}

const CONTEXTUAL = new RegExp(
  wordStart(new Map(Object.entries(CONTEXT_FIXES).map(([word, [, extra]]) => [word[0], [context(word, extra)]]))),
  "gu",
);
const CONTEXT_REPLACEMENTS = Object.fromEntries(Object.entries(CONTEXT_FIXES).map(([word, [fix]]) => [word, fix]));

export function normalizeOptions({ lineBreaks = "keep", textCase = "keep", flags = [], sort = "keep", find = "", replace = "" } = {}) {
  return {
    lineBreaks: LINE_BREAK_MODES.includes(lineBreaks) ? lineBreaks : "keep",
    textCase: CASE_MODES.includes(textCase) ? textCase : "keep",
    flags: new Set([...flags].filter((f) => FLAGS.includes(f))),
    sort: SORT_MODES.includes(sort) ? sort : "keep",
    find: (find || "").slice(0, MAX_FIND_CHARS),
    replace: (replace || "").slice(0, MAX_FIND_CHARS),
  };
}

export const normalizeNewlines = (text) => text.replace(NEWLINES, "\n");
// Not trim(): it also removes U+FEFF, which the Python version treats as a character.
const isSpace = (c) =>
  c === 32 || (c >= 9 && c <= 12) || c === 0xa0 || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) ||
  c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000;
const trim = (line) => {
  let start = 0;
  let end = line.length;
  while (start < end && isSpace(line.charCodeAt(start))) start += 1;
  while (end > start && isSpace(line.charCodeAt(end - 1))) end -= 1;
  return line.slice(start, end);
};
const nonBlank = (line) => trim(line) !== "";
const joinLines = (text) => text.split("\n").map(trim).filter(Boolean).join(" ");

export const unescape = (value) => value.replace(ESCAPES, (_, c) => ({ n: "\n", t: "\t", "\\": "\\" })[c]);

// Find and replace would grow the text past MAX_OUTPUT_CHARS.
export class OutputTooLarge extends Error {}

export function findReplace(text, find, replace) {
  const needle = unescape(find);
  if (!needle) return text;
  const replacement = unescape(replace);
  const growth = replacement.length - needle.length;
  if (growth > 0) {
    let matches = 0;
    for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) matches += 1;
    if (text.length + matches * growth > MAX_OUTPUT_CHARS) throw new OutputTooLarge();
  }
  return text.split(needle).join(replacement);
}

function decodeEntity(match, raw, letter, accent) {
  if (raw === undefined) {
    const accented = (letter + ACCENTS[accent.toLowerCase()]).normalize("NFC");
    return accented.length === 1 ? accented : match;
  }
  const name = raw.toLowerCase();
  if (name in NAMED_ENTITIES) return NAMED_ENTITIES[name];
  const code = name.startsWith("#x") ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
  return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : match;
}

// Removes <!-- ... --> comments. An unclosed comment is left as it is.
function stripComments(text) {
  const kept = [];
  let copied = 0;
  for (;;) {
    const start = text.indexOf("<!--", copied);
    const end = start === -1 ? -1 : text.indexOf("-->", start + 4);
    if (end === -1) break;
    kept.push(text.slice(copied, start));
    copied = end + 3;
  }
  kept.push(text.slice(copied));
  return kept.join("");
}

const searchFrom = (re, text, from) => {
  re.lastIndex = from;
  return re.exec(text);
};

// Removes <script> and <style> blocks with their contents. Unclosed blocks are left alone.
function stripBlocks(text) {
  const kept = [];
  let copied = 0;
  let scan = 0;
  const unclosed = new Set();
  while (unclosed.size < Object.keys(HTML_BLOCK_CLOSE).length) {
    const opening = searchFrom(HTML_BLOCK_OPEN, text, scan);
    if (!opening) break;
    const name = opening[1].toLowerCase();
    const afterOpening = opening.index + opening[0].length;
    const closing = unclosed.has(name) ? null : searchFrom(HTML_BLOCK_CLOSE[name], text, afterOpening);
    if (!closing) {
      // No closing tag anywhere after this point, so later blocks of this kind can't close either.
      unclosed.add(name);
      scan = afterOpening;
      continue;
    }
    kept.push(text.slice(copied, opening.index));
    copied = scan = closing.index + closing[0].length;
  }
  kept.push(text.slice(copied));
  return kept.join("");
}

export const stripHtml = (text) =>
  stripBlocks(stripComments(text))
    .replace(HTML_BREAK, "\n")
    .replace(HTML_CELL, "\t")
    .replace(HTML_TAG, "")
    .replace(HTML_ENTITY, decodeEntity);

export const removeInvisible = (text) => text.replace(INVISIBLE, "");
export const straightenQuotes = (text) => text.replace(QUOTE_CHARS, (ch) => QUOTES[ch]);
export const fixHyphenation = (text) =>
  text.replace(HYPHEN_BREAK, (match, a, b) => (b === b.toLowerCase() && b !== b.toUpperCase() ? a + b : match));
export const removePunctuation = (text) => text.replace(WORD_JOINT, " ").replace(PUNCTUATION, "");

const phraseKey = (match) => match.toLowerCase().replace(PHRASE_SPACE, " ").replaceAll("’", "'");
const isUpper = (s) => s === s.toUpperCase() && s !== s.toLowerCase();

// Give the replacement the capitals of the text it replaces: Utilize → Use, DO NOT → DON'T.
function matchCase(source, replacement) {
  if (isUpper(source)) return replacement.toUpperCase();
  if (isUpper(source.slice(0, 1))) return replacement.slice(0, 1).toUpperCase() + replacement.slice(1);
  return replacement;
}

// Write new apostrophes the way the text already does.
const apostropheOf = (text) => (text.includes("’") && !text.includes("'") ? "’" : "'");
const swap = (pattern, table, text, apostrophe = "'") =>
  text.replace(pattern, (match) => {
    const replacement = table[phraseKey(match)];
    // Not in the table: one of the *_KEEP phrases.
    return replacement === undefined ? match : matchCase(match, replacement).replaceAll("'", apostrophe);
  });

// Make text read like a person typed it: plain words, contractions, everyday slips.
export function humanize(input) {
  const apostrophe = apostropheOf(input);
  let text = input.replace(FILLER, (match, next) => (isUpper(match.slice(0, 1)) ? next.toUpperCase() : next));
  text = swap(PLAIN, PLAIN_WORDS, text);
  text = swap(CONTRACTIBLE, CONTRACTIONS, text, apostrophe);
  text = text.replace(EM_DASH, ", ");
  text = swap(SLIPPED, SLIPS, text);
  text = swap(SLIPPED_BEFORE_WORD, SLIPS_BEFORE_WORD, text);
  return text.replace(FOR_DURATION, (match) => matchCase(match, "since"));
}

// Reword with hand-checked phrase rewrites: "is able to" → "can", "very tired" → "exhausted".
export const paraphrase = (text) => swap(PARAPHRASABLE, PARAPHRASES, text);

// Fix common slips: your good → you're good, dont → don't, better then → better than.
export function fixGrammar(input) {
  const apostrophe = apostropheOf(input);
  let text = swap(FIXABLE, GRAMMAR_FIXES, input, apostrophe);
  text = swap(THAN_FIXABLE, THAN_FIXES, text);
  text = swap(CONTEXTUAL, CONTEXT_REPLACEMENTS, text, apostrophe);
  text = text.replace(SINCE_DURATION, (match) => matchCase(match, "for"));
  return text.replace(PRONOUN_I, "I");
}
export const removeLineBreaks = (text) => joinLines(text);
export const joinParagraphLines = (text) => text.split(BLANK_LINE).map(joinLines).filter(Boolean).join("\n\n");
export const removeEmptyLines = (text) => text.split("\n").filter(nonBlank).join("\n");
export const removeExtraSpaces = (text) =>
  text
    .split("\n")
    .map((line) => trim(line.replace(HORIZONTAL_SPACE, " ")))
    .join("\n");

export function removeDuplicateLines(text) {
  const seen = new Set();
  return text
    .split("\n")
    .filter((line) => {
      if (!nonBlank(line)) return true;
      if (seen.has(line)) return false;
      seen.add(line);
      return true;
    })
    .join("\n");
}

// Order by code point, as Python does. "<" compares UTF-16 units, which puts emoji before U+E000.
const rank = (unit) => (unit < 0xd800 ? unit : unit < 0xe000 ? unit + 0x2000 : unit - 0x800);
const compare = (a, b) => {
  if (a === b) return 0;
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i += 1) {
    const [x, y] = [a.charCodeAt(i), b.charCodeAt(i)];
    if (x !== y) return rank(x) - rank(y);
  }
  return a.length - b.length;
};
const MARKS = /\p{M}/gu;
// Alphabetical order that ignores case and accents: "apple", "Äpfel", "banana".
const sortKey = (line) => {
  const lower = line.toLowerCase();
  return [lower.normalize("NFKD").replace(MARKS, ""), lower, line];
};
const compareKeys = (a, b) => compare(a[0], b[0]) || compare(a[1], b[1]) || compare(a[2], b[2]);

export function sortLines(text, mode) {
  const lines = text.split("\n");
  const filled = lines
    .filter(nonBlank)
    .map((line) => [sortKey(line), line])
    .sort((a, b) => compareKeys(a[0], b[0]))
    .map(([, line]) => line);
  if (mode === "za") filled.reverse();
  return [...filled, ...lines.filter((line) => !nonBlank(line))].join("\n");
}

const upperFirst = (_, before, letter) => before + letter.toUpperCase();
export const titleCase = (text) => text.toLowerCase().replace(TITLE_START, upperFirst);
const capitalizeStart = (_, afterBreak, first, afterStop, next) =>
  afterBreak !== undefined ? afterBreak + (first ?? "").toUpperCase() : afterStop + next.toUpperCase();
// The added line break makes the start of the text follow the same rule as the start of a line.
export const sentenceCase = (text) =>
  `\n${text.toLowerCase()}`.replace(SENTENCE_START, capitalizeStart).slice(1).replace(PRONOUN_I, "I");

const CASES = {
  upper: (text) => text.toUpperCase(),
  lower: (text) => text.toLowerCase(),
  title: titleCase,
  sentence: sentenceCase,
};

export function apply(input, options) {
  const { lineBreaks, textCase, flags, sort, find, replace } = normalizeOptions(options);
  let text = normalizeNewlines(input);
  text = findReplace(text, find, replace);
  if (flags.has("strip_html")) text = stripHtml(text);
  // Before the invisible characters go: a soft hyphen at the end of a line marks a split word.
  if (flags.has("fix_hyphenation")) text = fixHyphenation(text);
  if (flags.has("remove_invisible")) text = removeInvisible(text);
  if (flags.has("straighten_quotes")) text = straightenQuotes(text);
  if (flags.has("fix_grammar")) text = fixGrammar(text);
  if (flags.has("paraphrase")) text = paraphrase(text);
  if (flags.has("humanize")) text = humanize(text);
  if (flags.has("remove_punctuation")) text = removePunctuation(text);
  if (lineBreaks === "remove") text = removeLineBreaks(text);
  else if (lineBreaks === "paragraphs") text = joinParagraphLines(text);
  if (flags.has("remove_empty_lines")) text = removeEmptyLines(text);
  if (flags.has("remove_extra_spaces")) text = removeExtraSpaces(text);
  if (sort !== "keep") text = sortLines(text, sort);
  if (CASES[textCase]) text = CASES[textCase](text);
  // Last, so lines that only became equal through the steps above ("Apple" and "apple" after
  // lowercase) count as duplicates too.
  if (flags.has("remove_duplicate_lines")) text = removeDuplicateLines(text);
  return text;
}

const count = (text, re) => (text.match(re) || []).length;

export function stats(input) {
  const text = normalizeNewlines(input);
  return {
    characters: [...text].length,
    words: count(text, WORD),
    lines: text === "" ? 0 : text.split("\n").length,
  };
}

export const WORDS_PER_MINUTE_READING = 238;
export const WORDS_PER_MINUTE_SPEAKING = 150;

export function details(input) {
  const text = normalizeNewlines(input);
  const words = count(text, WORD);
  return {
    characters_no_spaces: count(text, NON_SPACE),
    sentences: text.split(SENTENCE_END).filter((part) => ALNUM.test(part)).length,
    paragraphs: text.split(BLANK_LINE).filter((part) => nonBlank(part)).length,
    reading_seconds: Math.ceil((words * 60) / WORDS_PER_MINUTE_READING),
    speaking_seconds: Math.ceil((words * 60) / WORDS_PER_MINUTE_SPEAKING),
  };
}
