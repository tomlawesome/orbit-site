/*
 * Test for orbit-site #125 stage 1 (German proves the pattern), written from the specification alone (issue #125,
 * notes 52454, 52457 and the AI-notice addition). No browser.
 *
 *   C1  de.json has exactly en.json's keys, with the same {placeholder} sets; both hold the key `ai-notice`
 *   C2  every data-i18n / data-i18n-attr key in index.html exists in en.json
 *   P1  `node tools/pages.mjs --check` exits 0 (de/index.html is fresh)
 *   P2  build(index.html, de.json, "de") equals de/index.html on disk
 *   P3  the built page: <html lang="de">, hreflang en/de/x-default, robots noindex, no <base>
 *   P4  German strings stand in place of English for a sample of keys (read from the catalogues)
 *   P5  every local src/href of de/index.html exists on disk relative to de/
 *   P6  de/index.html carries the AI notice (.ai-notice, key ai-notice, a link hreflang="en") at least on the door and
 *       the docs pad; the root index.html has the hreflang set, no noindex and no notice
 *   P9  (#159, ALL-F3) the built language page keeps `hidden` on the docs "not translated" line (data-translated-only)
 *   L1  lang.js t(): placeholders filled; a missing key falls back to the key's English
 *   L2  lang.js pick(): stored beats languages; "de-AT" picks de; no match gives null; stored "en" gives null;
 *       "en" in languages means the root (null)
 *   N1  (#192) the 404 page in round 3's shape, from its build notes: see the block that starts at the N1 cases below
 *   P8  (#138, W1-F1) every key a script looks up with tr() that the German catalogue words differently is in the German
 *       page's own script catalogue (so tr() answers in German), including the year-ring's boiler-service, car-mot and
 *       home-insurance, which the markup also names
 *   S1  (#138, ALL-S1) the root's auto-lang script, run over a table of address x storage x browser (the visitor's
 *       address is the one signal left when the browser keeps nothing and sends no referrer): an explicit lang in the
 *       address beats a stored choice and the browser's languages ("en" stays, a built language goes there, anything
 *       else is ignored); with no lang in the address the rule is as before
 *   PL1-PL10 (#179) plural forms: tn() picks the Arabic forms, English reads as before, fallbacks, the catalogue and script rules refuse a
 *       malformed plural entry (i18n-check), the migration result, the ja/zh-Hans space rule, the Arabic acceptance once translated
 *
 *   node tools/ci/i18n-test.mjs
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import vm from "node:vm";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const at = (p) => join(ROOT, p);
let failed = false;
const check = (name, ok, detail) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${detail}`); if (!ok) failed = true; };
/* a missing file is a failed check, never a crash */
const attempt = async (name, fn) => { try { await fn(); } catch (e) { check(name, false, String(e && e.message || e)); } };
const read = (p) => { if (!existsSync(at(p))) throw new Error(`${p} does not exist`); return readFileSync(at(p), "utf8"); };
const json = (p) => JSON.parse(read(p));
const holders = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
const tags = (html, name) => [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, "gi"))].map((m) => m[0]);
const attr = (tag, a) => (tag.match(new RegExp(`\\b${a}\\s*=\\s*"([^"]*)"`, "i")) || [])[1];
const hreflangs = (html) => tags(html, "link").filter((t) => /rel="alternate"/i.test(t) && attr(t, "hreflang")).map((t) => attr(t, "hreflang")).sort();

const indexHtml = existsSync(at("index.html")) ? readFileSync(at("index.html"), "utf8") : "";
let en = null, de = null;

await attempt("C1 catalogues", async () => {
  en = json("assets/i18n/en.json"); de = json("assets/i18n/de.json");
  const ek = Object.keys(en).sort(), dk = Object.keys(de).sort();
  const gone = ek.filter((k) => !(k in de)), extra = dk.filter((k) => !(k in en));
  /* the rule of tools/i18n/lib.mjs:42-43 (i18n-check): a key of en.json the catalogue lacks is pending, allowed only while the state holds no hash for it; extra keys never */
  const gap = (cat, state) => { const h = state.catalogue || {}; return { gone: ek.filter((k) => !(k in cat) && k in h), extra: Object.keys(cat).filter((k) => !(k in en)) }; };
  const state = json("tools/i18n/state/de.json"), { gone: g2, extra: x2 } = gap(de, state);
  check("C1a de.json has en.json's keys, or lacks one that has no hash in its state (pending), and no others", !g2.length && !x2.length && ek.length > 0, `${ek.length} keys; missing with a hash ${JSON.stringify(g2.slice(0, 5))}, extra ${JSON.stringify(x2.slice(0, 5))}`);
  const k0 = ek[0], { [k0]: _drop, ...lacking } = de;
  const hashed = gap(lacking, { catalogue: { ...state.catalogue, [k0]: "0123456789abcdef" } }), pending = gap(lacking, { catalogue: Object.fromEntries(Object.entries(state.catalogue).filter(([k]) => k !== k0)) });
  check("C1a' a key missing from the catalogue that has a hash is refused; with no hash it is pending and allowed; an extra key is refused", hashed.gone.join() === k0 && !pending.gone.length && gap({ ...de, zz_extra: "x" }, state).extra.join() === "zz_extra", `hash ${JSON.stringify(hashed.gone)}, no hash ${JSON.stringify(pending.gone)}`);
  const bad = ek.filter((k) => k in de && holders(en[k]) !== holders(de[k]));
  check("C1b same placeholder sets per key", !bad.length, bad.length ? `differ: ${bad.slice(0, 5).join(", ")}` : "all alike");
  check("C1c both hold ai-notice (non-empty, German differs)", !!en["ai-notice"] && !!de["ai-notice"] && en["ai-notice"] !== de["ai-notice"], `en ${JSON.stringify(en["ai-notice"])}`);
});

const usedKeys = () => {
  const keys = new Set();
  for (const m of indexHtml.matchAll(/\bdata-i18n\s*=\s*"([^"]+)"/g)) keys.add(m[1]);
  for (const m of indexHtml.matchAll(/\bdata-i18n-attr\s*=\s*"([^"]+)"/g)) for (const pair of m[1].split(",")) keys.add(pair.split(":").slice(1).join(":").trim());
  return [...keys];
};
await attempt("C2 keys used", async () => {
  const used = usedKeys();
  const miss = used.filter((k) => !en || !(k in en));
  check("C2 every data-i18n / data-i18n-attr key of index.html is in en.json", used.length > 0 && !miss.length, `${used.length} used; missing ${JSON.stringify(miss.slice(0, 5))}`);
});

await attempt("P1 pages --check", async () => {
  if (!existsSync(at("tools/pages.mjs"))) throw new Error("tools/pages.mjs does not exist");
  const r = spawnSync(process.execPath, [at("tools/pages.mjs"), "--check"], { cwd: ROOT, encoding: "utf8" });
  check("P1 node tools/pages.mjs --check exits 0", r.status === 0, `exit ${r.status} ${(r.stderr || r.stdout || "").trim().slice(0, 120)}`);
});

let built = "";
await attempt("P2 build", async () => {
  const { build } = await import(pathToFileURL(at("tools/pages.mjs")).href);
  built = build(indexHtml, de, "de");
  check("P2 build() returns a string equal to de/index.html", typeof built === "string" && built === read("de/index.html"), `${built.length} chars`);
});

await attempt("P3 head", async () => {
  const html = built || read("de/index.html");
  check("P3a <html lang=\"de\">", /<html\b[^>]*\blang="de"/i.test(html), "html tag");
  const hl = hreflangs(html);
  check("P3b hreflang en, de, x-default", ["de", "en", "x-default"].every((l) => hl.includes(l)), JSON.stringify(hl));
  check("P3c robots noindex", tags(html, "meta").some((t) => attr(t, "name") === "robots" && /noindex/.test(attr(t, "content") || "")), "meta robots");
  check("P3d no <base>", !/<base\b/i.test(html), "base");
});

await attempt("P4 strings", async () => {
  const html = built || read("de/index.html");
  const texts = [...indexHtml.matchAll(/\bdata-i18n\s*=\s*"([^"]+)"/g)].map((m) => m[1]);
  const sample = [...new Set(texts)].filter((k) => en[k] && de[k] && en[k] !== de[k] && !holders(en[k]) && /^[\p{L}\p{N} ,.!?-]+$/u.test(de[k]) && /^[\p{L}\p{N} ,.!?-]+$/u.test(en[k])).slice(0, 8);
  const noDe = sample.filter((k) => !html.includes(de[k]));
  const stillEn = sample.filter((k) => html.includes(`>${en[k]}<`));
  check("P4 German in place of English for a sample of keys", sample.length >= 3 && !noDe.length && !stillEn.length, `${sample.length} sampled; no German ${JSON.stringify(noDe)}; still English ${JSON.stringify(stillEn)}`);
});

await attempt("P9 untranslated line", async () => {
  /* #159 ALL-F3: a language page keeps `hidden` on the docs "not translated" line; pads.js un-hides it only when the
     docs really are English, so with the docs fetch blocked or delayed the line stays hidden */
  const html = built || read("de/index.html");
  const lines = [...html.matchAll(/<p\b[^>]*\bclass="[^"]*\buntranslated\b[^"]*"[^>]*>/g)].map((m) => m[0]);
  check("P9a the built language page has the docs untranslated line(s)", lines.length >= 1, `${lines.length} found`);
  check("P9b each stays hidden and keeps data-translated-only (the build does not strip them)", lines.length >= 1 && lines.every((t) => /\shidden(\s|>|=)/.test(t) && /\bdata-translated-only\b/.test(t)), JSON.stringify(lines.slice(0, 2)));
  check("P9c de/index.html on disk agrees", (read("de/index.html").match(/<p\b[^>]*\buntranslated\b[^>]*\shidden/g) || []).length === lines.length, "on disk");
});

