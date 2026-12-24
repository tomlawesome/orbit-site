/*
 * Shared fixtures for the translation job's tests (#125 stage 2): a small English checkout in a scratch folder that
 * has the tool's own files copied in (tools/, assets/js/), a runner for the CLI, and builders for translated output
 * in the shape of spec section 1 (no test of the tool itself relies on the tool to make its fixtures).
 *
 * Not a test: tools/ci/translate-*-test.mjs import it. Only fake placeholders: keys sk-ant-FAKE..., hosts
 * example.invalid.
 */
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { cpSync, rmSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync, lstatSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FAKE_KEY, swap, translateHtml } from "./fake-claude.mjs";

export { FAKE_KEY, swap, translateHtml };
export const REPO = join(dirname(fileURLToPath(import.meta.url)), "../..");
export const hash16 = (s) => createHash("sha256").update(s, "utf8").digest("hex").slice(0, 16);
export const sectionHash = (s) => hash16(JSON.stringify([s.title, s.html, s.subs]));

/* ---- derived fields, as spec 2.3 states them ---- */
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => ENT[e.toLowerCase()] ?? (e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : m));
export const textOf = (html) => decode(String(html)
  .replace(/<a class="anchor"[^>]*>[\s\S]*?<\/a>/g, "")
  .replace(/<figure[^>]*data-mermaid[^>]*>[\s\S]*?<\/figure>/g, (f) => f.replace(/<pre[^>]*>[\s\S]*?<\/pre>/, ""))
  .replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
export const summaryOf = (html) => {
  const m = /<(p|ul|ol|table)\b[\s\S]*?<\/\1>/.exec(String(html).replace(/^\s*<h\d[\s\S]*?<\/h\d>/, ""));
  return (m ? textOf(m[0]) : "").slice(0, 170).replace(/\s\S*$/, (x, off, s) => (s.length >= 170 ? "…" : x));
};
/* the visible text length of a section's html: what rule (f) compares */
export const plainLength = (html) => textOf(html).length;

/* ---- a 1x1 png and its stored name, as the import names pictures ---- */
function png() {
  const ch = (t, d) => { const b = Buffer.alloc(8 + d.length + 4); b.writeUInt32BE(d.length, 0); b.write(t, 4, "latin1"); d.copy(b, 8);
    let c = ~0; for (const x of b.subarray(4, 8 + d.length)) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } b.writeUInt32BE(~c >>> 0, 8 + d.length); return b; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), ch("IHDR", ihdr), ch("IDAT", deflateSync(Buffer.from([0, 7, 8, 9]))), ch("IEND", Buffer.alloc(0))]);
}
const PNG = png(), PNG_NAME = `${createHash("sha256").update(PNG).digest("hex").slice(0, 16)}.png`;

