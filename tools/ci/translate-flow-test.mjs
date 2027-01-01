/*
 * Test for orbit-site #125 stage 2 (the translation job), written from the specification alone (issue #125, spec
 * sections 1, 2, 2.2, 2.3 and 6, items 13 to 16 and 19 to 21). The API is the fake of tools/ci/fake-claude.mjs;
 * nothing reaches the network. The tool is run as its CLI against a scratch checkout.
 *
 *   T13 retry: a failed item is in a second batch exactly once with the failed rules in its user message; a passing
 *       second answer is written; an item that passed is never sent twice; never a third batch
 *   T14 keep English: a twice-failed section is copied from English with its hash in its own `en` and its id in
 *       source.kept; a twice-failed key equals en.json and is in state.kept; both are in the report with the rule;
 *       a kept item is not sent again while the English is unchanged
 *   T15 an errored, an expired and a refused result are kept English and reported, exit 0, the rest written
 *   T16 output shape: pages and index pass docs-i18n-shape and docs-markup; text and summary are derived per 2.3
 *       (summary cut at 170 with an ellipsis); page, section and source keys are exactly the spec's; no img/ folder
 *   T19 a batch that never ends within --timeout-minutes: exit 5 (pending), the batch id printed, NO cancel call,
 *       nothing written; the default of --timeout-minutes is 50. Exit 4: HTTP 401 and 403, no key (when not a dry
 *       run), a network failure after 3 tries, a batch that ends errored, expired or canceled
 *   T32 results are mapped back by custom_id, never by position: shuffled results map correctly; an unknown or a
 *       repeated custom_id in the results is exit 4 with nothing written
 *   T33 resume: TRANSLATE_BATCH_ID=<id> or --resume <id> submits nothing (no POST /batches), polls that batch and
 *       writes the result; a rebuilt request list that does not match the batch's ids is exit 4, nothing written
 *   T20 exit 2: English docs off shape, off the markup allow-list, or a section over 100,000 characters, before any request
 *   T21 exit 1: an unknown language, an unknown flag, a bad value, a malformed glossary or languages.json
 *
 * Review round (#125, findings 2 to 16 of the inline review):
 *   T15 (finding 6) the fake now reports the API's real request_counts, so one expired or canceled item among
 *       succeeded ones is kept English, exit 0 (T15a, T15e)
 *   T34 (2)  a resume whose English changed in place (same count, same ids) is refused: exit 4, nothing written
 *   T35 (5)  a second run while the first batch is still running submits no second batch
 *   T36 (12) a retry batch that does not end prints an id that resumes the run, round 1's results kept
 *   T37 (12) a max_tokens cut-off is retried with a larger max_tokens
 *   T38 (13) a batch whose creation answer was lost is found again, not created twice
 *   T39 (14) an errored or expired item is tried again on the next run; it is not kept for good
 *   T40 (10) a redirect from the results URL to another origin never carries the key
 *   T41 (11) a body that does not end is cut off by a limit; T42 (11) a call that never answers does not outlast
 *       --timeout-minutes
 *   T44 (fix review 2) a batch that ended after its run exited 5 is taken up on the next run, its results read, with no
 *       second batch: through this machine's record, and through the key's batch list when the record is gone
 *   T45 (fix review 6) batches.json: a record older than 29 days is not used (the API keeps results 29 days), one just
 *       under is; a file over 1 MiB is refused rather than read, one just under is read
 *   T46 (idempotency key) every custom_id carries the run's request digest, r<index>-<first 12 hex of the digest>
 *       (^r\d{4}-[0-9a-f]{12}$, at most 64 characters); the list path, with no record, adopts an ended batch only
 *       if its ids carry this run's digest: its own is adopted, another run's of the same size is not and none of
 *       its text is written
 *   T43 (15) the fake's ids for a retried chunk are the tool's, and its attempt counts go on
 *   T47 (#140) with no record, the list path looks past the newest ended batch: after an exit 5 in the retry round the
 *       newest is the smaller retry batch, and round 1's unread batch is still taken up, no second full batch
 *   T48 (#140) adopting: a foreign batch with malformed results (not JSON, no custom_id, a repeated custom_id, no
 *       results_url) is not ours, skipped, exit 0; the same faults in the run's own batch stay exit 4
 *
 *   T49 (#159 D-S1) round 1 ends after the deadline with a retryable failure: the retry batch is not created, the Exit
 *       says it was not sent and nothing was spent
 *       (all three gate; no wall-clock timing, #189)
 *
 *   R180 (#180) an item kept for its answer (rules broken after the retry, or refused) is sent again on the next run, three
 *       keeps in a row at most, the count stored beside it (the field's name is not fixed: tests go by behaviour and find
 *       the number the tool writes): a bounded retry (R180a), a success clears the count (R180c), an English change resets
 *       it (R180d), an item kept before the count existed is sent (R180e), an API failure keeps RETRY_HASH and no count
 *       (R180f), the report says attempts and whether it is sent again (R180g), the readers accept 0 to 3 and refuse
 *       the rest (R180i); the dry-run estimate is in translate-plan-test.mjs (R180h)
 *
 * Assumption (the spec leaves it open): --poll-seconds and --timeout-minutes take fractions (0.05, 0.02).
 *   P7g-l, P9g-h (#179) a plural key answered per category is written as an object; a missing or broken form keeps the key in English;
 *       a spaced hole beside Japanese is a broken rule
 *
 *   node tools/ci/translate-flow-test.mjs
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { startFake } from "./fake-claude.mjs";
import { T, REPO, swap, translateHtml, PICTURES, searchOf, mkFixture, runTool, argsFor, snapshot, reportNames, hash16, sectionHash, textOf, summaryOf, PL_KEY, PL_EN, AR, formText, pluralScript } from "./translate-fixture.mjs";

const RULE_A = /skeleton|\btags?\b|\(a\)/i, RULE_K = /holes?|placeholder|\{|\btags?\b|\(k\)/i;
const TOP = "docs/readme/top", dropStrong = (a) => { a.html = a.html.replace("<strong>", "").replace("</strong>", ""); return a; };
const noPlaceholder = (a) => { a.items = a.items.map((x) => (x.id === "k003" ? { id: x.id, text: "Du hast Elemente fällig" } : x)); return a; };

await T.attempt("T13", async () => {
  const fx = mkFixture(), fake = await startFake({ script: (cid, n, q, ans) => (cid === `${TOP}@de` && n === 1 ? { answer: dropStrong(ans) } : undefined) });
  try {
    const r = await runTool(fx, argsFor(fx, fake, "--langs", "de"));
    T.exit("T13a a run with one bad first answer exits 0", r, 0);
    T.check("T13b exactly two batches", fake.batches.length === 2, `${fake.batches.length} batches`);
    const second = fake.batches[1] ? fake.batches[1].requests : [];
    T.check("T13c the second batch holds the failed item, once, and nothing else", second.length === 1 && second[0].customId === `${TOP}@de`, JSON.stringify(second.map((q) => q.customId)));
    T.check("T13d its user message says the previous answer broke, and names the rule", !!second[0] && /previous answer broke/i.test(second[0].user) && RULE_A.test(second[0].user.split(/previous answer broke/i)[1] || ""), second[0] ? second[0].user.slice(-160) : "no request");
    T.check("T13e it carries the item again (feedback is added to it, not instead of it)", !!second[0] && second[0].user.includes("keeps your household inbox"), "item present");
    const sent = fake.sent.map((q) => q.customId), once = sent.filter((c) => c !== `${TOP}@de`);
    T.check("T13f every other item was sent exactly once", sent.length > 2 && new Set(once).size === once.length, `${sent.length} requests`);
    const p = fx.read("assets/docs-i18n/de/readme.json"), s = p.sections.find((x) => x.id === "top");
    T.check("T13g the passing second answer is written (translated, not kept)", !!s && s.html.includes("é") && s.html.includes("<strong>") && !p.source.kept.includes("top"), s ? `kept ${JSON.stringify(p.source.kept)}` : "section missing");
  } finally { await fake.close(); fx.cleanup(); }
});

await T.attempt("T14", async () => {
  const fx = mkFixture(), fake = await startFake({ script: (cid, n, q, ans) => (cid === `${TOP}@de` ? { answer: dropStrong(ans) } : cid.startsWith("site/") ? { answer: noPlaceholder(ans) } : undefined) });
  try {
    let r = await runTool(fx, argsFor(fx, fake, "--langs", "de"));
    T.exit("T14a a run where two items fail twice exits 0", r, 0);
    T.check("T14b never a third batch; each failing item sent exactly twice", fake.batches.length === 2 && fake.sent.filter((q) => q.customId === `${TOP}@de`).length === 2, `${fake.batches.length} batches`);
    const p = fx.read("assets/docs-i18n/de/readme.json"), s = p.sections.find((x) => x.id === "top"), eng = fx.pages.readme.sections.find((x) => x.id === "top");
    T.check("T14c the section is copied from English with its hash first, as `en`, no source.sections, its id in source.kept", !!s && JSON.stringify(s) === JSON.stringify({ en: sectionHash(eng), ...eng }) && !("sections" in p.source) && p.source.kept.includes("top"), s ? `kept ${JSON.stringify(p.source.kept)}` : "section missing");
    const cat = fx.read("assets/i18n/de.json"), st = fx.read("tools/i18n/state/de.json");
    T.check("T14d the key is copied from en.json and is in state.kept, its hash recorded", cat.k003 === fx.en.k003 && st.kept.includes("k003") && st.catalogue.k003 === hash16(fx.en.k003), `k003 = ${JSON.stringify(cat.k003)}`);
    const rep = fx.readReport();
    T.check("T14e the report lists the section with its rule", reportNames(rep, TOP, RULE_A), "docs/readme/top and a skeleton rule");
    T.check("T14f the report lists the key with its rule", reportNames(rep, "k003", RULE_K), "k003 and a placeholder rule");
    /* #180: a kept item is sent again on the next two runs (three attempts in all), then not while its English is unchanged */
    for (let i = 0; i < 2; i++) await runTool(fx, argsFor(fx, fake, "--langs", "de"));
    const posts = fake.posts;
    r = await runTool(fx, argsFor(fx, fake, "--langs", "de"));
    T.check("T14g after three kept attempts an item is not sent again while its English is unchanged", r.code === 0 && fake.posts === posts, `exit ${r.code}, ${fake.posts - posts} new batches`);
  } finally { await fake.close(); fx.cleanup(); }
});

