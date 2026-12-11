/*
 * What the translation job (tools/ci/translate.mjs), the lint (tools/ci/i18n-check.mjs) and the publish job
 * (tools/ci/nightly-publish.sh, through i18n-check --catalogues) share about translated text (#125 stage 2):
 *
 *   - the catalogue rules: a catalogue has en.json's keys (a key missing with no hash in its state is pending translation and shown in English, #159 D-F1, decision 12a), no others, each a non-empty string with English's {holes}
 *     and bare inline tags, or, where English's value is a plural entry (a count's wording, #179), an object of CLDR plural
 *     category to such a string, with the categories the language needs (see pluralInfo); its state file (tools/i18n/state/<lang>.json) has exactly the catalogue's keys, each a
 *     16-hex hash, and a kept key (left in English after a failed check) holds English's value; an optional `attempts`
 *     gives a kept key its number of attempts so far, a whole number 0 to 3 (#180);
 *   - the spacing of Chinese and Japanese text beside a word-filled hole (#179, see WORD_HOLES)
 *   - a translated docs section's derived fields (spec 2.3): text, the html's words (heading anchors and mermaid
 *     sources dropped, entities decoded, whitespace collapsed), and summary, those of the first paragraph, list or
 *     table after the heading, cut at a word before 170 characters with an ellipsis, as tools/import-docs.mjs cuts.
 *
 * Node's standard library only: the job that holds the API key runs no third-party code.
 */
import { readFileSync } from "node:fs";
export { hash16, sectionText } from "../../assets/js/hash.js";

export const holes = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
export const tags = (s) => [...String(s).matchAll(/<\/?([a-zA-Z][\w-]*)\s*\/?>/g)].map((m) => m[0].replace(/\s+/g, "")).sort().join("");
export const HASH = /^[0-9a-f]{16}$/;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/* ---- plural entries (#179) ----
   A count's wording is one catalogue key whose value is {category: text}, the CLDR plural categories; the page picks the form
   with Intl.PluralRules (assets/js/lang.js tn). {n} is the count hole and appears only in plural entries. */
export const PLURAL_CATS = ["zero", "one", "two", "few", "many", "other"];
export const isPlural = (v) => isObj(v);
const WHOLE = 200;
const infos = new Map();
/* what a language needs of a plural entry, from the runtime's CLDR: { required, allowed, single, samples }.
   required: other, and every category Intl.PluralRules gives a whole number 0..200; allowed: required and the language's
   other categories (fr, es, pt many, reached only at exact millions); single: the required categories that select exactly one
   of those numbers (ar zero, one, two; en one), the only forms that may leave {n} out ("one document"); samples: up to three
   numbers of each required category. A language the runtime has no rules for is an error, never English's rules */
export function pluralInfo(lang) {
  if (infos.has(lang)) return infos.get(lang);
  let pr;
  try { if (!Intl.PluralRules.supportedLocalesOf(lang).length) throw new Error("none"); pr = new Intl.PluralRules(lang); } catch { throw new Error(`Intl.PluralRules has no rules for ${JSON.stringify(String(lang))}: its plural forms cannot be checked`); }
  const seen = {};
  for (let i = 0; i <= WHOLE; i++) (seen[pr.select(i)] ??= []).push(i);
  const required = PLURAL_CATS.filter((c) => c === "other" || seen[c]);
  const allowed = PLURAL_CATS.filter((c) => required.includes(c) || pr.resolvedOptions().pluralCategories.includes(c));
  const single = required.filter((c) => seen[c]?.length === 1);
  const samples = Object.fromEntries(required.map((c) => [c, (seen[c] || [WHOLE + 1, WHOLE + 2, WHOLE + 3]).slice(0, 3)]));
  const info = { required, allowed, single, samples };
  infos.set(lang, info);
  return info;
}
/* a value as the translation job fingerprints it: text itself, a plural entry its [category, text] pairs in the fixed order */
export const sourceText = (v) => (isPlural(v) ? JSON.stringify(PLURAL_CATS.filter((c) => Object.hasOwn(v, c)).map((c) => [c, v[c]])) : v);
export const sameValue = (a, b) => (isPlural(a) && isPlural(b) ? sourceText(a) === sourceText(b) : a === b);

/* ---- Chinese and Japanese spacing (#179) ----
   The page fills these holes with words of its own language ("51日後", "14 March 2026" in the page's script), so a space
   beside one in a Chinese or Japanese text reads as a gap in a word; so do the docs search's {ask}, {everywhere} and
   {answers} and {link}, filled from the catalogue by pads.js (#186, #194 ALL-F1: {link} is the docs-missing-link word). {n}, {group} and holes filled with Latin text ({file}, {cost})
   keep the house style of a space beside CJK text. */