/* ---- the English checkout ---- */
export const SOURCES = [
  { slug: "readme", name: "README", c: "#d8b45a", repo: "example/orbit", path: "README.md", title: "Orbit" },
  { slug: "guide", name: "Guide", c: "#6ee7d8", repo: "example/orbit", path: "docs/guide.md" },
];
export const GLOSSARY = [
  { term: "Orbit", keep: true, note: "the product" },
  { term: "the launcher", note: "the app that starts the doors", to: { de: "der Launcher", fr: "le lanceur" } },
];
export const LANGUAGES = {
  de: { name: "Deutsch", english: "German", voice: "informal (du)", built: true, script: "latin" },
  fr: { name: "Français", english: "French", voice: "formal (vous)", built: false, script: "latin" },
  ja: { name: "日本語", english: "Japanese", voice: "polite (desu/masu)", built: false, script: "cjk" },
};
const head = (slug, id, title, depth = 2) => `<h${depth} id="${id}"><a class="anchor" href="#docs/${slug}/${id}" aria-label="Link to this heading">#</a>${title}</h${depth}>\n`;
const LONG = "Doors are the rooms of the household where every reminder lives, and each door keeps its own list of the things that need doing, so that nothing is left to chance and nobody has to remember what the week still holds for them. ".repeat(2).trim();
export const ENGLISH_SECTIONS = {
  readme: [
    { id: "top", title: "Orbit", subs: [], html: head("readme", "top", "Orbit") +
      '<p>Orbit keeps your household inbox tidy, with every item in its place. Read <strong>the guide</strong> or visit <a href="https://example.invalid/site">the site</a>.</p>\n' +
      '<pre class="code" data-lang="sh"><code>orbit run --door 8080</code></pre>\n<p>Use <code>orbit stop</code> to stop it again.</p>' },
    { id: "diagram", title: "How it fits", subs: [], html: head("readme", "diagram", "How it fits") +
      "<p>The browser talks to the server, which keeps its state in a database.</p>\n" +
      '<figure class="diagram" data-mermaid><pre hidden>flowchart LR\n    a[&quot;Your browser&quot;] --&gt; b(&quot;Orbit&quot;)\n    b --&gt; c[(&quot;The database&quot;)]</pre><figcaption>a diagram, drawing…</figcaption></figure>' },
    { id: "shot", title: "The screens", subs: [{ id: "details", title: "Details" }], html: head("readme", "shot", "The screens") +
      `<p class="centred">\n  <img src="assets/docs/img/${PNG_NAME}" alt="The sky screen, filled with made-up data" loading="lazy">\n</p>\n<p>Here is the home screen.</p>\n` + head("readme", "details", "Details", 3) + "<p>Each thing you look after is a body.</p>" },
  ],
  guide: [
    { id: "start", title: "Getting started", subs: [], html: head("guide", "start", "Getting started") +
      '<p>Start here, then see <a href="#docs/readme/top">the overview</a> for the rest of the household story.</p>\n<ul>\n<li>Open the door</li>\n<li>Add an item</li>\n</ul>' },
    { id: "long", title: "Doors", subs: [], html: head("guide", "long", "Doors") + `<p>${LONG}</p>` },
  ],
};

const section = (s) => ({ id: s.id, title: s.title, html: s.html, summary: summaryOf(s.html), text: textOf(s.html), subs: s.subs });
const page = (src, sections) => ({ slug: src.slug, name: src.name, c: src.c, title: src.title || src.name, repo: src.repo, path: src.path, sections });
export const noHtml = (p) => ({ ...p, sections: p.sections.map(({ html, ...rest }) => rest) });
/* an index entry in the layout of #201: no html, no text, no pictures (the text is in search.json) */
export const noText = (p) => { const { pictures, ...head } = p; return { ...head, sections: p.sections.map(({ html, text, ...rest }) => rest) }; };
/* search.json, as #201 says: the same sources and section ids as the index, each section's id and text */
export const searchOf = (pages) => ({ sources: pages.map((p) => ({ slug: p.slug, sections: p.sections.map((x) => ({ id: x.id, text: x.text })) })) });
/* the English readme's picture table, once English is in the new layout: its one picture has a (made-up, 26 byte) WebP copy */
export const PICTURES = { [PNG_NAME]: { w: 1, h: 1, v: [1] } };
export const COPY_NAME = `${PNG_NAME.slice(0, 16)}-1.webp`;
const COPY_BYTES = (() => { const tail = Buffer.concat([Buffer.from("WEBPVP8L", "latin1"), Buffer.from([5, 0, 0, 0, 0x2f, 0, 0, 0, 7, 0])]); const n = Buffer.alloc(4); n.writeUInt32LE(tail.length); return Buffer.concat([Buffer.from("RIFF", "latin1"), n, tail]); })();

export function englishCatalogue(n = 130) {
  const en = {};
  for (let i = 1; i <= n; i++) en[`k${String(i).padStart(3, "0")}`] = `Plain sentence number ${i} about the household door.`;
  en.k003 = "You have {n} items due";
  en.k004 = "Read <a>the docs</a> first";
  en.k005 = "Orbit never forgets a chore";
  en.k007 = "Open the launcher for {n} doors";
  return en;
}
/* a catalogue as the job would write it, and the state beside it */
export const translateCatalogue = (en) => Object.fromEntries(Object.entries(en).map(([k, v]) => [k, swap(v)]));
/* a value as the job fingerprints it: text itself; a plural entry (#179) its [category, text] pairs in CLDR order */
export const fingerprint = (v) => (v && typeof v === "object" ? JSON.stringify(["zero", "one", "two", "few", "many", "other"].filter((c) => Object.hasOwn(v, c)).map((c) => [c, v[c]])) : v);
export const stateFor = (en, kept = []) => ({ catalogue: Object.fromEntries(Object.keys(en).map((k) => [k, hash16(fingerprint(en[k]))])), kept });