await T.attempt("T15", async () => {
  const bad = { [`${TOP}@de`]: { errored: true }, "docs/readme/diagram@de": { expired: true }, "docs/guide/start@de": { refusal: true } };
  const fx = mkFixture(), fake = await startFake({ script: (cid) => bad[cid] });
  try {
    const r = await runTool(fx, argsFor(fx, fake, "--langs", "de"));
    T.exit("T15a errored, expired and refused results do not abort the run: exit 0", r, 0);
    if (r.code !== 0) return;
    const readme = fx.exists("assets/docs-i18n/de/readme.json") ? fx.read("assets/docs-i18n/de/readme.json") : null, guide = fx.exists("assets/docs-i18n/de/guide.json") ? fx.read("assets/docs-i18n/de/guide.json") : null;
    T.check("T15b each of the three is kept English in its page", !!readme && !!guide && readme.source.kept.includes("top") && readme.source.kept.includes("diagram") && guide.source.kept.includes("start"), JSON.stringify([readme && readme.source.kept, guide && guide.source.kept]));
    T.check("T15c the other items are written as translated", !!readme && !!guide && readme.sections.find((s) => s.id === "shot").html.includes("é") && guide.sections.find((s) => s.id === "long").html.includes("é") && fx.exists("assets/i18n/de.json"), "shot, long and the catalogue");
    const rep = fx.readReport();
    T.check("T15d the report lists each, with what happened", reportNames(rep, TOP, /error/i) && reportNames(rep, "docs/readme/diagram", /expire/i) && reportNames(rep, "docs/guide/start", /refus/i), "errored, expired, refused");
  } finally { await fake.close(); fx.cleanup(); }
});

await T.attempt("T15e", async () => {
  /* one canceled request among succeeded ones: the batch's counts say canceled 1, succeeded N-1 */
  const fx = mkFixture(), fake = await startFake({ script: (cid) => (cid === `${TOP}@de` ? { canceled: true } : undefined) });
  try {
    const r = await runTool(fx, argsFor(fx, fake, "--langs", "de"));
    T.exit("T15e one canceled item among succeeded ones: exit 0", r, 0);
    if (r.code !== 0) return;
    const readme = fx.read("assets/docs-i18n/de/readme.json");
    T.check("T15e the canceled item is kept English and the others are translated", readme.source.kept.includes("top") && readme.sections.find((s) => s.id === "shot").html.includes("é"), JSON.stringify(readme.source.kept));
    T.check("T15e the report lists it as canceled", reportNames(fx.readReport(), TOP, /cancel/i), "canceled");
  } finally { await fake.close(); fx.cleanup(); }
});

await T.attempt("T16", async () => {
  const fx = mkFixture(), fake = await startFake();
  try {
    const r = await runTool(fx, argsFor(fx, fake, "--langs", "de,ja"));
    T.exit("T16a a run for de and ja exits 0", r, 0);
    if (r.code !== 0) return;
    for (const lang of ["de", "ja"]) {
      const d = `assets/docs-i18n/${lang}`;
      const shape = spawnSync(process.execPath, ["tools/ci/docs-i18n-shape.mjs", d, "tools/docs-sources.json", "assets/docs"], { cwd: fx.dir, encoding: "utf8" });
      T.check(`T16b ${lang}: docs-i18n-shape accepts the written folder`, shape.status === 0, existsSync(fx.at("tools/ci/docs-i18n-shape.mjs")) ? `exit ${shape.status}: ${(shape.stdout + shape.stderr).slice(0, 200)}` : "not built yet: tools/ci/docs-i18n-shape.mjs");
      const markup = spawnSync(process.execPath, ["tools/ci/docs-markup.mjs", d], { cwd: fx.dir, encoding: "utf8" });
      T.check(`T16c ${lang}: docs-markup accepts it`, markup.status === 0, `exit ${markup.status}: ${(markup.stdout + markup.stderr).slice(0, 200)}`);
      T.check(`T16d ${lang}: no img/ folder (pictures are the English ones), every picture src as English has it`, !fx.exists(`${d}/img`) && fx.read(`${d}/readme.json`).sections.find((s) => s.id === "shot").html.includes('src="assets/docs/img/'), "img/ absent, src kept");
      const key = (o) => Object.keys(o).sort().join(",");
      const pageKeys = "c,name,path,repo,sections,slug,source,title";
      let derived = 0, cut = 0, copied = 0;
      for (const src of fx.sources) {
        const p = fx.read(`${d}/${src.slug}.json`), eng = fx.pages[src.slug];
        T.check(`T16e ${lang}/${src.slug}: page keys are the English page's plus source; source is {generated, kept}, each section's English hash is its own en (16 lower hex), and there is no source.sections`, key(p) === pageKeys && key(p.source) === "generated,kept" && p.source.generated === fx.generated && p.sections.every((s) => /^[0-9a-f]{16}$/.test(s.en)), key(p));
        T.check(`T16f ${lang}/${src.slug}: sections in English's order, with exactly en (the first field), id, title, html, summary, text, subs`, JSON.stringify(p.sections.map((s) => s.id)) === JSON.stringify(eng.sections.map((s) => s.id)) && p.sections.every((s) => key(s) === "en,html,id,subs,summary,text,title" && Object.keys(s)[0] === "en"), "section keys");
        for (const [k, s] of p.sections.entries()) {
          if (s.text === textOf(s.html) && s.summary === summaryOf(s.html) && s.en === sectionHash(eng.sections[k])) derived++;
          if (s.summary.endsWith("…") && s.summary.length <= 171) cut++;
          if (s.text === eng.sections[k].text) copied++;
        }
      }
      T.check(`T16g ${lang}: text and summary derived from the translated html (spec 2.3) in every section`, derived === 5, `${derived} of 5`);
      T.check(`T16h ${lang}: a long first paragraph gives a summary cut at 170 with an ellipsis`, cut >= 1, `${cut} cut summaries`);
      T.check(`T16i ${lang}: the English text is not copied into a translated section`, copied === 0, `${copied} sections kept the English text`);
      const idx = fx.read(`${d}/index.json`);
      T.check(`T16j ${lang}: index.json is {generated: English's, sources: each page without html, with its source} in English's order`, key(idx) === "generated,sources" && idx.generated === fx.generated && JSON.stringify(idx.sources.map((s) => s.slug)) === JSON.stringify(fx.sources.map((s) => s.slug)) && idx.sources.every((s) => s.source && s.sections.every((x) => !("html" in x))), key(idx));
      T.check(`T16l ${lang}: each index entry's source is {generated, kept}, and its sections carry en first: the English section's hash, 16 lower hex`, idx.sources.every((s) => { const eng = fx.pages[s.slug]; return key(s.source) === "generated,kept" && s.sections.length === eng.sections.length && s.sections.every((x, k) => Object.keys(x)[0] === "en" && x.en === sectionHash(eng.sections[k]) && /^[0-9a-f]{16}$/.test(x.en)); }), JSON.stringify(idx.sources.map((s) => Object.keys(s.source))));
      const cat = fx.read(`assets/i18n/${lang}.json`), st = fx.read(`tools/i18n/state/${lang}.json`);
      T.check(`T16k ${lang}: the catalogue has en.json's keys, the state the same keys and an empty kept`, JSON.stringify(Object.keys(cat)) === JSON.stringify(Object.keys(fx.en)) && JSON.stringify(Object.keys(st.catalogue)) === JSON.stringify(Object.keys(fx.en)) && st.kept.length === 0, `${Object.keys(cat).length} keys`);
    }
  } finally { await fake.close(); fx.cleanup(); }
});

await T.attempt("T19", async () => {
  const same = async (label, fake, fx, args, want, opts) => {
    const before = snapshot(fx.dir);
    const r = await runTool(fx, argsFor(fx, fake, ...args), opts);
    T.exit(`${label}: exit ${want}`, r, want);
    T.check(`${label}: no output file was touched`, !r.notBuilt && snapshot(fx.dir) === before, "the checkout's data changed");
    return r;
  };
  { const fx = mkFixture(), fake = await startFake({ never: true });
    try {
      const r = await same("T19a a batch that never ends within --timeout-minutes", fake, fx, ["--langs", "de", "--timeout-minutes", "0.02"], 5);
      const id = fake.batches[0] && fake.batches[0].id;
      T.check("T19b the batch id is printed", !!id && (r.out + r.err).includes(id), `id ${id}; ${(r.out + r.err).trim().split("\n").slice(-2).join(" | ").slice(0, 160)}`);
      T.check("T19c the batch is NOT cancelled (no POST .../cancel)", fake.cancels.length === 0 && !!id, `${fake.cancels.length} cancels`);
      T.check("T19d no report claims success: no assets/i18n/de.json, no docs-i18n/de", !fx.exists("assets/i18n/de.json") && !fx.exists("assets/docs-i18n/de"), "nothing written");
    } finally { await fake.close(); fx.cleanup(); } }
  { /* the default timeout is 50 minutes: parseArgs' own default, since a test cannot wait that long */
    const { parseArgs } = await import(pathToFileURL(join(REPO, "tools/ci/translate.mjs")).href);
    const o = parseArgs([], {});
    T.check("T19e --timeout-minutes defaults to 50", o.timeoutMinutes === 50, `parseArgs([]).timeoutMinutes = ${o.timeoutMinutes}`); }
  for (const status of [401, 403]) {
    const fx = mkFixture(), fake = await startFake({ status });
    try { await same(`T19f HTTP ${status}`, fake, fx, ["--langs", "de"], 4); } finally { await fake.close(); fx.cleanup(); }
  }
  { const fx = mkFixture(), fake = await startFake();
    try {
      const r = await same("T19g no key, not a dry run", fake, fx, ["--langs", "de"], 4, { key: null });
      T.check("T19h and no request was made", !r.notBuilt && r.code === 4 && fake.requests.length === 0, `${fake.requests.length} requests`);
    } finally { await fake.close(); fx.cleanup(); } }
  { const fx = mkFixture(), fake = await startFake({ drop: 10 });
    try {
      await same("T19i a network failure", fake, fx, ["--langs", "de"], 4, { timeout: 120000 });
      T.check("T19j it was tried 3 times in all", fake.posts === 3, `${fake.posts} tries`);
    } finally { await fake.close(); fx.cleanup(); } }
  for (const endAs of ["errored", "expired", "canceled"]) {
    const fx = mkFixture(), fake = await startFake({ endAs });
    try { await same(`T19k a batch that ends ${endAs}`, fake, fx, ["--langs", "de"], 4); } finally { await fake.close(); fx.cleanup(); }
  }
});