export const WORD_HOLES = ["when", "date", "month", "weekday", "ask", "everywhere", "answers", "link"];
const CJK = "[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}、。，；：！？「」『』（）・ー]";
const HOLE = `\\{(?:${WORD_HOLES.join("|")})\\}`;
const SPACE_AFTER = new RegExp(`(${HOLE})\\s+${CJK}`, "u"), SPACE_BEFORE = new RegExp(`${CJK}\\s+(${HOLE})`, "u");
/* a text's space beside a word-filled hole next to CJK text: the hole, or "" */
export const cjkSpace = (s) => (SPACE_AFTER.exec(String(s)) || SPACE_BEFORE.exec(String(s)) || [])[1] || "";
let scripts = null;
/* a language's script, as tools/i18n/languages.json has it ("" when it does not know the language) */
export function scriptOf(lang) {
  if (!scripts) { try { scripts = JSON.parse(readFileSync(new URL("languages.json", import.meta.url), "utf8")); } catch { scripts = {}; } }
  return (isObj(scripts[lang]) && scripts[lang].script) || "";
}

/* a text (a string value, or one form of a plural entry) against its English: why it is refused, or "". Where the English is
   a plural's other form, nOptional lets {n} be absent (a single-number category) */
function textProblem(enText, value, script, nOptional) {
  if (typeof value !== "string") return "is not text";
  if (!value.trim()) return "is empty";
  const want = nOptional && !/\{n\}/.test(value) ? holes(enText).split(",").filter((h) => h !== "n").join(",") : holes(enText);
  if (holes(value) !== want) return `fills {${holes(value)}}, English {${want}} (placeholder holes differ)`;
  if (tags(value) !== tags(enText)) return `has tags ${tags(value) || "none"}, English ${tags(enText) || "none"}`;
  if (script === "cjk") { const h = cjkSpace(value); if (h) return `has a space beside ${h}, which this language's text fills with its own words (write no space between it and the Chinese or Japanese text)`; }
  return "";
}

/* a plural value against English's entry in a language: each broken form as { form, why } ({ form: null } for the whole) */
export function formProblems(enValue, value, lang, script = scriptOf(lang)) {
  if (!isObj(enValue)) return [{ form: null, why: isObj(value) || Array.isArray(value) ? "is a plural entry, English has text" : textProblem(enValue, value, script, false) }].filter((x) => x.why);
  if (!isObj(value)) return [{ form: null, why: `is ${Array.isArray(value) ? "a list" : value === null ? "null" : typeof value === "string" ? "text" : typeof value}, English has a plural entry (an object of plural category to text)` }];
  const { required, allowed, single } = pluralInfo(lang), out = [];
  for (const c of Object.keys(value)) if (!PLURAL_CATS.includes(c) || !allowed.includes(c)) out.push({ form: c, why: `has a "${c}" form, which ${lang} does not use (it uses ${allowed.join(", ")})` });
  for (const c of required) if (!Object.hasOwn(value, c)) out.push({ form: c, why: `has no "${c}" form (${lang} needs ${required.join(", ")})` });
  for (const c of PLURAL_CATS) {
    if (!Object.hasOwn(value, c) || !allowed.includes(c)) continue;
    const why = textProblem(enValue.other, value[c], script, single.includes(c));
    if (why) out.push({ form: c, why: `form "${c}" ${why}` });
  }
  return out;
}

/* one catalogue value against its English: why it is refused, or "" (lang: the catalogue's language, needed for a plural entry;
   script: its script, by default languages.json's) */
export function valueProblem(enValue, value, lang, script = lang ? scriptOf(lang) : "") {
  if (!isObj(enValue)) {
    if (isObj(value) || Array.isArray(value)) return "is a plural entry, English has text";
    return textProblem(enValue, value, script, false);
  }
  return formProblems(enValue, value, lang, script).map((p) => p.why).join("; ");
}

/* en.json's own values: text holds no {n}; a plural entry has the forms English needs, and every form of it, other included, carries {n} except a
   single-number one (English's one) */
export function englishProblems(en, file = "assets/i18n/en.json") {
  const out = [];
  for (const [k, v] of Object.entries(en)) {
    if (typeof v === "string") { if (/\{n\}/.test(v)) out.push(`${file}: "${k}" is text holding {n}; {n} is the count hole of a plural entry only`); continue; }
    if (!isObj(v)) { out.push(`${file}: "${k}" is neither text nor a plural entry`); continue; }
    if (typeof v.other !== "string" || !/\{n\}/.test(v.other)) { out.push(`${file}: "${k}" other form lacks {n}`); continue; }
    for (const p of formProblems(v, v, "en")) out.push(`${file}: "${k}" ${p.why}`);
  }
  return out;
}

/* a catalogue (file names it in each line) against en.json. With its state (#159 D-F1, decision 12a), a key of
   en.json the catalogue lacks is pending translation, allowed while the state holds no hash for it; without
   state every en.json key is required. A key kept in English (the state lists it) is exactly English's value, whatever the
   language's own plural categories */
