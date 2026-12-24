/*
 * Test for orbit-site #125 stage 2 (the translation job), written from the specification alone (issue #125, spec
 * section 4 "Lint and shape" and section 6, item 24):
 *
 *   node tools/ci/docs-i18n-shape.mjs <translated dir> <sources.json> <english docs dir>
 *
 * checks a language's folder of translated pages (assets/docs-i18n/<lang>/) as docs-shape.mjs checks English's, with
 * the extra page key `source` ({generated, kept: [id]}), the pictures those of the English
 * folder and no img/ folder of its own. Works on copies in a scratch folder. Since #145 each section (of a page and of an
 * index entry) carries its English's fingerprint itself, as its first field `en`, instead of a table in source.sections.
 *
 *   T24 accepts a well-formed folder; refuses an img/ folder, a page without source, a source of the wrong shape,
 *       an unknown id in source.kept, a hash that is not 16 lower hex, a picture that is not
 *       the English one, an index entry without source, and still the English shape's own rules: a loosened check
 *       lets one of them through
 *
 *   T48 (#145) refuses a section (page or index entry) without en, an en that is not 16 lower-case hex, any source.sections
 *       key, and a page in the layout before #145; accepts an en of sixteen zeros (the retry hash) and the committed
 *       secret-scan fixture is in the new layout
 *
 *   node tools/ci/translate-shape-test.mjs
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { T, REPO, mkFixture, oldLayout } from "./translate-fixture.mjs";

const TOOL = join(REPO, "tools/ci/docs-i18n-shape.mjs");
const shape = (fx, ...flags) => {
  if (!existsSync(TOOL)) return { status: -1, text: "not built yet: tools/ci/docs-i18n-shape.mjs" };
  const r = spawnSync(process.execPath, [TOOL, fx.at("assets/docs-i18n/de"), fx.at("tools/docs-sources.json"), fx.at("assets/docs"), ...flags], { encoding: "utf8" });
  return { status: r.status, text: `${r.stdout}${r.stderr}` };
};
const edit = (fx, file, fn) => { const f = fx.at(`assets/docs-i18n/de/${file}`), j = JSON.parse(readFileSync(f, "utf8")); fn(j); writeFileSync(f, JSON.stringify(j)); };
const fresh = () => { const fx = mkFixture(); fx.translated("de"); return fx; };

await T.attempt("T24", async () => {
  { const fx = fresh(), r = shape(fx);
    T.check("T24a the well-formed folder is accepted", r.status === 0, r.status === -1 ? r.text : `exit ${r.status}: ${r.text.slice(0, 200)}`); fx.cleanup(); }
  const refuses = (name, mutate, want) => {
    const fx = fresh();
    try { mutate(fx); const r = shape(fx);
      T.check(`T24 refuses ${name}`, r.status === 1 && want.test(r.text), r.status === -1 ? r.text : `exit ${r.status}, want 1 naming ${want}; got ${r.text.slice(0, 160).replace(/\n/g, " | ")}`);
    } finally { fx.cleanup(); }
  };
  refuses("an img/ folder", (fx) => { mkdirSync(fx.at("assets/docs-i18n/de/img")); writeFileSync(fx.at("assets/docs-i18n/de/img/0123456789abcdef.png"), "x"); }, /img/);
  refuses("a page without source", (fx) => edit(fx, "readme.json", (j) => { delete j.source; }), /source/);
  refuses("a source that is not an object", (fx) => edit(fx, "readme.json", (j) => { j.source = "x"; }), /source/);
  refuses("a source with an extra key", (fx) => edit(fx, "readme.json", (j) => { j.source.extra = 1; }), /source/);
  refuses("a source with no kept", (fx) => edit(fx, "readme.json", (j) => { delete j.source.kept; }), /source|kept/);
  refuses("a kept that is not a list", (fx) => edit(fx, "readme.json", (j) => { j.source.kept = "top"; }), /kept|source/);
  refuses("a source.generated that is not a date", (fx) => edit(fx, "readme.json", (j) => { j.source.generated = "yesterday"; }), /generated|source/);
  refuses("an unknown id in source.kept", (fx) => edit(fx, "readme.json", (j) => { j.source.kept = ["ghost"]; }), /ghost|kept/);
  refuses("a source.sections key (the table before #145)", (fx) => edit(fx, "readme.json", (j) => { j.source.sections = {}; }), /source\.sections/);
  refuses("a section without en", (fx) => edit(fx, "readme.json", (j) => { delete j.sections.find((x) => x.id === "top").en; }), /\ben\b/);
  refuses("an en of 15 hex", (fx) => edit(fx, "readme.json", (j) => { j.sections.find((x) => x.id === "top").en = "0123456789abcde"; }), /\ben\b/);
  refuses("an en in capitals", (fx) => edit(fx, "readme.json", (j) => { j.sections.find((x) => x.id === "top").en = "0123456789ABCDEF"; }), /\ben\b/);
  refuses("an en that is not hex", (fx) => edit(fx, "readme.json", (j) => { j.sections.find((x) => x.id === "top").en = "0123456789abcdeg"; }), /\ben\b/);
  refuses("a picture that is not one of the English folder's", (fx) => edit(fx, "readme.json", (j) => { const s = j.sections.find((x) => x.id === "shot"); s.html = s.html.replace(/assets\/docs\/img\/[0-9a-f]{16}\.png/, "assets/docs/img/ffffffffffffffff.png"); }), /picture|img|shot/);
  refuses("an index entry without source", (fx) => edit(fx, "index.json", (j) => { delete j.sources[0].source; }), /source|index/);
  refuses("a page that is not a source's", (fx) => writeFileSync(fx.at("assets/docs-i18n/de/stray.json"), "{}"), /stray|not a file/);
  refuses("a section with a key the shape does not have", (fx) => edit(fx, "guide.json", (j) => { j.sections[0].onclick = "x"; }), /sections\[0\]|onclick/);
  refuses("a changed page colour", (fx) => edit(fx, "guide.json", (j) => { j.c = "#000000"; }), /\bc is\b/);
});

/* #145 */
await T.attempt("T48", async () => {
  const top = (j) => j.sections.find((x) => x.id === "top"), entry = (j) => j.sources.find((e) => e.slug === "readme");
  const refuses = (name, file, mutate, want) => {
    const fx = fresh();
    try { edit(fx, file, mutate); const r = shape(fx);
      T.check(`T48 refuses ${name}`, r.status === 1 && want.test(r.text), r.status === -1 ? r.text : `exit ${r.status}, want 1 naming ${want}; got ${r.text.slice(0, 160).replace(/\n/g, " | ")}`);
    } finally { fx.cleanup(); }
  };
  const EN = /\ben\b/;
  refuses("a page section whose en is a number", "readme.json", (j) => { top(j).en = 123456789012345; }, EN);
  refuses("a page section whose en is empty", "readme.json", (j) => { top(j).en = ""; }, EN);
  refuses("a page section whose en is 17 hex", "readme.json", (j) => { top(j).en = "0123456789abcdef0"; }, EN);
  refuses("an en with a space inside", "readme.json", (j) => { top(j).en = "01234567 89abcde"; }, EN);
  refuses("an index entry's section without en", "index.json", (j) => { delete entry(j).sections[0].en; }, EN);
  refuses("an index entry's section with an en of 15 hex", "index.json", (j) => { entry(j).sections[0].en = "0123456789abcde"; }, EN);
  refuses("an index entry's section with an en in capitals", "index.json", (j) => { entry(j).sections[0].en = "0123456789ABCDEF"; }, EN);
  refuses("an index entry's source with a sections key", "index.json", (j) => { entry(j).source.sections = {}; }, /source\.sections/);
  refuses("a source.sections table with the hashes in it, beside a valid en in every section", "readme.json", (j) => { j.source.sections = Object.fromEntries(j.sections.map((x) => [x.id, x.en])); }, /source\.sections/);
  refuses("a page in the layout before #145 (no en, a source.sections table)", "readme.json", (j) => { const o = oldLayout(j); for (const k of Object.keys(j)) delete j[k]; Object.assign(j, o); }, EN);
  { const fx = fresh();
    try { edit(fx, "readme.json", (j) => { top(j).en = "0000000000000000"; });
      edit(fx, "index.json", (j) => { entry(j).sections.find((x) => x.id === "top").en = "0000000000000000"; });
      const r = shape(fx);
      T.check("T48 accepts an en of sixteen zeros (the retry hash: a section left in English is still 16 lower hex)", r.status === 0, r.status === -1 ? r.text : `exit ${r.status}: ${r.text.slice(0, 200)}`);
    } finally { fx.cleanup(); } }
  { /* the committed fixture of the secret scan (a section id ending in "key" beside an en) is in the new layout */
    const f = join(REPO, "tests/fixtures/docs-i18n-secret-scan-145/de-security.json");
    let j = null; try { j = JSON.parse(readFileSync(f, "utf8")); } catch { /* checked below */ }
    const keyed = j && j.sections.filter((x) => /key$/.test(x.id));
    T.check("T48 the secret-scan fixture page is in the new layout: en first, 16 lower hex, no source.sections, a section id ending in key", !!j && keyed.length > 0 && j.sections.every((x) => Object.keys(x)[0] === "en" && /^[0-9a-f]{16}$/.test(x.en)) && !("sections" in j.source), j ? `${keyed.length} key section(s)` : "tests/fixtures/docs-i18n-secret-scan-145/de-security.json missing or not JSON"); }
});
/* the import of a changed or dropped English picture (audit finding ALL-S1, Refs #158): the English folder has a new picture
   name (or none) and a later generated stamp; a translated page stamped before it is behind, and still names the old picture */