await T.attempt("T32", async () => {
  { const fx = mkFixture(), fake = await startFake({ corrupt: "shuffle" });
    try {
      const r = await runTool(fx, argsFor(fx, fake, "--langs", "de"));
      T.exit("T32a results returned in reverse order: exit 0", r, 0);
      const readme = fx.exists("assets/docs-i18n/de/readme.json") ? fx.read("assets/docs-i18n/de/readme.json") : null;
      const top = readme && readme.sections.find((x) => x.id === "top"), en = fx.pages.readme.sections.find((x) => x.id === "top");
      T.check("T32b every item holds its own translation (matched by custom_id, not position)", !!top && top.html === translateHtml(en.html) && (readme.source.kept || []).length === 0, top ? "readme/top differs from its translation" : "no page written");
      const de = fx.exists("assets/i18n/de.json") ? fx.read("assets/i18n/de.json") : {};
      T.check("T32c the catalogue keys hold their own translations", Object.entries(fx.en).every(([k, v]) => de[k] === swap(v)), "catalogue");
    } finally { await fake.close(); fx.cleanup(); } }
  for (const corrupt of ["unknown", "duplicate"]) {
    const fx = mkFixture(), fake = await startFake({ corrupt });
    try {
      const before = snapshot(fx.dir);
      const r = await runTool(fx, argsFor(fx, fake, "--langs", "de"));
      T.exit(`T32d an ${corrupt} custom_id in the results: exit 4`, r, 4);
      T.check(`T32e ${corrupt}: nothing written`, !r.notBuilt && snapshot(fx.dir) === before, "the checkout's data changed");
    } finally { await fake.close(); fx.cleanup(); }
  }
});

await T.attempt("T33", async () => {
  for (const how of ["env", "flag"]) {
    const fx = mkFixture(), fake = await startFake({ never: true });
    try {
      const r1 = await runTool(fx, argsFor(fx, fake, "--langs", "de", "--timeout-minutes", "0.02"));
      T.exit(`T33a (${how}) the first run is pending: exit 5`, r1, 5);
      const id = fake.batches[0] && fake.batches[0].id;
      if (!id) { T.check(`T33a (${how}) a batch was submitted`, false, "none"); continue; }
      fake.never = false;
      const posts = fake.posts, before = snapshot(fx.dir);
      const r = how === "env" ? await runTool(fx, argsFor(fx, fake, "--langs", "de"), { env: { TRANSLATE_BATCH_ID: id } }) : await runTool(fx, argsFor(fx, fake, "--langs", "de", "--resume", id));
      T.exit(`T33b (${how}) the resume run finishes: exit 0`, r, 0);
      T.check(`T33c (${how}) it submitted nothing (no POST /v1/messages/batches)`, fake.posts === posts && fake.batches.length === 1, `${fake.posts - posts} new posts`);
      T.check(`T33d (${how}) it polled that batch`, fake.requests.some((q) => q.method === "GET" && q.path.startsWith(`/v1/messages/batches/${id}`)), "GET seen");
      T.check(`T33e (${how}) the result is written`, !r.notBuilt && snapshot(fx.dir) !== before && fx.exists("assets/i18n/de.json") && fx.exists("assets/docs-i18n/de/readme.json") && fx.read("assets/docs-i18n/de/readme.json").sections.find((x) => x.id === "top").html.includes("é"), "de written");
      T.check(`T33f (${how}) and still no cancel`, fake.cancels.length === 0, `${fake.cancels.length} cancels`);
    } finally { await fake.close(); fx.cleanup(); }
  }
  { /* the input is not the batch's commit: a section added after the batch was made */
    const fx = mkFixture(), fake = await startFake({ never: true });
    try {
      await runTool(fx, argsFor(fx, fake, "--langs", "de", "--timeout-minutes", "0.02"));
      const id = fake.batches[0] && fake.batches[0].id;
      fx.addSection("guide", { id: "later", title: "Later", subs: [], html: '<h2 id="later"><a class="anchor" href="#docs/guide/later" aria-label="Link to this heading">#</a>Later</h2>\n<p>Added after the batch was made.</p>\n' });
      fake.never = false;
      const posts = fake.posts, before = snapshot(fx.dir);
      const r = await runTool(fx, argsFor(fx, fake, "--langs", "de"), { env: { TRANSLATE_BATCH_ID: id } });
      T.exit("T33g a rebuilt request list that does not match the batch's ids: exit 4", r, 4);
      T.check("T33h nothing submitted, nothing written", !r.notBuilt && fake.posts === posts && snapshot(fx.dir) === before, `${fake.posts - posts} new posts`);
    } finally { await fake.close(); fx.cleanup(); }
  }
});

await T.attempt("T20", async () => {
  const cases = [
    ["a section with a key the shape does not have", (fx) => { fx.pages.readme.sections[0].onclick = "x"; fx.write(); }],
    ["a section html with a <script>", (fx) => fx.setSection("readme", "top", { html: fx.pages.readme.sections[0].html + "<script>alert(1)</script>" })],
    ["a section html of 100,001 characters", (fx) => fx.setSection("guide", "long", { html: '<h2 id="long"><a class="anchor" href="#docs/guide/long" aria-label="Link to this heading">#</a>Doors</h2>\n<p>' + "x ".repeat(50000) + "y</p>" })],
    ["a page that is not an object", (fx) => writeFileSync(fx.at("assets/docs/guide.json"), "[]")],
    ["a catalogue value that is not text", (fx) => { fx.en.k009 = 9; fx.write(); }],
  ];
  for (const [what, edit] of cases) {
    const fx = mkFixture(), fake = await startFake();
    try {
      edit(fx);
      const before = snapshot(fx.dir);
      const r = await runTool(fx, argsFor(fx, fake, "--langs", "de"));
      T.exit(`T20 ${what}: exit 2`, r, 2);
      T.check(`T20 ${what}: before any request, no file touched`, !r.notBuilt && fake.requests.length === 0 && snapshot(fx.dir) === before, `${fake.requests.length} requests`);
    } finally { await fake.close(); fx.cleanup(); }
  }
});

await T.attempt("T21", async () => {
  const cases = [
    ["an unknown language", ["--langs", "xx"], () => {}],
    ["a known and an unknown language", ["--langs", "de,xx"], () => {}],
    ["an unknown flag", ["--bogus"], () => {}],
    ["a value --only does not take", ["--only", "everything"], () => {}],
    ["a cap that is not a number", ["--max-tokens", "lots"], () => {}],
    ["a glossary that is not JSON", [], (fx) => writeFileSync(fx.at("tools/i18n/glossary.json"), "{")],
    ["a glossary entry with no term", [], (fx) => { fx.glossary.push({ keep: true }); fx.write(); }],
    ["a glossary entry that neither keeps nor pins", [], (fx) => { fx.glossary.push({ term: "x" }); fx.write(); }],
    ["a languages.json that is not JSON", [], (fx) => writeFileSync(fx.at("tools/i18n/languages.json"), "[")],
    ["a language with a script the tool does not know", [], (fx) => { fx.languages.de.script = "klingon"; fx.write(); }],
  ];
  for (const [what, args, edit] of cases) {
    const fx = mkFixture(), fake = await startFake();
    try {
      edit(fx);
      const before = snapshot(fx.dir);
      const r = await runTool(fx, argsFor(fx, fake, ...args));
      T.exit(`T21 ${what}: exit 1`, r, 1);
      T.check(`T21 ${what}: no request, no file touched`, !r.notBuilt && fake.requests.length === 0 && snapshot(fx.dir) === before, `${fake.requests.length} requests`);
    } finally { await fake.close(); fx.cleanup(); }
  }
});

/* ---- the review round (findings 2 to 16): each case plants one fault the review found ---- */
const idOf = (r) => { const m = /TRANSLATE_BATCH_ID=(\S+)/.exec(r.out + r.err); return m ? m[1] : ""; };

await T.attempt("T34", async () => {
  /* finding 2: the batch was made from the English of an earlier commit; one section's English is edited in place since,
     so the count and the ids still match. The translation of the OLD English must not be stamped with the new hash. */
  const fx = mkFixture(), fake = await startFake({ never: true });
  try {
    const r1 = await runTool(fx, argsFor(fx, fake, "--langs", "de", "--timeout-minutes", "0.02"));
    T.exit("T34a the first run is pending: exit 5", r1, 5);
    const id = fake.batches[0] && fake.batches[0].id;
    if (!id) return T.check("T34a a batch was submitted", false, "none");
    const top = fx.pages.readme.sections.find((x) => x.id === "top");
    fx.setSection("readme", "top", { html: top.html.replace("tidy", "calm and orderly") });
    fake.never = false;
    const posts = fake.posts, before = snapshot(fx.dir);
    const r = await runTool(fx, argsFor(fx, fake, "--langs", "de"), { env: { TRANSLATE_BATCH_ID: id } });
    const written = fx.exists("assets/docs-i18n/de/readme.json") ? fx.read("assets/docs-i18n/de/readme.json") : null;
    const stamped = written && written.sections.find((x) => x.id === "top").en === sectionHash(fx.pages.readme.sections.find((x) => x.id === "top")) && written.sections.find((x) => x.id === "top").html.includes("tidy");
    T.exit("T34b a resume whose English changed in place (same count, same ids): exit 4", r, 4);
    T.check("T34c nothing submitted, nothing written", !r.notBuilt && fake.posts === posts && snapshot(fx.dir) === before, stamped ? "the translation of the old English was stamped with the new English's hash" : `${fake.posts - posts} new posts`);
  } finally { await fake.close(); fx.cleanup(); }
});

await T.attempt("T35", async () => {
  /* finding 5: the first run left its batch running (exit 5); the next run on the same commit, with no id, must not pay
     for a second full batch */
  const fx = mkFixture(), fake = await startFake({ never: true });
  try {
    const r1 = await runTool(fx, argsFor(fx, fake, "--langs", "de", "--timeout-minutes", "0.02"));
    T.exit("T35a the first run is pending: exit 5", r1, 5);
    /* the machine's record would take the first batch up by itself (T44); without it the key's batch list is the only
       guard CI has (a runner has no cache), so the record is deleted and the list guard is what is tried */
    rmSync(join(fx.tmp, ".cache"), { recursive: true, force: true });
    const before = snapshot(fx.dir);
    const r2 = await runTool(fx, argsFor(fx, fake, "--langs", "de", "--timeout-minutes", "0.02"));
    T.check("T35b the second run submits no second batch while the first still runs", !r2.notBuilt && fake.posts === 1, `${fake.posts} batches submitted`);
    T.check("T35c and it does not claim to have finished: not exit 0, nothing written", !r2.notBuilt && r2.code !== 0 && snapshot(fx.dir) === before, `exit ${r2.code}`);
  } finally { await fake.close(); fx.cleanup(); }
});

