/*
 * Live test for orbit-site #201 step 1 (the docs pad's readers), written from the issue's specification alone and judged
 * through what a visitor or a network log can see. The pad reads the new layout of the docs (a picture table and WebP
 * copies on a page; an index without text and a search.json beside it) as well as today's. The new-layout files are
 * made here from the repository's own docs and answered to the pad's JSON and picture requests (page.route), so the
 * repository's assets/docs stay as they are. Both layouts are built here, whichever the repository holds (the old one's
 * index with its text, a page with no picture table, are made from the new one's files and the other way about), so
 * every case runs on either.
 *
 *   P1  Overview with a picture table and WebP copies: no original PNG over 200 KB is requested, only the picture near
 *       the first screen is (its copy; a picture far down is not), and the tag has its width and height and a srcset.
 *   P2  the same, the near copy answers 404: the original is shown (the copy is asked for once).
 *   P3  the old layout (no table): the pictures are the originals, no srcset, sizes, width or height is added.
 *   S1  new layout: opening the docs and reading a page does not request search.json; focusing the box requests it once.
 *   S2  a word found only in body text lists its section after search.json arrives and not before; a title's word
 *       matches before; the search does not say "nothing found" while the file is on its way.
 *   S3  the search.json request fails: title search works, the next keystroke asks again, and then body text is found.
 *   S4  the old layout (index with text): body text is searched and search.json is never requested.
 *   S5  a language whose index is new and which has no search.json (its answer is 404) reads the English file.
 *   S6  search.json requests that never answer: after 15 seconds the request counts as failed, so the next keystroke
 *       sends a second one, and when that is answered a body-text word lists its section; no second request goes out
 *       before the 15 seconds are up. The wait is in real time (a faked page clock would also stop the frames the
 *       other cases wait on, and the limit may not be driven by the page's timers).
 *
 *   PLAYWRIGHT_ROOT=<playwright package dir> BROWSER=chromium|firefox node tools/ci/docs-light-test.mjs
 *
 * Every wait is on a state (a request seen, an element present), with a generous limit; a case that cannot be judged
 * says so and fails, rather than passing for nothing.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { freePort, openBrowser } from "./live-lib.mjs";

const playwright = createRequire(import.meta.url)(process.env.PLAYWRIGHT_ROOT || "playwright");
const BROWSER = process.env.BROWSER || "chromium";
/* the gate's one server when SITE is given (tools/ci/live-run.mjs), else our own on a free port */
const SITE = process.env.SITE || `http://127.0.0.1:${await freePort()}/`;
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..");
const server = process.env.SITE ? null : spawn(process.execPath, [join(here, "serve.mjs"), new URL(SITE).port], { stdio: ["ignore", "ignore", "inherit"] });
const results = [];
let browser = null;

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (read, ok, ms, every = 50) => {
  const t0 = Date.now();
  let v = await read();
  while (!ok(v) && Date.now() - t0 < ms) { await sleep(every); v = await read(); }
  return v;
};
const LIMIT = 30000;

