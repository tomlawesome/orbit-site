/*
 * What the translation job (tools/ci/translate.mjs), the lint (tools/ci/i18n-check.mjs) and the publish job
 * (tools/ci/nightly-publish.sh, through i18n-check --catalogues) share about translated text (#125 stage 2):
 *
 *   - the catalogue rules: a catalogue has en.json's keys (a key missing with no hash in its state is pending translation and shown in English, #159 D-F1, decision 12a), no others, each a non-empty string with English's {holes}
 *     and bare inline tags; its state file (tools/i18n/state/<lang>.json) has exactly the catalogue's keys, each a
 *     16-hex hash, and a kept key (left in English after a failed check) holds English's value; an optional `attempts`
 *     gives a kept key its number of attempts so far, a whole number 0 to 3 (#180);
 *   - a translated docs section's derived fields (spec 2.3): text, the html's words (heading anchors and mermaid
 *     sources dropped, entities decoded, whitespace collapsed), and summary, those of the first paragraph, list or
 *     table after the heading, cut at a word before 170 characters with an ellipsis, as tools/import-docs.mjs cuts.
 *
 * Node's standard library only: the job that holds the API key runs no third-party code.
 */
export { hash16, sectionText } from "../../assets/js/hash.js";

export const holes = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
export const tags = (s) => [...String(s).matchAll(/<\/?([a-zA-Z][\w-]*)\s*\/?>/g)].map((m) => m[0].replace(/\s+/g, "")).sort().join("");
export const HASH = /^[0-9a-f]{16}$/;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/* one catalogue value against its English: why it is refused, or "" */
export function valueProblem(enValue, value) {
  if (typeof value !== "string" || !value.trim()) return "is empty";
  if (holes(value) !== holes(enValue)) return `fills {${holes(value)}}, English {${holes(enValue)}} (placeholder holes differ)`;
  if (tags(value) !== tags(enValue)) return `has tags ${tags(value) || "none"}, English ${tags(enValue) || "none"}`;
  return "";
}

/* a catalogue (file names it in each line) against en.json. With its state (#159 D-F1, decision 12a), a key of
   en.json the catalogue lacks is pending translation, allowed while the state holds no hash for it; without
   state every en.json key is required */
export function catalogueProblems(en, cat, file, state) {
  if (!isObj(cat)) return [`${file}: not a JSON object of key to text`];
  const out = [];
  const hashed = isObj(state) && isObj(state.catalogue) ? state.catalogue : null;
  for (const k of Object.keys(en)) if (!Object.hasOwn(cat, k) && !(hashed && !Object.hasOwn(hashed, k))) out.push(`${file}: no "${k}" (en.json has it)`);
  for (const k of Object.keys(cat)) {
    if (!Object.hasOwn(en, k)) { out.push(`${file}: "${k}" is not in en.json`); continue; }
    const why = valueProblem(en[k], cat[k]);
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
    if (cat[k] !== en[k]) out.push(`${catFile}: "${k}" is kept in English (${file}) but differs from English`);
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