await T.attempt("T44", async () => {
  /* fix review 2: the first run exits 5, its batch ends afterwards; the next run on the same commit must read that
     batch's results, not drop its record and pay for a second full batch. Once through the record, once with the record
     gone (a CI runner has none), through the key's list. */
  for (const [name, wipe] of [["the record", false], ["the key's batch list (no record)", true]]) {
    const fx = mkFixture(), fake = await startFake({ never: true });
    try {
      const r1 = await runTool(fx, argsFor(fx, fake, "--langs", "de", "--timeout-minutes", "0.02"));
      T.exit(`T44 (${name}) the first run is pending: exit 5`, r1, 5);
      if (wipe) rmSync(join(fx.tmp, ".cache"), { recursive: true, force: true });
      fake.never = false;
      const r2 = await runTool(fx, argsFor(fx, fake, "--langs", "de"));
      T.exit(`T44 (${name}) the batch ended in between: the next run finishes: exit 0`, r2, 0);
      T.check(`T44 (${name}) no second batch is submitted`, !r2.notBuilt && fake.posts === 1, `${fake.posts} batches submitted`);
      T.check(`T44 (${name}) the paid results are written`, fx.exists("assets/docs-i18n/de/readme.json"), "no German page");
    } finally { await fake.close(); fx.cleanup(); }
  }
});

await T.attempt("T46", async () => {
  /* the standard idempotency-key pattern: the key (the run's request digest) rides in each request's custom_id, so a batch
     found on the key's list can be told to be this run's. The form chosen here: r<index>-<12 hex of the digest>. */
  const FORM = /^r\d{4}-([0-9a-f]{12})$/;
  const ids = (fake) => fake.batches.flatMap((b) => b.requests.map((q) => q.wireId));
  /* (c) the form, and one digest for the whole run, retry batch included */
  const TOPID = "docs/readme/top";
  const fc = mkFixture(), fakeC = await startFake({ script: (cid, n, q, ans) => (cid === `${TOPID}@de` && n === 1 ? { answer: dropStrong(ans) } : undefined) });
  try {
    const r = await runTool(fc, argsFor(fc, fakeC, "--langs", "de"));
    T.exit("T46c a run with a retry batch: exit 0", r, 0);
    const all = ids(fakeC), digests = new Set(all.map((x) => (FORM.exec(x) || [])[1]));
    T.check("T46c every custom_id sent, in both batches, is r<4+ digits>-<12 hex> and at most 64 characters", fakeC.batches.length === 2 && all.length > 0 && all.every((x) => FORM.test(x) && x.length <= 64), `${all.length} ids in ${fakeC.batches.length} batches, e.g. ${JSON.stringify(all.slice(0, 2))}`);
    T.check("T46c and they all carry the same digest (the run's)", digests.size === 1 && !digests.has(undefined), `${digests.size} distinct`);
  } finally { await fakeC.close(); fc.cleanup(); }
  /* (a) the key's list, no record (a CI runner has none): an ended batch carrying this run's digest is adopted */
  const fa = mkFixture(), fakeA = await startFake({ never: true });
  try {
    const r1 = await runTool(fa, argsFor(fa, fakeA, "--langs", "de", "--timeout-minutes", "0.02"));
    T.exit("T46a the first run is pending: exit 5", r1, 5);
    rmSync(join(fa.tmp, ".cache"), { recursive: true, force: true });
    fakeA.never = false;
    const r2 = await runTool(fa, argsFor(fa, fakeA, "--langs", "de"));
    T.exit("T46a an ended batch carrying this run's digest is adopted: exit 0", r2, 0);
    T.check("T46a no second batch is submitted, and the page is written", !r2.notBuilt && fakeA.posts === 1 && fa.exists("assets/docs-i18n/de/readme.json"), `${fakeA.posts} batches submitted`);
  } finally { await fakeA.close(); fa.cleanup(); }
  /* (b) an ended batch of the same size made from other English (T34's edit in place: same count, same ids) is another
     run's: not adopted, a new batch is made from the English as it is, and none of the other batch's text is written */
  const fb = mkFixture(), fakeB = await startFake({ never: true });
  try {
    const r1 = await runTool(fb, argsFor(fb, fakeB, "--langs", "de", "--timeout-minutes", "0.02"));
    T.exit("T46b the other run is pending: exit 5", r1, 5);
    const top = fb.pages.readme.sections.find((x) => x.id === "top");
    fb.setSection("readme", "top", { html: top.html.replace("tidy", "calm and orderly") });
    rmSync(join(fb.tmp, ".cache"), { recursive: true, force: true });
    fakeB.never = false;   /* the other run's batch has ended by now, with its results unread */
    const r2 = await runTool(fb, argsFor(fb, fakeB, "--langs", "de"));
    T.exit("T46b the run finishes: exit 0", r2, 0);
    T.check("T46b the other digest's batch is not adopted: a second batch is submitted", !r2.notBuilt && fakeB.posts === 2, `${fakeB.posts} batches submitted`);
    const p = fb.exists("assets/docs-i18n/de/readme.json") ? fb.read("assets/docs-i18n/de/readme.json") : null;
    const t = p && p.sections.find((x) => x.id === "top");
    T.check("T46b none of the other batch's text is written: the top section is the translation of the English as it is", !!t && !t.html.includes("tidy") && t.html.includes(swap("calm and orderly")), t ? t.html.slice(0, 120) : "no page");
  } finally { await fakeB.close(); fb.cleanup(); }
});

await T.attempt("T45", async () => {
  /* fix review 6: ~/.cache/orbit-translate/batches.json. A bare batch id is taken only on this machine's record, so
     the record being used or not shows in whether a bare id is accepted. Records older than 29 days are pruned when
     the file is read; a file over 1 MiB is refused rather than read. */
  const DAY = 86400e3;
  const bare = async (mutate) => {
    const fx = mkFixture(), fake = await startFake({ never: true });
    try {
      const r1 = await runTool(fx, argsFor(fx, fake, "--langs", "de", "--timeout-minutes", "0.02"));
      const id = fake.batches[0] && fake.batches[0].id, file = join(fx.tmp, ".cache/orbit-translate/batches.json");
      if (r1.code !== 5 || !id || !existsSync(file)) return { setup: `first run exit ${r1.code}, id ${id || "none"}, record ${existsSync(file)}` };
      const j = JSON.parse(readFileSync(file, "utf8"));
      mutate(j, id); writeFileSync(file, JSON.stringify(j));
      fake.never = false;
      const posts = fake.posts, before = snapshot(fx.dir);
      const r = await runTool(fx, argsFor(fx, fake, "--langs", "de"), { env: { TRANSLATE_BATCH_ID: id } });
      return { r, posts: fake.posts - posts, untouched: snapshot(fx.dir) === before };
    } finally { await fake.close(); fx.cleanup(); }
  };
  const aged = (days) => (j, id) => { j[id].made = new Date(Date.now() - days * DAY).toISOString(); };
  const padded = (bytes) => (j) => { j.pad = "x".repeat(bytes); };
  const c1 = await bare(aged(28));
  T.check("T45a a record 28 days old is used: a bare id resumes it, exit 0", !c1.setup && c1.r.code === 0, c1.setup || `exit ${c1.r.code}`);
  const c2 = await bare(aged(30));
  T.check("T45b a record 30 days old is pruned: a bare id is refused (exit 1, no record), nothing submitted or written", !c2.setup && c2.r.code === 1 && /record/i.test(c2.r.out + c2.r.err) && c2.posts === 0 && c2.untouched, c2.setup || `exit ${c2.r.code}, ${c2.posts} posts`);
  const c3 = await bare(padded(900 * 1024));
  T.check("T45c a record file just under 1 MiB is read: exit 0", !c3.setup && c3.r.code === 0, c3.setup || `exit ${c3.r.code}`);
  const c4 = await bare(padded(1200 * 1024));
  T.check("T45d a record file over 1 MiB is refused, not read: a bare id is not accepted (exit 1), nothing submitted or written", !c4.setup && c4.r.code === 1 && c4.posts === 0 && c4.untouched, c4.setup || `exit ${c4.r.code}, ${c4.posts} posts`);
});

await T.attempt("T36", async () => {
  /* finding 12: round 1 ends with one item broken, the retry batch does not end: the id the run prints must resume it,
     with round 1's paid results kept */
  const fx = mkFixture(), fake = await startFake({ never: 1, script: (cid, n, q, ans) => (cid === `${TOP}@de` && n === 1 ? { answer: dropStrong(ans) } : undefined) });
  try {
    const r1 = await runTool(fx, argsFor(fx, fake, "--langs", "de", "--timeout-minutes", "0.25"));
    T.exit("T36a a retry batch that does not end: exit 5", r1, 5);
    const id = idOf(r1);
    T.check("T36b two batches were made and the run prints an id to resume", fake.batches.length === 2 && !!id, `${fake.batches.length} batches, id ${id || "none"}`);
    if (!id) return;
    fake.never = false;
    const posts = fake.posts;
    const r = await runTool(fx, argsFor(fx, fake, "--langs", "de"), { env: { TRANSLATE_BATCH_ID: id } });
    T.exit("T36c resuming with the printed id finishes the run: exit 0", r, 0);
    T.check("T36d it submitted nothing", !r.notBuilt && fake.posts === posts, `${fake.posts - posts} new posts`);
    const p = fx.exists("assets/docs-i18n/de/readme.json") ? fx.read("assets/docs-i18n/de/readme.json") : null;
    T.check("T36e round 1's results are kept (shot translated) and the retried item is translated too (top)", !!p && p.sections.find((x) => x.id === "shot").html.includes("é") && p.sections.find((x) => x.id === "top").html.includes("é") && !p.source.kept.includes("top"), p ? `kept ${JSON.stringify(p.source.kept)}` : "no page");
  } finally { await fake.close(); fx.cleanup(); }
});