const runCase = async (id, name, fn) => {
  const t0 = Date.now();
  const problems = [];
  const want = (ok, msg) => { if (!ok) problems.push(msg); };
  try { await fn(want); } catch (e) { problems.push(`could not be judged: ${String(e.message).split("\n")[0]}`); }
  console.log(`${problems.length ? "FAIL" : "ok  "} ${id} ${name} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  for (const p of problems) console.log(`       ${id}: ${p}`);
  results.push({ id, problems });
};

/* ── fixtures, made from the repository's own docs ────────────────────────────────────────────────────────── */
const readJson = (f) => JSON.parse(readFileSync(join(ROOT, f), "utf8"));
const norm = (x) => x.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
/* the committed index is either layout: with the text in its sections (old), or without it and search.json beside it (new);
   OLD_INDEX is the old one whichever it is, and OVERVIEW the page without a picture table */
const OLD_INDEX = (() => {
  const j = readJson("assets/docs/index.json");
  if (!existsSync(join(ROOT, "assets/docs/search.json"))) return j;
  const text = new Map(readJson("assets/docs/search.json").sources.flatMap((s) => s.sections.map((x) => [`${s.slug}/${x.id}`, x.text])));
  for (const s of j.sources) for (const x of s.sections) x.text = text.get(`${s.slug}/${x.id}`);
  return j;
})();
const OVERVIEW = (() => { const j = readJson("assets/docs/overview.json"); delete j.pictures; return j; })();
/* the new layout's two files: the index without text, and search.json with the same sources and ids in the same order */
const newIndex = () => { const j = structuredClone(OLD_INDEX); for (const s of j.sources) for (const x of s.sections) delete x.text; return j; };
const searchFile = () => ({ sources: OLD_INDEX.sources.map((s) => ({ slug: s.slug, sections: s.sections.map((x) => ({ id: x.id, text: x.text })) })) });
const hrefOf = (slug, id) => (id === "top" ? `#docs/${slug}` : `#docs/${slug}/${id}`);
const heads = (s) => norm(`${s.title} ${s.summary} ${s.subs.map((x) => x.title).join(" ")}`);

/* a word that only a section's body text has: no title, summary or sub-heading of any section holds it (as a part of
   a word either), the matcher being a substring one; and the section that has it */
const ALL_HEADS = OLD_INDEX.sources.flatMap((s) => s.sections.map(heads)).join(" | ");
const BODY = (() => {
  for (const src of OLD_INDEX.sources) for (const sec of src.sections) {
    for (const w of new Set(norm(sec.text).match(/[a-z]{8,14}/g) || [])) {
      if (ALL_HEADS.includes(w)) continue;
      const at = OLD_INDEX.sources.flatMap((s) => s.sections.filter((x) => norm(x.text).includes(w)).map((x) => ({ slug: s.slug, id: x.id })));
      return { word: w, href: hrefOf(at[0].slug, at[0].id) };
    }
  }
  throw new Error("no word found only in body text in assets/docs/index.json");
})();
/* a word of a title, and the section whose title it is (not shared by the body word's section) */
const TITLE = (() => {
  for (const src of OLD_INDEX.sources) for (const sec of src.sections) {
    const w = (norm(sec.title).match(/[a-z]{5,}/g) || [])[0];
    if (w) return { word: w, href: hrefOf(src.slug, sec.id) };
  }
  throw new Error("no title word found in assets/docs/index.json");
})();

/* the overview page with its pictures: the first picture where the reader opens, the others far below it (so only the
   first is near the first screen), and a table for all four from their real sizes (a PNG's own header) */
const PICS = (() => {
  const shots = OVERVIEW.sections.find((s) => /<img /.test(s.html));
  const tags = [...shots.html.matchAll(/<img [^>]*>/g)].map((m) => m[0]);
  const name = (t) => /src="assets\/docs\/img\/([^"]+)"/.exec(t)[1];
  const size = (n) => { const b = readFileSync(join(ROOT, "assets/docs/img", n)); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), bytes: statSync(join(ROOT, "assets/docs/img", n)).size }; };
  return { shots, tags, names: tags.map(name), sizes: tags.map((t) => size(name(t))) };
})();
const FILLER = Array.from({ length: 70 }, (_, i) => `<p>Paragraph ${i + 1}. ${"The household keeps its list of things that need doing, and nothing is left to chance. ".repeat(5)}</p>`).join("\n");
const overviewWith = (table) => {
  const shots = { ...PICS.shots, html: PICS.shots.html.replace(/<img [^>]*>/g, "").replace(/(<\/h2>)/, `$1\n<p>${PICS.tags[0]}</p>\n${FILLER}\n<p>${PICS.tags.slice(1).join("\n")}</p>\n`) };
  const page = { ...OVERVIEW, sections: [OVERVIEW.sections[0], shots] };
  if (table) page.pictures = Object.fromEntries(PICS.names.map((n, i) => [n, { w: PICS.sizes[i].w, h: PICS.sizes[i].h, v: PICS.sizes[i].w > 1440 ? [1440] : [] }]));
  return page;
};
/* a real 1x1 lossless WebP, the stand-in for a copy */
const WEBP = Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "base64");
const json = (route, body) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });

/* a page with the harness's listeners: every request's address and what failed is kept on the page object */
const open = async (ctx) => {
  const page = await ctx.newPage();
  page.errors = [];
  page.reqs = [];
  page.failed = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  page.on("request", (r) => page.reqs.push(new URL(r.url()).pathname));
  page.on("requestfailed", (r) => page.failed.push(new URL(r.url()).pathname));
  page.count = (re) => page.reqs.filter((p) => re.test(p)).length;
  return page;
};
const context = () => browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce", serviceWorkers: "block" });
const SEARCH = /\/search\.json$/;
const ORIGINAL = /\/assets\/docs\/img\/[0-9a-f]{16}\.png$/, COPY = /\/assets\/docs\/img\/[0-9a-f]{16}-\d+\.webp$/;

