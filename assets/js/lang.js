/*
 * THE LANGUAGES (#125): the page's words in the visitor's language, and the way between the languages.
 *
 * The root is English; each other language is a folder of its own (de/), its page written by tools/pages.mjs from
 * index.html and the language's catalogue (assets/i18n/<lang>.json), so the markup's words are already in the page.
 * What the site's scripts write is looked up here: English from assets/i18n/en.js (tools/pages.mjs writes it from
 * en.json), the page's own language from the catalogue the translated page carries (<script type="application/json"
 * id="i18n">). A key the page's catalogue lacks falls back to its English, and a key nobody has is shown as itself.
 * A count's words (#179) are one key whose value is an object of CLDR plural category to text ({zero, one, two, few, many,
 * other}); plural(key, n) picks the form with Intl.PluralRules in the page's language, and tr() never gives such a key whole.
 *
 * The choice: a visitor's click on the switch, or on the AI notice's English link, is stored ("orbit-lang") and wins
 * over the browser's languages from then on. With nothing stored, the root sends a visitor once to the first of the
 * browser's languages the site is built in (index.html's inline auto-lang script: pick, below, is the same rule); a
 * language's own address never redirects, so a shared link shows what its sender saw. Nor does the root send back a
 * visitor who came from one of the site's own pages: a link followed there was a choice, even where nothing can be stored.
 * And the language links carry the choice in their address (lang=), which beats both at the root: the one signal left
 * where the browser keeps nothing and sends no referrer.
 */
import EN from "../i18n/en.js";

/* the languages the site is built in, besides English (a folder each) */
export const BUILT = ["de", "fr", "es", "pt", "id", "zh-Hans", "ja", "ar"];

/* a browser or page language tag to the built language it means, or null: by primary subtag; a built key that carries
   a script (zh-Hans) takes that script, or no subtag after the language, or a region that implies it (zh-CN, zh-SG),
   never zh-TW, zh-HK or zh-Hant. The root's inline auto-lang script (index.html) holds this same rule */
export function matchLang(tag, built = BUILT) {
  const t = String(tag).toLowerCase().split("-");
  for (const b of built) {
    const k = b.toLowerCase().split("-");
    if (k[0] !== t[0]) continue;
    if (k.length === 1 || t.length === 1) return b;
    if (t[1].length === 4 ? t[1] === k[1] : t[1] === "cn" || t[1] === "sg") return b;
  }
  return null;
}
const doc = typeof document === "undefined" ? null : document;

/* the page's language: its <html lang>, when it is one the site is built in; English otherwise */
export const LANG = (() => matchLang(doc?.documentElement.lang || "en", BUILT) || "en")();

/* the site's root (the modules sit two below it), and the way up to it from this page: "" at the root, "../" from a
   language's folder. A path the scripts give the browser (a picture, a worker, the docs) is put after it, so it is the
   same file from either page; under Node (the tests) nothing is put before a path */
export const ROOT = new URL("../../", import.meta.url).href;
export const UP = (() => {
  if (!doc) return "";
  const here = new URL(".", doc.baseURI).pathname, root = new URL(ROOT).pathname;
  return here.startsWith(root) ? "../".repeat(here.slice(root.length).split("/").filter(Boolean).length) : ROOT;
})();
export const site = (path) => UP + path;

/* the page's own catalogue: on a translated page, the words its scripts write; none on the root */
let PAGE = {};
try { const j = doc?.getElementById("i18n"); if (j) PAGE = JSON.parse(j.textContent || "{}"); } catch { PAGE = {}; }

/* a plural entry (#179): a count's wording, one text per CLDR plural category (zero, one, two, few, many, other) */
const isPlural = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
/* a plural entry as text without a number: its other form, or failing that its first */
const anyForm = (v) => String(typeof v.other === "string" ? v.other : Object.values(v).find((x) => typeof x === "string") ?? "");
/* each {name} of a text filled from vars. On a right-to-left page a value put into a sentence is isolated (FSI ... PDI), so
   its own direction and its punctuation never reorder the words about it (#173) */
const fill = (s, vars) => (vars ? String(s).replace(/\{(\w+)\}/g, (m, n) => (Object.hasOwn(vars, n) ? isolate(vars[n]) : m)) : String(s));

/* a key's words from a catalogue, its English when the catalogue lacks it, with each {name} filled from vars. A plural key
   (tn, below, is the way to write a count) gives its other form here, never "[object Object]" */
export function t(cat, key, vars) {
  const s = cat && Object.hasOwn(cat, key) ? cat[key] : Object.hasOwn(EN, key) ? EN[key] : key;
  return fill(isPlural(s) ? anyForm(s) : s, vars);
}
/* a piece of a line that the page's code joins itself ("T−16d · 14 December 2026") is isolated the same way on a right-to-left
   page, so each piece keeps its own order; on every other page it is the same text */