await T.attempt("T37", async () => {
  /* finding 12: an answer cut off at max_tokens is asked again with room for more, not with the same limit */
  const fx = mkFixture(), fake = await startFake({ script: (cid, n) => (cid === `${TOP}@de` && n === 1 ? { cutoff: true } : undefined) });
  try {
    const r = await runTool(fx, argsFor(fx, fake, "--langs", "de"));
    T.exit("T37a a cut-off first answer, a good second one: exit 0", r, 0);
    const tries = fake.sent.filter((q) => q.customId === `${TOP}@de`);
    T.check("T37b the item was sent twice", tries.length === 2, `${tries.length} times`);
    T.check("T37c the second request has a larger max_tokens than the first", tries.length === 2 && tries[1].params.max_tokens > tries[0].params.max_tokens, tries.map((q) => q.params.max_tokens).join(" then "));
  } finally { await fake.close(); fx.cleanup(); }
});

await T.attempt("T38", async () => {
  /* finding 13: the API made the batch but the answer was lost on the way; the retry must find that batch, not make a second */
  const fx = mkFixture(), fake = await startFake({ lose: 1 });
  try {
    const r = await runTool(fx, argsFor(fx, fake, "--langs", "de"), { timeout: 120000 });
    T.exit("T38a a lost answer to the batch's creation: the run finishes, exit 0", r, 0);
    T.check("T38b exactly one batch exists (the retry found the one already made)", fake.batches.length === 1, `${fake.batches.length} batches, ${fake.posts} posts`);
  } finally { await fake.close(); fx.cleanup(); }
});

await T.attempt("T39", async () => {
  /* finding 14: an errored item (an expired or canceled one is the same kind of trouble) is the API's trouble, not the text's: the next run on the same English tries it again */
  let fail = true;
  const fx = mkFixture(), fake = await startFake({ script: (cid) => (fail && cid === `${TOP}@de` ? { errored: true } : fail && cid === "site/de/2@de" ? { errored: true } : undefined) });
  try {
    let r = await runTool(fx, argsFor(fx, fake, "--langs", "de"));
    T.exit("T39a a run with one errored section and one errored chunk: exit 0", r, 0);
    const n1 = fake.sent.length;
    fail = false;
    r = await runTool(fx, argsFor(fx, fake, "--langs", "de"));
    T.exit("T39b the next run, the same English: exit 0", r, 0);
    const again = fake.sent.slice(n1).map((q) => q.customId);
    T.check("T39c the errored section is sent again", again.includes(`${TOP}@de`), JSON.stringify(again));
    T.check("T39d the errored chunk is sent again", again.some((c) => c.startsWith("site/de/")), JSON.stringify(again));
    const p = fx.exists("assets/docs-i18n/de/readme.json") ? fx.read("assets/docs-i18n/de/readme.json") : null, st = fx.exists("tools/i18n/state/de.json") ? fx.read("tools/i18n/state/de.json") : null;
    T.check("T39e both are translated now, nothing kept", !!p && !!st && p.sections.find((x) => x.id === "top").html.includes("é") && !p.source.kept.length && st.kept.length === 0, p ? `kept ${JSON.stringify(p.source.kept)} / ${st && st.kept.length} keys` : "no page");
  } finally { await fake.close(); fx.cleanup(); }
});

await T.attempt("T40", async () => {
  /* finding 10: the results URL answers with a redirect to another origin; the key is a custom header and fetch keeps it
     across origins unless told not to follow */
  const seen = [];
  const other = createServer((req, res) => { seen.push(req.headers); res.writeHead(200, { "content-type": "application/x-jsonl" }); res.end("\n"); });
  await new Promise((ok) => other.listen(0, "127.0.0.1", ok));
  const fx = mkFixture(), fake = await startFake({ redirectResults: `http://127.0.0.1:${other.address().port}/stolen` });
  try {
    const before = snapshot(fx.dir);
    const r = await runTool(fx, argsFor(fx, fake, "--langs", "de"));
    const leaked = seen.filter((h) => h["x-api-key"]);
    T.check("T40a the other origin never receives the x-api-key header", !r.notBuilt && leaked.length === 0, `${leaked.length} of ${seen.length} requests carried the key`);
    T.check("T40b and the run does not go on with what the other origin answered: not exit 0, nothing written", !r.notBuilt && r.code !== 0 && snapshot(fx.dir) === before, `exit ${r.code}`);
  } finally { await fake.close(); await new Promise((ok) => { other.closeAllConnections?.(); other.close(ok); }); fx.cleanup(); }
});

await T.attempt("T41", async () => {
  /* finding 11: a body from outside has a limit. The fake sends 256 MiB that never forms a result; a limit stops reading
     well before that (the limit's own size is the tool's to choose, under 256 MiB) */
  for (const what of ["results", "status"]) {
    const fx = mkFixture(), fake = await startFake({ flood: what });
    try {
      const before = snapshot(fx.dir);
      const r = await runTool(fx, argsFor(fx, fake, "--langs", "de"), { timeout: 120000 });
      T.check(`T41 a ${what} body that does not end: the tool hangs up before the end`, !r.notBuilt && fake.flooded.aborted, `${Math.round(fake.flooded.sent / 1048576)} MiB written, aborted ${fake.flooded.aborted}`);
      T.exit(`T41 a ${what} body that does not end: exit 4`, r, 4);
      T.check(`T41 ${what}: nothing written`, !r.notBuilt && snapshot(fx.dir) === before, "files changed");
    } finally { await fake.close(); fx.cleanup(); }
  }
});

await T.attempt("T42", async () => {
  /* finding 11: a poll the API never answers must not outlast --timeout-minutes (the batch is left running: exit 5) */
  const fx = mkFixture(), fake = await startFake({ hang: "status" });
  try {
    const r = await runTool(fx, argsFor(fx, fake, "--langs", "de", "--timeout-minutes", "0.02"), { timeout: 20000 });
    T.exit("T42a a status call that never answers, --timeout-minutes 0.02: exit 5", r, 5);
    const id = fake.batches[0] && fake.batches[0].id;
    T.check("T42b the batch id is printed and the batch is not cancelled", !r.notBuilt && !!id && (r.out + r.err).includes(id) && fake.cancels.length === 0, `id ${id}`);
  } finally { await fake.close(); fx.cleanup(); }
});

await T.attempt("T43", async () => {
  /* finding 15: the fake names a retried chunk as the tool does, so a script sees attempt 1 then 2 for it */
  const calls = [];
  const noHole = (a) => { a.items = a.items.map((x) => (x.id === "k003" ? { id: x.id, text: "Du hast Elemente fällig" } : x)); return a; };
  const fx = mkFixture(), fake = await startFake({ script: (cid, n, q, ans) => { calls.push(`${cid}#${n}`); return cid.startsWith("site/de/1@") && n === 1 ? { answer: noHole(ans) } : undefined; } });
  try {
    const r = await runTool(fx, argsFor(fx, fake, "--langs", "de", "--only", "site"));
    T.exit("T43a a run where one key of the first chunk fails once: exit 0", r, 0);
    const planned = [...r.out.matchAll(/^\s+(site\/\S+@de)\s/gm)].map((m) => m[1]);
    const sent1 = fake.batches[0] ? fake.batches[0].requests.map((q) => q.customId) : [];
    T.check("T43b the ids the fake gives the first batch are the ids the tool plans", planned.length === 3 && JSON.stringify(planned) === JSON.stringify(sent1), `tool ${planned.join(",")}; fake ${sent1.join(",")}`);
    T.check("T43c the retry of the chunk is that chunk's attempt 2", calls.includes("site/de/1@de#1") && calls.includes("site/de/1@de#2"), calls.filter((c) => c.startsWith("site/de/1@")).join(" "));
  } finally { await fake.close(); fx.cleanup(); }
});

await T.attempt("T47", async () => {
  /* #140: with no record, the list path must not look only at the newest ended batch. Round 1 is made and paid for, its
     retry batch does not end in time (exit 5); both end afterwards, the retry batch (one request) being the newest. The
     next run, with no record, must take up round 1's batch (full size) and not pay for a second full batch. */
  const fx = mkFixture(), fake = await startFake({ never: 1, script: (cid, n, q, ans) => (cid === `${TOP}@de` && n === 1 ? { answer: dropStrong(ans) } : undefined) });
  try {
    const r1 = await runTool(fx, argsFor(fx, fake, "--langs", "de", "--timeout-minutes", "0.25"));
    T.exit("T47a round 1 ends with one item broken, the retry batch does not end: exit 5", r1, 5);
    const full = fake.batches[0] ? fake.batches[0].requests.length : 0;
    T.check("T47b two batches exist, the retry (the newest) smaller than round 1", fake.batches.length === 2 && fake.batches[1].requests.length < full, `${fake.batches.map((b) => b.requests.length).join(" then ")} requests`);
    rmSync(join(fx.tmp, ".cache"), { recursive: true, force: true });
    fake.never = false;   /* both batches have ended by now, the newest being the retry batch */
    const r2 = await runTool(fx, argsFor(fx, fake, "--langs", "de"));
    T.exit("T47c the next run, no record: exit 0", r2, 0);
    const fulls = fake.batches.filter((b) => b.requests.length === full).length;
    T.check("T47d round 1's unread batch is taken up: no second full-size batch is submitted", !r2.notBuilt && fulls === 1, `${fulls} full-size batches of ${fake.batches.length}: ${fake.batches.map((b) => b.requests.length).join(", ")}`);
    const p = fx.exists("assets/docs-i18n/de/readme.json") ? fx.read("assets/docs-i18n/de/readme.json") : null;
    T.check("T47e the paid results are written (shot translated, top translated by its retry, nothing kept)", !!p && p.sections.find((x) => x.id === "shot").html.includes("é") && p.sections.find((x) => x.id === "top").html.includes("é") && !p.source.kept.includes("top"), p ? `kept ${JSON.stringify(p.source.kept)}` : "no page");
  } finally { await fake.close(); fx.cleanup(); }
});