const docsOpen = async (page, hash = "#docs", base = SITE) => {
  await page.goto(`${base}?preview&fit=skip${hash}`, { waitUntil: "load" });
  await page.locator("#docspad").waitFor({ state: "visible", timeout: LIMIT });
};
const entriesDrawn = (page) => page.locator("#docspad .results .entry").first().waitFor({ state: "attached", timeout: LIMIT });
const readerOpen = (page) => page.waitForFunction(() => { const r = document.querySelector("#docspad .reader"); return !r.hidden && r.querySelector(".body section"); }, null, { timeout: LIMIT });
const box = (page) => page.locator("#docspad .search input");
const entry = (page, href) => page.locator(`#docspad .results .entry[data-href="${href}"]`);
const has = async (page, href) => (await entry(page, href).count()) > 0;
const none = (page) => page.locator("#docspad .results .none").count();
/* the list as drawn, to see it change */
const listed = (page) => page.evaluate(() => document.querySelector("#docspad .results").innerHTML);
/* the box's input handler has run and nothing more is queued for drawing: two frames after the change */
const settled = (page) => page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
const typeWord = async (page, word) => { const before = await listed(page); await box(page).fill(word); await until(() => listed(page), (v) => v !== before, 5000); await settled(page); };

/* the old layout on the page: the index with its text, and no search.json (the folder's own, if it has one, is never reached) */
const oldLayout = async (page) => {
  await page.route("**/assets/docs/index.json", (route) => json(route, OLD_INDEX));
  await page.route("**/assets/docs/search.json", (route) => route.fulfill({ status: 404, contentType: "text/plain", body: "none" }));
};
/* the new layout on the page: the index and search.json answered from fixtures, search.json's answers counted by `how` */
const newLayout = async (page, how = null, dir = "assets/docs") => {
  await page.route(`**/${dir}/index.json`, (route) => json(route, newIndex()));
  await page.route(`**/${dir}/search.json`, (route) => (how ? how(route) : json(route, searchFile())));
};

