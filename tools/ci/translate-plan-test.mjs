/*
 * Test for orbit-site #125 stage 2 (the translation job), written from the specification alone (issue #125, spec
 * sections 2.1 "Plan" and 6, items 2, 3 and 22). The API is the fake of tools/ci/fake-claude.mjs; nothing reaches
 * the network. What is sent is read from the requests the fake recorded, so the plan's own print is not relied on.
 *
 *   T2  unchanged hashes are not due; a changed section, a new section and a new language are due; a removed
 *       section is dropped from the page: every item is sent once, none twice, none missed
 *   T3  a catalogue chunk holds at most 60 keys, only keys whose hash differs from the stored one, and every due
 *       key is in exactly one chunk
 *   T22 a second run over the written output has an empty plan: no request at all, nothing rewritten
 *   T47 (#145) the plan reads each section's English hash from the section itself (en), not from a source.sections table:
 *       a section whose en is the English's hash16 is unchanged, any other (or none) is due; a previous file in the layout
 *       before #145 (source.sections, no en) is not trusted for any section, as if there were no previous file
 *   T23 (#144, #159, #183) the output estimate over the docs alone, as they are, grown by 30%, with a ninth or tenth
 *       language, and for one alphabetic and one cjk language on its own, is within 15% of a figure worked out from
 *       the docs and languages.json the test reads; the whole run's estimate is larger (it counts the site strings too)
 *   R180h (#180) the dry run's plan and estimate include a section and a key kept by an earlier run (they are sent again)
 *   P7m-o, P8a-b (#179) no resend after the migration; the committed tree's plan is the five Arabic keys
 *
 *   node tools/ci/translate-plan-test.mjs
 */
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFake } from "./fake-claude.mjs";
import { run as runPlan } from "./translate.mjs";
import { T, REPO, hash16, sectionHash, mkFixture, runTool, argsFor, snapshot, docsIds, siteQs, oldLayout, PL_KEY, PL_EN, fingerprint } from "./translate-fixture.mjs";
import { MAX_ATTEMPTS } from "../i18n/lib.mjs";

const run = async (fx, fake, ...more) => runTool(fx, argsFor(fx, fake, ...more));
const keysOf = (q) => (q.item && q.item.items || []).map((x) => x.id);
const ALL = ["readme/top", "readme/diagram", "readme/shot", "guide/start", "guide/long"];