await T.attempt("T48", async () => {
  /* #140: while adopting an ended batch found on the key's list (no record), a batch whose results are malformed is not
     this run's: skipped, a batch is made, exit 0. The same malformed results in a batch this run made (or resumed) stay exit 4. */
  const HOW = { notjson: "a line that is not JSON", nocustomid: "a line with no custom_id", duplicate: "a repeated custom_id", nourl: "no results_url" };
  for (const [how, what] of Object.entries(HOW)) {
    /* adopting: a foreign (or unread) batch of the right size, malformed, found on the list */
    const fx = mkFixture(), fake = await startFake({ never: true, corrupt: how });
    try {
      const r1 = await runTool(fx, argsFor(fx, fake, "--langs", "de", "--timeout-minutes", "0.02"));
      T.exit(`T48 (${how}) the malformed batch is made and left running: exit 5`, r1, 5);
      rmSync(join(fx.tmp, ".cache"), { recursive: true, force: true });
      fake.never = false; fake.corrupt = "";   /* it has ended, malformed; batches made from now on are sound */
      const r2 = await runTool(fx, argsFor(fx, fake, "--langs", "de"));
      T.exit(`T48 (${how}) adopting a batch with ${what} is treated as not ours, not exit 4: exit 0`, r2, 0);
      T.check(`T48 (${how}) a batch of this run's own is made (2 submitted) and its page written`, !r2.notBuilt && fake.posts === 2 && fx.exists("assets/docs-i18n/de/readme.json"), `${fake.posts} batches submitted`);
    } finally { await fake.close(); fx.cleanup(); }
    /* not adopting: the run's own batch with the same fault is still exit 4, nothing written */
    const fy = mkFixture(), fakeY = await startFake({ corrupt: how });
    try {
      const before = snapshot(fy.dir);
      const r = await runTool(fy, argsFor(fy, fakeY, "--langs", "de"));
      T.exit(`T48 (${how}, control) the run's own batch with ${what}: exit 4`, r, 4);
      T.check(`T48 (${how}, control) nothing written`, !r.notBuilt && snapshot(fy.dir) === before, "files changed");
    } finally { await fakeY.close(); fy.cleanup(); }
  }
});

const t49 = async (withMessage) => {
  /* #159 D-S1: round 1 ends with one retryable failure and less than one poll interval is left before the deadline. The
     retry round must not be sent: one batch is created, the run stops with an Exit saying the retry batch was not sent and
     nothing was spent. No wall-clock timing (#189): the fake ends the batch on its first poll, which is made before any
     sleep, and the poll interval (3600 s) is longer than the whole default deadline (50 min = 3000 s), so "less than one
     poll left" is true by arithmetic however slow the runner is. */
  const fx = mkFixture(), fake = await startFake({ script: (cid, n, q, ans) => (cid === `${TOP}@de` && n === 1 ? { answer: dropStrong(ans) } : undefined) });
  try {
    const r = await runTool(fx, ["--api-base", fake.url, "--report", fx.report, "--poll-seconds", "3600", "--langs", "de"]);
    if (!withMessage) {
      T.check("T49a round 1 ended after the deadline with a retryable failure: create is called once, not twice", !r.notBuilt && fake.posts === 1 && fake.batches.length === 1, `${fake.posts} batches created`);
      T.check("T49b the run stops with a non-zero exit", !r.notBuilt && r.code !== 0 && r.code !== null, `exit ${r.code}`);
      return;
    }
    const out = `${r.out || ""}${r.err || ""}`;
    T.check("T49c the message says the retry batch was not sent and nothing was spent", /retry batch (was )?not sent/i.test(out) && /nothing (was )?spent/i.test(out), out.slice(-300));
  } finally { await fake.close(); fx.cleanup(); }
};
await T.attempt("T49", async () => { await t49(false); await t49(true); });

/* ---- #180: an item kept for its answer (rules broken after the retry, or refused) is sent again on the next run, 3 runs
   in a row at most; the count is stored beside the item. The field's name is the spec's to leave open, so these cases go by
   behaviour (what the next run sends, what the report says) and, for the readers, find the stored count in the files the
   tool writes (the number that appears there once an item is kept) instead of naming it ---- */
const KEYS180 = (q) => (q.item && q.item.items || []).map((x) => x.id);
const leaves180 = (j, p = []) => (j && typeof j === "object" ? Object.entries(j).flatMap(([k, v]) => leaves180(v, [...p, k])) : [{ path: p, v: j }]);
const nums180 = (j) => leaves180(j).filter((x) => typeof x.v === "number");
const FILES180 = { state: "tools/i18n/state/de.json", page: "assets/docs-i18n/de/readme.json", index: "assets/docs-i18n/de/index.json" };
/* a checkout and a fake whose answers for the readme top section and the first catalogue chunk (holding k003) follow ctx.how */
async function ctx180(how = "rules") {
  const ctx = { how, fx: mkFixture({ keys: 20 }) };
  ctx.fake = await startFake({ script: (cid, n, q, ans) => {
    if (ctx.how === "ok" || (cid !== `${TOP}@de` && cid !== "site/de/1@de")) return undefined;
    if (ctx.how === "refusal") return { refusal: true };
    if (ctx.how === "errored") return { errored: true };
    return { answer: cid === `${TOP}@de` ? dropStrong(ans) : noPlaceholder(ans) };
  } });
  ctx.close = async () => { await ctx.fake.close(); ctx.fx.cleanup(); };
  /* one run for de; what it sent of the top section and of k003 */
  ctx.go = async () => {
    const from = ctx.fake.sent.length, r = await runTool(ctx.fx, argsFor(ctx.fx, ctx.fake, "--langs", "de")), qs = ctx.fake.sent.slice(from);
    return { r, qs, top: qs.some((q) => q.customId === `${TOP}@de`), key: qs.some((q) => q.customId.startsWith("site/") && KEYS180(q).includes("k003")) };
  };
  ctx.nums = () => Object.fromEntries(Object.entries(FILES180).map(([n, f]) => [n, ctx.fx.exists(f) ? nums180(ctx.fx.read(f)) : []]));
  return ctx;
}
const only180 = (ns, want) => ["state", "page"].every((f) => ns[f].length >= 1 && ns[f].every((x) => x.v === want));
const same180 = (got, want) => JSON.stringify(got) === JSON.stringify(want);

/* points 1, 2: broken rules and a refusal count the same: sent on runs 1 to 3, not on run 4 or after */
for (const how of ["rules", "refusal"]) await T.attempt(`R180a ${how}`, async () => {
  const c = await ctx180(how);
  try {
    const sends = [], counts = [];
    for (let i = 1; i <= 5; i++) { const g = await c.go(); T.exit(`R180a (${how}) run ${i} exits 0`, g.r, 0); sends.push(g); counts.push(c.nums()); }
    T.check(`R180a (${how}) the section is sent on runs 1, 2 and 3 and on neither run 4 nor run 5 (kept three times in a row)`, same180(sends.map((s) => s.top), [true, true, true, false, false]), JSON.stringify(sends.map((s) => s.top)));
    T.check(`R180a (${how}) the key k003 is sent on runs 1, 2 and 3 and on neither run 4 nor run 5`, same180(sends.map((s) => s.key), [true, true, true, false, false]), JSON.stringify(sends.map((s) => s.key)));
    T.check(`R180a (${how}) a count of 1 is stored after the first keep, in the state and in the page, 2 after the second, 3 after the third, and it stays 3 while the item is skipped`, [1, 2, 3, 3, 3].every((n, i) => only180(counts[i], n)), JSON.stringify(counts.map((x) => [x.state.length, x.page.length, ...new Set([...x.state, ...x.page].map((y) => y.v))])));
    const p = c.fx.exists(FILES180.page) ? c.fx.read(FILES180.page) : null, st = c.fx.exists(FILES180.state) ? c.fx.read(FILES180.state) : null;
    T.check(`R180a (${how}) the skipped item stays English and kept, as today`, !!p && !!st && p.source.kept.includes("top") && st.kept.includes("k003") && st.catalogue.k003 === hash16(c.fx.en.k003), p ? `kept ${JSON.stringify(p.source.kept)}` : "no page");
  } finally { await c.close(); }
});

/* point 2: a later success clears the count */
await T.attempt("R180c", async () => {
  const c = await ctx180("rules");
  try {
    await c.go(); await c.go();
    c.how = "ok";
    const g = await c.go(), g2 = await c.go();
    T.exit("R180c the run after two keeps, answered well this time, exits 0", g.r, 0);
    T.check("R180c the kept items are sent on that run", g.top && g.key, `top ${g.top}, k003 ${g.key}`);
    const p = c.fx.read(FILES180.page), st = c.fx.read(FILES180.state), ns = c.nums();
    T.check("R180c both are translated now, nothing kept", p.sections.find((x) => x.id === "top").html.includes("é") && !p.source.kept.length && !st.kept.length && st.catalogue.k003 === hash16(c.fx.en.k003), `kept ${JSON.stringify(p.source.kept)} / ${st.kept.length} keys`);
    T.check("R180c a translated item has no count: no number is left in the state, the page or the index", !ns.state.length && !ns.page.length && !ns.index.length, JSON.stringify(ns));
    T.check("R180c the next run sends neither again", !g2.top && !g2.key, `top ${g2.top}, k003 ${g2.key}`);
  } finally { await c.close(); }
});

/* point 2: a change to the English resets the count: three more runs, not one */
await T.attempt("R180d", async () => {
  const c = await ctx180("rules");
  try {
    for (let i = 0; i < 4; i++) await c.go();
    c.fx.setSection("readme", "top", { html: c.fx.pages.readme.sections.find((x) => x.id === "top").html.replace("tidy", "calm and orderly") });
    c.fx.setKey("k003", "You have {n} items waiting");
    const sends = [];
    for (let i = 5; i <= 8; i++) { const g = await c.go(); sends.push(g); if (i === 5) T.check("R180d after the English changed, the first keep stores a count of 1 again (not 4)", only180(c.nums(), 1), JSON.stringify(c.nums())); }
    T.check("R180d the changed section is sent on three runs in a row after its English changed, then skipped", same180(sends.map((s) => s.top), [true, true, true, false]), JSON.stringify(sends.map((s) => s.top)));
    T.check("R180d the changed key k003 is sent on three runs in a row after its English changed, then skipped", same180(sends.map((s) => s.key), [true, true, true, false]), JSON.stringify(sends.map((s) => s.key)));
  } finally { await c.close(); }
});