/* ── P: pictures ───────────────────────────────────────────────────────────────────────────────────────────── */
const picturesCases = async () => {
  const first = PICS.names[0], last = PICS.names[PICS.names.length - 1];
  const big = PICS.names.filter((n, i) => PICS.sizes[i].bytes > 200 * 1024);
  const visit = async (copy) => {
    const ctx = await context();
    try {
      const page = await open(ctx);
      await page.route("**/assets/docs/overview.json", (route) => json(route, overviewWith(true)));
      await page.route("**/assets/docs/img/*.webp", (route) => (copy === 404 ? route.fulfill({ status: 404, body: "no" }) : route.fulfill({ status: 200, contentType: "image/webp", body: WEBP })));
      await docsOpen(page, "#docs/overview/the-screens");
      await readerOpen(page);
      const near = page.locator("#docspad .reader .body img").first();
      await near.waitFor({ state: "attached", timeout: LIMIT });
      await near.scrollIntoViewIfNeeded();
      /* the near picture has loaded (a copy or the original), or its fallback has */
      /* the stand-in copy may not decode in every engine, so only the 404 case needs a decoded picture */
      await page.waitForFunction((strict) => { const i = document.querySelector("#docspad .reader .body img"); return i && i.complete && (!strict || i.naturalWidth > 0); }, copy === 404, { timeout: LIMIT });
      await page.waitForLoadState("networkidle", { timeout: LIMIT });
      const seen = await page.evaluate(() => {
        const i = document.querySelector("#docspad .reader .body img");
        return { width: i.getAttribute("width"), height: i.getAttribute("height"), srcset: i.getAttribute("srcset"), sizes: i.getAttribute("sizes"), current: i.currentSrc };
      });
      const reqs = page.reqs.slice(), errors = page.errors.slice();
      await page.close();
      return { seen, reqs, errors };
    } finally { await ctx.close(); }
  };
  const asks = (reqs, re, name) => reqs.filter((p) => re.test(p) && (!name || p.includes(name.slice(0, 16))));
  await runCase("P1", "Overview with copies: no big original, the near copy, nothing far down", async (want) => {
    want(big.length > 0, "control: the repository's overview shows no picture over 200 KB, so the case cannot be judged");
    const r = await visit(200);
    const originals = asks(r.reqs, ORIGINAL).filter((p) => big.some((n) => p.endsWith(n)));
    want(originals.length === 0, `an original over 200 KB was requested: ${originals.join(", ")}`);
    want(asks(r.reqs, COPY, first).length >= 1, `the near picture's copy (${first.slice(0, 16)}-1440.webp) was not requested; copies asked for: ${asks(r.reqs, COPY).join(", ") || "none"}`);
    want(r.seen.current.endsWith("-1440.webp"), `the near picture shows ${r.seen.current}, want its copy`);
    want(asks(r.reqs, ORIGINAL, last).length === 0 && asks(r.reqs, COPY, last).length === 0, `the picture far down (${last}) was requested before the visitor scrolled to it`);
    want(r.seen.width === String(PICS.sizes[0].w) && r.seen.height === String(PICS.sizes[0].h), `the tag's width and height are ${r.seen.width}x${r.seen.height}, want the table's ${PICS.sizes[0].w}x${PICS.sizes[0].h}`);
    want(/-1440\.webp\s+1440w/.test(r.seen.srcset || "") && (r.seen.sizes || "").trim().length > 0, `srcset ${JSON.stringify(r.seen.srcset)}, sizes ${JSON.stringify(r.seen.sizes)}`);
    want(!r.errors.length, `page error: ${r.errors[0]}`);
  });
  await runCase("P2", "a copy that answers 404: the original is shown, the copy asked for once", async (want) => {
    const r = await visit(404);
    want(asks(r.reqs, COPY, first).length === 1, `the copy was asked for ${asks(r.reqs, COPY, first).length} times, want once`);
    want(asks(r.reqs, ORIGINAL, first).length >= 1, "the original was never requested after the copy failed");
    want(r.seen.current.endsWith(first), `the near picture shows ${r.seen.current}, want the original ${first}`);
    want(!r.errors.length, `page error: ${r.errors[0]}`);
  });
  await runCase("P3", "today's files (no table): the originals, nothing added to the tag", async (want) => {
    const ctx = await context();
    try {
      const page = await open(ctx);
      await page.route("**/assets/docs/overview.json", (route) => json(route, OVERVIEW));
      await docsOpen(page, "#docs/overview/the-screens");
      await readerOpen(page);
      const img = page.locator("#docspad .reader .body img").first();
      await img.waitFor({ state: "attached", timeout: LIMIT });
      await img.scrollIntoViewIfNeeded();
      await page.waitForFunction(() => { const i = document.querySelector("#docspad .reader .body img"); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: LIMIT });
      const seen = await page.evaluate(() => [...document.querySelectorAll("#docspad .reader .body img")].map((i) => ({ src: i.getAttribute("src"), srcset: i.hasAttribute("srcset"), sizes: i.hasAttribute("sizes"), width: i.hasAttribute("width"), height: i.hasAttribute("height"), current: i.currentSrc })));
      want(seen.length === PICS.names.length, `${seen.length} pictures on the page, want ${PICS.names.length}`);
      want(seen.every((s) => !s.srcset && !s.sizes && !s.width && !s.height), `a tag was changed: ${JSON.stringify(seen.filter((s) => s.srcset || s.sizes || s.width || s.height).slice(0, 1))}`);
      want(seen[0] && seen[0].current.endsWith(first), `the first picture shows ${seen[0] && seen[0].current}, want the original ${first}`);
      want(page.count(COPY) === 0, `${page.count(COPY)} copies were requested, want none`);
      want(!page.errors.length, `page error: ${page.errors[0]}`);
      await page.close();
    } finally { await ctx.close(); }
  });
};