const put = (dir, p, v) => { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), typeof v === "string" ? v : JSON.stringify(v)); };

/* a translated page (or index) rewritten in the layout before #145: no `en` in the sections, the hashes in a table,
   source.sections, keyed by section id */
export function oldLayout(j) {
  const fix = (o) => { const sections = o.sections.map(({ en, ...rest }) => rest); return { ...o, sections, source: { generated: o.source.generated, sections: Object.fromEntries(o.sections.map((x) => [x.id, x.en])), kept: o.source.kept } }; };
  return Array.isArray(j.sources) ? { ...j, sources: j.sources.map(fix) } : fix(j);
}

export function mkFixture({ keys = 130 } = {}) {
  const tmp = mkdtempSync(join(tmpdir(), "translate-"));
  const dir = join(tmp, "checkout");
  mkdirSync(dir);
  /* the tool's own files, whatever exists of them: the checkout it reads is its own */
  cpSync(join(REPO, "tools"), join(dir, "tools"), { recursive: true, filter: (p) => !p.includes("node_modules") });
  mkdirSync(join(dir, "assets"), { recursive: true });
  cpSync(join(REPO, "assets/js"), join(dir, "assets/js"), { recursive: true });
  const fx = {
    tmp, dir, report: join(tmp, "report.json"), sources: structuredClone(SOURCES), glossary: structuredClone(GLOSSARY), languages: structuredClone(LANGUAGES),
    en: englishCatalogue(keys), generated: "2026-03-01T04:00:00.000Z", layout: "old",
    pages: Object.fromEntries(SOURCES.map((s) => [s.slug, page(s, ENGLISH_SECTIONS[s.slug].map(section))])),
    cleanup: () => rmSync(tmp, { recursive: true, force: true }),
    at: (p) => join(dir, p),
    exists: (p) => existsSync(join(dir, p)),
    read: (p) => JSON.parse(readFileSync(join(dir, p), "utf8")),
    readReport: () => JSON.parse(readFileSync(fx.report, "utf8")),
    write() {
      put(dir, "assets/i18n/en.json", fx.en);
      put(dir, "tools/docs-sources.json", fx.sources);
      put(dir, "tools/i18n/glossary.json", fx.glossary);
      put(dir, "tools/i18n/languages.json", fx.languages);
      mkdirSync(join(dir, "assets/docs/img"), { recursive: true });
      writeFileSync(join(dir, "assets/docs/img", PNG_NAME), PNG);
      for (const p of Object.values(fx.pages)) put(dir, `assets/docs/${p.slug}.json`, p);
      /* the new layout (#201): the index without text or pictures, and search.json beside it; the old one has neither file */
      const nl = fx.layout === "new";
      put(dir, "assets/docs/index.json", { generated: fx.generated, sources: fx.sources.map((s) => (nl ? noText : noHtml)(fx.pages[s.slug])) });
      if (nl) { put(dir, "assets/docs/search.json", searchOf(fx.sources.map((s) => fx.pages[s.slug]))); writeFileSync(join(dir, "assets/docs/img", COPY_NAME), COPY_BYTES); }
      else { rmSync(join(dir, "assets/docs/search.json"), { force: true }); rmSync(join(dir, "assets/docs/img", COPY_NAME), { force: true }); }
    },
    /* English changed over to the new layout (#201) with the same sections: the readme's picture table, search.json, a new stamp
       (a changed layout is a new generated stamp: the shape check refuses a translation made from a stamp that was not bumped) */
    newLayout({ generated = "2026-03-02T04:00:00.000Z" } = {}) { fx.layout = "new"; fx.generated = generated; fx.pages.readme.pictures = structuredClone(PICTURES); fx.write(); },
    /* edit English: patch a section (html and subs recompute the derived fields), add or remove one, or a key */
    setSection(slug, id, patch) { const s = fx.pages[slug].sections.find((x) => x.id === id); Object.assign(s, patch); s.summary = summaryOf(s.html); s.text = textOf(s.html); fx.write(); },
    addSection(slug, s) { fx.pages[slug].sections.push(section(s)); fx.write(); },
    removeSection(slug, id) { fx.pages[slug].sections = fx.pages[slug].sections.filter((x) => x.id !== id); fx.write(); },
    setKey(k, v) { fx.en[k] = v; fx.write(); },
    /* a whole translated language in the layout of #145: each section carries its English's fingerprint as its first field, `en`, and source is {generated, kept} (the layout before it kept a table, source.sections), for the tests of the checks that read it */
    translated(lang, { generated = fx.generated, kept = [] } = {}) {
      const keptKeys = kept.filter((k) => k in fx.en);
      put(dir, `assets/i18n/${lang}.json`, Object.fromEntries(Object.entries(fx.en).map(([k, v]) => [k, keptKeys.includes(k) ? v : swap(v)])));
      put(dir, `tools/i18n/state/${lang}.json`, stateFor(fx.en, keptKeys));
      const out = [];
      for (const src of fx.sources) {
        const eng = fx.pages[src.slug];
        const secs = eng.sections.map((s) => { const keep = kept.includes(`${src.slug}/${s.id}`);
          const html = keep ? s.html : translateHtml(s.html);
          return { en: sectionHash(s), id: s.id, title: keep ? s.title : swap(s.title), html, summary: summaryOf(html), text: textOf(html), subs: keep ? s.subs : s.subs.map((u) => ({ id: u.id, title: swap(u.title) })) }; });
        const p = { ...eng, title: swap(eng.title), sections: secs,
          source: { generated, kept: kept.filter((k) => k.startsWith(`${src.slug}/`)).map((k) => k.split("/")[1]) } };
        put(dir, `assets/docs-i18n/${lang}/${src.slug}.json`, p);
        out.push({ ...noHtml(p) });
      }
      put(dir, `assets/docs-i18n/${lang}/index.json`, { generated: fx.generated, sources: out });
    },
  };
  fx.write();
  return fx;
}