await attempt("P5 paths", async () => {
  const html = built || read("de/index.html");
  const refs = [];
  for (const t of [...tags(html, "link"), ...tags(html, "script"), ...tags(html, "img"), ...tags(html, "source"), ...tags(html, "a")]) {
    for (const a of ["src", "href"]) { const v = attr(t, a); if (v !== undefined) refs.push(v); }
  }
  const local = refs.filter((v) => v && !/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(v));
  const missing = [...new Set(local)].filter((v) => !existsSync(join(ROOT, "de", decodeURIComponent(v.split(/[?#]/)[0] || "."))));
  check("P5 every local src/href exists relative to de/", local.length > 0 && !missing.length, `${local.length} local; missing ${JSON.stringify(missing.slice(0, 5))}`);
});

await attempt("P6 notice and root", async () => {
  const html = built || read("de/index.html");
  const notices = [...html.matchAll(/<(\w+)\b[^>]*class="[^"]*\bai-notice\b[^"]*"[^>]*>([\s\S]*?)<\/\1>/g)];
  const withLink = notices.filter((m) => /<a\b[^>]*\bhreflang="en"/.test(m[2]));
  check("P6a de/ has the AI notice at least twice (door and docs pad), each with an English link", notices.length >= 2 && withLink.length === notices.length, `${notices.length} notices, ${withLink.length} with an hreflang=en link`);
  check("P6b the notice text comes from key ai-notice", /data-i18n="ai-notice"/.test(indexHtml) && notices.every((m) => m[2].includes(de["ai-notice"]) ), "data-i18n=ai-notice in index.html, German text in de/");
  const hl = hreflangs(indexHtml);
  check("P6c root index.html has hreflang en, de, x-default", ["de", "en", "x-default"].every((l) => hl.includes(l)), JSON.stringify(hl));
  check("P6d root has no noindex", !tags(indexHtml, "meta").some((t) => /noindex/.test(attr(t, "content") || "")), "meta robots");
  check("P6e root does not show the notice", !/class="[^"]*\bai-notice\b/.test(indexHtml), "no .ai-notice element in the root page");
});

await attempt("P7 switch", async () => {
  for (const [name, html] of [["root", indexHtml], ["de/", built || read("de/index.html")]]) {
    const menus = [...html.matchAll(/<(\w+)\b[^>]*class="[^"]*\blangs\b[^"]*"[^>]*>([\s\S]*?)<\/\1>/g)];
    const good = menus.filter((m) => /<button\b[^>]*\baria-expanded="false"/.test(m[2]) && ["en", "de"].every((c) => new RegExp(`<a\\b(?=[^>]*\\bdata-lang="${c}")(?=[^>]*\\bhreflang="${c}")(?=[^>]*\\blang="${c}")(?=[^>]*\\bhref=)`).test(m[2])));
    check(`P7 ${name}: each .langs switch is a button[aria-expanded=false] and a link per language with data-lang, hreflang, lang, href`, menus.length > 0 && good.length === menus.length, `${menus.length} switches, ${good.length} right`);
  }
});

await attempt("L lang.js", async () => {
  const { t, pick } = await import(pathToFileURL(at("assets/js/lang.js")).href);
  check("L1a placeholders filled", t({ hi: "Hallo {name}, {n}" }, "hi", { name: "Ann", n: 2 }) === "Hallo Ann, 2", String(t({ hi: "Hallo {name}, {n}" }, "hi", { name: "Ann", n: 2 })));
  const k = Object.keys(en || {}).find((x) => !holders(en[x]));
  check("L1b a missing key falls back to the key's English", !!k && t({}, k) === en[k], `key ${k}`);
  check("L2a stored beats languages", pick({ stored: "en", languages: ["de"], built: ["de"] }) === null && pick({ stored: "de", languages: ["fr-FR"], built: ["de"] }) === "de", "stored en vs de; stored de vs fr");
  check("L2b de-AT picks de", pick({ stored: null, languages: ["de-AT"], built: ["de"] }) === "de", "de-AT");
  check("L2c first built language wins over earlier unbuilt ones", pick({ stored: null, languages: ["fr-FR", "de-DE", "en"], built: ["de"] }) === "de", "fr, de");
  check("L2d no match gives null", pick({ stored: null, languages: ["fr-FR", "ja"], built: ["de"] }) === null, "fr, ja");
  check("L2e stored en gives null", pick({ stored: "en", languages: ["de-DE"], built: ["de"] }) === null, "en stored");
});

await attempt("P8 script words", async () => {
  const html = built || read("de/index.html");
  const json = /<script type="application\/json" id="i18n">([\s\S]*?)<\/script>/.exec(html);
  if (!json) throw new Error("de/ has no <script type=\"application/json\" id=\"i18n\">");
  const page = JSON.parse(json[1]);
  const looked = new Set();
  for (const f of readdirSync(at("assets/js")).filter((x) => x.endsWith(".js"))) {
    /* every quoted key inside a tr(...) call, so tr(id === "willow" ? "the-dawn" : "your-sky") counts both (words that are
       not keys, such as "willow", are dropped below, where a key must be in both catalogues) */
    for (const call of read(`assets/js/${f}`).matchAll(/\btr\(([^)]*)\)/g)) for (const m of call[1].matchAll(/"([\w-]+)"/g)) looked.add(m[1]);
  }
  /* a value is text or, for a count (#179), a plural entry: compared as JSON */
  const gone = [...looked].filter((k) => de && en && de[k] && en[k] && JSON.stringify(de[k]) !== JSON.stringify(en[k]) && JSON.stringify(page[k]) !== JSON.stringify(de[k]));
  check("P8a every key a script looks up with tr() that German words differently is in the German page's catalogue, in German", looked.size > 0 && !gone.length, `${looked.size} looked up; not in the page's catalogue in German: ${JSON.stringify(gone)}`);
  const ring = ["boiler-service", "car-mot", "home-insurance"].filter((k) => !de || page[k] !== de[k]);
  check("P8b the year-ring's three labels (boiler-service, car-mot, home-insurance) are in the page's catalogue in German", !ring.length, `missing or English: ${JSON.stringify(ring)}`);
});

await attempt("S1 auto-lang address", async () => {
  const auto = /<!-- auto-lang:[\s\S]*?-->\n[ \t]*<script>([\s\S]*?)<\/script>/.exec(indexHtml);
  if (!auto) throw new Error("index.html has no auto-lang script");
  const HERE = "https://example.test/site/";
  /* where the script sends a visitor: the address it replaces the page with, or null when it stays */
  const goes = ({ search = "", hash = "", referrer = "", stored = null, browser = [] }) => {
    let went = null;
    vm.runInNewContext(auto[1], {
      localStorage: { getItem: () => { if (stored === "unreadable") throw new Error("blocked"); return stored; } },
      navigator: { languages: browser, language: browser[0] },
      document: { referrer },
      location: { href: `${HERE}${search}${hash}`, search, hash, replace: (u) => { went = u; } },
      String,
    });
    return went;
  };
  /* the visitor the finding names: German first, site data blocked, no referrer */
  const blocked = { stored: "unreadable", browser: ["de-DE"] };
  check("S1a ?lang=en keeps a German browser with blocked storage and no referrer at the root", goes({ ...blocked, search: "?lang=en" }) === null, `goes to ${goes({ ...blocked, search: "?lang=en" })}`);
  check("S1b the same with another query riding along (?preview&lang=en) and a hash", goes({ ...blocked, search: "?preview&lang=en", hash: "#docs" }) === null, `goes to ${goes({ ...blocked, search: "?preview&lang=en", hash: "#docs" })}`);
  check("S1c ?lang=en beats a stored German choice", goes({ stored: "de", browser: ["de-DE"], search: "?lang=en" }) === null, `goes to ${goes({ stored: "de", browser: ["de-DE"], search: "?lang=en" })}`);
  check("S1d ?lang=de sends an English browser with nothing stored to de/, the address kept", goes({ browser: ["en-GB"], search: "?lang=de", hash: "#h" }) === "de/?lang=de#h", `goes to ${goes({ browser: ["en-GB"], search: "?lang=de", hash: "#h" })}`);
  check("S1e ?lang=de beats a stored English choice", goes({ stored: "en", browser: ["en-GB"], search: "?lang=de" }) === "de/?lang=de", `goes to ${goes({ stored: "en", browser: ["en-GB"], search: "?lang=de" })}`);
  check("S1i ?lang=de with a same-site referrer (a click from the site's own page) still sends the visitor to de/: the address is a choice too", goes({ browser: ["en-GB"], search: "?lang=de", referrer: `${HERE}de/` }) === "de/?lang=de", `goes to ${goes({ browser: ["en-GB"], search: "?lang=de", referrer: `${HERE}de/` })}`);
  check("S1f control: no lang in the address, the same visitor is sent to de/", goes({ ...blocked, search: "?q", hash: "#h" }) === "de/?q#h", `goes to ${goes({ ...blocked, search: "?q", hash: "#h" })}`);
  /* an unbuilt language: every language in languages.json is built now, so use a made-up code and check it stays unbuilt */
  const unbuilt = "xx";
  check("S1g the made-up control code is not a language in languages.json", !(unbuilt in JSON.parse(read("tools/i18n/languages.json"))), unbuilt);
  check(`S1g control: an unbuilt language in the address (?lang=${unbuilt}) is ignored: the browser's German still sends the visitor to de/`, goes({ ...blocked, search: `?lang=${unbuilt}` }) === `de/?lang=${unbuilt}`, `goes to ${goes({ ...blocked, search: `?lang=${unbuilt}` })}`);
  check("S1h control: ?lang=en with an English browser stays", goes({ browser: ["en-GB"], search: "?lang=en" }) === null, `goes to ${goes({ browser: ["en-GB"], search: "?lang=en" })}`);
});

/* ---- #125 languages live: the six go live with the machine-translation notice (spec sections 5 and 6) ---- */
const LANGS = (() => { try { return json("tools/i18n/languages.json"); } catch { return {}; } })();
const builtKeys = Object.keys(LANGS).filter((k) => LANGS[k].built);
const SIX = ["fr", "es", "pt", "id", "zh-Hans", "ja"];

await attempt("B1 six built", async () => {
  const off = SIX.filter((k) => !(LANGS[k] && LANGS[k].built === true));
  check("B1a fr, es, pt, id, zh-Hans and ja are built in languages.json", !off.length, `not built: ${JSON.stringify(off)}`);
  check("B1b de stays built and ar is built too (#173)", LANGS.de?.built === true && LANGS.ar?.built === true, `de ${LANGS.de?.built}, ar ${LANGS.ar?.built}`);
});

await attempt("W1 notices on every built page", async () => {
  check("W1 languages.json lists at least de", builtKeys.includes("de"), JSON.stringify(builtKeys));
  for (const lang of builtKeys) {
    const html = read(`${lang}/index.html`), cat = json(`assets/i18n/${lang}.json`);
    const notices = [...html.matchAll(/<(\w+)\b[^>]*class="[^"]*\bai-notice\b[^"]*"[^>]*>([\s\S]*?)<\/\1>/g)];
    check(`W1a ${lang}/ has exactly four .ai-notice`, notices.length === 4, `${notices.length} found`);
    check(`W1b ${lang}/ notices each hold the catalogue's ai-notice text (not the English) and an <a hreflang="en" data-lang="en">`, notices.length > 0 && notices.every((m) => m[2].includes(cat["ai-notice"]) && !m[2].includes(en["ai-notice"]) && /<a\b(?=[^>]*\bhreflang="en")(?=[^>]*\bdata-lang="en")/.test(m[2])), `catalogue text ${JSON.stringify(String(cat["ai-notice"]).slice(0, 30))}`);
    /* one in each of the four containers the build stamps (the spec's "#home" is the info pad, #infopad, in the built page:
       index.html's four markers sit in #door, #installpad, #docspad and #infopad): count the notices between each container's
       start and the next of the four */
    const ids = ["door", "installpad", "docspad", "infopad"];
    const where = ids.map((id) => html.search(new RegExp(`\\bid="${id}"`)));
    const pos = notices.map((m) => m.index);
    const order = where.every((w) => w >= 0) ? [...where].sort((a, b) => a - b) : [];
    const per = order.map((w, i) => pos.filter((q) => q > w && q < (order[i + 1] ?? Infinity)).length);
    check(`W1c ${lang}/ one notice in each of #door, #installpad, #docspad, #infopad`, per.length === 4 && per.every((n) => n === 1), `ids at ${JSON.stringify(where)}, per container ${JSON.stringify(per)}`);
  }
  for (const f of ["index.html", "404.html", "install.html"]) {
    if (!existsSync(at(f))) { check(`W1d ${f} has no .ai-notice`, true, "no such file"); continue; }
    check(`W1d ${f} has no .ai-notice`, !/class="[^"]*\bai-notice\b/.test(read(f)), f);
  }
});

await attempt("Z1 zh-Hans rule", async () => {
  const { pick } = await import(pathToFileURL(at("assets/js/lang.js")).href);
  const Z = ["zh-Hans"];
  const p = (languages, built = Z) => pick({ stored: null, languages, built });
  check("Z1a zh-CN, zh, zh-SG and zh-Hans-SG pick zh-Hans (built zh-Hans)", ["zh-CN", "zh", "zh-SG", "zh-Hans-SG", "zh-Hans"].every((l) => p([l]) === "zh-Hans"), JSON.stringify(["zh-CN", "zh", "zh-SG", "zh-Hans-SG", "zh-Hans"].map((l) => p([l]))));
  check("Z1b zh-TW, zh-HK and zh-Hant give null", ["zh-TW", "zh-HK", "zh-Hant", "zh-Hant-TW"].every((l) => p([l]) === null), JSON.stringify(["zh-TW", "zh-HK", "zh-Hant", "zh-Hant-TW"].map((l) => p([l]))));
  check("Z1c a built key without a script keeps the primary-subtag rule (de-AT, fr-CA)", pick({ stored: null, languages: ["de-AT"], built: ["de", "zh-Hans"] }) === "de" && pick({ stored: null, languages: ["fr-CA"], built: ["fr"] }) === "fr", "de-AT, fr-CA");
  check("Z1d the first matching language wins past zh-TW (zh-TW, zh-CN gives zh-Hans)", p(["zh-TW", "zh-CN"]) === "zh-Hans", String(p(["zh-TW", "zh-CN"])));
  check("Z1e stored zh-Hans is honoured", pick({ stored: "zh-Hans", languages: [], built: Z }) === "zh-Hans", "stored");
  /* with the languages.json default (BUILT) as the build will leave it */
  check("Z1f pick({languages:[zh-CN]}) with the shipped BUILT gives zh-Hans, [zh-TW] gives null, [zh-Hans-SG] gives zh-Hans", pick({ languages: ["zh-CN"] }) === "zh-Hans" && pick({ languages: ["zh-TW"] }) === null && pick({ languages: ["zh-Hans-SG"] }) === "zh-Hans", JSON.stringify([pick({ languages: ["zh-CN"] }), pick({ languages: ["zh-TW"] }), pick({ languages: ["zh-Hans-SG"] })]));
  /* the root's inline script: same rule */
  const auto = /<!-- auto-lang:[\s\S]*?-->\n[ \t]*<script>([\s\S]*?)<\/script>/.exec(indexHtml);
  if (!auto) throw new Error("index.html has no auto-lang script");
  const goes = (browser) => { let went = null; vm.runInNewContext(auto[1], { localStorage: { getItem: () => null }, navigator: { languages: browser, language: browser[0] }, document: { referrer: "" }, location: { href: "https://example.test/", search: "", hash: "", replace: (u) => { went = u; } }, String }); return went; };
  check("Z1g the root's auto-lang script sends zh-CN, zh-Hans-CN and zh to zh-Hans/ and zh-TW nowhere", ["zh-CN", "zh-Hans-CN", "zh"].every((l) => goes([l]) === "zh-Hans/") && goes(["zh-TW"]) === null, JSON.stringify(["zh-CN", "zh-Hans-CN", "zh", "zh-TW"].map((l) => goes([l]))));
});

await attempt("Z2 LANG on zh-Hans/", async () => {
  /* lang.js reads document at import: give it a page whose <html lang> is zh-Hans */
  globalThis.document = { documentElement: { lang: "zh-Hans" }, baseURI: "https://example.test/zh-Hans/", getElementById: () => null };
  try {
    const m = await import(`${pathToFileURL(at("assets/js/lang.js")).href}?zh125`);
    check("Z2 on zh-Hans/, LANG is \"zh-Hans\"", m.LANG === "zh-Hans", String(m.LANG));
  } finally { delete globalThis.document; }
});

await attempt("PG pages --check with six built", async () => {
  /* languages.json is the build's input: with all six built, the folders must exist and be fresh */
  const missing = builtKeys.filter((k) => !existsSync(at(`${k}/index.html`)));
  check("PG every built language has its <lang>/index.html", !missing.length && builtKeys.length >= 7, `built ${JSON.stringify(builtKeys)}; missing ${JSON.stringify(missing)}`);
});

/* ---- #192 the 404 page in round 3's shape (a black hole, a language row), from the build notes alone ----
 *   N1a   the file: exactly one <script>, src="/orbit-site/assets/notfound/sky.js" and defer, no inline script; the policy meta
 *         byte-for-byte as before; no .ai-notice; <html> has no dir; at most 60 KB, and sky.js at most 6 KB
 *   N1b   English: the first <h1> is "This page fell into a gravity well."; its link reads "plot a course home →" and goes to
 *         https://tomlawesome.github.io/orbit-site/; en.json holds both words
 *   N1c   the committed page and words.json agree with the committed catalogues (sections, row, lit rules, words.json)
 *   N1d   a build over fixture catalogues: a section, a row entry and a lit rule for each language with both keys, in
 *         languages.json order, English first in the row, only ar with dir="rtl" and ←; words.json equals the page
 *   N1e   a language lacking either key (or holding it empty): no section, no row entry, no lit rule, not in words.json
 *   N1f   no catalogue with the keys: no row at all, the page English alone, words.json English only
 *   N1g   a changed catalogue makes `pages.mjs --check` exit 1 naming 404.html and words.json; unchanged, exit 0
 */
const { notfoundRoot, SETS, EN_LINE, EN_LINK } = await import(pathToFileURL(at("tools/ci/notfound-fixture.mjs")).href);
const POLICY = `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'" />`;
const SITE_ROOT = "https://tomlawesome.github.io/orbit-site/";
const unesc = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const plain = (inner) => unesc(inner.replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();
const block = (html, name) => (html.match(new RegExp(`<!-- slot:${name} -->([\\s\\S]*?)<!-- /slot:${name} -->`)) || [, null])[1];

/* what the page and words.json must hold for the catalogues of `lookup(lang)` ({"notfound-line", "notfound-link"} or null) */
const judge404 = (name, html, wordsText, lookup, langs) => {
  const ok = Object.entries(langs).filter(([, l]) => l && l.built === true).map(([k, l]) => ({ k, l, cat: lookup(k) }))
    .filter(({ cat }) => cat && typeof cat["notfound-line"] === "string" && cat["notfound-line"] !== "" && typeof cat["notfound-link"] === "string" && cat["notfound-link"] !== "");
  const codes = Object.entries(langs).map(([k]) => k);
  const sections = [...html.matchAll(/<section\b([^>]*)>([\s\S]*?)<\/section>/g)].map((m) => ({ attrs: m[1], inner: m[2], id: attr(`<x ${m[1]}>`, "id") })).filter((s) => s.id !== "en");
  check(`${name} sections: exactly those of the languages with both keys, in languages.json order`, sections.map((s) => s.id).join() === ok.map((o) => o.k).join(), `page ${JSON.stringify(sections.map((s) => s.id))}, want ${JSON.stringify(ok.map((o) => o.k))}`);
  const words = { en: { name: "English", line: EN_LINE, link: EN_LINK } };
  for (const { k, l, cat } of ok) {
    const s = sections.find((x) => x.id === k);
    const rtl = l.dir === "rtl", arrow = rtl ? "←" : "→";
    words[k] = { name: l.name, line: cat["notfound-line"], link: cat["notfound-link"], ...(rtl ? { dir: "rtl" } : {}) };
    if (!s) { check(`${name} ${k}: a section`, false, "missing"); continue; }
    const h1 = (s.inner.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/) || [])[1], a = (s.inner.match(/<a\b[^>]*>[\s\S]*?<\/a>/) || [])[0] || "";
    check(`${name} ${k}: section lang="${k}", dir only on ar, the catalogue's line as its <h1>`, attr(`<x ${s.attrs}>`, "lang") === k && (rtl ? attr(`<x ${s.attrs}>`, "dir") === "rtl" : attr(`<x ${s.attrs}>`, "dir") === undefined) && h1 !== undefined && plain(h1) === cat["notfound-line"], `attrs ${s.attrs.trim()}, h1 ${JSON.stringify(h1)}`);
    check(`${name} ${k}: the link has hreflang, an href ending /${k}/, the catalogue's words and ${arrow}`, attr(a, "hreflang") === k && (attr(a, "href") || "").startsWith("https://tomlawesome.github.io/orbit-site/") && (attr(a, "href") || "").endsWith(`/${k}/`) && plain(a) === `${cat["notfound-link"]} ${arrow}`, a);
  }
  const anchors = [...html.matchAll(/<a\b[^>]*\bhref="#([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => ({ code: m[1], tag: m[0], text: plain(m[2]) }));
  if (!ok.length) check(`${name} no row at all (no #<lang> entry, English included) when no language qualifies`, anchors.length === 0, JSON.stringify(anchors.map((a) => a.code)));
  else {
    check(`${name} row: English first, then the languages in languages.json order, each showing languages.json's name`, anchors.map((a) => a.code).join() === ["en", ...ok.map((o) => o.k)].join() && anchors.every((a) => a.code === "en" ? a.text === "English" : a.text === langs[a.code].name), JSON.stringify(anchors.map((a) => [a.code, a.text])));
    check(`${name} row: every entry has lang and hreflang of its language`, anchors.every((a) => attr(a.tag, "lang") === a.code && attr(a.tag, "hreflang") === a.code), JSON.stringify(anchors.map((a) => a.tag).slice(0, 2)));
  }
  const lit = block(html, "lit"), rules = lit === null ? null : lit.split("}").map((r) => r.trim()).filter(Boolean);
  check(`${name} slot:lit exists`, lit !== null, "no <!-- slot:lit --> block");
  if (rules) for (const c of codes.filter((c) => c !== "en")) {
    const n = rules.filter((r) => new RegExp(`#${c.replace(/[-]/g, "\\-")}(?![\\w-])`).test(r)).length;
    const want = ok.some((o) => o.k === c) ? 1 : 0;
    if (want || n) check(`${name} ${c}: ${want ? "one lit rule" : "no lit rule"}`, n === want, `${n} rule(s) name #${c}`);
  }
  let wj = null; try { wj = JSON.parse(wordsText); } catch { /* judged below */ }
  check(`${name} words.json lists English first, then the same languages in the same order`, !!wj && Object.keys(wj).join() === Object.keys(words).join(), wj ? JSON.stringify(Object.keys(wj)) : "missing or not JSON");
  check(`${name} words.json holds the catalogues' words (no arrows), dir "rtl" for ar only, nothing else`, !!wj && JSON.stringify(wj) === JSON.stringify(words), wj ? JSON.stringify(wj).slice(0, 160) : "missing");
};

await attempt("N1 404 file", async () => {
  const html = read("404.html");
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
  check("N1a exactly one <script>, with src=\"/orbit-site/assets/notfound/sky.js\" and defer, and no inline script",
    (html.match(/<script\b/gi) || []).length === 1 && scripts.length === 1 && attr(`<script ${scripts[0][1]}>`, "src") === "/orbit-site/assets/notfound/sky.js" && /\sdefer(\s|=|$)/.test(scripts[0][1]) && scripts[0][2].trim() === "", `${scripts.length} script(s): ${scripts.map((m) => m[1].trim()).join(" | ")}`);
  const metas = tags(html, "meta").filter((t) => /http-equiv="Content-Security-Policy"/i.test(t));
  check("N1a the policy meta is byte-for-byte what the page carried", metas.length === 1 && metas[0] === POLICY, JSON.stringify(metas));
  check("N1a no .ai-notice", !/ai-notice/.test(html), "ai-notice");
  check("N1a <html> has no dir", !/<html\b[^>]*\bdir\s*=/i.test(html), (html.match(/<html\b[^>]*>/i) || [""])[0]);
  check("N1a 404.html is at most 60 KB", Buffer.byteLength(html) <= 60 * 1024, `${Buffer.byteLength(html)} bytes`);
  check("N1a assets/notfound/sky.js exists and is at most 6 KB", existsSync(at("assets/notfound/sky.js")) && Buffer.byteLength(read("assets/notfound/sky.js")) <= 6 * 1024, existsSync(at("assets/notfound/sky.js")) ? `${Buffer.byteLength(read("assets/notfound/sky.js"))} bytes` : "does not exist");
  const h1 = (html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/) || [])[1];
  check("N1b the first <h1> is \"This page fell into a gravity well.\"", h1 !== undefined && plain(h1) === EN_LINE, JSON.stringify(h1));
  const link = tags(html, "a").find((t) => attr(t, "href") === SITE_ROOT);
  const body = link && (html.match(new RegExp(`${link.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([\\s\\S]*?)</a>`)) || [])[1];
  check("N1b the English link reads \"plot a course home →\" and goes to the site", body !== undefined && plain(body) === `${EN_LINK} →`, JSON.stringify(body));
  const e = json("assets/i18n/en.json");
  check("N1b en.json holds notfound-line and notfound-link", e["notfound-line"] === EN_LINE && e["notfound-link"] === EN_LINK, JSON.stringify([e["notfound-line"], e["notfound-link"]]));
});

await attempt("N1 404 as committed", async () => {
  const langs = json("tools/i18n/languages.json");
  const cats = {};
  for (const k of Object.keys(langs)) cats[k] = existsSync(at(`assets/i18n/${k}.json`)) ? json(`assets/i18n/${k}.json`) : null;
  judge404("N1c committed", read("404.html"), existsSync(at("assets/notfound/words.json")) ? read("assets/notfound/words.json") : "", (k) => cats[k], langs);
});

await attempt("N1 404 over fixture catalogues", async () => {
  const langs = json("tools/i18n/languages.json");
  const f = notfoundRoot(SETS);
  try {
    check("N1d the build over the fixture catalogues exits 0", f.made.status === 0, f.made.text.trim().slice(0, 200));
    const cats = {};
    for (const k of Object.keys(langs)) cats[k] = JSON.parse(f.read(`assets/i18n/${k}.json`));
    judge404("N1d fixture", f.read("404.html"), f.read("assets/notfound/words.json") || "", (k) => cats[k], langs);
    const html = f.read("404.html");
    check("N1d the fixture's escaped words stand as text (the line with & and < reads back whole)", /Brunnen &amp; &lt;weg&gt;/.test(html), "de line");
    check("N1d only ar carries dir=\"rtl\", and ← only in ar's link", (html.match(/\bdir="rtl"/g) || []).length === 1 && (html.match(/←/g) || []).length === 1, `${(html.match(/\bdir="rtl"/g) || []).length} dir, ${(html.match(/←/g) || []).length} arrow(s)`);
    const again = f.run(["--check"]);
    check("N1g pages.mjs --check exits 0 when 404.html and words.json are fresh", again.status === 0, again.text.trim().slice(0, 200));
    f.setCatalogue("de", { line: "Eine andere Zeile.", link: SETS.de.link });
    const stale = f.run(["--check"]);
    check("N1g a changed catalogue: --check exits 1 naming 404.html and words.json", stale.status === 1 && /404\.html/.test(stale.text) && /words\.json/.test(stale.text), `exit ${stale.status}: ${stale.text.trim().slice(0, 240).replace(/\n/g, " | ")}`);
  } finally { f.cleanup(); }
});

await attempt("N1 404 with a language lacking a key", async () => {
  const langs = json("tools/i18n/languages.json");
  for (const [what, sets] of [["fr lacks the link", { ...SETS, fr: { line: SETS.fr.line } }], ["de lacks the line", { ...SETS, de: { link: SETS.de.link } }], ["ja holds an empty link", { ...SETS, ja: { line: SETS.ja.line, link: "" } }]]) {
    const f = notfoundRoot(sets);
    try {
      const cats = {};
      for (const k of Object.keys(langs)) cats[k] = JSON.parse(f.read(`assets/i18n/${k}.json`));
      const gone = what.split(" ")[0], html = f.read("404.html"), wj = JSON.parse(f.read("assets/notfound/words.json") || "{}");
      judge404(`N1e ${what}`, html, f.read("assets/notfound/words.json") || "", (k) => cats[k], langs);
      check(`N1e ${what}: ${gone} has no section, no row entry, and is not in words.json`, !new RegExp(`id="${gone}"`).test(html) && !new RegExp(`href="#${gone}"`).test(html) && !(gone in wj), `section ${new RegExp(`id="${gone}"`).test(html)}, row ${new RegExp(`href="#${gone}"`).test(html)}, words ${gone in wj}`);
    } finally { f.cleanup(); }
  }
});

/* #194 ALL-S3: a language whose 404 text the translation job kept in English (its state's kept list) is left out of the page and words.json */
await attempt("N1 404 with a kept-in-English text (#194 ALL-S3)", async () => {
  for (const key of ["notfound-line", "notfound-link"]) {
    const f = notfoundRoot(SETS);
    try {
      const put = async (lang, kept) => { const fs = await import("node:fs"); fs.mkdirSync(join(f.dir, "tools/i18n/state"), { recursive: true }); fs.writeFileSync(join(f.dir, `tools/i18n/state/${lang}.json`), JSON.stringify({ catalogue: {}, kept }) + "\n"); };
      await put("de", [key]); await put("ja", []);
      const r = f.run();
      const html = f.read("404.html"), wj = JSON.parse(f.read("assets/notfound/words.json") || "{}");
      check(`N1h ${key} kept for de: pages.mjs exits 0 (${r.text.trim().slice(0, 80)})`, r.status === 0, `exit ${r.status}`);
      check(`N1h ${key} kept for de: de has no section, no row entry, and is not in words.json`, !/id="de"/.test(html) && !/href="#de"/.test(html) && !("de" in wj), `section ${/id="de"/.test(html)}, row ${/href="#de"/.test(html)}, words ${"de" in wj}`);
      check(`N1h ${key} kept for de: ja (both translated, an empty kept list) is still on the page and in words.json`, /id="ja"/.test(html) && /href="#ja"/.test(html) && "ja" in wj, `section ${/id="ja"/.test(html)}, row ${/href="#ja"/.test(html)}, words ${"ja" in wj}`);
    } finally { f.cleanup(); }
  }
});

await attempt("N1 404 with no catalogue holding the keys", async () => {
  const langs = json("tools/i18n/languages.json");
  const f = notfoundRoot({});
  try {
    const cats = {};
    for (const k of Object.keys(langs)) cats[k] = JSON.parse(f.read(`assets/i18n/${k}.json`));
    judge404("N1f no keys", f.read("404.html"), f.read("assets/notfound/words.json") || "", (k) => cats[k], langs);
    const html = f.read("404.html");
    check("N1f the page is English alone: the English heading and link remain, no other section", /<h1\b/.test(html) && !/<section\b[^>]*\bid="(?!en")/.test(html) && html.includes(SITE_ROOT), "404.html");
  } finally { f.cleanup(); }
});

/* ---- #173 Arabic, right to left (spec "Arabic right-to-left layout", sections 2 to 5; no browser) ----
 *   D1  languages.json: ar carries "dir": "rtl", no other language carries a dir
 *   D2  ar/index.html is <html lang="ar" dir="rtl">; the root, 404, install and every other built page carry no dir; build() agrees
 *   D3  the Arabic page and the root's markup carry dir="ltr" on `.cmd code`, `.theline code` and #relay-addr
 *   D4  ar is in lang.js BUILT, pick() and the root's auto-lang script send an Arabic browser to ar/, every page's switch links ar
 *       with lang and hreflang
 *   D5  site.css: logical properties carry the chrome, :lang(ar) zeroes letter-spacing and raises the small print, the code rule,
 *       the font stack, and at most a handful of [dir=rtl] rules (no override sheet); door.css is left alone
 *   D6  lang.js tr() on an Arabic page wraps a filled {value} in U+2068 ... U+2069; on the root it does not
 *   M1  (#176) assets/js/home.js holds no hard-coded English chrome of the inbox (lane headings, burns up, sure/unsure, Add to
 *       orbit, Dismiss, the armed buttons, nothing here, the Decide label): each comes from tr()
 *   M2  (#176) en.json holds a key whose words are each of those strings and the account drawer's THEME label (matched on the
 *       words, not the key's name), so the build has them to look up
 *   M3  (#176) index.html's THEME span carries data-i18n, with a key of M2, and de/index.html shows that key's de.json words
 *       (its English while de.json lacks it), whatever they are
 *   M4  (#176) i18n-check.mjs exits 0 (a new key is in each catalogue and state, or pending in neither)
 *   M5  (#176 remainder) home.js, comments stripped, holds no English of the suggestion row's line ("forwarded document"), of the
 *       inbox button's aria-label ("Inbox —", a "waiting" literal) or of the burns-up value ("in " / "d" around burnsInDays), in
 *       any quote or backtick; M6 data.js no longer holds "in 51 days"
 *   M7  (#176 remainder) en.json and the generated en.js each hold exactly one value equal to "Inbox — {n} waiting" and to
 *       "Found in 1 forwarded document · renews {date} · {cost}"
 *   M8  (#176 remainder) i18n-check.mjs still exits 0
 *   M9  (#176, after the translation run) in every built language each of those keys is translated: its words differ from English
 *       and it is not kept in English (tools/i18n/state)
 *   N1  (#177) home.js, law.js and data.js (string and template literals only, comments out) no longer write the demo's English
 *       page words: the dial's spoken labels and callout, the list's lines, the item drawer's labels, buttons and notes, the
 *       search box's words, law.js's month and weekday tables and repeat phrases, data.js's section names and inbox sentences
 *   N2  (#177) en.json and the generated en.js each hold an English value containing each of those phrases (matched on the
 *       value, not on a key's name), and the four section names as values of their own
 *   N3  (#177) dates, months, relative times and numbers are the browser's: Intl.DateTimeFormat, Intl.NumberFormat (unit month),
 *       and no hard-coded "en-GB" in the three files
 *   N4  (#177) point 8: no translated word is put into an HTML string (a template literal that holds markup and a tr() call)
 *   N5  (#177) i18n-check.mjs still exits 0 (the new keys are pending in the other languages)
 */
const rtlTag = (html) => (/<html\b[^>]*>/i.exec(html) || [""])[0];
await attempt("D1 dir in languages.json", async () => {
  const withDir = Object.keys(LANGS).filter((k) => "dir" in LANGS[k]);
  check("D1a ar has dir \"rtl\"", LANGS.ar?.dir === "rtl", JSON.stringify(LANGS.ar));
  check("D1b no other language carries a dir (ltr is the default)", withDir.length === 1 && withDir[0] === "ar", JSON.stringify(withDir));
});

await attempt("D2 html dir", async () => {
  const ar = read("ar/index.html");
  check("D2a ar/index.html is <html lang=\"ar\" dir=\"rtl\">", /<html\b[^>]*\blang="ar"[^>]*\bdir="rtl"|<html\b[^>]*\bdir="rtl"[^>]*\blang="ar"/.test(rtlTag(ar)), rtlTag(ar));
  const others = ["index.html", "404.html", "install.html", ...builtKeys.filter((k) => k !== "ar").map((k) => `${k}/index.html`)].filter((f) => existsSync(at(f)));
  const withDir = others.filter((f) => /\sdir\s*=/.test(rtlTag(read(f))));
  check("D2b no other page has a dir attribute on <html>", others.length >= 8 && !withDir.length, `${others.length} pages; with dir ${JSON.stringify(withDir)}`);
  const { build } = await import(pathToFileURL(at("tools/pages.mjs")).href);
  const arCat = json("assets/i18n/ar.json");
  check("D2c build(index.html, ar.json, \"ar\") equals ar/index.html on disk", build(indexHtml, arCat, "ar") === ar, "ar");
  check("D2d build(..., \"de\") still has no dir", !/\sdir\s*=/.test(rtlTag(build(indexHtml, de, "de"))), rtlTag(build(indexHtml, de, "de")));
  const dirs = [...ar.matchAll(/<[a-z][^>]*\sdir="(?:rtl)"/gi)].length;
  check("D2e dir=\"rtl\" is on <html> only (nothing else in the page is marked rtl)", dirs === 1, `${dirs} element(s) with dir="rtl"`);
});

await attempt("D3 code stays ltr", async () => {
  /* the code elements: .cmd code, .theline code and #relay-addr, found by their container in the markup */
  const find = (html) => {
    const out = [];
    for (const m of html.matchAll(/<div\b[^>]*class="cmd"[^>]*>\s*(<code\b[^>]*>)/g)) out.push([".cmd code", m[1]]);
    for (const m of html.matchAll(/<p\b[^>]*class="theline"[^>]*>\s*(<code\b[^>]*>)/g)) out.push([".theline code", m[1]]);
    for (const m of html.matchAll(/<code\b[^>]*\bid="relay-addr"[^>]*>/g)) out.push(["#relay-addr", m[0]]);
    return out;
  };
  for (const [name, html] of [["ar/index.html", read("ar/index.html")], ["index.html", indexHtml]]) {
    const found = find(html);
    const kinds = new Set(found.map((f) => f[0]));
    check(`D3 ${name}: .cmd code, .theline code and #relay-addr are found and each has dir="ltr"`, kinds.size === 3 && found.every(([, tag]) => attr(tag, "dir") === "ltr"), JSON.stringify(found.map(([k, tag]) => [k, attr(tag, "dir") || null])));
  }
});

await attempt("D4 ar is a built language everywhere", async () => {
  const { BUILT, pick } = await import(pathToFileURL(at("assets/js/lang.js")).href);
  check("D4a lang.js BUILT lists ar", BUILT.includes("ar"), JSON.stringify(BUILT));
  check("D4b pick() sends ar, ar-EG and ar-SA to ar; stored ar is honoured", ["ar", "ar-EG", "ar-SA"].every((l) => pick({ languages: [l] }) === "ar") && pick({ stored: "ar", languages: [] }) === "ar", JSON.stringify(["ar", "ar-EG", "ar-SA"].map((l) => pick({ languages: [l] }))));
  const auto = /<!-- auto-lang:[\s\S]*?-->\n[ \t]*<script>([\s\S]*?)<\/script>/.exec(indexHtml);
  if (!auto) throw new Error("index.html has no auto-lang script");
  const goes = (browser) => { let went = null; vm.runInNewContext(auto[1], { localStorage: { getItem: () => null }, navigator: { languages: browser, language: browser[0] }, document: { referrer: "" }, location: { href: "https://example.test/", search: "", hash: "", replace: (u) => { went = u; } }, String }); return went; };
  check("D4c the root's auto-lang script sends ar-EG and ar to ar/", goes(["ar-EG"]) === "ar/" && goes(["ar"]) === "ar/", JSON.stringify([goes(["ar-EG"]), goes(["ar"])]));
  for (const [name, html] of [["root", indexHtml], ...builtKeys.map((k) => [`${k}/`, read(`${k}/index.html`)])]) {
    const sw = (/<nav\b[^>]*class="langs"[^>]*>([\s\S]*?)<\/nav>/.exec(html) || [])[1] || "";
    check(`D4d ${name}: the switch has an ar link with lang, hreflang and data-lang`, /<a\b(?=[^>]*\bdata-lang="ar")(?=[^>]*\bhreflang="ar")(?=[^>]*\blang="ar")(?=[^>]*\bhref=)/.test(sw), sw.slice(0, 60));
  }
});

await attempt("D5 css", async () => {
  const css = read("assets/site.css");
  const count = (re) => (css.match(re) || []).length;
  const logical = count(/\b(?:inset-inline-(?:start|end)|margin-inline-(?:start|end)|padding-inline-(?:start|end)|border-inline-(?:start|end)(?:-[a-z]+)?|border-(?:start|end)-(?:start|end)-radius)\s*:/g) + count(/text-align\s*:\s*(?:start|end)\b/g);
  check("D5a site.css carries at least 30 logical-property declarations (the spec converts about 50 text and chrome rules)", logical >= 30, `${logical} found`);
  const rules = [...css.matchAll(/([^{}]*)\{([^{}]*)\}/g)].map((m) => [m[1].trim(), m[2]]);
  const arRules = rules.filter(([sel]) => /:lang\(\s*ar\s*\)/.test(sel));
  check("D5b a :lang(ar) rule sets letter-spacing:0", arRules.some(([, b]) => /letter-spacing\s*:\s*0(?:px|em)?\s*(?:;|$|!)/.test(b)), `${arRules.length} :lang(ar) rules`);
  const small = arRules.flatMap(([, b]) => [...b.matchAll(/font-size\s*:\s*([\d.]+)px/g)].map((m) => +m[1]));
  check("D5c a :lang(ar) rule raises small print to 12px", small.includes(12), JSON.stringify(small));
  check("D5d :lang(ar) sets --ui to a stack with 'Noto Sans Arabic' and --display to var(--ui); --mono is not touched", arRules.some(([, b]) => /--ui\s*:[^;}]*Noto Sans Arabic/.test(b) && /--display\s*:\s*var\(--ui\)/.test(b)) && !arRules.some(([, b]) => /--mono\s*:/.test(b)), "font vars");
  const code = rules.find(([sel]) => /\bpre\b/.test(sel) && /\bcode\b/.test(sel) && /\bkbd\b/.test(sel) && /\.cmd\b/.test(sel) && /\.theline\b/.test(sel) && /\.addr\b/.test(sel));
  check("D5e one rule gives pre, code, kbd, .cmd, .theline, .addr direction:ltr, unicode-bidi:isolate, text-align:start", !!code && /direction\s*:\s*ltr/.test(code[1]) && /unicode-bidi\s*:\s*isolate/.test(code[1]) && /text-align\s*:\s*start/.test(code[1]), code ? code[1] : "no such rule");
  const rtl = rules.filter(([sel]) => /\[dir=["']?rtl["']?\]/.test(sel));
  check("D5f [dir=rtl] rules exist for the drawers' translate and number at most 6 (logical properties, not an override sheet)", rtl.length >= 1 && rtl.length <= 6 && rtl.some(([sel]) => /drawer/.test(sel)), `${rtl.length}: ${JSON.stringify(rtl.map((r) => r[0]).slice(0, 6))}`);
  const door = read("assets/door/door.css");
  check("D5g door.css is untouched by direction: no logical property, dir selector or :lang(ar)", !/inset-inline|margin-inline|padding-inline|border-inline|\[dir|:lang\(|text-align\s*:\s*(?:start|end)/.test(door), "door.css");
});

await attempt("D6 tr isolates", async () => {
  const arCat = json("assets/i18n/ar.json");
  const key = Object.keys(en).find((k) => /\{\w+\}/.test(en[k]) && /\{\w+\}/.test(arCat[k] || ""));
  const name = (en[key].match(/\{(\w+)\}/) || [])[1];
  const run = async (lang, dir, tag) => {
    globalThis.document = { documentElement: { lang, dir }, dir, baseURI: `https://example.test/${lang}/`, getElementById: (id) => (id === "i18n" && lang === "ar" ? { textContent: JSON.stringify(arCat) } : null) };
    try { const m = await import(`${pathToFileURL(at("assets/js/lang.js")).href}?${tag}`); return m.tr(key, { [name]: "Orbit v1" }); } finally { delete globalThis.document; }
  };
  const a = await run("ar", "rtl", "rtl173ar"), e = await run("en", "ltr", "rtl173en");
  check(`D6a on ar/, tr("${key}", {${name}}) holds U+2068 + value + U+2069`, a.includes("\u2068Orbit v1\u2069"), JSON.stringify(a));
  check("D6b on the root the same call has no isolates", !/[\u2066-\u2069]/.test(e) && e.includes("Orbit v1"), JSON.stringify(e));
});

/* #174: ?lang= and a stored choice match a built language in any letter case, landing on its canonical code */
await attempt("K1 case-insensitive ?lang= and stored choice", async () => {
  const { pick, BUILT } = await import(pathToFileURL(at("assets/js/lang.js")).href);
  const auto = /<!-- auto-lang:[\s\S]*?-->\n[ \t]*<script>([\s\S]*?)<\/script>/.exec(indexHtml);
  if (!auto) throw new Error("index.html has no auto-lang script");
  /* the inline script: where it sends an English-browser visitor with this address and this stored choice */
  const inline = ({ search = "", stored = null, browser = ["en-GB"] }) => {
    let went = null;
    vm.runInNewContext(auto[1], { localStorage: { getItem: () => stored }, navigator: { languages: browser, language: browser[0] }, document: { referrer: "" }, location: { href: `https://example.test/${search}`, search, hash: "", replace: (u) => { went = u; } }, String });
    return went;
  };
  const dest = (u) => (u === null ? null : u.replace(/\/.*$/, ""));
  const cases = [["zh-hans", "zh-Hans"], ["ZH-HANS", "zh-Hans"], ["zh-HANS", "zh-Hans"], ["JA", "ja"], ["Ja", "ja"], ["DE", "de"]];
  const fmt = (f) => JSON.stringify(cases.map(([i]) => f(i)));
  check("K1a inline: ?lang=<any case> goes to the canonical built folder (zh-hans, ZH-HANS, JA, DE)", cases.every(([i, o]) => dest(inline({ search: `?lang=${i}` })) === o), fmt((i) => dest(inline({ search: `?lang=${i}` }))));
  check("K1b inline: a stored choice in any case does the same", cases.every(([i, o]) => dest(inline({ stored: i })) === o), fmt((i) => dest(inline({ stored: i }))));
  check("K1c lang.js pick(): a stored choice in any case gives the canonical code", cases.every(([i, o]) => pick({ stored: i, languages: ["en-GB"] }) === o), fmt((i) => pick({ stored: i, languages: ["en-GB"] })));
  check("K1d the shipped BUILT has these canonical codes", cases.every(([, o]) => BUILT.includes(o)), JSON.stringify(BUILT));
  const bad = ["ru", "RU", "xx", "zh-Hant", "ZH-HANT", "zh-tw", "zh"];
  check("K1e inline: an unbuilt or unknown ?lang= is ignored, the browser (English) decides: stays at the root", bad.every((c) => inline({ search: `?lang=${c}` }) === null), JSON.stringify(bad.map((c) => inline({ search: `?lang=${c}` }))));
  check("K1f inline: an unbuilt or unknown ?lang= falls back to the browser's language (de-DE goes to de/)", bad.every((c) => dest(inline({ search: `?lang=${c}`, browser: ["de-DE"] })) === "de"), JSON.stringify(bad.map((c) => inline({ search: `?lang=${c}`, browser: ["de-DE"] }))));
  check("K1g inline and lang.js: an unbuilt or unknown stored choice is ignored (English browser stays, German browser goes to de)", bad.every((c) => inline({ stored: c }) === null && pick({ stored: c, languages: ["en-GB"] }) === null && dest(inline({ stored: c, browser: ["de-DE"] })) === "de" && pick({ stored: c, languages: ["de-DE"] }) === "de"), JSON.stringify(bad.map((c) => [inline({ stored: c }), pick({ stored: c, languages: ["en-GB"] })])));
  check("K1h ?lang=EN and stored EN keep the visitor at the root (as en does)", inline({ search: "?lang=EN", browser: ["de-DE"] }) === null && inline({ stored: "EN", browser: ["de-DE"] }) === null && pick({ stored: "EN", languages: ["de-DE"] }) === null, JSON.stringify([inline({ search: "?lang=EN", browser: ["de-DE"] }), inline({ stored: "EN", browser: ["de-DE"] }), pick({ stored: "EN", languages: ["de-DE"] })]));
  check("K1i inline: the address keeps its query and hash and carries the canonical code (?lang=zh-hans goes to zh-Hans/?lang=zh-hans: query untouched)", inline({ search: "?lang=zh-hans" }) === "zh-Hans/?lang=zh-hans", String(inline({ search: "?lang=zh-hans" })));
  /* both copies agree over a table of stored choices */
  const table = ["zh-hans", "ZH-HANS", "JA", "ja", "ru", "xx", "zh-Hant", "zh-HK", "en", "EN", ""];
  const agree = table.every((c) => { const a = dest(inline({ stored: c })), b = pick({ stored: c, languages: ["en-GB"] }); return a === b; });
  check("K1j inline and lang.js give the same answer for each stored choice in a table", agree, JSON.stringify(table.map((c) => [c, dest(inline({ stored: c })), pick({ stored: c, languages: ["en-GB"] })])));
  /* browser languages: zh-HK and zh-Hant must not give zh-Hans in either copy */
  const hk = ["zh-HK", "zh-Hant", "zh-Hant-HK", "zh-TW", "ZH-hk", "zh-MO"];
  check("K1k inline and lang.js: zh-HK, zh-Hant, zh-Hant-HK, zh-TW, ZH-hk and zh-MO do not give zh-Hans", hk.every((l) => inline({ browser: [l] }) === null && pick({ stored: null, languages: [l] }) === null), JSON.stringify(hk.map((l) => [inline({ browser: [l] }), pick({ languages: [l] })])));
  check("K1l inline and lang.js: zh-CN, zh-SG and ZH-hans-cn still give zh-Hans", ["zh-CN", "zh-SG", "ZH-hans-cn"].every((l) => inline({ browser: [l] }) === "zh-Hans/" && pick({ languages: [l] }) === "zh-Hans"), JSON.stringify(["zh-CN", "zh-SG", "ZH-hans-cn"].map((l) => [inline({ browser: [l] }), pick({ languages: [l] })])));
});

/* ---- #176: the inbox drawer's and the account drawer's words come from the catalogue ---- */
/* the English the drawers hard-coded; the keys are found by their words, so the build is free to name them */
const CHROME176 = ["Filed", "For your review", "Still reading", "Failed to process", "renews", "cost", "provider", "burns up", "sure", "unsure", "Add to orbit", "Dismiss", "THEME"];
const norm176 = (x) => String(x).trim().toLowerCase();
const keysFor176 = (words) => Object.keys(en || {}).filter((k) => norm176(en[k]) === norm176(words));

await attempt("M1 home.js chrome", async () => {
  const src = read("assets/js/home.js").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const found = [];
  /* a literal that is only the words: "Filed", `Filed`, >Filed< (a class name such as "unsure" is not words) */
  for (const w of ["Filed", "For your review", "Still reading", "Failed to process", "burns up", "Add to orbit", "Dismiss", "nothing here", "Decide", "tap again to add", "tap again to dismiss"]) {
    if (new RegExp(`(["'\`>])\\s*${w}\\s*(["'\`<])`).test(src)) found.push(w);
  }
  if (/\?\s*["'`]sure["'`]\s*:\s*["'`]unsure["'`]/.test(src)) found.push("sure/unsure");
  check("M1 home.js has no hard-coded English chrome of the inbox", !found.length, found.length ? `still hard-coded in home.js: ${JSON.stringify(found)}` : "none");
});

await attempt("M2 en.json keys", async () => {
  const none = CHROME176.filter((w) => !keysFor176(w).length);
  check("M2 en.json has a key for each inbox and THEME word", !none.length, none.length ? `no key in en.json has the words ${JSON.stringify(none)}` : `${CHROME176.length} found`);
});

await attempt("M3 THEME span", async () => {
  const m = /<div\b[^>]*class="swatches"[^>]*>\s*(<span\b[^>]*>)([\s\S]*?)<\/span>/.exec(indexHtml);
  if (!m) throw new Error("index.html has no .swatches > span");
  const key = attr(m[1], "data-i18n");
  const ok = !!key && keysFor176("THEME").includes(key);
  check("M3a index.html's THEME span has data-i18n with a key whose English is Theme", ok, `span ${m[1]}${m[2]}</span>`);
  const dePage = read("de/index.html");
  const d = /<div\b[^>]*class="swatches"[^>]*>\s*<span\b[^>]*>([\s\S]*?)<\/span>/.exec(dePage);
  const want = key && en ? (de && key in de ? de[key] : en[key]) : null;
  check("M3b de/index.html's THEME span reads the catalogue's words for that key", !!d && want !== null && d[1].trim() === want, `de page says ${JSON.stringify(d && d[1].trim())}, catalogue ${JSON.stringify(want)}`);
});

await attempt("M4 i18n-check", async () => {
  const r = spawnSync(process.execPath, [at("tools/ci/i18n-check.mjs")], { cwd: ROOT, encoding: "utf8" });
  check("M4 node tools/ci/i18n-check.mjs exits 0", r.status === 0, `exit ${r.status} ${(r.stdout || r.stderr || "").trim().slice(0, 160)}`);
});

/* ---- #176 remainder: the inbox button's label, the suggestion row's line and the two relative times ---- */
const INBOX_ARIA176 = "Inbox \u2014 {n} waiting";
const FOUND176 = "Found in 1 forwarded document \u00b7 renews {date} \u00b7 {cost}";
/* comments out, so a note about the old words does not count; string and template literals are left in, as M1 misses the latter */
const code176 = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

await attempt("M5 home.js English", async () => {
  const src = code176(read("assets/js/home.js"));
  const found = [];
  if (/forwarded document/i.test(src)) found.push("the suggestion row's 'forwarded document' line");
  if (/Inbox\s*\u2014/.test(src)) found.push("the 'Inbox \u2014' aria-label");
  /* a literal that says "waiting" among other words (the bare class name "waiting" is not words) */
  for (const m of src.matchAll(/(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/g)) if (/\bwaiting\b/i.test(m[2]) && m[2].trim() !== "waiting") found.push(`a literal with 'waiting': ${m[0].slice(0, 60)}`);
  for (const line of src.split("\n")) {
    if (!/burnsInDays/.test(line)) continue;
    if (/\bin\s*\$\{[^}]*burnsInDays/.test(line) || /\$\{[^}]*burnsInDays[^}]*\}\s*d\b/.test(line) || /["'`]\s*in\s*["'`]\s*\+[^;\n]*burnsInDays/.test(line) || /burnsInDays\s*\+\s*["'`]\s*d\b/.test(line)) found.push(`'in \u2026d' written around burnsInDays: ${line.trim().slice(0, 70)}`);
  }
  check("M5 home.js has no hard-coded English for the inbox label, the suggestion line or burns-up's 'in Nd'", !found.length, found.length ? `still in home.js: ${JSON.stringify(found)}` : "none");
});

await attempt("M6 data.js", async () => {
  const src = code176(read("assets/js/data.js"));
  check("M6 data.js no longer holds the English words 'in 51 days'", !/in 51 days/.test(src), /in 51 days/.test(src) ? "assets/js/data.js still has \"in 51 days\"" : "none");
});

await attempt("M7 catalogue strings", async () => {
  const enJs = read("assets/i18n/en.js");
  for (const [tag, text] of [["inbox label", INBOX_ARIA176], ["suggestion line", FOUND176]]) {
    /* a count's wording is a plural entry (#179): its other form is the value, and every form equal to the text is in en.js */
    const hit = Object.values(en).filter((v) => (v && typeof v === "object" ? v.other : v) === text), n = hit.length;
    check(`M7 en.json has exactly one value equal to the ${tag} ${JSON.stringify(text)}`, n === 1, `${n} found`);
    const g = enJs.split(`: ${JSON.stringify(text)}`).length - 1, want = hit[0] && typeof hit[0] === "object" ? Object.values(hit[0]).filter((x) => x === text).length : 1;
    check(`M7 en.js (generated) carries the same ${tag}`, g === want, `${g} found, ${want} wanted`);
  }
});

await attempt("M8 i18n-check", async () => {
  const r = spawnSync(process.execPath, [at("tools/ci/i18n-check.mjs")], { cwd: ROOT, encoding: "utf8" });
  check("M8 node tools/ci/i18n-check.mjs still exits 0", r.status === 0, `exit ${r.status} ${(r.stdout || r.stderr || "").trim().slice(0, 160)}`);
});

/* M9: only after the owner's translation run (tools/ci/translate.mjs) has filled the new keys */
await attempt("M9 translated", async () => {
  for (const lang of builtKeys) {
    const cat = json(`assets/i18n/${lang}.json`), state = json(`tools/i18n/state/${lang}.json`);
    const keys = [...new Set(CHROME176.flatMap(keysFor176))];
    const left = keys.filter((k) => !(k in cat) || cat[k] === en[k] || state.kept.includes(k));
    check(`M9 ${lang}: every inbox and THEME key is translated, none left in English`, keys.length >= CHROME176.length && !left.length, keys.length < CHROME176.length ? `only ${keys.length} of ${CHROME176.length} words have a key in en.json yet` : left.length ? `still English or pending: ${JSON.stringify(left)}` : `${keys.length} keys`);
  }
});


/* ---- #177: the demo's page words follow the page's language ---- */
/* the literals of a source file, comments out: { text, raw }, where text is a string's value or a template's fixed parts (an
   expression is a NUL), raw the source as written (a template's expressions in it). Written as a scanner, not a regex, so a
   multi-line template and a quote inside a comment or an expression are read right. */
const lits177 = (src) => {
  const out = [], n = src.length;
  const str = (i) => {
    const q = src[i]; let j = i + 1, t = "";
    while (j < n && src[j] !== q && src[j] !== "\n") { if (src[j] === "\\") { t += src[j + 1]; j += 2; } else { t += src[j]; j++; } }
    out.push({ text: t, raw: src.slice(i, j + 1) }); return j + 1;
  };
  const tpl = (i) => {
    let j = i + 1, t = "";
    while (j < n && src[j] !== "`") {
      if (src[j] === "\\") { t += src[j + 1]; j += 2; continue; }
      if (src[j] === "$" && src[j + 1] === "{") { t += "\u0000"; j = code(j + 2, true) + 1; continue; }
      t += src[j]; j++;
    }
    out.push({ text: t, raw: src.slice(i, j + 1) }); return j + 1;
  };
  const code = (i, stop) => {
    let depth = 0;
    while (i < n) {
      const c = src[i], d = src[i + 1];
      if (c === "/" && d === "/") { while (i < n && src[i] !== "\n") i++; continue; }
      if (c === "/" && d === "*") { const e = src.indexOf("*/", i + 2); i = e < 0 ? n : e + 2; continue; }
      if (c === "\"" || c === "'") { i = str(i); continue; }
      if (c === "`") { i = tpl(i); continue; }
      if (c === "{") depth++;
      if (c === "}") { if (stop && depth === 0) return i; depth--; }
      i++;
    }
    return i;
  };
  code(0, false);
  return out;
};
/* what each file must no longer write. A phrase is found anywhere in a literal (case as written today); a word is found
   only as a whole literal, so that a key, a class or an id that happens to be that word is not flagged */
const WORDS177 = {
  "assets/js/home.js": {
    phrases: ["this household", "Fly to", "suggested", "renews in", "approaching", "beyond the horizon", "nothing scheduled past", "nothing in orbit yet",
      "orbital period", "last completed", "a week, from the last reminder", "Item actions", "completed today", "snooze a week", "snoozed a week",
      "a repeat is never finished", "does not come round", "attached on acceptance", "nothing in this orbit matches", "add an item", "d before"],
    words: ["due", "snoozed", "section", "type", "cost", "provider", "reminders", "documents", "complete", "today", "one-off"],
    tails: ["documents"],
  },
  "assets/js/law.js": {
    phrases: ["January", "February", "March", "April", "June", "July", "August", "September", "October", "November", "December", "TODAY", "one-off", "every year", "every month", "every ", "en-GB"],
    words: ["May", "JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC", "SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"],
    tails: [],
  },
  "assets/js/data.js": {
    phrases: ["added 12 Jun", "filed against the item", "scanned clean", "A message arrived", "A message from", "minutes ago", "Orbit is reading its document", "too large", "no readable document", "Its attachment was larger", "It carried no document", "12 Jun", "09 Aug", "06 Aug"],
    words: ["Home", "Vehicles", "Devices", "Services"],
    tails: [],
  },
};
await attempt("N1 English page words in code", async () => {
  for (const [file, spec] of Object.entries(WORDS177)) {
    const lits = lits177(read(file));
    const found = [];
    for (const l of lits) {
      for (const p of spec.phrases) if (l.text.includes(p)) found.push(p);
      const t = l.text.trim();
      if (spec.words.includes(t)) found.push(t);
      for (const w of spec.tails) if (new RegExp(`(^|[>\\s\u0000])${w}($|[<\\s,.])`).test(l.text) && !found.includes(w)) found.push(w);
    }
    const uniq = [...new Set(found)];
    check(`N1 ${file} writes none of the demo's English page words in a string or template`, !uniq.length, uniq.length ? `still written in ${file}: ${JSON.stringify(uniq)}` : `none (${lits.length} literals read)`);
  }
});

await attempt("N2 catalogue holds the phrases", async () => {
  const PHRASES = ["this household", "Fly to", "approaching", "beyond the horizon", "nothing in orbit yet", "orbital period", "last completed", "snooze a week",
    "snoozed a week", "completed today", "a week, from the last reminder", "Item actions", "attached on acceptance", "nothing in this orbit matches", "add an item",
    "every year", "one-off", "scanned clean", "filed against the item", "A message arrived", "A message from", "renews", "documents", "d before", "nothing scheduled past", "a repeat is never finished"];
  const enJs = read("assets/i18n/en.js");
  const vals = Object.values(en || {}).flatMap((v) => (v && typeof v === "object" ? Object.values(v) : [v]));
  const noJson = PHRASES.filter((p) => !vals.some((v) => String(v).includes(p)));
  check("N2a en.json has a value containing each of the demo's English phrases", !noJson.length, noJson.length ? `no value in en.json contains ${JSON.stringify(noJson)}` : `${PHRASES.length} found`);
  const noJs = PHRASES.filter((p) => !enJs.includes(p));
  check("N2b the generated en.js carries them too", !noJs.length, noJs.length ? `en.js has no ${JSON.stringify(noJs)}` : `${PHRASES.length} found`);
  const names = ["Home", "Vehicles", "Devices", "Services"].filter((w) => !vals.includes(w));
  check("N2c en.json has the four section names as values of their own", !names.length, names.length ? `no value equal to ${JSON.stringify(names)}` : "found");
  const gone = ["TODAY", "approaching"].filter((w) => !vals.some((v) => String(v).includes(w)));
  check("N2d the TODAY line and the count have a value each with a named placeholder", !gone.length && vals.some((v) => /TODAY/.test(v) && /\{\w+\}/.test(v)) && vals.some((v) => /\{\w+\} approaching/.test(v)), gone.length ? `missing ${JSON.stringify(gone)}` : "TODAY and {n} approaching");
});

await attempt("N3 Intl", async () => {
  const code = ["assets/js/home.js", "assets/js/law.js", "assets/js/data.js", "assets/js/lang.js"].map((f) => read(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1")).join("\n");
  check("N3a dates are written by Intl.DateTimeFormat (or toLocaleDateString) in the site's modules", /Intl\.DateTimeFormat|toLocaleDateString/.test(code), "the four modules");
  /* a count of months or years is a catalogue plural phrase since #182 (Intl's unit words take one grammatical case only) */
  check("N3b money's digits are written by Intl.NumberFormat (or toLocaleString)", /Intl\.NumberFormat|toLocaleString/.test(code), "the four modules");
  check("N3c relative times are Intl.RelativeTimeFormat's", /Intl\.RelativeTimeFormat/.test(code), "lang.js");
  const fixed = ["assets/js/home.js", "assets/js/law.js", "assets/js/data.js"].filter((f) => lits177(read(f)).some((l) => /^en(-GB|-US)?$/.test(l.text)));
  check("N3d no module fixes the locale to English in a literal", !fixed.length, fixed.length ? `an "en…" locale literal in ${JSON.stringify(fixed)}` : "none");
});

await attempt("N4 words are text, not markup", async () => {
  const bad = [];
  for (const f of ["assets/js/home.js", "assets/js/law.js", "assets/js/data.js"]) {
    for (const l of lits177(read(f))) if (/<[a-z]/i.test(l.raw) && /\$\{[^}]*\b(?:tr|t)\(/.test(l.raw)) bad.push(`${f}: ${l.raw.replace(/\s+/g, " ").slice(0, 70)}`);
  }
  check("N4 no HTML template has a catalogue word (tr() or t()) put into it", !bad.length, bad.length ? `${bad.length} template(s): ${JSON.stringify(bad.slice(0, 4))}` : "none");
});

await attempt("N5 i18n-check", async () => {
  const r = spawnSync(process.execPath, [at("tools/ci/i18n-check.mjs")], { cwd: ROOT, encoding: "utf8" });
  check("N5 node tools/ci/i18n-check.mjs still exits 0", r.status === 0, `exit ${r.status} ${(r.stdout || r.stderr || "").trim().slice(0, 160)}`);
});

/* ---- #179 plural forms beyond singular and plural (decision note, section 3, P1-P6, P8, P9, P10) ---- */
const FIVE = ["docs-answers", "callout-documents", "reminder-before", "month-count", "inbox-label"];
const OLD = ["docs-answer", "callout-document"];
const AR = {
  "callout-documents": { zero: "لا مستندات", one: "مستند واحد", two: "مستندان", few: "{n} مستندات", many: "{n} مستندًا", other: "{n} مستند" },
  "reminder-before": { zero: "قبل {n} يوم", one: "قبل يوم واحد", two: "قبل يومين", few: "قبل {n} أيام", many: "قبل {n} يومًا", other: "قبل {n} يوم" },
};
const langUrl = pathToFileURL(at("assets/js/lang.js")).href;
const tnOf = async (tag) => { const m = await import(`${langUrl}${tag ? `?${tag}` : ""}`); if (typeof m.tn !== "function") throw new Error("assets/js/lang.js does not export tn"); return m; };

await attempt("PL1 arabic forms", async () => {
  const { tn } = await tnOf();
  const table = [[0, "لا مستندات", "قبل 0 يوم"], [1, "مستند واحد", "قبل يوم واحد"], [2, "مستندان", "قبل يومين"], [3, "3 مستندات", "قبل 3 أيام"], [11, "11 مستندًا", "قبل 11 يومًا"], [100, "100 مستند", "قبل 100 يوم"]];
  for (const [n, docs, before] of table) {
    const got = [tn(AR, "ar", "callout-documents", n), tn(AR, "ar", "reminder-before", n)];
    check(`PL1 ar n=${n}: callout-documents and reminder-before pick the form for that number`, got[0] === docs && got[1] === before, JSON.stringify(got));
  }
  const few = [7, 10, 103].every((n) => tn(AR, "ar", "callout-documents", n) === `${n} مستندات`), many = tn(AR, "ar", "callout-documents", 99) === "99 مستندًا", other = [101, 102].every((n) => tn(AR, "ar", "callout-documents", n) === `${n} مستند`);
  check("PL1b 7, 10 and 103 give few, 99 gives many, 101 and 102 give other", few && many && other, `${few} ${many} ${other}`);
});

await attempt("PL2 english unchanged", async () => {
  const { tn } = await tnOf();
  const want = [["docs-answers", [[0, "0 answers"], [1, "1 answer"], [2, "2 answers"], [17, "17 answers"]]], ["callout-documents", [[1, "1 document"], [2, "2 documents"]]],
    ["reminder-before", [[1, "1d before"], [14, "14d before"], [21, "21d before"]]], ["month-count", [[0, "0 approaching"], [1, "1 approaching"], [3, "3 approaching"]]], ["inbox-label", [[1, "Inbox — 1 waiting"], [2, "Inbox — 2 waiting"]]]];
  const bad = [];
  for (const [key, rows] of want) for (const [n, text] of rows) { const got = tn({}, "en-GB", key, n); if (got !== text) bad.push(`${key}@${n}: ${JSON.stringify(got)}`); }
  check("PL2a with an empty catalogue and en-GB every converted key reads as it did before", !bad.length, JSON.stringify(bad.slice(0, 4)));
  const en2 = json("assets/i18n/en.json");
  const shaped = FIVE.filter((k) => !(en2[k] && typeof en2[k] === "object" && !Array.isArray(en2[k]) && Object.keys(en2[k]).sort().join() === "one,other" && /\{n\}/.test(en2[k].other) && en2[k].one))
    .concat(OLD.filter((k) => k in en2));
  check("PL2b en.json holds the five keys as {one, other} entries (other carries {n}) and no longer docs-answer or callout-document", !shaped.length, JSON.stringify(shaped));
});

await attempt("PL3 fallbacks", async () => {
  const { tn, t, tr } = await tnOf();
  const en3 = json("assets/i18n/en.json");
  check("PL3a a catalogue lacking the key gives English forms by English rules", tn({}, "ar", "callout-documents", 2) === "2 documents", String(tn({}, "ar", "callout-documents", 2)));
  check("PL3b an entry equal to English's, on fr, reads by English rules: 0 is plural", tn({ "docs-answers": en3["docs-answers"] }, "fr", "docs-answers", 0) === "0 answers", String(tn({ "docs-answers": en3["docs-answers"] }, "fr", "docs-answers", 0)));
  const FR = { "docs-answers": { one: "{n} réponse", other: "{n} réponses" } };
  const got = [1000000, 0, 1, 2].map((n) => tn(FR, "fr", "docs-answers", n));
  check("PL3c a missing category falls to other; fr reads 0 with its one form", got.join("|") === "1000000 réponses|0 réponse|1 réponse|2 réponses", got.join("|"));
  let odd; try { odd = tn(FR, "xx-not-a-language-tag!!", "docs-answers", 1); } catch (e) { odd = `threw ${e.message}`; }
  check("PL3d a language tag the runtime does not know gives the other form and does not throw", odd === "1 réponses", String(odd));
  const asString = [t(en3, "callout-documents"), tr("callout-documents")];
  check("PL3e t() and tr() on a plural key return one of its forms, never [object Object]", asString.every((s) => typeof s === "string" && !/object/i.test(s) && /document/.test(s)),JSON.stringify(asString));
  check("PL3f other holes are filled", tn({ x: { other: "{n} of {total}" } }, "en", "x", 4, { total: 9 }) === "4 of 9", String(tn({ x: { other: "{n} of {total}" } }, "en", "x", 4, { total: 9 })));
  globalThis.document = { documentElement: { lang: "ar", dir: "rtl" }, dir: "rtl", baseURI: "https://example.test/ar/", getElementById: () => null };
  try {
    const rtl = await tnOf("pl179rtl");
    const s = rtl.tn({ "callout-documents": AR["callout-documents"] }, "ar", "callout-documents", 11);
    check("PL3g on a right-to-left page the number is isolated (U+2068 ... U+2069)", s === "⁨11⁩ مستندًا", JSON.stringify(s));
  } finally { delete globalThis.document; }
});

/* the catalogue rules through `i18n-check --catalogues <dir>`: the committed ar, de, fr, ja and their state, minus the keys this change converts,
   plus the entries a case sets (a key the catalogue lacks and the state has no hash for is pending, which the check allows) */
const tmpRoot = (await import("node:os")).tmpdir();
const { mkdtempSync, mkdirSync, rmSync, writeFileSync, cpSync } = await import("node:fs");
const catDir = (edits) => {
  const d = mkdtempSync(join(tmpRoot, "pl179-"));
  for (const [lang, set] of Object.entries(edits)) {
    const cat = json(`assets/i18n/${lang}.json`), st = json(`tools/i18n/state/${lang}.json`);
    for (const k of [...FIVE, ...OLD]) { delete cat[k]; delete st.catalogue[k]; }
    st.kept = (st.kept || []).filter((k) => !FIVE.includes(k) && !OLD.includes(k));
    for (const [k, v] of Object.entries(set)) { cat[k] = v; st.catalogue[k] = "0123456789abcdef"; }
    mkdirSync(join(d, "assets/i18n"), { recursive: true }); mkdirSync(join(d, "tools/i18n/state"), { recursive: true });
    writeFileSync(join(d, `assets/i18n/${lang}.json`), JSON.stringify(cat)); writeFileSync(join(d, `tools/i18n/state/${lang}.json`), JSON.stringify(st));
  }
  return d;
};
const checkCats = (edits) => { const d = catDir(edits); try { const r = spawnSync(process.execPath, [at("tools/ci/i18n-check.mjs"), "--catalogues", d], { cwd: ROOT, encoding: "utf8" }); return { status: r.status, text: `${r.stdout}${r.stderr}` }; } finally { rmSync(d, { recursive: true, force: true }); } };
const CD = "callout-documents", ARG = AR[CD];
const without = (o, k) => Object.fromEntries(Object.entries(o).filter(([x]) => x !== k));

await attempt("PL5 catalogue rules", async () => {
  const control = checkCats({ ar: AR });
  check("PL5a the control: the fixture ar entries ({n} absent in zero, one, two) are accepted", control.status === 0, `exit ${control.status}: ${control.text.trim().slice(0, 160)}`);
  const refuse = (name, edits, want) => {
    if (control.status !== 0) return check(name, false, "the control (PL5a) does not pass, so this refusal proves nothing");
    const r = checkCats(edits);
    check(name, r.status === 1 && want.test(r.text), `exit ${r.status}, want 1 naming ${want}; got ${r.text.trim().slice(0, 200).replace(/\n/g, " | ")}`);
  };
  const accept = (name, edits) => { const r = checkCats(edits); check(name, r.status === 0, `exit ${r.status}: ${r.text.trim().slice(0, 160).replace(/\n/g, " | ")}`); };
  refuse("PL5b ar: a string where English has a plural entry is refused", { ar: { [CD]: "{n} مستندات" } }, /ar\.json[^\n]*callout-documents/);
  for (const c of ["zero", "one", "two", "few", "many", "other"]) refuse(`PL5c ar: no "${c}" form is refused, the form named`, { ar: { [CD]: without(ARG, c) } }, new RegExp(`ar\\.json[^\\n]*callout-documents[^\\n]*${c}`));
  refuse("PL5d ar: an unknown property (plenty) is refused", { ar: { [CD]: { ...ARG, plenty: "{n} x" } } }, /ar\.json[^\n]*callout-documents[^\n]*plenty/);
  for (const [what, v] of [["an empty string", ""], ["a number", 3], ["null", null]]) refuse(`PL5e ar: ${what} as the few form is refused`, { ar: { [CD]: { ...ARG, few: v } } }, /ar\.json[^\n]*callout-documents[^\n]*few/);
  for (const c of ["few", "many", "other"]) refuse(`PL5f ar: {n} missing from ${c} is refused`, { ar: { [CD]: { ...ARG, [c]: "مستندات" } } }, new RegExp(`ar\\.json[^\\n]*callout-documents[^\\n]*${c}`));
  refuse("PL5g ar: a hole English lacks ({count}) in few is refused", { ar: { [CD]: { ...ARG, few: "{n} {count} مستندات" } } }, /ar\.json[^\n]*callout-documents[^\n]*few/);
  refuse("PL5h de: a two form is refused (not a category German uses)", { de: { [CD]: { one: "{n} Dokument", two: "{n} Dokumente", other: "{n} Dokumente" } } }, /de\.json[^\n]*callout-documents[^\n]*two/);
  refuse("PL5i de: an array is refused", { de: { [CD]: ["{n} Dokument", "{n} Dokumente"] } }, /de\.json[^\n]*callout-documents/);
  refuse("PL5j de: an object where English has a string is refused", { de: { "docs-answers-in": { one: "{answers} in {group}", other: "{answers} in {group}" } } }, /de\.json[^\n]*docs-answers-in/);
  refuse("PL5k fr: one without {n} is refused (its one covers 0 and 1, so it is not a single number)", { fr: { [CD]: { one: "un document", other: "{n} documents" } } }, /fr\.json[^\n]*callout-documents[^\n]*one/);
  refuse("PL5l ja: other without {n} is refused", { ja: { [CD]: { other: "ドキュメント" } } }, /ja\.json[^\n]*callout-documents[^\n]*other/);
  refuse("PL5m ja: a one form is refused (Japanese has only other)", { ja: { [CD]: { one: "{n} 件", other: "{n} 件" } } }, /ja\.json[^\n]*callout-documents[^\n]*one/);
  if (control.status === 0) {
    accept("PL5n fr: one and other, with or without many, are accepted", { fr: { [CD]: { one: "{n} document", other: "{n} documents" }, "reminder-before": { one: "{n}j avant", other: "{n}j avant", many: "{n}j avant" } } });
    accept("PL5o ja: other alone is accepted, with a space between {n} and the Japanese text", { ja: { [CD]: { other: "{n} 件の書類" } } });
    accept("PL5p de: one may leave {n} out (a single-number category in German)", { de: { [CD]: { one: "ein Dokument", other: "{n} Dokumente" } } });
  } else for (const n of ["PL5n", "PL5o", "PL5p"]) check(`${n} accepted shapes`, false, "the control (PL5a) does not pass");
});

await attempt("PL6 english and scripts", async () => {
  const { readdirSync: ls, statSync, readFileSync: rf } = await import("node:fs");
  const base = mkdtempSync(join(tmpRoot, "pl179-tree-"));
  /* what i18n-check reads, copied as translate-lint-test T25 does */
  const walk = (rel) => ls(at(rel)).flatMap((f) => { const p = `${rel}/${f}`; return statSync(at(p)).isDirectory() ? (f === "node_modules" || f === "docs" ? [] : walk(p)) : [p]; });
  const files = [...walk("tools").filter((f) => /^tools\/[^/]+\.mjs$|^tools\/i18n\/|^tools\/ci\/i18n-check\.mjs$/.test(f)), ...walk("assets/js"), ...walk("assets/door"), ...walk("assets/i18n").filter((f) => /\.(js|json)$/.test(f)), "index.html", "404.html", "install.html",
    ...Object.keys(LANGS).filter((k) => LANGS[k].built).map((k) => `${k}/index.html`)];
  const put = (d, p, v) => { mkdirSync(dirname(join(d, p)), { recursive: true }); writeFileSync(join(d, p), v); };
  for (const f of new Set(files)) if (existsSync(at(f))) put(base, f, rf(at(f)));
  put(base, "tools/i18n/languages.json", rf(at("tools/i18n/languages.json")));
  for (const k of Object.keys(LANGS)) if (existsSync(at(`tools/i18n/state/${k}.json`))) put(base, `tools/i18n/state/${k}.json`, rf(at(`tools/i18n/state/${k}.json`)));
  const run = (mutate) => {
    const d = mkdtempSync(join(tmpRoot, "pl179-run-"));
    try { cpSync(base, d, { recursive: true }); mutate(d); const r = spawnSync(process.execPath, ["tools/ci/i18n-check.mjs"], { cwd: d, encoding: "utf8" }); return { status: r.status, text: `${r.stdout}${r.stderr}` }; } finally { rmSync(d, { recursive: true, force: true }); }
  };
  const editEn = (fn) => (d) => { const p = join(d, "assets/i18n/en.json"), j = JSON.parse(rf(p, "utf8")); fn(j); writeFileSync(p, JSON.stringify(j)); };
  try {
    const control = run(() => {});
    check("PL6a the committed tree passes the whole check", control.status === 0, `exit ${control.status}: ${control.text.trim().slice(0, 160).replace(/\n/g, " | ")}`);
    const refuse = (name, mutate, want) => {
      if (control.status !== 0) return check(name, false, "the control (PL6a) does not pass, so this refusal proves nothing");
      const r = run(mutate);
      check(name, r.status === 1 && want.test(r.text), `exit ${r.status}, want 1 naming ${want}; got ${r.text.trim().slice(0, 200).replace(/\n/g, " | ")}`);
    };
    refuse("PL6b an en.json string holding {n} is refused, en.json and the key named", editEn((j) => { j["docs-answers-in"] = "{answers} in {group} {n}"; }), /\ben\.json[^\n]*docs-answers-in/);
    refuse("PL6c a plural entry in en.json whose other lacks {n} is refused", editEn((j) => { j[CD] = { one: "{n} document", other: "documents" }; }), /\ben\.json[^\n]*callout-documents/);
    refuse("PL6d a plural entry in en.json without a one form is refused", editEn((j) => { j[CD] = { other: "{n} documents" }; }), /\ben\.json[^\n]*callout-documents[^\n]*one/);
    refuse("PL6e a script calling tr() on a plural key is refused", (d) => put(d, "assets/js/zz-plural-a.js", 'import { tr } from "./lang.js";\nexport const x = tr("callout-documents");\n'), /callout-documents/);
    refuse("PL6f a script calling plural() on a string key is refused", (d) => put(d, "assets/js/zz-plural-b.js", 'import { plural } from "./lang.js";\nexport const x = plural("docs-answers-in", 2);\n'), /docs-answers-in/);
    refuse("PL6g a script calling plural() on a key not in en.json is refused", (d) => put(d, "assets/js/zz-plural-c.js", 'import { plural } from "./lang.js";\nexport const x = plural("zz-no-such-key", 2);\n'), /zz-no-such-key/);
    refuse("PL6h index.html naming a plural key in data-i18n is refused", (d) => put(d, "index.html", rf(join(d, "index.html"), "utf8").replace("</body>", '<span data-i18n="callout-documents">{n} documents</span></body>')), /callout-documents/);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

await attempt("PL8 migration result", async () => {
  const gone = [], shape = [];
  for (const lang of builtKeys) {
    const cat = json(`assets/i18n/${lang}.json`), st = json(`tools/i18n/state/${lang}.json`);
    for (const k of OLD) if (k in cat || k in st.catalogue) gone.push(`${lang}:${k}`);
    const want = lang === "ar" ? null : ["de", "es", "fr", "pt"].includes(lang) ? ["one", "other"] : ["other"];
    for (const k of ["docs-answers", CD]) {
      const v = cat[k];
      if (lang === "ar") { if (v !== undefined && !(v && typeof v === "object" && ["zero", "one", "two", "few", "many", "other"].every((c) => typeof v[c] === "string"))) shape.push(`${lang}:${k}`); continue; }
      if (!v || typeof v !== "object" || !want.every((c) => typeof v[c] === "string" && v[c])) shape.push(`${lang}:${k}`);
    }
    for (const k of ["reminder-before", "month-count", "inbox-label"]) {
      const v = cat[k];
      if (lang === "ar") { if (v !== undefined && typeof v !== "object") shape.push(`${lang}:${k}`); continue; }
      if (!v || typeof v !== "object" || (want.includes("one") && v.one !== v.other)) shape.push(`${lang}:${k}`);
    }
  }
  check("PL8a no catalogue or state holds docs-answer or callout-document", !gone.length, JSON.stringify(gone));
  check("PL8b de/es/fr/pt hold one and other, id/ja/zh-Hans other; the three string keys hold the old text in every form; ar has all six forms or the key is still pending", !shape.length, JSON.stringify(shape.slice(0, 6)));
});

await attempt("PL9 cjk space", async () => {
  const { WORD_HOLES } = await import(pathToFileURL(at("tools/i18n/lib.mjs")).href);
  const HOLES = WORD_HOLES.join("|"), CJK = "[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}、。，；：！？「」『』（）・ー]";
  const after = new RegExp(`\\{(?:${HOLES})\\}[ \\t\\u00a0]+${CJK}`, "u"), before = new RegExp(`${CJK}[ \\t\\u00a0]+\\{(?:${HOLES})\\}`, "u");
  const ja = json("assets/i18n/ja.json"), zh = json("assets/i18n/zh-Hans.json");
  const forms = (v) => (typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).filter((x) => typeof x === "string") : []);
  const bad = [];
  for (const [lang, cat] of [["ja", ja], ["zh-Hans", zh]]) for (const [k, v] of Object.entries(cat)) for (const s of forms(v)) if (after.test(s) || before.test(s)) bad.push(`${lang}:${k}`);
  check("PL9a no committed ja or zh-Hans value has a space between a word-filled hole and CJK text", !bad.length, `${bad.length}: ${JSON.stringify(bad.slice(0, 5))}`);
  const { t } = await import(pathToFileURL(at("assets/js/lang.js")).href);
  const line = t(ja, "callout-suggestion", { when: "51日後", cost: "¥980" });
  check("PL9b ja callout-suggestion filled with 51日後 reads 51日後に更新 with no space", typeof line === "string" && line.includes("51日後に更新"), JSON.stringify(line));
  const k = "callout-suggestion", spaced = "提案 · {when} に更新 · {cost}", tight = "提案 · {when}に更新 · {cost}";
  const control = checkCats({ ja: { [k]: tight } });
  check("PL9c the unspaced ja value is accepted", control.status === 0, `exit ${control.status}: ${control.text.trim().slice(0, 140).replace(/\n/g, " | ")}`);
  for (const lang of ["ja", "zh-Hans"]) { const r = checkCats({ [lang]: { [k]: spaced } }); check(`PL9d ${lang}: "{when} に更新" is refused, the key named`, control.status === 0 && r.status === 1 && new RegExp(`${lang}\\.json[^\\n]*${k}`).test(r.text), `exit ${r.status}: ${r.text.trim().slice(0, 140).replace(/\n/g, " | ")}`); }
  const de = checkCats({ de: { [k]: spaced } });
  check("PL9e the same spaced text in de.json is not refused for it", control.status === 0 && de.status === 0, `exit ${de.status}: ${de.text.trim().slice(0, 140).replace(/\n/g, " | ")}`);
  const note = "inbox-filed-note", okNote = checkCats({ ja: { [note]: "{file} を追加 · {date}" } }), badNote = checkCats({ ja: { [note]: "{file} · {date} に追加" } });
  check("PL9f a space beside {file} (Latin-filled) is accepted; one beside {date} is refused", control.status === 0 && okNote.status === 0 && badNote.status === 1, `ok ${okNote.status}, bad ${badNote.status}`);
  /* #186: {ask}, {everywhere}, {answers} are word-filled too; {count} is not (nothing fills it) */
  const none = "docs-none", noneIn = "docs-none-in", ansIn = "docs-answers-in";
  const zOk = checkCats({ "zh-Hans": { [none]: "没有结果。换个词，或者{ask}。" } }), zBad = checkCats({ "zh-Hans": { [none]: "没有结果。换个词，或者 {ask}。" } });
  check("PL9g zh-Hans: a space beside {ask} is refused naming {ask}; none is accepted", zOk.status === 0 && zBad.status === 1 && /has a space beside \{ask\}/.test(zBad.text), `ok ${zOk.status}, bad ${zBad.status}: ${zBad.text.trim().slice(0, 140).replace(/\n/g, " | ")}`);
  const eOk = checkCats({ "zh-Hans": { [noneIn]: "{group}中没有结果。换个词，{everywhere}或者{ask}。" } }), eBad = checkCats({ "zh-Hans": { [noneIn]: "{group}中没有结果。换个词，{everywhere} 或者{ask}。" } });
  check("PL9h zh-Hans: a space after {everywhere} is refused naming {everywhere}; none is accepted", eOk.status === 0 && eBad.status === 1 && /has a space beside \{everywhere\}/.test(eBad.text), `ok ${eOk.status}, bad ${eBad.status}: ${eBad.text.trim().slice(0, 140).replace(/\n/g, " | ")}`);
  const aOk = checkCats({ ja: { [ansIn]: "{group}の{answers}" } }), aBad = checkCats({ ja: { [ansIn]: "{group}の {answers}" } });
  check("PL9i ja: a space before {answers} is refused naming {answers}; none is accepted", aOk.status === 0 && aBad.status === 1 && /has a space beside \{answers\}/.test(aBad.text), `ok ${aOk.status}, bad ${aBad.status}: ${aBad.text.trim().slice(0, 140).replace(/\n/g, " | ")}`);
  const gOk = checkCats({ "zh-Hans": { [ansIn]: "{answers}在 {group} 中" } }), nOk = checkCats({ "zh-Hans": { "docs-answers": { other: "共 {n} 个回答" } } });
  check("PL9j zh-Hans: a space beside {group} or {n} is still accepted", gOk.status === 0 && nOk.status === 0, `group ${gOk.status}: ${gOk.text.trim().slice(0, 100).replace(/\n/g, " | ")}; n ${nOk.status}: ${nOk.text.trim().slice(0, 100).replace(/\n/g, " | ")}`);
  const lib = await import(pathToFileURL(at("tools/i18n/lib.mjs")).href);
  check("PL9k a zh-Hans text with a space beside {count} is not refused (nothing fills {count})", lib.cjkSpace("共 {count} 个") === "", JSON.stringify(lib.cjkSpace("共 {count} 个")));
  check("PL9l the word-filled set is exactly when, date, month, weekday, ask, everywhere, answers, link", [...lib.WORD_HOLES].sort().join() === "answers,ask,date,everywhere,link,month,weekday,when", [...lib.WORD_HOLES].join());
  check("PL9n (#194 ALL-F1) a Chinese or Japanese text with a space beside {link} is refused naming {link}, before or after; none is accepted", lib.cjkSpace("{link} 查看") === "{link}" && lib.cjkSpace("查看 {link}") === "{link}" && lib.cjkSpace("{link}查看") === "" && lib.cjkSpace("查看{link}") === "", JSON.stringify([lib.cjkSpace("{link} 查看"), lib.cjkSpace("查看 {link}"), lib.cjkSpace("{link}查看"), lib.cjkSpace("查看{link}")]));
  const deAsk = checkCats({ de: { [none]: "Nichts gefunden. Versuche ein anderes Wort oder {ask}." }, ja: { [none]: "見つかりません。別の言葉か{ask}。" } }), deAsk2 = checkCats({ de: { [none]: "Nichts gefunden. Versuche ein anderes Wort oder {ask} bitte." } });
  check("PL9m de: a space beside {ask} is accepted", deAsk.status === 0 && deAsk2.status === 0, `exit ${deAsk.status}/${deAsk2.status}: ${deAsk2.text.trim().slice(0, 140).replace(/\n/g, " | ")}`);
});

await attempt("PL10 arabic after the translate run", async () => {
  const ar = json("assets/i18n/ar.json");
  if (!(CD in ar) && !("reminder-before" in ar)) return check("PL10 acceptance waits for the Arabic translate run (the five keys are pending in ar.json)", true, "pending");
  const { tn } = await tnOf();
  const num = (s, n) => s.replace(String(n), "{n}");
  const rb = [3, 7, 11].map((n) => tn(ar, "ar", "reminder-before", n)), cd = [2, 3, 11].map((n) => tn(ar, "ar", CD, n));
  check("PL10a reminder-before at 7 contains أيام; at 3 and at 11 the forms differ beyond the number", rb[1].includes("أيام") && num(rb[0], 3) !== num(rb[2], 11), JSON.stringify(rb));
  check("PL10b callout-documents at 2 and at 11 each differ from the form at 3 beyond the number", num(cd[0], 2) !== num(cd[1], 3) && num(cd[2], 11) !== num(cd[1], 3), JSON.stringify(cd));
});

/* ---- #182 the repeat and period phrases as plural entries (R1-R6) ---- */
const REP182 = ["repeat-every-months", "repeat-every-years", "period-every-months", "period-every-years"];
const EN182 = {
  "repeat-every-months": ["every {n} month", "every {n} months"], "repeat-every-years": ["every {n} year", "every {n} years"],
  "period-every-months": ["orbital period {n} month", "orbital period {n} months"], "period-every-years": ["orbital period {n} year", "orbital period {n} years"],
};
/* law.js loaded from a private copy of assets/js and assets/i18n, so each case has its own lang.js (its page catalogue is read when the
   module loads): with `lang` set, a page of that language carrying `cat` as its catalogue; with none, the English page (no document) */
const lawDirs182 = [];
const lawIn182 = async (lang, cat) => {
  const d = mkdtempSync(join(tmpRoot, "r182-"));
  lawDirs182.push(d);
  cpSync(at("assets/js"), join(d, "assets/js"), { recursive: true });
  cpSync(at("assets/i18n"), join(d, "assets/i18n"), { recursive: true });
  if (lang) globalThis.document = { documentElement: { lang, dir: "ltr" }, dir: "ltr", baseURI: "https://example.test/x/", getElementById: (id) => (id === "i18n" ? { textContent: JSON.stringify(cat) } : null) };
  try { return await import(pathToFileURL(join(d, "assets/js/law.js")).href); } finally { delete globalThis.document; }
};

await attempt("R1 en.json keys", async () => {
  const e = json("assets/i18n/en.json");
  const bad = REP182.filter((k) => !(e[k] && typeof e[k] === "object" && !Array.isArray(e[k]) && Object.keys(e[k]).sort().join() === "one,other" && e[k].one === EN182[k][0] && e[k].other === EN182[k][1]));
  check("R1a en.json holds the four keys as {one, other} entries with the planned English", !bad.length, JSON.stringify(bad));
  const old = ["repeat-every", "period-every"].filter((k) => k in e);
  check("R1b en.json no longer holds repeat-every or period-every", !old.length, JSON.stringify(old));
});

await attempt("R2 english phrases", async () => {
  const { every, period } = await lawIn182();
  const want = [[0, "one-off", "orbital period one-off"], [1, "every month", "orbital period month"], [12, "every year", "orbital period year"], [6, "every 6 months", "orbital period 6 months"], [18, "every 18 months", "orbital period 18 months"], [24, "every 2 years", "orbital period 2 years"]];
  for (const [m, e, p] of want) {
    const got = [every(m), period(m)];
    check(`R2 en months=${m}: every and period`, got[0] === e && got[1] === p, JSON.stringify(got));
  }
});

await attempt("R3 arabic forms of the repeat phrase", async () => {
  /* made-up text, not Arabic: each form says which category chose it */
  const FORM = (c) => `form-${c} {n}`;
  const cat = { "repeat-every-years": Object.fromEntries(["zero", "one", "two", "few", "many", "other"].map((c) => [c, FORM(c)])) };
  const { every } = await lawIn182("ar", cat);
  for (const [m, c] of [[24, "two"], [36, "few"], [132, "many"], [1200, "other"]]) {
    const n = m / 12, got = every(m);
    check(`R3 ar ${m} months (${n} years) picks the ${c} form`, got === FORM(c).replace("{n}", String(n)), JSON.stringify(got));
  }
});

const PIN182 = {
  "de": {
    every: ["einmalig","jeden Monat","alle 6 Monate","jedes Jahr","alle 18 Monate","alle 2 Jahre","alle 3 Jahre"],
    period: ["Umlaufzeit einmalig","Umlaufzeit Monat","Umlaufzeit 6 Monate","Umlaufzeit Jahr","Umlaufzeit 18 Monate","Umlaufzeit 2 Jahre","Umlaufzeit 3 Jahre"],
  },
  "es": {
    every: ["una sola vez","cada mes","cada 6 meses","cada año","cada 18 meses","cada 2 años","cada 3 años"],
    period: ["periodo orbital: una sola vez","periodo orbital: un mes","periodo orbital: 6 meses","periodo orbital: un año","periodo orbital: 18 meses","periodo orbital: 2 años","periodo orbital: 3 años"],
  },
  "fr": {
    every: ["ponctuel","chaque mois","tous les 6\u00a0mois","chaque année","tous les 18\u00a0mois","tous les 2 ans","tous les 3 ans"],
    period: ["période orbitale : ponctuelle","période orbitale : un mois","période orbitale : 6\u00a0mois","période orbitale : un an","période orbitale : 18\u00a0mois","période orbitale : 2 ans","période orbitale : 3 ans"],
  },
  "id": {
    every: ["sekali saja","setiap bulan","setiap 6 bulan","setiap tahun","setiap 18 bulan","setiap 2 tahun","setiap 3 tahun"],
    period: ["periode orbit sekali saja","periode orbit sebulan","periode orbit 6 bulan","periode orbit setahun","periode orbit 18 bulan","periode orbit 2 tahun","periode orbit 3 tahun"],
  },
  "ja": {
    every: ["1 回のみ","毎月","6 か月ごと","毎年","18 か月ごと","2 年ごと","3 年ごと"],
    period: ["公転周期 1 回のみ","公転周期 1 か月","公転周期6 か月","公転周期 1 年","公転周期18 か月","公転周期2 年","公転周期3 年"],
  },
  "pt": {
    every: ["uma vez só","todo mês","a cada 6 meses","todo ano","a cada 18 meses","a cada 2 anos","a cada 3 anos"],
    period: ["período orbital único","período orbital mensal","período orbital 6 meses","período orbital anual","período orbital 18 meses","período orbital 2 anos","período orbital 3 anos"],
  },
  "zh-Hans": {
    every: ["一次性","每月","每6个月","每年","每18个月","每2年","每3年"],
    period: ["轨道周期：一次性","轨道周期：月","轨道周期：6个月","轨道周期：年","轨道周期：18个月","轨道周期：2年","轨道周期：3年"],
  },
};
await attempt("R4 other languages read as before", async () => {
  const counts = [0, 1, 6, 12, 18, 24, 36];
  for (const [lang, want] of Object.entries(PIN182)) {
    const { every, period } = await lawIn182(lang, json(`assets/i18n/${lang}.json`));
    const bad = [];
    counts.forEach((m, i) => { if (every(m) !== want.every[i]) bad.push(`every(${m})=${JSON.stringify(every(m))}`); if (period(m) !== want.period[i]) bad.push(`period(${m})=${JSON.stringify(period(m))}`); });
    check(`R4 ${lang}: every and period for 0, 1, 6, 12, 18, 24 and 36 months read as they did before #182`, !bad.length, JSON.stringify(bad.slice(0, 3)));
  }
});

await attempt("R5 no script looks up the old keys", async () => {
  const hits = readdirSync(at("assets/js")).filter((f) => f.endsWith(".js")).filter((f) => /["'`](?:repeat|period)-every["'`]/.test(code176(read(`assets/js/${f}`))));
  check("R5 no script in assets/js names repeat-every or period-every", !hits.length, JSON.stringify(hits));
});

await attempt("R6 arabic pending", async () => {
  const e = json("assets/i18n/en.json");
  check("R6a the precondition: en.json holds the four keys, so Arabic leaving them out is pending, not absent", REP182.every((k) => k in e), JSON.stringify(REP182.filter((k) => !(k in e))));
  const ar = json("assets/i18n/ar.json"), st = json("tools/i18n/state/ar.json");
  /* pending until the translate run, held after it: a key in one file and not the other is a half-written run */
  const half = REP182.filter((k) => (k in ar) !== (k in (st.catalogue || {})));
  check("R6b each of the four keys is still pending in Arabic (in neither ar.json nor tools/i18n/state/ar.json) or held in both", !half.length, JSON.stringify(half));
  const r = spawnSync(process.execPath, [at("tools/ci/i18n-check.mjs")], { cwd: ROOT, encoding: "utf8" });
  check("R6c i18n-check passes", r.status === 0, `exit ${r.status}: ${`${r.stdout}${r.stderr}`.trim().slice(0, 160).replace(/\n/g, " | ")}`);
});
for (const d of lawDirs182) rmSync(d, { recursive: true, force: true });

/* ---- #199 ALL-R1 (thirteenth audit): a state file that exists but is not JSON is an error, never "nothing kept" ----
 *   R7a  tools/i18n/state/de.json holding text that is not JSON: `node tools/pages.mjs` and `node tools/pages.mjs --check`
 *        each exit non-zero and name tools/i18n/state/de.json (it must not read as an empty kept list and build the page)
 *   R7b  no state file at all (the fixture has none): both still exit 0, as before
 *   R7c  a valid state file: both still exit 0
 *   R7d  a state file that exists but is empty (zero bytes) is not JSON either: both exit non-zero naming it
 */
await attempt("R7 an unreadable state file (#199 ALL-R1)", async () => {
  const fs = await import("node:fs");
  const stateAt = (f, v) => { fs.mkdirSync(join(f.dir, "tools/i18n/state"), { recursive: true }); fs.writeFileSync(join(f.dir, "tools/i18n/state/de.json"), v); };
  const f = notfoundRoot(SETS);
  try {
    for (const args of [[], ["--check"]]) {
      const r = f.run(args), shown = `node tools/pages.mjs${args.length ? " " + args.join(" ") : ""}`;
      check(`R7b ${shown}: no state file exits 0`, r.status === 0, `exit ${r.status}: ${r.text.trim().slice(0, 160).replace(/\n/g, " | ")}`);
    }
    stateAt(f, JSON.stringify({ catalogue: {}, kept: [] }) + "\n");
    for (const args of [[], ["--check"]]) {
      const r = f.run(args), shown = `node tools/pages.mjs${args.length ? " " + args.join(" ") : ""}`;
      check(`R7c ${shown}: a valid state file exits 0`, r.status === 0, `exit ${r.status}: ${r.text.trim().slice(0, 160).replace(/\n/g, " | ")}`);
    }
    stateAt(f, '{"catalogue": {}, "kept": ["notfound-line"');
    for (const args of [[], ["--check"]]) {
      const r = f.run(args), shown = `node tools/pages.mjs${args.length ? " " + args.join(" ") : ""}`;
      check(`R7a ${shown}: a state file that is not JSON exits non-zero and names tools/i18n/state/de.json`, r.status !== 0 && r.status !== null && /tools\/i18n\/state\/de\.json/.test(r.text), `exit ${r.status}: ${r.text.trim().slice(0, 160).replace(/\n/g, " | ")}`);
    }
    stateAt(f, '');
    for (const args of [[], ["--check"]]) {
      const r = f.run(args), shown = `node tools/pages.mjs${args.length ? " " + args.join(" ") : ""}`;
      check(`R7d ${shown}: a state file that is empty exits non-zero and names tools/i18n/state/de.json`, r.status !== 0 && r.status !== null && /tools\/i18n\/state\/de\.json/.test(r.text), `exit ${r.status}: ${r.text.trim().slice(0, 160).replace(/\n/g, " | ")}`);
    }
  } finally { f.cleanup(); }
});

process.exit(failed ? 1 : 0);