/* ── S: search ─────────────────────────────────────────────────────────────────────────────────────────────── */
const searchCases = async () => {
  await runCase("S1", "new layout: search.json is not asked for until the box is used, then once", async (want) => {
    const ctx = await context();
    try {
      const page = await open(ctx);
      await newLayout(page);
      await page.route("**/assets/docs/overview.json", (route) => json(route, overviewWith(false)));
      await docsOpen(page, "#docs/overview");
      await readerOpen(page);
      want(page.count(/\/index\.json$/) >= 1, "control: the index was not requested, so the new layout was not read");
      want(page.count(SEARCH) === 0, `search.json was requested ${page.count(SEARCH)} time(s) while the docs were opened and a page read`);
      await page.keyboard.press("/");
      await until(async () => page.count(SEARCH), (n) => n >= 1, LIMIT);
      want(page.count(SEARCH) >= 1, "focusing the box did not request search.json");
      if (page.count(SEARCH) < 1) return;
      /* it has arrived once a word of body text finds its section */
      await box(page).fill(BODY.word);
      await entry(page, BODY.href).waitFor({ state: "attached", timeout: LIMIT });
      await box(page).fill("");
      await box(page).blur();
      await box(page).focus();
      await box(page).press("a");
      await settled(page);
      await page.waitForLoadState("networkidle", { timeout: LIMIT });
      want(page.count(SEARCH) === 1, `search.json was requested ${page.count(SEARCH)} times by the end, want once`);
      want(!page.errors.length, `page error: ${page.errors[0]}`);
      await page.close();
    } finally { await ctx.close(); }
  });

  await runCase("S2", "a body word lists its section after search.json arrives, not before; a title word matches before", async (want) => {
    const ctx = await context();
    try {
      const page = await open(ctx);
      let release = () => {}, asked = () => {};
      const held = new Promise((ok) => { release = ok; }), requested = new Promise((ok) => { asked = ok; });
      await newLayout(page, async (route) => { asked(); await held; await json(route, searchFile()).catch(() => {}); });
      await docsOpen(page);
      await entriesDrawn(page);
      await box(page).focus();
      await Promise.race([requested, sleep(LIMIT).then(() => { throw new Error("focusing the box never requested search.json"); })]);
      /* the file is on its way: titles match */
      await typeWord(page, TITLE.word);
      await entry(page, TITLE.href).waitFor({ state: "attached", timeout: LIMIT });
      /* the word only a body has: its section is not listed yet, and the pad does not say nothing was found */
      await typeWord(page, BODY.word);
      want(!(await has(page, BODY.href)), `the section with "${BODY.word}" in its text was listed before search.json arrived`);
      want((await none(page)) === 0, `"nothing found" was shown for "${BODY.word}" while search.json was on its way`);
      release();
      await entry(page, BODY.href).waitFor({ state: "attached", timeout: LIMIT });
      want(await has(page, BODY.href), `the section with "${BODY.word}" in its text was not listed after search.json arrived`);
      want(!page.errors.length, `page error: ${page.errors[0]}`);
      release();
      await page.close();
    } finally { await ctx.close(); }
  });

  await runCase("S3", "a failed search.json: title search works, the next keystroke asks again", async (want) => {
    const ctx = await context();
    try {
      const page = await open(ctx);
      let tries = 0;
      await newLayout(page, (route) => { tries++; return tries === 1 ? route.abort() : json(route, searchFile()); });
      await docsOpen(page);
      await entriesDrawn(page);
      await box(page).focus();
      await until(async () => page.failed.filter((p) => SEARCH.test(p)).length, (n) => n >= 1, LIMIT);
      want(tries === 1 && page.failed.some((p) => SEARCH.test(p)), `control: the first request did not fail (${tries} tries, ${page.failed.length} failed)`);
      if (!tries) return;
      const before = tries;
      await typeWord(page, TITLE.word);
      await entry(page, TITLE.href).waitFor({ state: "attached", timeout: LIMIT });
      await until(async () => tries, (n) => n > before, LIMIT);
      want(tries > before, `the keystroke after the failure did not ask for search.json again (${tries} requests)`);
      await typeWord(page, BODY.word);
      await entry(page, BODY.href).waitFor({ state: "attached", timeout: LIMIT });
      want(await has(page, BODY.href), `after the second request answered, the section with "${BODY.word}" was not listed`);
      want(!page.errors.length, `page error: ${page.errors[0]}`);
      await page.close();
    } finally { await ctx.close(); }
  });

  await runCase("S4", "today's files: body text is searched and search.json is never asked for", async (want) => {
    const ctx = await context();
    try {
      const page = await open(ctx);
      await oldLayout(page);
      await docsOpen(page);
      await entriesDrawn(page);
      await box(page).focus();
      await typeWord(page, BODY.word);
      await entry(page, BODY.href).waitFor({ state: "attached", timeout: LIMIT });
      want(await has(page, BODY.href), `the section with "${BODY.word}" in its text was not listed from the index's own text`);
      await typeWord(page, TITLE.word);
      want(await has(page, TITLE.href), `the section whose title has "${TITLE.word}" was not listed`);
      await page.waitForLoadState("networkidle", { timeout: LIMIT });
      want(page.count(SEARCH) === 0, `search.json was requested ${page.count(SEARCH)} time(s) with the old layout`);
      want(!page.errors.length, `page error: ${page.errors[0]}`);
      await page.close();
    } finally { await ctx.close(); }
  });

  await runCase("S5", "a language with a new index and no search.json reads the English file", async (want) => {
    const ctx = await context();
    try {
      const page = await open(ctx);
      let english = 0;
      await newLayout(page, (route) => { english++; return json(route, searchFile()); });
      await newLayout(page, (route) => route.fulfill({ status: 404, contentType: "text/plain", body: "none" }), "assets/docs-i18n/de");
      await docsOpen(page, "#docs", `${SITE}de/`);
      await entriesDrawn(page);
      want(english === 0, `control: the English search.json was requested (${english}) before the box was used`);
      await box(page).focus();
      await until(async () => english, (n) => n >= 1, LIMIT);
      want(english >= 1, "the English search.json was not requested for a language without one");
      if (!english) return;
      await typeWord(page, BODY.word);
      await entry(page, BODY.href).waitFor({ state: "attached", timeout: LIMIT });
      want(await has(page, BODY.href), `the section with "${BODY.word}" in its text was not listed from the English file`);
      want(english === 1, `the English search.json was requested ${english} times, want once`);
      want(!page.errors.length, `page error: ${page.errors[0]}`);
      await page.close();
    } finally { await ctx.close(); }
  });

  await runCase("S6", "a search.json that never answers: failed after 15 s, the next keystroke asks again", async (want) => {
    const ctx = await context();
    try {
      const page = await open(ctx);
      let tries = 0, first = 0, release = () => {};
      const held = new Promise((ok) => { release = ok; });
      await newLayout(page, async (route) => {
        tries++;
        if (tries === 1) { first = Date.now(); await held; return route.abort().catch(() => {}); }
        return json(route, searchFile());
      });
      await docsOpen(page);
      await entriesDrawn(page);
      await box(page).focus();
      await until(async () => tries, (n) => n >= 1, LIMIT);
      want(tries === 1, `control: the first search.json request was not seen (${tries})`);
      if (tries !== 1) { release(); return; }
      const at = (ms) => sleep(Math.max(0, first + ms - Date.now()));
      /* inside the limit, keystrokes ask for nothing more */
      await at(4000);
      await box(page).fill(TITLE.word);
      await at(13000);
      await box(page).fill(`${TITLE.word}s`);
      await settled(page);
      want(tries === 1, `a second search.json request went out ${((Date.now() - first) / 1000).toFixed(1)} s after the first, before the 15 s limit (${tries} requests)`);
      /* past the limit, the next keystroke does */
      await at(16500);
      await box(page).fill(BODY.word);
      await until(async () => tries, (n) => n >= 2, LIMIT);
      want(tries === 2, `the keystroke ${((Date.now() - first) / 1000).toFixed(1)} s after an unanswered request sent ${tries - 1} more request(s), want one`);
      if (tries >= 2) {
        await entry(page, BODY.href).waitFor({ state: "attached", timeout: LIMIT }).catch(() => {});
        want(await has(page, BODY.href), `after the second request answered, the section with "${BODY.word}" was not listed`);
      }
      want(!page.errors.length, `page error: ${page.errors[0]}`);
      release();
      await page.close();
    } finally { await ctx.close(); }
  });
};

try {
  await new Promise((ok, no) => {
    const t0 = Date.now();
    (async function poll() {
      try { await fetch(SITE); ok(); } catch { Date.now() - t0 > 10000 ? no(new Error("server did not start")) : setTimeout(poll, 100); }
    })();
  });
  browser = await openBrowser(playwright, BROWSER);
  await picturesCases();
  await searchCases();
} catch (e) {
  console.log(`FAIL docs light test: ${String(e.message).split("\n")[0]}`);
  results.push({ id: "setup", problems: [e.message] });
} finally {
  await browser?.close().catch(() => {});
  server?.kill();
}

const bad = results.filter((r) => r.problems.length);
console.log(bad.length ? `\ndocs-light-test: failed (${bad.map((r) => r.id).join(", ")})` : "\ndocs-light-test: ok");
process.exit(bad.length ? 1 : 0);