await T.attempt("T49", async () => {
  const NEW = "0123456789abcdef.png", NEWER = "2026-03-02T04:00:00.000Z";
  const oldName = (fx) => /assets\/docs\/img\/([0-9a-f]{16}\.png)/.exec(fx.read("assets/docs/readme.json").sections.find((x) => x.id === "shot").html)[1];
  /* English: the shot picture renamed to NEW, or dropped (file and <img> gone); generated bumped; assets/docs-i18n/de left as written */
  const importPicture = (fx, drop) => {
    const old = oldName(fx), html = (h) => (drop ? h.replace(/<img [^>]*>/, "") : h.split(old).join(NEW));
    if (drop) rmSync(fx.at(`assets/docs/img/${old}`)); else renameSync(fx.at(`assets/docs/img/${old}`), fx.at(`assets/docs/img/${NEW}`));
    for (const f of ["readme.json", "index.json"]) { const p = fx.at(`assets/docs/${f}`), j = JSON.parse(readFileSync(p, "utf8"));
      if (f === "index.json") j.generated = NEWER; else j.sections.find((x) => x.id === "shot").html = html(j.sections.find((x) => x.id === "shot").html);
      writeFileSync(p, JSON.stringify(j)); }
    return old;
  };
  const stampDe = (fx, generated) => { edit(fx, "readme.json", (j) => { j.source.generated = generated; }); edit(fx, "guide.json", (j) => { j.source.generated = generated; }); edit(fx, "index.json", (j) => { for (const e of j.sources) e.source.generated = generated; }); };
  const reported = (name, drop) => {
    const fx = fresh();
    try { const old = importPicture(fx, drop), r = shape(fx);
      T.check(`T49 a page behind the English is reported, not failed, for ${name}`, r.status === 0 && r.text.includes(old) && /reported/.test(r.text), r.status === -1 ? r.text : `exit ${r.status}, want 0 naming ${old} as reported; got ${r.text.slice(0, 200).replace(/\n/g, " | ")}`);
    } finally { fx.cleanup(); }
  };
  reported("a picture renamed", false);
  reported("a picture dropped", true);
  /* controls: still refused */
  const refused = (name, setup, want, ...flags) => {
    const fx = fresh();
    try { setup(fx); const r = shape(fx, ...flags);
      T.check(`T49 control: ${name}`, r.status === 1 && want.test(r.text), r.status === -1 ? r.text : `exit ${r.status}, want 1 naming ${want}; got ${r.text.slice(0, 200).replace(/\n/g, " | ")}`);
    } finally { fx.cleanup(); }
  };
  refused("a page stamped at the new English still names the old picture", (fx) => { importPicture(fx, false); stampDe(fx, NEWER); }, /picture|img|shot/);
  refused("--same-english refuses the old picture on a page behind", (fx) => importPicture(fx, false), /picture|img|shot/, "--same-english");
  const behindWith = (src) => (fx) => { importPicture(fx, false); edit(fx, "readme.json", (j) => { const s = j.sections.find((x) => x.id === "shot"); s.html = s.html.replace(/assets\/docs\/img\/[0-9a-f]{16}\.png/, src); }); };
  refused("a page behind naming an outside address", behindWith("https://example.invalid/x.png"), /picture|img|shot/);
  refused("a page behind naming a name that is not a picture's", behindWith("assets/docs/img/not-a-hash.png"), /picture|img|shot/);
});