export function catalogueProblems(en, cat, file, state, lang = /(?:^|\/)([\w-]+)\.json$/.exec(file)?.[1]) {
  if (!isObj(cat)) return [`${file}: not a JSON object of key to text`];
  const out = [];
  const hashed = isObj(state) && isObj(state.catalogue) ? state.catalogue : null;
  const kept = isObj(state) && Array.isArray(state.kept) ? state.kept : [];
  for (const k of Object.keys(en)) if (!Object.hasOwn(cat, k) && !(hashed && !Object.hasOwn(hashed, k))) out.push(`${file}: no "${k}" (en.json has it)`);
  for (const k of Object.keys(cat)) {
    if (!Object.hasOwn(en, k)) { out.push(`${file}: "${k}" is not in en.json`); continue; }
    if (isObj(en[k]) && kept.includes(k) && sameValue(cat[k], en[k])) continue;
    const why = valueProblem(en[k], cat[k], lang);
    if (why) out.push(`${file}: "${k}" ${why}`);
  }
  return out;
}

/* the retry budget (#180): an item kept for its answer is sent again on this many runs in a row */
export const MAX_ATTEMPTS = 3;
/* an attempts map (item -> count) against the ids kept: each key a kept id, each count a whole number 0..MAX_ATTEMPTS */
export function attemptProblems(attempts, kept, where, what) {
  if (!isObj(attempts)) return [`${where}: attempts is not an object of item to count`];
  const out = [];
  for (const [k, n] of Object.entries(attempts)) {
    if (!Array.isArray(kept) || !kept.includes(k)) out.push(`${where}: attempts names ${JSON.stringify(k).slice(0, 60)}, which is not a ${what}`);
    if (!Number.isInteger(n) || n < 0 || n > MAX_ATTEMPTS) out.push(`${where}: the attempts of ${JSON.stringify(k).slice(0, 60)} are not a whole number from 0 to ${MAX_ATTEMPTS}`);
  }
  return out;
}

/* a state file against its catalogue and en.json */
export function stateProblems(en, cat, state, file, catFile) {
  if (!isObj(state) || !["catalogue,kept", "attempts,catalogue,kept"].includes(Object.keys(state).sort().join(",")) || !isObj(state.catalogue) || !Array.isArray(state.kept)) {
    return [`${file}: not {"catalogue": {key: hash}, "kept": [key, ...]} with an optional "attempts": {key: 0 to ${MAX_ATTEMPTS}}`];
  }
  const out = [], keys = isObj(cat) ? Object.keys(cat) : [];
  for (const k of keys) if (!Object.hasOwn(state.catalogue, k)) out.push(`${file}: no hash for "${k}" (${catFile} has it)`);
  for (const [k, h] of Object.entries(state.catalogue)) {
    if (!keys.includes(k)) out.push(`${file}: "${k}" is not a key of ${catFile}`);
    else if (typeof h !== "string" || !HASH.test(h)) out.push(`${file}: the hash of "${k}" is not 16 lower-case hex`);
  }
  if (Object.hasOwn(state, "attempts")) out.push(...attemptProblems(state.attempts, state.kept, file, "kept key"));
  const seen = new Set();
  for (const k of state.kept) {
    if (typeof k !== "string" || !keys.includes(k)) { out.push(`${file}: kept ${JSON.stringify(k)} is not a key of ${catFile}`); continue; }
    if (seen.has(k)) out.push(`${file}: kept "${k}" twice`);
    seen.add(k);
    if (!sameValue(cat[k], en[k])) out.push(`${catFile}: "${k}" is kept in English (${file}) but differs from English`);
  }
  return out;
}

/* ---- derived fields (spec 2.3) ---- */
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };
/* a numeric reference out of range or a surrogate is U+FFFD, as a browser shows it and tools/sanitise-html.mjs reads it */
export const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] !== "#") { const k = e.toLowerCase(); return Object.hasOwn(ENT, k) ? ENT[k] : m; }
  const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "\ufffd";
});
export const textOf = (html) => decode(String(html)
  .replace(/<a class="anchor"[^>]*>[\s\S]*?<\/a>/g, "")
  .replace(/<figure[^>]*data-mermaid[^>]*>[\s\S]*?<\/figure>/g, (f) => f.replace(/<pre[^>]*>[\s\S]*?<\/pre>/, ""))
  .replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
export const summaryOf = (html) => {
  const m = /<(p|ul|ol|table)\b[\s\S]*?<\/\1>/.exec(String(html).replace(/^\s*<h\d[\s\S]*?<\/h\d>/, ""));
  return (m ? textOf(m[0]) : "").slice(0, 170).replace(/\s\S*$/, (x, off, s) => (s.length >= 170 ? "…" : x));
};