/* point 3: an item kept before this change (a real hash, no count) is sent on the next run */
for (const how of ["rules", "ok"]) await T.attempt(`R180e ${how}`, async () => {
  const c = await ctx180(how);
  try {
    c.fx.translated("de", { kept: ["readme/top", "k003"] });
    const g = await c.go();
    T.exit(`R180e (${how}) the run over an already-kept section and key exits 0`, g.r, 0);
    T.check(`R180e (${how}) the already-kept section is sent`, g.top, `sent ${JSON.stringify(g.qs.map((q) => q.customId))}`);
    T.check(`R180e (${how}) the already-kept key k003 is sent, alone in its chunk`, g.qs.some((q) => q.customId.startsWith("site/") && same180(KEYS180(q), ["k003"])), `sent ${JSON.stringify(g.qs.map((q) => [q.customId, KEYS180(q)]))}`);
    T.check(`R180e (${how}) nothing else is sent`, g.qs.length >= 2 && g.qs.every((q) => q.customId === `${TOP}@de` || (q.customId.startsWith("site/") && same180(KEYS180(q), ["k003"]))), JSON.stringify(g.qs.map((q) => q.customId)));
    const p = c.fx.read(FILES180.page), ns = c.nums();
    if (how === "ok") T.check("R180e (ok) answered well, both are translated and carry no count", !p.source.kept.length && p.sections.find((x) => x.id === "top").html.includes("é") && !ns.state.length && !ns.page.length, `kept ${JSON.stringify(p.source.kept)}, numbers ${JSON.stringify(ns)}`);
    else T.check("R180e (rules) kept again, the count is 1: it started at 0", only180(ns, 1), JSON.stringify(ns));
  } finally { await c.close(); }
});

/* point 4: an item the API failed is sent again on every run and never counted */
await T.attempt("R180f", async () => {
  const c = await ctx180("errored");
  try {
    const sends = [];
    for (let i = 1; i <= 5; i++) sends.push(await c.go());
    T.check("R180f an errored section and chunk are sent on each of five runs (no budget for the API's trouble)", sends.every((s) => s.top && s.key), JSON.stringify(sends.map((s) => [s.top, s.key])));
    const p = c.fx.read(FILES180.page), st = c.fx.read(FILES180.state), ns = c.nums();
    T.check("R180f the section and the key hold the retry hash, as today", p.sections.find((x) => x.id === "top").en === "0000000000000000" && st.catalogue.k003 === "0000000000000000", `${p.sections.find((x) => x.id === "top").en} / ${st.catalogue.k003}`);
    T.check("R180f and no count is stored for them", !ns.state.length && !ns.page.length && !ns.index.length, JSON.stringify(ns));
  } finally { await c.close(); }
});

/* point 5: the report names each kept item's attempts and whether the next run sends it again */
await T.attempt("R180g", async () => {
  const c = await ctx180("rules");
  try {
    const AGAIN = /sent again|will be (sent|retried|tried)|retried?\b|next run|\btrue\b/i, STOP = /not (be )?(sent|retried|tried)|no more|skipp|will not|won't|exhaust|no further|\bfalse\b|gives? up|until (its |the )?English changes/i;
    const about = (rep, token) => {
      const flat = (v) => (Array.isArray(v) ? v.flatMap(flat) : v && typeof v === "object" ? Object.values(v).flatMap(flat) : [String(v)]), out = [];
      for (const e of Array.isArray(rep.kept) ? rep.kept : []) { const t = flat(e); if (t.some((x) => x.includes(token))) out.push(t.join(" | ")); }
      for (const l of String(rep.summary || "").split("\n")) if (l.includes(token)) out.push(l);
      return out.map((t) => t.split("docs/readme/top").join(" ").split("site/de/1").join(" ").split("@de").join(" "));
    };
    for (const n of [1, 2, 3]) {
      const g = await c.go();
      T.exit(`R180g run ${n} exits 0`, g.r, 0);
      const rep = c.fx.readReport();
      for (const [what, token] of [["the section", "docs/readme/top"], ["the key k003", "k003"]]) {
        const ts = about(rep, token), digit = new RegExp(`\\b${n}\\b`);
        T.check(`R180g after keep ${n} the report says ${what} has had ${n} attempt${n > 1 ? "s" : ""}`, ts.some((t) => digit.test(t)), JSON.stringify(ts).slice(0, 240));
        if (n < 3) T.check(`R180g after keep ${n} the report says the next run will send ${what} again`, ts.some((t) => digit.test(t) && AGAIN.test(t) && !STOP.test(t)), JSON.stringify(ts).slice(0, 240));
        else T.check(`R180g after keep 3 the report says the next run will not send ${what} again`, ts.some((t) => digit.test(t) && STOP.test(t)), JSON.stringify(ts).slice(0, 240));
      }
    }
  } finally { await c.close(); }
});

/* point 7: what reads the state and the pages accepts a count of 0 to 3 and refuses any other. The field's name is not
   fixed here: it is found as the number the tool itself writes once it keeps an item (a count of 1), in the state, the
   page and the index, and each case rewrites that number */
await T.attempt("R180i", async () => {
  const { stateProblems, catalogueProblems } = await import(pathToFileURL(join(REPO, "tools/i18n/lib.mjs")).href);
  const c = await ctx180("rules");
  try {
    const g = await c.go();
    T.exit("R180i a run that keeps the section and k003 exits 0", g.r, 0);
    const where = Object.fromEntries(Object.entries(FILES180).map(([n, f]) => [n, { file: f, paths: nums180(c.fx.read(f)).map((x) => x.path) }]));
    const found = ["state", "page"].every((n) => where[n].paths.length >= 1);
    T.check("R180i the tool writes a number beside the kept item in the state file and in the page (its count)", found, `numbers found: state ${where.state.paths.length}, page ${where.page.paths.length}, index ${where.index.paths.length}`);
    const setAt = (j, path, v) => { let o = j; for (const k of path.slice(0, -1)) o = o[k]; o[path[path.length - 1]] = v; };
    const withValue = (v) => {
      const out = {};
      for (const [n, w] of Object.entries(where)) { const j = JSON.parse(JSON.stringify(c.fx.read(w.file))); for (const p of w.paths) setAt(j, p, v); out[n] = j; }
      return out;
    };
    const cat = c.fx.read("assets/i18n/de.json");
    const stateCheck = (j) => [...catalogueProblems(c.fx.en, cat, "cat", j), ...stateProblems(c.fx.en, cat, j, "state", "cat")];
    const dir = join(c.fx.tmp, "shape"), shapeCheck = (pg, ix) => {
      rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "guide.json"), readFileSync(c.fx.at("assets/docs-i18n/de/guide.json")));
      writeFileSync(join(dir, "readme.json"), JSON.stringify(pg)); writeFileSync(join(dir, "index.json"), JSON.stringify(ix));
      const r = spawnSync(process.execPath, [join(REPO, "tools/ci/docs-i18n-shape.mjs"), dir, c.fx.at("tools/docs-sources.json"), c.fx.at("assets/docs"), "--same-english"], { encoding: "utf8" });
      return { status: r.status, text: `${r.stdout}${r.stderr}` };
    };
    for (const v of [0, 1, 2, 3]) {
      if (!found) { T.check(`R180i a count of ${v} is accepted (state and page)`, false, "no count found to rewrite"); continue; }
      const w = withValue(v), sp = stateCheck(w.state), sh = shapeCheck(w.page, w.index);
      T.check(`R180i a count of ${v} is accepted by the state rules (i18n-check, tools/i18n/lib.mjs)`, sp.length === 0, sp.slice(0, 2).join(" | "));
      T.check(`R180i a count of ${v} is accepted by docs-i18n-shape`, sh.status === 0, `exit ${sh.status}: ${sh.text.slice(0, 160).replace(/\n/g, " | ")}`);
    }
    for (const [name, v] of [["\"x\"", "x"], ["-1", -1], ["4", 4], ["1.5", 1.5], ["\"1\" (text)", "1"], ["null", null]]) {
      if (!found) { T.check(`R180i a count of ${name} is refused (state and page)`, false, "no count found to rewrite"); continue; }
      const w = withValue(v), sp = stateCheck(w.state), sh = shapeCheck(w.page, w.index);
      T.check(`R180i a count of ${name} is refused by the state rules`, sp.length > 0, "accepted");
      T.check(`R180i a count of ${name} is refused by docs-i18n-shape`, sh.status === 1, `exit ${sh.status}: ${sh.text.slice(0, 160).replace(/\n/g, " | ")}`);
    }
  } finally { await c.close(); }
});
/* #179 (decision note 2.4 and 2.7, P7 and P9): a plural key is answered as one item per category, written as an object, kept whole
   in English when any form breaks a rule; the ja/zh-Hans space rule makes a spaced hole a broken rule */