/* every file under dir (tools/ left out: the tool's own copy), with its content hash: to see that nothing changed */
export function snapshot(dir) {
  const out = [];
  const walk = (d, rel) => { for (const f of readdirSync(d).sort()) {
    const p = join(d, f), r = rel ? `${rel}/${f}` : f;
    if (rel === "" && f === "tools") { /* only tools/i18n holds data the job writes */ walk(join(p, "i18n"), "tools/i18n"); continue; }
    if (lstatSync(p).isDirectory()) walk(p, r); else out.push(`${r} ${hash16(readFileSync(p, "latin1"))}`);
  } };
  walk(dir, "");
  return out.join("\n");
}

/* run the CLI in the fixture. Resolves { code, out, err, notBuilt }: a tool that does not exist yet is
   notBuilt, never a plain exit 1 (which the usage cases would read as a pass) */
export function runTool(fx, args = [], { key = FAKE_KEY, env = {}, timeout = 60000 } = {}) {
  const script = join(fx.dir, "tools/ci/translate.mjs");
  if (!existsSync(script)) return Promise.resolve({ code: -1, out: "", err: "not built yet: tools/ci/translate.mjs", notBuilt: true });
  return new Promise((resolve) => {
    const e = { PATH: process.env.PATH, HOME: fx.tmp, ...env };
    /* the key's name is joined here: spec §4 allows it written out only in translate.mjs, nightly-translate.sh and
       .gitlab-ci.yml */
    if (key) e[["ANTHROPIC", "API", "KEY"].join("_")] = key;
    const p = spawn(process.execPath, [script, ...args], { cwd: fx.dir, env: e });
    let out = "", err = "";
    p.stdout.on("data", (d) => { out += d; });
    p.stderr.on("data", (d) => { err += d; });
    const t = setTimeout(() => p.kill("SIGKILL"), timeout);
    p.on("close", (code) => { clearTimeout(t); resolve({ code, out, err }); });
  });
}
/* the arguments every run takes: the fake's address, the report, a quick poll */
export const argsFor = (fx, fake, ...more) => ["--api-base", fake.url, "--report", fx.report, "--poll-seconds", "0.05", ...more];

/* does the report name the item with the rule: one entry names the id and, apart from the id, the rule's words; an
   entry is a line of a string or a record (an object whose values are text, numbers or lists of them, such as
   {lang, id, key, rules}), read by its values, never its JSON (whose braces would pass a rule matching "{"). An
   object holding other objects (the report itself, a language) is never judged whole, so the id of one entry and
   the rule of another do not pass. The report's exact shape is not fixed by the spec, so this reads any shape. */