export function isolate(piece) {
  const rtl = doc?.documentElement?.dir === "rtl" || doc?.dir === "rtl";
  return rtl ? `\u2068${piece}\u2069` : String(piece);
}
/* the pieces of a line, each isolated and put between the dots the page has always used */
export const dotted = (pieces) => pieces.map(isolate).join(" · ");
/* the same, from this page's catalogue */
export const tr = (key, vars) => t(PAGE, key, vars);

/* the page's own language tag as it stands (en-GB on the English page, and where a page names none, as under Node) */
const tagOf = () => doc?.documentElement.lang || "en-GB";
/* an Intl formatter in the page's own language, in English when the browser does not know the tag (#176) */
function intl(Kind, options) {
  try { return new Kind(tagOf(), options); } catch { return new Kind("en", options); }
}

/* a count's words (#179), from a catalogue written in `lang`: the entry's form for the category Intl.PluralRules gives n (one,
   few, ... in Arabic; one and other in English), its other form when the entry lacks that category or the browser cannot say,
   with {n} and every other {name} of vars filled. The entry is English's when the catalogue lacks the key or holds English's
   own forms (a key kept in English), and then English's rules choose, not lang's. A string key behaves as t */
const rulesFor = new Map();
function categoryOf(lang, n) {
  try {
    if (!rulesFor.has(lang)) rulesFor.set(lang, new Intl.PluralRules(lang));
    return rulesFor.get(lang).select(n);
  } catch { return "other"; }
}
export function tn(cat, lang, key, n, vars) {
  const english = Object.hasOwn(EN, key) ? EN[key] : key;
  let entry = cat && Object.hasOwn(cat, key) ? cat[key] : english, rules = lang;
  if (entry === english || (isPlural(entry) && isPlural(english) && JSON.stringify(entry) === JSON.stringify(english))) { entry = english; rules = "en"; }
  const form = isPlural(entry) ? entry[categoryOf(rules, n)] : null;
  const text = isPlural(entry) ? (typeof form === "string" ? form : anyForm(entry)) : entry;
  return fill(text, { ...vars, n: String(n) });
}
/* the same, for this page: its catalogue and its language */
export const plural = (key, n, vars) => tn(PAGE, tagOf(), key, n, vars);

/* a number of days from now, or minutes ago, in the page's language (#176): Intl.RelativeTimeFormat, in its long style or
   with { style: "narrow" } */
const relative = (n, unit, style) => intl(Intl.RelativeTimeFormat, { style }).format(n, unit);
export const inDays = (n, style = "long") => relative(n, "day", style);
export const minutesAgo = (n) => relative(-n, "minute", "long");

/* a date's words in the page's language (#177): Intl.DateTimeFormat. "short" is the day and month ("12 Mar"; the English page
   keeps the day in two digits, "09 Aug", the other languages write the browser's own), "long" the whole date ("14 March
   2026"), "month" a month's short name, "monthName" its full name, "weekday" the day's short name */
const DATES = {
  short: { day: "numeric", month: "short" },
  long: { day: "numeric", month: "long", year: "numeric" },
  month: { month: "short" },
  monthName: { month: "long" },
  weekday: { weekday: "short" },
};
export function dateWords(date, style) {
  let f = intl(Intl.DateTimeFormat, DATES[style]);
  const english = /^en(-|$)/i.test(f.resolvedOptions().locale), options = english && style === "short" ? { ...DATES.short, day: "2-digit" } : DATES[style];
  if (options !== DATES[style]) f = intl(Intl.DateTimeFormat, options);
  const parts = f.formatToParts(date);
  /* on an English page the browser's British English now writes September as "Sept"; the page has always written "Sep", so
     the month's and the weekday's names come from plain English, inside the British order and punctuation */
  const plain = english ? new Intl.DateTimeFormat("en", options).formatToParts(date) : [];
  return parts.map((p) => plain.find((q) => q.type === p.type && (p.type === "month" || p.type === "weekday"))?.value ?? p.value).join("");
}
/* a text in capitals as the page's language writes them (a month label, the weekday of the TODAY line) */
export function caps(text) {
  try { return text.toLocaleUpperCase(tagOf()); } catch { return text.toUpperCase(); }
}
/* a count of months or of years in the page's language: "6 months", "2 years" (Intl.NumberFormat, a unit, written long) */
export const monthsCount = (n) => counted(n, { style: "unit", unit: "month", unitDisplay: "long" });
export const yearsCount = (n) => counted(n, { style: "unit", unit: "year", unitDisplay: "long" });
/* a browser that cannot write the unit gives the number alone, never an error that stops the demo */
function counted(n, options) {
  try { return intl(Intl.NumberFormat, options).format(n); } catch { return intl(Intl.NumberFormat).format(n); }
}
/* an amount of pounds with the page's own digit grouping and decimal mark, two decimals ("1,234.50", "1.234,50") */
export const grouped = (n) => intl(Intl.NumberFormat, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);