await T.attempt("T2", async () => {
  const fx = mkFixture(), fake = await startFake();
  try {
    let r = await run(fx, fake, "--langs", "de");
    T.exit("T2a first run for de exits 0", r, 0);
    const first = docsIds(fake);
    T.check("T2b the first run sends every section once (5, no duplicates)", JSON.stringify(first) === JSON.stringify(ALL.map((i) => `docs/${i}@de`).sort()), JSON.stringify(first));
    /* English changes: one section edited, one added, one removed; and a language is added */
    fake.requests.length = 0; fake.batches.length = 0;
    fx.setSection("guide", "long", { html: fx.pages.guide.sections[1].html.replace("Doors are", "All doors are") });
    fx.addSection("guide", { id: "extra", title: "Extra", subs: [], html: '<h2 id="extra"><a class="anchor" href="#docs/guide/extra" aria-label="Link to this heading">#</a>Extra</h2>\n<p>One more thing to read about the household.</p>' });
    fx.removeSection("readme", "diagram");
    r = await run(fx, fake, "--langs", "de,fr");
    T.exit("T2c the second run (changed, new, removed, new language) exits 0", r, 0);
    const want = ["guide/long@de", "guide/extra@de", ...["readme/top", "readme/shot", "guide/start", "guide/long", "guide/extra"].map((i) => `${i}@fr`)].map((i) => `docs/${i}`).sort();
    const got = docsIds(fake);
    T.check("T2d sent: the changed and the new section for de, every section for fr, nothing else, none twice", JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}`);
    T.check("T2e the removed section is not sent", got.length > 0 && !got.some((i) => i.includes("readme/diagram")), "docs/readme/diagram absent");
    const de = fx.read("assets/docs-i18n/de/readme.json");
    T.check("T2f the removed section is dropped from the translated page", JSON.stringify(de.sections.map((s) => s.id)) === JSON.stringify(["top", "shot"]), JSON.stringify(de.sections.map((s) => s.id)));
    T.check("T2g the unchanged catalogue of de is not sent again, fr's is sent", !siteQs(fake).some((q) => q.lang === "de") && siteQs(fake).some((q) => q.lang === "fr"), siteQs(fake).map((q) => q.customId).join(","));
  } finally { await fake.close(); fx.cleanup(); }
});

await T.attempt("T3", async () => {
  const fx = mkFixture({ keys: 130 }), fake = await startFake();
  try {
    let r = await run(fx, fake, "--langs", "fr", "--only", "site");
    T.exit("T3a a catalogue-only run for fr exits 0", r, 0);
    let chunks = siteQs(fake), all = chunks.flatMap(keysOf);
    T.check("T3b no chunk holds more than 60 keys", chunks.length > 0 && chunks.every((q) => keysOf(q).length <= 60), JSON.stringify(chunks.map((q) => keysOf(q).length)));
    T.check("T3c the chunks together hold each of the 130 keys exactly once", all.length === 130 && new Set(all).size === 130 && Object.keys(fx.en).every((k) => all.includes(k)), `${all.length} keys, ${new Set(all).size} distinct`);
    T.check("T3d no docs item is sent under --only site", chunks.length > 0 && docsIds(fake).length === 0, docsIds(fake).join(","));
    /* five keys edited and one added: only these are due */
    fake.requests.length = 0; fake.batches.length = 0;
    const changed = ["k010", "k020", "k030", "k040", "k050"];
    for (const k of changed) fx.en[k] = `${fx.en[k]} Changed.`;
    fx.setKey("k131", "A brand new key");
    r = await run(fx, fake, "--langs", "fr", "--only", "site");
    T.exit("T3e the run after the edit exits 0", r, 0);
    chunks = siteQs(fake); all = chunks.flatMap(keysOf);
    T.check("T3f one chunk, holding exactly the 5 changed keys and the new one", chunks.length === 1 && JSON.stringify([...all].sort()) === JSON.stringify([...changed, "k131"].sort()), JSON.stringify(all));
    const st = fx.read("tools/i18n/state/fr.json");
    const have = st.catalogue, want = hash16(fx.en.k010), wantNew = hash16("A brand new key");
    T.check("T3g the state holds the hash of the changed English of a key", have.k010 === want && have.k131 === wantNew, JSON.stringify(have.k010));
  } finally { await fake.close(); fx.cleanup(); }
});

await T.attempt("T22", async () => {
  const fx = mkFixture(), fake = await startFake();
  try {
    let r = await run(fx, fake, "--langs", "de,ja");
    T.exit("T22a the first run exits 0", r, 0);
    const written = snapshot(fx.dir), batches = fake.batches.length;
    r = await run(fx, fake, "--langs", "de,ja");
    T.exit("T22b the second run exits 0", r, 0);
    T.check("T22c the second run made no request at all", batches > 0 && fake.batches.length === batches && fake.posts === batches, `${fake.posts} posts, ${batches} batches before`);
    T.check("T22d nothing was rewritten", batches > 0 && snapshot(fx.dir) === written, "the checkout's data changed");
    const st = fx.read("tools/i18n/state/de.json"), p = fx.read("assets/docs-i18n/de/guide.json");
    T.check("T22e the hashes are stored (16 lower hex) in the state and in each section of the page as its en (no source.sections)", Object.values(st.catalogue).length === 130 && Object.values(st.catalogue).every((h) => /^[0-9a-f]{16}$/.test(h)) && p.sections.length > 0 && p.sections.every((s) => /^[0-9a-f]{16}$/.test(s.en)) && !("sections" in p.source), "stored hashes");
  } finally { await fake.close(); fx.cleanup(); }
});
/* #145: the fixture's translated() writes the new layout without the tool's help, so what is read back is the tool's reading of it */
await T.attempt("T47", async () => {
  const sent = async (mutate, lang = "de") => {
    const fx = mkFixture(), fake = await startFake();
    try {
      fx.translated(lang);
      mutate(fx);
      const before = fake.posts, r = await run(fx, fake, "--langs", lang, "--only", "docs");
      return { r, ids: docsIds(fake), posts: fake.posts - before, fx };
    } finally { await fake.close(); fx.cleanup(); }
  };
  const editDe = (fx, file, fn) => { const f = fx.at(`assets/docs-i18n/de/${file}`), j = JSON.parse(readFileSync(f, "utf8")); fn(j); writeFileSync(f, JSON.stringify(j)); };
  { const { r, ids, posts } = await sent(() => {});
    T.exit("T47a a run over a previous de folder in the new layout exits 0", r, 0);
    T.check("T47b every section's en equals the English's hash16, so nothing is sent and no request is made", ids.length === 0 && posts === 0, `sent ${JSON.stringify(ids)}, ${posts} posts`); }
  { const { r, ids } = await sent((fx) => editDe(fx, "readme.json", (j) => { j.sections.find((x) => x.id === "top").en = "0123456789abcdef"; }));
    T.exit("T47c a run where one section's en is not the English's exits 0", r, 0);
    T.check("T47d only that section (readme/top) is sent", JSON.stringify(ids) === JSON.stringify(["docs/readme/top@de"]), JSON.stringify(ids)); }
  { const { r, ids } = await sent((fx) => fx.setSection("guide", "long", { html: fx.pages.guide.sections[1].html.replace("Doors are", "All doors are") }));
    T.exit("T47e a run after the English of one section changed exits 0", r, 0);
    T.check("T47f only the section whose English changed (guide/long) is sent: its en no longer matches", JSON.stringify(ids) === JSON.stringify(["docs/guide/long@de"]), JSON.stringify(ids)); }
  { const { r, ids } = await sent((fx) => editDe(fx, "readme.json", (j) => { delete j.sections.find((x) => x.id === "shot").en; }));
    T.exit("T47g a run where one section has no en exits 0", r, 0);
    T.check("T47h that section (readme/shot) is sent: with no en it is not known to be current", JSON.stringify(ids) === JSON.stringify(["docs/readme/shot@de"]), JSON.stringify(ids)); }
  { const { r, ids } = await sent((fx) => editDe(fx, "guide.json", (j) => { j.sections = j.sections.filter((x) => x.id !== "start"); }));
    T.exit("T47i a run where a previous section is missing exits 0", r, 0);
    T.check("T47j the missing section (guide/start) is sent; the other, whose en matches, is not", JSON.stringify(ids) === JSON.stringify(["docs/guide/start@de"]), JSON.stringify(ids)); }
  { const ALL = ["readme/top", "readme/diagram", "readme/shot", "guide/start", "guide/long"].map((i) => `docs/${i}@de`).sort();
    const { r, ids } = await sent((fx) => {
      for (const f of ["readme.json", "guide.json", "index.json"]) editDe(fx, f, (j) => { const o = oldLayout(j); for (const k of Object.keys(j)) delete j[k]; Object.assign(j, o); });
    });
    T.exit("T47k a run over a previous de folder in the old layout (source.sections, no en) exits 0", r, 0);
    T.check("T47l no section of the old layout is trusted: every section is sent although each old hash equals the English's", JSON.stringify(ids) === JSON.stringify(ALL), JSON.stringify(ids)); }
  { /* the written result of that run is in the new layout: translating an old-layout page rewrites it */
    const fx = mkFixture(), fake = await startFake();
    try {
      fx.translated("de");
      for (const f of ["readme.json", "guide.json", "index.json"]) { const file = fx.at(`assets/docs-i18n/de/${f}`); writeFileSync(file, JSON.stringify(oldLayout(JSON.parse(readFileSync(file, "utf8"))))); }
      const r = await run(fx, fake, "--langs", "de", "--only", "docs");
      T.exit("T47m the run over the old layout exits 0", r, 0);
      const p = fx.read("assets/docs-i18n/de/readme.json");
      T.check("T47n it rewrites the page in the new layout: each section's en is the English hash, no source.sections", p.sections.every((x) => x.en === sectionHash(fx.pages.readme.sections.find((e) => e.id === x.id))) && !("sections" in p.source), JSON.stringify(Object.keys(p.source)));
    } finally { await fake.close(); fx.cleanup(); }
  }
});
/* #144: the first real run (pipeline 3802, job 48253) translated this checkout's English, assets/docs and
   assets/i18n/en.json, into the 8 languages of tools/i18n/languages.json with no prior translation, and used
   2,275,267 output tokens (thinking included). A dry run sends nothing and needs no key: the plan and its estimate are
   built from a copy of the English alone (no translated catalogue, page or state), so the plan is the empty-state one.
   #159 ALL-F12 (owner decision 13a): T23 checks only that the estimate is sensible. The expected figure is worked out
   from the docs the test reads (their payload characters) times a fixed output-per-character figure for each language's
   script, written here and never read from estimate(), so a change to the estimator's weighting shows as a failure; the
   language count is read from languages.json, not fixed at 8. T23c and T23d are therefore changed from a fixed figure
   and a fixed 8 to these. */
/* output tokens per payload character, per language, by script (#183). The recorded run was estimated at 831,414
   answer tokens and used 2,275,267 output tokens: 2.7366 output tokens per estimated answer token. An answer is taken
   as 1.3 times the payload's characters, at 3.5 characters a token for an alphabetic language and 2 for a cjk one, so
   2.7366 x 1.3 / 3.5 = 1.0165 and 2.7366 x 1.3 / 2 = 1.7788. The split by script is the estimator's own assumption at
   the time of that run, written here as fixed numbers so a change shows; it is not a measurement. The figures count
   the docs only, so the estimate is judged on a docs-only dry run. What this catches: a change of more than 15% to
   either script's weight, up or down (T23l, one language of each script on its own), and a drift of more than 15% in
   the whole estimate. A smaller change passes. A language whose script is not cjk (latin, arabic) is alphabetic.
   Refit these only from a new recorded run, never to match the estimator. */
const PER_CHAR = { alphabetic: 1.0165, cjk: 1.7788 };
const factor = (L) => (L.script === "cjk" ? PER_CHAR.cjk : PER_CHAR.alphabetic);
const payloadChars = (root) => readdirSync(join(root, "assets/docs")).filter((f) => f.endsWith(".json") && f !== "index.json" && f !== "search.json").reduce((n, f) => {
  const page = JSON.parse(readFileSync(join(root, "assets/docs", f), "utf8"));
  return n + page.sections.reduce((m, sec) => m + JSON.stringify({ slug: page.slug, id: sec.id, title: sec.title, html: sec.html, subs: sec.subs }).length, 0);
}, 0);
/* one dry run over a scratch copy of the English; grow: every section's html is lengthened by that fraction with
   plain paragraphs (no ids, no links); more: languages added to the copy of languages.json; only and langs: passed
   as --only and --langs. expected is worked out for an only "docs" run alone, and is NaN for any other */
async function dryRun({ grow = 0, more = {}, only = null, langs: pick = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "orbit-plan-"));
  try {
    cpSync(join(REPO, "assets/docs"), join(dir, "assets/docs"), { recursive: true });
    mkdirSync(join(dir, "assets/i18n"), { recursive: true });
    cpSync(join(REPO, "assets/i18n/en.json"), join(dir, "assets/i18n/en.json"));
    cpSync(join(REPO, "tools/i18n"), join(dir, "tools/i18n"), { recursive: true, filter: (f) => !/[\\/]state([\\/]|$)/.test(f) });
    cpSync(join(REPO, "tools/docs-sources.json"), join(dir, "tools/docs-sources.json"));
    if (grow) for (const f of readdirSync(join(dir, "assets/docs")).filter((f) => f.endsWith(".json") && f !== "index.json" && f !== "search.json")) {
      const file = join(dir, "assets/docs", f), page = JSON.parse(readFileSync(file, "utf8"));
      for (const sec of page.sections) {
        const want = Math.ceil(sec.html.length * grow), pad = "<p>A little more to read about the same thing, in plain words.</p>\n";
        sec.html += pad.repeat(Math.ceil(want / pad.length));
      }
      writeFileSync(file, JSON.stringify(page));
    }
    const langFile = join(dir, "tools/i18n/languages.json"), all = { ...JSON.parse(readFileSync(langFile, "utf8")), ...more };
    writeFileSync(langFile, JSON.stringify(all));
    const lines = [];
    const args = ["--dry-run", ...(only ? ["--only", only] : []), ...(pick ? ["--langs", pick.join(",")] : [])];
    const code = await runPlan({ root: dir, args, env: { TRANSLATE_MAX_TOKENS: "100000000" }, log: (l) => lines.push(l) });
    const m = /^estimate: ([\d,]+) input tokens \+ ([\d,]+) output tokens/m.exec(lines.join("\n"));
    const langs = new Set(lines.filter((l) => l.startsWith("   ")).map((l) => /@([\w-]+)\s/.exec(l)?.[1]).filter(Boolean));
    const weight = (pick ? pick.map((c) => all[c]) : Object.values(all)).reduce((w, l) => w + factor(l), 0);
    const expected = only === "docs" ? Math.round(payloadChars(dir) * weight) : NaN;
    return { code, lines, out: m ? Number(m[2].replace(/,/g, "")) : NaN, found: !!m, langs, count: Object.keys(all).length, expected };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const sensible = (name, r) => {
  const off = Math.abs(r.out - r.expected) / r.expected;
  T.check(`${name} the output estimate is within 15% of the figure worked out from the docs read (${r.expected})`, off <= 0.15, `estimate ${r.out}, ${(off * 100).toFixed(1)}% off`);
};
await T.attempt("T23", async () => {
  const r = await dryRun();
  T.check("T23a the dry run over the English alone exits 0", r.code === 0, `exit ${r.code}; ${r.lines.slice(-2).join(" | ").slice(0, 200)}`);
  T.check("T23b the run prints its estimate", r.found, r.lines.filter((l) => l.startsWith("estimate")).join("") || "no estimate line");
  T.check("T23d the plan covers every language of languages.json", r.langs.size === r.count, `${[...r.langs].join(",")} of ${r.count}`);
  const docs = await dryRun({ only: "docs" });
  sensible("T23c", docs);
  T.check("T23k the whole run's output estimate is above the docs-only one (the site strings are counted)", r.out > docs.out, `${r.out} against ${docs.out}`);
  /* one language of each script on its own, so a change to one script's weight shows whatever the mix of languages */
  const all = Object.entries(JSON.parse(readFileSync(join(REPO, "tools/i18n/languages.json"), "utf8")));
  for (const [code] of [all.find(([, L]) => L.script !== "cjk"), all.find(([, L]) => L.script === "cjk")]) sensible(`T23l ${code}`, await dryRun({ only: "docs", langs: [code] }));
});
/* #159 ALL-F12: the same estimate check over docs grown by 30%, and over a languages.json with a ninth language */
await T.attempt("T23e", async () => {
  const base = await dryRun({ only: "docs" }), r = await dryRun({ only: "docs", grow: 0.3 });
  T.check("T23e the copied docs hold 30% or more characters than the checkout's", r.expected >= base.expected * 1.2, `${r.expected} against ${base.expected}`);
  sensible("T23e2", r);
  T.check("T23f the estimate grows with the docs, between 20% and 40% over the plain one", r.out / base.out > 1.2 && r.out / base.out < 1.4, `${(r.out / base.out).toFixed(3)}x`);
});
/* a tenth language, a second cjk one, so the mix of scripts changes and the estimate must still track the weighting */
await T.attempt("T23j", async () => {
  const r = await dryRun({ only: "docs", more: {
    it: { name: "Italiano", english: "Italian", voice: "informal (tu)", built: false, script: "latin" },
    ko: { name: "한국어", english: "Korean", voice: "polite (haeyo)", built: false, script: "cjk" } } });
  T.check("T23j the dry run with a tenth, cjk, language exits 0 and plans ten", r.code === 0 && r.count === 10 && r.langs.size === 10 && r.langs.has("ko"), `exit ${r.code}; ${[...r.langs].join(",")}`);
  sensible("T23j2", r);
});
await T.attempt("T23g", async () => {
  const r = await dryRun({ only: "docs", more: { it: { name: "Italiano", english: "Italian", voice: "informal (tu)", built: false, script: "latin" } } });
  T.check("T23g the dry run with a ninth language exits 0", r.code === 0, `exit ${r.code}`);
  T.check("T23h the language count follows languages.json: nine, with it in the plan", r.count === 9 && r.langs.size === 9 && r.langs.has("it"), `${[...r.langs].join(",")}`);
  sensible("T23i", r);
});
/* #180: the estimate before a run (dry run) includes the items an earlier run kept for their answer, since the run will send
   them again. An already-kept section and key (a real hash, no count: the layout before #180) are due; the estimate is
   that of the same items due by a changed hash, which is what the plan counts today for those */
await T.attempt("R180h", async () => {
  const dry = async (mutate) => {
    const fx = mkFixture({ keys: 20 }), fake = await startFake();
    try {
      mutate(fx);
      const r = await runTool(fx, argsFor(fx, fake, "--langs", "de", "--dry-run"));
      const ids = [...r.out.matchAll(/^\s+((?:docs|site)\/\S+@de)\s/gm)].map((m) => m[1]);
      return { r, ids, plan: /^plan: (\d+) item/m.exec(r.out), est: /^estimate: .*$/m.exec(r.out), posts: fake.posts };
    } finally { await fake.close(); fx.cleanup(); }
  };
  const editDe = (fx, file, fn) => { const f = fx.at(file), j = JSON.parse(readFileSync(f, "utf8")); fn(j); writeFileSync(f, JSON.stringify(j)); };
  const stale = (fx) => { /* the same two items due by a changed hash */
    editDe(fx, "assets/docs-i18n/de/readme.json", (j) => { j.sections.find((x) => x.id === "top").en = "0123456789abcdef"; });
    editDe(fx, "tools/i18n/state/de.json", (j) => { j.catalogue.k003 = "0123456789abcdef"; j.kept = []; });
  };
  const nothing = await dry((fx) => fx.translated("de"));
  const kept = await dry((fx) => fx.translated("de", { kept: ["readme/top", "k003"] }));
  const due = await dry((fx) => { fx.translated("de"); stale(fx); });
  T.exit("R180h the dry run over a fully translated checkout exits 0, nothing due", nothing.r, 0);
  T.check("R180h control: a checkout with no kept item plans no item", !!nothing.plan && nothing.plan[1] === "0" && nothing.posts === 0, nothing.plan ? `${nothing.plan[1]} items` : "no plan line");
  T.exit("R180h the dry run over an already-kept section and key exits 0, sending nothing", kept.r, 0);
  T.check("R180h the plan lists the kept section and the kept key's chunk: they will be sent again", kept.ids.includes("docs/readme/top@de") && kept.ids.some((i) => i.startsWith("site/de/")) && !!kept.plan && kept.plan[1] === "2", `${kept.ids.join(",")}; plan ${kept.plan && kept.plan[0]}`);
  T.check("R180h the estimate counts them: the same as for the same two items due by a changed hash, and above that of nothing due", !!kept.est && !!due.est && kept.est[0] === due.est[0] && !!nothing.est && kept.est[0] !== nothing.est[0], `kept ${kept.est && kept.est[0]} | due ${due.est && due.est[0]} | nothing ${nothing.est && nothing.est[0]}`);
  T.check("R180h and the dry run sent nothing", kept.posts === 0 && due.posts === 0, `${kept.posts} posts`);
});
/* #179 (decision note 2.4 and 2.6, P7 and P8): after the migration the job does not send again what it already holds, and the
   committed tree's plan is the five converted keys for ar and nothing in the catalogues of the others */
await T.attempt("P7m no resend after migration", async () => {
  const fx = mkFixture({ keys: 20 }), fake = await startFake();
  try {
    fx.translated("de");
    /* the English now holds a plural key; de holds its two forms with the hash of both, as the migration leaves it */
    fx.setKey(PL_KEY, PL_EN);
    const cat = fx.read("assets/i18n/de.json"), st = fx.read("tools/i18n/state/de.json");
    cat[PL_KEY] = { one: "{n} Ding", other: "{n} Dinge" }; st.catalogue[PL_KEY] = hash16(JSON.stringify([["one", PL_EN.one], ["other", PL_EN.other]]));
    mkdirSync(join(fx.dir, "assets/i18n"), { recursive: true });
    writeFileSync(fx.at("assets/i18n/de.json"), JSON.stringify(cat)); writeFileSync(fx.at("tools/i18n/state/de.json"), JSON.stringify(st));
    const before = snapshot(fx.dir), r = await run(fx, fake, "--langs", "de", "--only", "site");
    T.exit("P7m a run over a catalogue holding the plural key and unchanged strings exits 0", r, 0);
    T.check("P7n nothing is sent (no string key and not the plural key is due) and nothing is rewritten", r.code === 0 && fake.posts === 0 && !siteQs(fake).length && snapshot(fx.dir) === before, `${fake.posts} batches; ${snapshot(fx.dir) === before ? "unchanged" : "rewritten"}`);
    fx.setKey(PL_KEY, { one: "{n} item", other: "{n} items" });
    const r2 = await run(fx, fake, "--langs", "de", "--only", "site");
    const sent = siteQs(fake).flatMap(keysOf);
    T.check("P7o changing the English of the plural key makes it, and only it, due", r2.code === 0 && sent.join() === PL_KEY, `exit ${r2.code}; sent ${sent.join()}`);
  } finally { await fake.close(); fx.cleanup(); }
});
await T.attempt("P8a committed plan", async () => {
  const lines = [];
  const code = await runPlan({ root: REPO, args: ["--dry-run"], env: { TRANSLATE_MAX_TOKENS: "100000000" }, log: (l) => lines.push(l) });
  const site = {};
  for (const m of lines.map((l) => /^\s+site\/([\w-]+)\/\d+@\S+\s+(\d+) keys/.exec(l)).filter(Boolean)) site[m[1]] = (site[m[1]] || 0) + Number(m[2]);
  /* what is due, worked out here from the committed files: a key whose translation is missing or of the wrong kind (text
     against a plural entry), whose state holds no fingerprint of its English or an old one, or that an earlier run kept
     with attempts left. Holds for any committed tree, whatever the backlog. */
  const rd = (p) => { try { return JSON.parse(readFileSync(join(REPO, p), "utf8")); } catch { return null; } };
  const en = rd("assets/i18n/en.json"), due = {};
  for (const lang of Object.keys(rd("tools/i18n/languages.json"))) {
    const cat = rd(`assets/i18n/${lang}.json`) || {}, st = rd(`tools/i18n/state/${lang}.json`) || {}, hashes = st.catalogue || {}, kept = st.kept || [];
    const n = Object.keys(en).filter((k) => {
      const plural = typeof en[k] === "object", has = plural ? cat[k] !== null && typeof cat[k] === "object" : typeof cat[k] === "string";
      return !has || hashes[k] !== hash16(fingerprint(en[k])) || (kept.includes(k) && !((st.attempts || {})[k] >= MAX_ATTEMPTS));
    }).length;
    if (n) due[lang] = n;
  }
  T.check("P8a the dry run over the committed tree exits 0", code === 0, `exit ${code}`);
  T.check("P8b it plans, for each language, exactly the catalogue keys due in it (worked out from en.json, its catalogue and its state)", JSON.stringify(site) === JSON.stringify(due), `planned ${JSON.stringify(site)}; due ${JSON.stringify(due)}`);
});
T.done();