export function reportNames(report, id, rule) {
  let hit = false;
  const scalar = (x) => x === null || typeof x !== "object";
  const walk = (v) => {
    if (typeof v === "string") { if (v.split("\n").some((l) => l.includes(id) && rule.test(l.split(id).join(" ")))) hit = true; }
    else if (v && typeof v === "object") {
      const vals = Array.isArray(v) ? [] : Object.values(v).flat().map(String);
      if (!Array.isArray(v) && Object.values(v).every((x) => scalar(x) || (Array.isArray(x) && x.every(scalar))) && vals.some((x) => x.includes(id))) {
        if (vals.some((x) => !x.includes(id) && rule.test(x))) hit = true;
      }
      for (const x of Object.values(v)) walk(x);
    }
  };
  walk(report);
  return hit;
}

/* ---- #179 plural keys: a count's wording is one key whose value is {category: text}; the job asks for it as one item and gets
   one answer item per category, id "<key>#<category>" ---- */
export const PL_KEY = "pl001", PL_EN = { one: "{n} thing", other: "{n} things" };
export const AR = { name: "العربية", english: "Arabic", voice: "plain", built: false, dir: "rtl", script: "arabic" };
/* the words the fake gives a form: zero, one and two (single numbers in Arabic) leave {n} out, the others keep it */
export const formText = (cat) => (["zero", "one", "two"].includes(cat) ? `${cat}-form` : `${cat}-form {n}`);
/* a script for startFake that answers a catalogue chunk the way spec 2.4 asks: a plural item gets one answer item per category it
   lists in forms; drop: a category left out; texts: {id or id#category: text} replaces that answer; every other item is swapped */
export const pluralScript = ({ drop = null, texts = {} } = {}) => (cid, n, q, ans) => {
  if (!cid.startsWith("site/") || !q.item || !Array.isArray(q.item.items)) return undefined;
  const items = q.item.items.flatMap((it) => {
    if (!it.plural) return [{ id: it.id, text: texts[it.id] ?? swap(it.text) }];
    return Object.keys(it.forms || {}).filter((c) => c !== drop).map((c) => ({ id: `${it.id}#${c}`, text: texts[`${it.id}#${c}`] ?? formText(c) }));
  });
  return { answer: { items } };
};

/* the tests' shared reporting: a line per check, and a case that throws is a failed check, never a crash */
export const T = {
  failed: false,
  check(name, ok, detail) { console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${detail}`); if (!ok) T.failed = true; },
  async attempt(name, fn) { try { await fn(); } catch (e) { T.check(name, false, String(e && e.message || e)); } },
  /* the exit code of a run, with "not built yet" as the failure line when the tool is missing */
  exit(name, r, want) {
    if (r.notBuilt) return T.check(name, false, r.err);
    T.check(name, r.code === want, `exit ${r.code}, want ${want}${r.code === want ? "" : `; ${(r.err || r.out).trim().split("\n").slice(-2).join(" | ").slice(0, 200)}`}`);
  },
  done() { process.exit(T.failed ? 1 : 0); },
};
/* a test taken out of the gate under an issue (the flake rule): runs fn like T.attempt, but a failed check or a throw inside it
   prints a QUARANTINED FAIL line and does not set T.failed. Passing checks print ok as usual; checks outside are unchanged.
   tools/ci/flake-gate.sh finds the calls by the call written as a line of its own (see its header) */
export async function quarantined(issue, name, fn) {
  const real = T.check;
  T.check = (n, ok, detail) => { if (ok) return real.call(T, n, ok, detail); console.log(`QUARANTINED FAIL ${n} (${issue}, not gating): ${detail}`); };
  try { await fn(); } catch (e) { T.check(name, false, String(e && e.message || e)); } finally { T.check = real; }
}
/* the ids sent in the batches, split into the docs items and the catalogue chunks */
export const idsOf = (fake) => fake.sent.map((q) => q.customId);
export const docsIds = (fake) => idsOf(fake).filter((i) => i.startsWith("docs/")).sort();
export const siteQs = (fake) => fake.sent.filter((q) => q.customId.startsWith("site/"));