/* where the root sends a visitor: a stored choice first ("en" keeps them at the root, a built language sends them to
   it), then the first of the browser's languages that is English or built (by its primary subtag: de-AT is de). null
   is the root */
export function pick({ stored = null, languages = [], built = BUILT } = {}) {
  if (String(stored).toLowerCase() === "en") return null;
  const canon = built.find((x) => x.toLowerCase() === String(stored).toLowerCase());
  if (canon) return canon;
  for (const l of languages || []) {
    if (String(l).toLowerCase().split("-")[0] === "en") return null;
    const m = matchLang(l, built);
    if (m) return m;
  }
  return null;
}

/* the same page in a language: the root for English, its folder otherwise, with this address's query and hash. Any lang=
   in the query is dropped, and with mark the language's own put in its place (the root's auto-lang script obeys it) */
export const hrefIn = (lang, rest = "", mark = true) => {
  const cut = rest.indexOf("#"), query = cut < 0 ? rest : rest.slice(0, cut), hash = cut < 0 ? "" : rest.slice(cut);
  const keep = query.replace(/^\?/, "").split("&").filter((x) => x && !/^lang(=|$)/.test(x));
  if (mark) keep.push(`lang=${lang}`);
  return `${ROOT}${lang === "en" ? "" : `${lang}/`}${keep.length ? `?${keep.join("&")}` : ""}${hash}`;
};

/* the language menu and the notice's English link (any a[data-lang]). Each link is a real link, kept pointing at this
   same address (query, such as ?preview, and hash) in its language, with lang= that language, so it can be opened in a
   new tab or copied; a plain click stores the choice, then goes there. The menu is a disclosure (WAI-ARIA APG): its button opens and closes the
   list; Escape, a click outside it or focus leaving it closes it. The notice's hide button hides every notice for the
   rest of the session (never for good: owner, 2026-11-05) */
const HIDDEN = "orbit-ai-notice";
export function wireLanguages(root = document) {
  const notices = () => root.querySelectorAll(".ai-notice");
  let hidden = false; try { hidden = sessionStorage.getItem(HIDDEN) === "hidden"; } catch { /* shown */ }
  if (hidden) notices().forEach((n) => { n.hidden = true; });
  const links = () => root.querySelectorAll("a[data-lang]");
  const aim = () => links().forEach((a) => { a.href = hrefIn(a.dataset.lang, location.search + location.hash); });
  aim();
  addEventListener("hashchange", aim);
  /* the site also moves its address with pushState, which fires nothing: aim again just before a link can be taken (a
     press of any button or key, a touch, focus), so a new tab, a middle click or a copied link opens where the visitor is */
  root.addEventListener("pointerdown", aim, true);
  root.addEventListener("keydown", aim, true);
  root.addEventListener("focusin", aim, true);
  const menus = [...root.querySelectorAll(".langs")];
  const toggleOf = (m) => m.querySelector("button[aria-expanded]");
  const open = (m, on) => {
    const b = toggleOf(m);
    if (!b) return;
    if (on) aim();
    b.setAttribute("aria-expanded", on ? "true" : "false");
  };
  const shut = (except) => menus.forEach((m) => { if (m !== except && toggleOf(m)?.getAttribute("aria-expanded") === "true") open(m, false); });
  menus.forEach((m) => {
    m.dataset.ready = "";
    m.addEventListener("focusout", (e) => { if (!m.contains(/** @type {Node | null} */ (e.relatedTarget))) open(m, false); });
  });
  /* outside: before any handler of the page's can stop the click */
  root.addEventListener("pointerdown", (e) => shut(/** @type {Element} */ (e.target).closest?.(".langs")), true);
  root.addEventListener("keydown", (e) => {
    if (/** @type {KeyboardEvent} */ (e).key !== "Escape") return;
    const m = menus.find((x) => toggleOf(x)?.getAttribute("aria-expanded") === "true");
    if (!m) return;
    open(m, false);
    if (m.contains(document.activeElement)) toggleOf(m)?.focus();
  });
  root.addEventListener("click", (e) => {
    const el = /** @type {Element} */ (e.target);
    const menu = el.closest?.(".langs");
    shut(menu);
    const t = el.closest?.(".langs button[aria-expanded]");
    if (t && menu) { open(menu, t.getAttribute("aria-expanded") !== "true"); return; }
    const hide = el.closest?.(".ai-notice .hide");
    if (hide) {
      try { sessionStorage.setItem(HIDDEN, "hidden"); } catch { /* this page only */ }
      notices().forEach((n) => { n.hidden = true; });
      return;
    }
    const a = /** @type {HTMLAnchorElement | null} */ (el.closest?.("a[data-lang]"));
    if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    /* the link's href always carries lang=; a plain click whose choice is stored goes without it (the stored choice
       holds), and with it where the choice cannot be stored */
    let kept = true;
    try { localStorage.setItem("orbit-lang", a.dataset.lang); } catch { kept = false; }
    location.assign(hrefIn(a.dataset.lang, location.search + location.hash, !kept));
  });
}