const CATS = ["zero", "one", "two", "few", "many", "other"];
const plFx = () => { const fx = mkFixture({ keys: 20 }); fx.languages.ar = AR; fx.setKey(PL_KEY, PL_EN); return fx; };
await T.attempt("P7g plural answer written", async () => {
  const fx = plFx(), fake = await startFake({ script: pluralScript() });
  try {
    const r = await runTool(fx, argsFor(fx, fake, "--langs", "ar", "--only", "site"));
    T.exit("P7g a run with all six forms answered exits 0", r, 0);
    const cat = fx.read("assets/i18n/ar.json"), st = fx.read("tools/i18n/state/ar.json");
    T.check("P7h the key is written as an object with the six forms, in the words answered", JSON.stringify(Object.fromEntries(CATS.map((c) => [c, cat[PL_KEY] && cat[PL_KEY][c]]))) === JSON.stringify(Object.fromEntries(CATS.map((c) => [c, formText(c)]))) && Object.keys(cat[PL_KEY] || {}).length === 6, JSON.stringify(cat[PL_KEY]));
    T.check("P7i its hash is of the forms in the fixed order and it is not kept", st.catalogue[PL_KEY] === hash16(JSON.stringify([["one", PL_EN.one], ["other", PL_EN.other]])) && !st.kept.includes(PL_KEY), `${st.catalogue[PL_KEY]} kept ${JSON.stringify(st.kept)}`);
    T.check("P7j a string key keeps the hash of its text and its translation", st.catalogue.k001 === hash16(fx.en.k001) && cat.k001 === swap(fx.en.k001), `${st.catalogue.k001}`);
  } finally { await fake.close(); fx.cleanup(); }
});
for (const [name, opts, why] of [["P7k a missing category", { drop: "few" }, "few"], ["P7l a form that breaks a rule ({n} dropped from many)", { texts: { [`${PL_KEY}#many`]: "many-form" } }, "many"]]) {
  await T.attempt(name, async () => {
    const fx = plFx(), fake = await startFake({ script: pluralScript(opts) });
    try {
      const r = await runTool(fx, argsFor(fx, fake, "--langs", "ar", "--only", "site"));
      T.exit(`${name}: the run exits 0`, r, 0);
      const cat = fx.read("assets/i18n/ar.json"), st = fx.read("tools/i18n/state/ar.json");
      T.check(`${name}: the whole key is kept in English, listed in kept, its hash recorded`, JSON.stringify(cat[PL_KEY]) === JSON.stringify(PL_EN) && st.kept.includes(PL_KEY) && st.catalogue[PL_KEY] === hash16(JSON.stringify([["one", PL_EN.one], ["other", PL_EN.other]])), `${JSON.stringify(cat[PL_KEY])} kept ${JSON.stringify(st.kept)}`);
      const second = fake.batches[1] ? fake.batches[1].requests : [], tail = second.map((q) => q.user.split(/previous answer broke/i)[1] || "").join("\n");
      T.check(`${name}: a retry batch is sent and its feedback names the key and the ${why} form`, fake.batches.length === 2 && tail.includes(PL_KEY) && new RegExp(`\\b${why}\\b`).test(tail), `${fake.batches.length} batches; ${tail.slice(0, 160)}`);
    } finally { await fake.close(); fx.cleanup(); }
  });
}
await T.attempt("P9g ja space rule", async () => {
  /* a hole the page fills with its own words ({when}) beside Japanese text takes no space; a spaced answer is a broken rule, retried, then kept */
  const K = "pl002", en = "Renews {when} by {cost}";
  for (const [name, text, kept] of [["spaced", "{when} に更新 {cost}", true], ["tight", "{when}に更新 {cost}", false]]) {
    const fx = mkFixture({ keys: 20 }); fx.setKey(K, en);
    const fake = await startFake({ script: pluralScript({ texts: { [K]: text } }) });
    try {
      const r = await runTool(fx, argsFor(fx, fake, "--langs", "ja", "--only", "site"));
      T.exit(`P9g ${name}: the run exits 0`, r, 0);
      const cat = fx.read("assets/i18n/ja.json"), st = fx.read("tools/i18n/state/ja.json");
      T.check(`P9h a ${name} answer is ${kept ? "a broken rule: retried and kept in English" : "accepted and written"}`, kept ? cat[K] === en && st.kept.includes(K) && fake.batches.length === 2 : cat[K] === text && !st.kept.includes(K) && fake.batches.length === 1, `${JSON.stringify(cat[K])} kept ${JSON.stringify(st.kept)}, ${fake.batches.length} batches`);
    } finally { await fake.close(); fx.cleanup(); }
  }
});
/* ---- #201 part 2 and 3, the writers: the picture table and search.json in the translated folders ---- */
const i18nShape = (fx, lang, ...more) => spawnSync(process.execPath, ["tools/ci/docs-i18n-shape.mjs", `assets/docs-i18n/${lang}`, "tools/docs-sources.json", "assets/docs", ...more], { cwd: fx.dir, encoding: "utf8" });
const keysOf = (o) => JSON.stringify(Object.keys(o).sort());
/* what a folder in the new layout must be, given its pages: no pictures or text in the index entries, pictures on the pages as English's, search.json of the pages' own text */
function checkNewLayout(name, fx, lang) {
  const d = `assets/docs-i18n/${lang}`, pages = fx.sources.map((s) => fx.read(`${d}/${s.slug}.json`));
  T.check(`${name} ${lang}: each page carries the English page's pictures unchanged (the readme's table; none on a page that had none)`, pages.every((p) => JSON.stringify(p.pictures) === JSON.stringify(fx.pages[p.slug].pictures)) && JSON.stringify(pages[0].pictures) === JSON.stringify(PICTURES), JSON.stringify(pages.map((p) => p.pictures)));
  const idx = fx.read(`${d}/index.json`);
  T.check(`${name} ${lang}: no index entry has pictures, and no index section has text`, idx.sources.length === fx.sources.length && idx.sources.every((e) => !("pictures" in e) && e.sections.every((s) => !("text" in s))), JSON.stringify(idx.sources.map((e) => [Object.keys(e), Object.keys(e.sections[0])])).slice(0, 200));
  T.check(`${name} ${lang}: the page files keep their text`, pages.every((p) => p.sections.every((s) => typeof s.text === "string" && s.text.length)), "a section has no text");
  const found = fx.exists(`${d}/search.json`) ? fx.read(`${d}/search.json`) : null;
  T.check(`${name} ${lang}: search.json holds the TRANSLATED text, { sources: [ { slug, sections: [ { id, text } ] } ] }, as the pages have it`, !!found && JSON.stringify(found) === JSON.stringify(searchOf(pages)), found ? JSON.stringify(found).slice(0, 160) : "no search.json");
  T.check(`${name} ${lang}: and that text is not the English (a section that was translated differs)`, !!found && found.sources.some((e, k) => e.sections.some((s, j) => s.text !== fx.pages[e.slug].sections[j].text)), "the text is English's");
  const shape = i18nShape(fx, lang);
  T.check(`${name} ${lang}: docs-i18n-shape accepts the folder`, shape.status === 0, `exit ${shape.status}: ${(shape.stdout + shape.stderr).slice(0, 300)}`);
}

await T.attempt("W12", async () => {
  /* a language made from nothing, from English in the new layout */
  const fx = mkFixture(); fx.newLayout();
  const fake = await startFake();
  try {
    const r = await runTool(fx, argsFor(fx, fake, "--langs", "de,ja"));
    T.exit("W12a a run for de and ja from new-layout English exits 0", r, 0);
    if (r.code !== 0) return;
    for (const lang of ["de", "ja"]) checkNewLayout("W12b", fx, lang);
    T.check("W12c a section's html is the translation's alone: no srcset or width added to the pictures", !/srcset|\bwidth=|\bheight=/.test(fx.read("assets/docs-i18n/de/readme.json").sections.map((s) => s.html).join("")), "an attribute was added");
    T.check("W12d no img/ folder in a translated folder", !fx.exists("assets/docs-i18n/de/img"), "img/ present");
  } finally { await fake.close(); fx.cleanup(); }
});

await T.attempt("W13", async () => {
  /* a language up to date in the old layout; English changes layout alone, its sections the same */
  const fx = mkFixture(); fx.translated("de");
  const before = fx.read("assets/docs-i18n/de/readme.json").sections, beforeGuide = fx.read("assets/docs-i18n/de/guide.json").sections;
  T.check("W13 setup: the language folder is in the old layout", !fx.exists("assets/docs-i18n/de/search.json") && "text" in fx.read("assets/docs-i18n/de/index.json").sources[0].sections[0], "not old");
  fx.newLayout();
  const fake = await startFake();
  try {
    const r = await runTool(fx, argsFor(fx, fake, "--langs", "de"));
    T.exit("W13a a layout change alone exits 0", r, 0);
    if (r.code !== 0) return;
    T.check("W13b nothing is asked of the API: no request at all, no section sent to be translated", fake.requests.length === 0 && fake.posts === 0, `${fake.requests.length} requests, ${fake.posts} batches`);
    T.check("W13c the sections are the ones it had (not translated again)", JSON.stringify(fx.read("assets/docs-i18n/de/readme.json").sections) === JSON.stringify(before) && JSON.stringify(fx.read("assets/docs-i18n/de/guide.json").sections) === JSON.stringify(beforeGuide), "a section changed");
    T.check("W13d yet the folder is rewritten in the new layout: search.json is there", fx.exists("assets/docs-i18n/de/search.json"), "no search.json");
    checkNewLayout("W13e", fx, "de");
    const same = i18nShape(fx, "de", "--same-english");
    T.check("W13f docs-i18n-shape --same-english accepts it (every page is stamped with the new English's generated)", same.status === 0, `exit ${same.status}: ${(same.stdout + same.stderr).slice(0, 300)}`);
  } finally { await fake.close(); fx.cleanup(); }
});

await T.attempt("W14", async () => {
  /* old-layout English: the output is as today, and a search.json left in a language's folder does not survive */
  const check14 = (name, fx) => {
    const d = "assets/docs-i18n/de", idx = fx.read(`${d}/index.json`), pages = fx.sources.map((s) => fx.read(`${d}/${s.slug}.json`));
    T.check(`${name}: no search.json is left`, !fx.exists(`${d}/search.json`), "search.json survived");
    T.check(`${name}: the layout is the old one (every index section has text, no pictures anywhere)`, idx.sources.every((e) => !("pictures" in e) && e.sections.every((s) => typeof s.text === "string")) && pages.every((p) => !("pictures" in p)), "not old");
    const shape = i18nShape(fx, "de");
    T.check(`${name}: docs-i18n-shape accepts the folder`, shape.status === 0, `exit ${shape.status}: ${(shape.stdout + shape.stderr).slice(0, 300)}`);
  };
  { /* from nothing */
    const fx = mkFixture(), fake = await startFake();
    try {
      mkdirSync(fx.at("assets/docs-i18n/de"), { recursive: true }); writeFileSync(fx.at("assets/docs-i18n/de/search.json"), JSON.stringify({ sources: [] }));
      const r = await runTool(fx, argsFor(fx, fake, "--langs", "de"));
      T.exit("W14a old-layout English, a stray search.json in the folder: exit 0", r, 0);
      if (r.code === 0) check14("W14a from nothing", fx);
    } finally { await fake.close(); fx.cleanup(); }
  }
  { /* up to date: nothing sent, the stray file still goes and the rest is untouched */
    const fx = mkFixture(), fake = await startFake();
    try {
      fx.translated("de");
      const read = () => ["readme", "guide"].map((f) => JSON.stringify(fx.read(`assets/docs-i18n/de/${f}.json`).sections));
      const was = read();
      writeFileSync(fx.at("assets/docs-i18n/de/search.json"), JSON.stringify({ sources: [] }));
      const r = await runTool(fx, argsFor(fx, fake, "--langs", "de"));
      T.exit("W14b old-layout English, a language up to date and a stray search.json: exit 0", r, 0);
      if (r.code === 0) {
        check14("W14b up to date", fx);
        T.check("W14b nothing was asked of the API and the translated sections are as they were", fake.requests.length === 0 && JSON.stringify(read()) === JSON.stringify(was), `${fake.requests.length} requests`);
      }
    } finally { await fake.close(); fx.cleanup(); }
  }
});
T.done();