/* #201 step 1 (the readers), from the issue's specification alone: a translated page carries the English page's
   `pictures` table unchanged, an index entry (English or translated) never carries one, the English folder holds the
   copies, and a language's folder is old or new (index sections with or without text, with a search.json that
   matches) on its own, whatever English is. */
await T.attempt("R201", async () => {
  const webp = () => { const tail = Buffer.concat([Buffer.from("WEBPVP8L", "latin1"), Buffer.from([5, 0, 0, 0, 0x2f, 0, 0, 0, 7, 0])]); const n = Buffer.alloc(4); n.writeUInt32LE(tail.length); return Buffer.concat([Buffer.from("RIFF", "latin1"), n, tail]); };
  const shot = (fx) => /assets\/docs\/img\/([0-9a-f]{16}\.png)/.exec(fx.read("assets/docs/readme.json").sections.find((x) => x.id === "shot").html)[1];
  const TABLE = (fx) => ({ [shot(fx)]: { w: 2880, h: 1800, v: [1440] } });
  const editAt = (fx, file, fn) => { const f = fx.at(file), j = JSON.parse(readFileSync(f, "utf8")); fn(j); writeFileSync(f, JSON.stringify(j)); };
  /* English with the table and its copy; the German page carrying the same table */
  const withTable = (fx, de = TABLE(fx)) => {
    const name = shot(fx), t = TABLE(fx);
    editAt(fx, "assets/docs/readme.json", (j) => { j.pictures = t; });
    writeFileSync(fx.at(`assets/docs/img/${name.slice(0, 16)}-1440.webp`), webp());
    if (de) editAt(fx, "assets/docs-i18n/de/readme.json", (j) => { j.pictures = de; });
    return name;
  };
  const accepted = (name, mutate) => {
    const fx = fresh();
    try { mutate(fx); const r = shape(fx);
      T.check(`R201 accepts ${name}`, r.status === 0, r.status === -1 ? r.text : `exit ${r.status}: ${r.text.slice(0, 220).replace(/\n/g, " | ")}`);
    } finally { fx.cleanup(); }
  };
  const refused = (name, mutate, want, control) => {
    const fx = fresh();
    try { mutate(fx); const r = shape(fx);
      let c = { status: 0, text: "" };
      if (control) { const fy = fresh(); try { control(fy); c = shape(fy); } finally { fy.cleanup(); } }
      T.check(`R201 refuses ${name}`, r.status === 1 && want.test(r.text) && c.status === 0, c.status !== 0 ? `control (without the fault) exit ${c.status}: ${c.text.slice(0, 160).replace(/\n/g, " | ")}` : r.status === -1 ? r.text : `exit ${r.status}, want 1 naming ${want}; got ${r.text.slice(0, 200).replace(/\n/g, " | ")}`);
    } finally { fx.cleanup(); }
  };
  /* the language's folder in the new layout: the index without text, search.json beside it */
  const newDe = (fx) => {
    const idx = fx.read("assets/docs-i18n/de/index.json");
    const search = { sources: idx.sources.map((s) => ({ slug: s.slug, sections: s.sections.map((x) => ({ id: x.id, text: x.text })) })) };
    editAt(fx, "assets/docs-i18n/de/index.json", (j) => { for (const s of j.sources) for (const x of s.sections) delete x.text; });
    writeFileSync(fx.at("assets/docs-i18n/de/search.json"), JSON.stringify(search));
  };

  accepted("a translated page that carries the English page's table, the English folder holding the copy", (fx) => withTable(fx));
  accepted("a table with no copies, in English and in the translated page", (fx) => { const t = { [shot(fx)]: { w: 640, h: 400, v: [] } }; editAt(fx, "assets/docs/readme.json", (j) => { j.pictures = t; }); editAt(fx, "assets/docs-i18n/de/readme.json", (j) => { j.pictures = t; }); });
  const PICT = /pictures/;
  refused("a translated page whose table differs from the English page's (a width)", (fx) => withTable(fx, { [shot(fx)]: { w: 2880, h: 1800, v: [720] } }), PICT, (fx) => withTable(fx));
  refused("a translated page whose table differs from the English page's (a size)", (fx) => withTable(fx, { [shot(fx)]: { w: 1000, h: 1800, v: [1440] } }), PICT, (fx) => withTable(fx));
  refused("a translated page with a table where the English page has none", (fx) => editAt(fx, "assets/docs-i18n/de/readme.json", (j) => { j.pictures = TABLE(fx); }), PICT, (fx) => withTable(fx));
  refused("a translated page with no table where the English page has one", (fx) => withTable(fx, null), PICT, (fx) => withTable(fx));
  refused("a translated page with an empty table where the English page has one", (fx) => withTable(fx, {}), PICT, (fx) => withTable(fx));
  refused("a translated index entry that carries pictures", (fx) => { withTable(fx); editAt(fx, "assets/docs-i18n/de/index.json", (j) => { j.sources.find((e) => e.slug === "readme").pictures = TABLE(fx); }); }, /pictures|index/, (fx) => withTable(fx));
  refused("a translated page's table that is not the shape of a table", (fx) => { withTable(fx, { [shot(fx)]: { w: 0, h: 1800, v: [] } }); editAt(fx, "assets/docs/readme.json", (j) => { j.pictures = { [shot(fx)]: { w: 0, h: 1800, v: [] } }; }); }, PICT, (fx) => withTable(fx));
  refused("a translated folder with a copy of its own (it has no img/)", (fx) => { withTable(fx); mkdirSync(fx.at("assets/docs-i18n/de/img")); writeFileSync(fx.at(`assets/docs-i18n/de/img/${shot(fx).slice(0, 16)}-1440.webp`), webp()); }, /img/, (fx) => withTable(fx));
  refused("an English copy no table names, beside a translated page that has the English table", (fx) => { withTable(fx); writeFileSync(fx.at(`assets/docs/img/${shot(fx).slice(0, 16)}-720.webp`), webp()); }, /-720\.webp|img/, (fx) => withTable(fx));

  /* a language's folder in the new layout (English may still be old: each folder is old or new on its own) */
  accepted("a translated folder in the new layout (index without text, search.json beside it), English old", (fx) => newDe(fx));
  accepted("a translated folder in the new layout with the pictures table of the English page", (fx) => { withTable(fx); newDe(fx); });
  refused("a translated folder with search.json beside an index that still has text", (fx) => { newDe(fx); editAt(fx, "assets/docs-i18n/de/index.json", (j) => { j.sources[0].sections[0].text = "x"; }); }, /index\.json|search\.json/, newDe);
  refused("a translated folder with an index without text and no search.json that is not the whole index", (fx) => editAt(fx, "assets/docs-i18n/de/index.json", (j) => { delete j.sources[0].sections[0].text; }), /index\.json|text/, newDe);
  refused("a translated search.json with a wrong id", (fx) => { newDe(fx); editAt(fx, "assets/docs-i18n/de/search.json", (j) => { j.sources[0].sections[0].id = "ghost"; }); }, /search\.json/, newDe);
  refused("a translated search.json with its sections in the other order", (fx) => { newDe(fx); editAt(fx, "assets/docs-i18n/de/search.json", (j) => { j.sources[0].sections.reverse(); }); }, /search\.json/, newDe);
  refused("a translated search.json with its sources in the other order", (fx) => { newDe(fx); editAt(fx, "assets/docs-i18n/de/search.json", (j) => { j.sources.reverse(); }); }, /search\.json/, newDe);
  refused("a translated search.json with a text that is not a string", (fx) => { newDe(fx); editAt(fx, "assets/docs-i18n/de/search.json", (j) => { j.sources[0].sections[0].text = 1; }); }, /search\.json/, newDe);
});
T.done();
