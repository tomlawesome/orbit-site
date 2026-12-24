/*
 * Live test for the docs' diagrams loaded by need (#201 part 1: Mermaid's split build, fetched when a diagram is
 * reached), written from the specification alone and judged through what a visitor or the network can see: the
 * requests the page makes under assets/vendor/, the gzipped size of their bodies, and the figure's markup.
 *
 *   D1  opening #docs/overview without scrolling requests nothing under assets/vendor/. Controls: the page drew, the
 *       diagram's figure is in the page and is further than the loader's 600 px margin below the docs scroller, and the
 *       network went idle.
 *   D2  scrolling the figure into view draws an svg in it and removes its figcaption; every request under
 *       assets/vendor/ together comes to under 400 KB gzipped (each body gzipped here). Controls: something was
 *       requested, and every request is for the split build (assets/vendor/mermaid-12.2.0/*.mjs).
 *   D3  #docs/overview/one-app-standard-parts opened directly draws the diagram (an svg, no figcaption), from the split
 *       build, under the same total. Controls: as D2.
 *   D4  when the entry request fails, the figure becomes <pre class="code" data-lang="mermaid"> holding the diagram's
 *       source and no svg. Controls: a request under assets/vendor/ was made and refused.
 *   D5  a docs page with no diagram requests nothing under assets/vendor/. Controls: the page has no figure[data-mermaid],
 *       it drew its sections, and the network went idle.
 *
 *   PLAYWRIGHT_ROOT=<playwright package dir> node tools/ci/docs-diagram-test.mjs     (BROWSER=chromium for the other engine)
 *
 * Nothing waits a fixed time: each case waits for a state (the pad drawn, the svg, the fallback, the network idle),
 * with limits generous for a slow runner drawing in software. A case that cannot be judged says so and fails.
 */
import { spawn } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { freePort, openBrowser } from "./live-lib.mjs";

const playwright = createRequire(import.meta.url)(process.env.PLAYWRIGHT_ROOT || "playwright");
const BROWSER = process.env.BROWSER || "firefox";
const SITE = process.env.SITE || `http://127.0.0.1:${await freePort()}/`;
const here = dirname(fileURLToPath(import.meta.url));
const DOCS = join(here, "..", "..", "assets", "docs");

const server = process.env.SITE ? null : spawn(process.execPath, [join(here, "serve.mjs"), new URL(SITE).port], { stdio: ["ignore", "ignore", "inherit"] });
const results = [];
let browser = null;

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (read, ok, ms, every = 100) => {
  const t0 = Date.now();
  let v = await read();
  while (!ok(v) && Date.now() - t0 < ms) { await sleep(every); v = await read(); }
  return v;
};

const runCase = async (id, name, fn) => {
  const t0 = Date.now();
  const problems = [];
  const notes = [];
  const want = (ok, msg) => { if (!ok) problems.push(msg); };
  want.note = (msg) => notes.push(msg);
  try { await fn(want); } catch (e) { problems.push(`could not be judged: ${e.message.split("\n")[0]}`); }
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`${problems.length ? "FAIL" : "ok  "} ${id} ${name} (${secs}s)`);
  for (const n of notes) console.log(`       ${id}: (${n})`);
  for (const p of problems) console.log(`       ${id}: ${p}`);
  results.push({ id, problems });
};

const VENDOR = "/assets/vendor/";
const LIMIT = 400 * 1024;
const kb = (n) => `${(n / 1024).toFixed(0)} KB`;

/* a page of its own in a fresh context (no service worker, so every request reaches the network and is seen), which
   records each request under assets/vendor/, its outcome, and the gzipped size of its body */
const visit = async (hash, { refuse = null } = {}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce", serviceWorkers: "block" });
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  const vendor = [];
  let open = 0;
  const bodies = [];
  page.on("request", (r) => { open++; if (new URL(r.url()).pathname.includes(VENDOR)) vendor.push({ path: new URL(r.url()).pathname, refused: false, gz: 0, status: 0 }); });
  const done = (r) => { open = Math.max(0, open - 1); return r; };
  page.on("requestfinished", done);
  page.on("requestfailed", (r) => { done(r); const v = vendor.find((x) => x.path === new URL(r.url()).pathname); if (v) v.refused = true; });
  page.on("response", (res) => {
    const path = new URL(res.url()).pathname;
    if (!path.includes(VENDOR)) return;
    const v = vendor.find((x) => x.path === path);
    if (v) v.status = res.status();
    bodies.push(res.body().then((b) => { if (v) v.gz = gzipSync(b).length; }, () => {}));
  });
  if (refuse) await page.route(refuse, (route) => route.abort("failed"));
  await page.goto(`${SITE}?preview${hash}`, { waitUntil: "load" });
  await page.locator("#docspad").waitFor({ state: "visible", timeout: 90000 });
  await page.locator("#docspad .sec").first().waitFor({ state: "attached", timeout: 90000 });
  /* idle: the browser's own network-idle state, and nothing of ours still open */
  const idle = async () => {
    await page.waitForLoadState("networkidle", { timeout: 120000 });
    await until(async () => open, (n) => n === 0, 60000);
    await Promise.all(bodies);
  };
  const total = () => vendor.reduce((n, v) => n + v.gz, 0);
  return { ctx, page, vendor, idle, total };
};
const FIG = "#docspad figure[data-mermaid]";
const SPLIT = /^\/assets\/vendor\/mermaid-12\.2\.0\/.+\.mjs$/;
const figState = (page) => page.evaluate((sel) => {
  const f = document.querySelector(sel);
  return f ? { svg: !!f.querySelector("svg"), caption: !!f.querySelector("figcaption"), code: !!f.querySelector('pre.code[data-lang="mermaid"]') } : null;
}, FIG);
const scrollToFigure = (page) => page.evaluate((sel) => document.querySelector(sel).scrollIntoView({ block: "center" }), FIG);

/* what a drawn diagram costs, judged the same way for D2 and D3 */
const judgeDrawn = async (want, v, label) => {
  await v.idle();
  const st = await figState(v.page);
  want(st && st.svg, `${label}: no svg in the figure (${JSON.stringify(st)})`);
  want(st && !st.caption, `${label}: the figure still has its figcaption`);
  want(v.vendor.length > 0, `control: nothing was requested under assets/vendor/, so the size cannot be judged`);
  const off = v.vendor.filter((x) => !SPLIT.test(x.path));
  want(!off.length, `${label}: requests under assets/vendor/ that are not the split build (assets/vendor/mermaid-12.2.0/*.mjs): ${off.map((x) => x.path).join(", ")}`);
  want(v.vendor.some((x) => /\/mermaid\.esm\.min\.mjs$/.test(x.path)), `${label}: the entry mermaid.esm.min.mjs was not requested`);
  const bad = v.vendor.filter((x) => x.status !== 200 || x.refused);
  want(!bad.length, `control: a vendor request did not succeed: ${bad.map((x) => `${x.path} ${x.status}`).join(", ")}`);
  const total = v.total();
  want(total < LIMIT, `${label}: ${v.vendor.length} request(s) under assets/vendor/ came to ${kb(total)} gzipped, want under ${kb(LIMIT)}`);
  want(!v.page.errors.length, `page error: ${v.page.errors[0]}`);
};

const diagramPages = new Set(readdirSync(DOCS).filter((f) => f.endsWith(".json") && f !== "index.json" && f !== "search.json" && /data-mermaid/.test(readFileSync(join(DOCS, f), "utf8"))).map((f) => f.slice(0, -5)));
const plainPage = readdirSync(DOCS).filter((f) => f.endsWith(".json") && f !== "index.json" && f !== "search.json").map((f) => f.slice(0, -5)).sort().find((p) => !diagramPages.has(p));

const cases = async () => {
  await runCase("D1", "opening the overview without scrolling requests nothing under assets/vendor/", async (want) => {
    const v = await visit("#docs/overview");
    try {
      await v.idle();
      const g = await v.page.evaluate((sel) => {
        const f = document.querySelector(sel), s = document.querySelector("#docspad .scroll");
        return f && s ? { gap: f.getBoundingClientRect().top - s.getBoundingClientRect().bottom, drawn: !!f.querySelector("svg") } : null;
      }, FIG);
      want(!!g, "control: the overview has no diagram figure or the docs scroller is missing, so there is nothing to judge");
      if (g) want(g.gap > 600, `control: the figure is only ${Math.round(g.gap)} px below the docs scroller (the loader's margin is 600 px), so it is not out of reach`);
      want(!g || !g.drawn, "control: the diagram was drawn without scrolling");
      want(v.vendor.length === 0, `${v.vendor.length} request(s) under assets/vendor/ without scrolling: ${v.vendor.slice(0, 3).map((x) => x.path).join(", ")}`);
    } finally { await v.ctx.close(); }
  });

  await runCase("D2", "scrolling the figure into view draws it, in under 400 KB gzipped", async (want) => {
    const v = await visit("#docs/overview");
    try {
      await v.idle();
      await v.page.locator(FIG).first().waitFor({ state: "attached", timeout: 60000 });
      await scrollToFigure(v.page);
      await until(() => figState(v.page), (s) => s && (s.svg || s.code), 150000, 250);
      await judgeDrawn(want, v, "after scrolling");
    } finally { await v.ctx.close(); }
  });

  await runCase("D3", "#docs/overview/one-app-standard-parts opened directly draws the diagram", async (want) => {
    const v = await visit("#docs/overview/one-app-standard-parts");
    try {
      await v.page.locator(FIG).first().waitFor({ state: "attached", timeout: 60000 });
      await until(() => figState(v.page), (s) => s && (s.svg || s.code), 150000, 250);
      await judgeDrawn(want, v, "opened directly");
    } finally { await v.ctx.close(); }
  });

  await runCase("D4", "a failed entry request leaves the diagram's source as code", async (want) => {
    const v = await visit("#docs/overview", { refuse: "**/assets/vendor/**" });
    try {
      await v.page.locator(FIG).first().waitFor({ state: "attached", timeout: 60000 });
      const source = await v.page.evaluate((sel) => document.querySelector(sel + " pre")?.textContent ?? "", FIG);
      want(source.trim().length > 0, "control: the figure holds no source to compare");
      await scrollToFigure(v.page);
      const st = await until(() => figState(v.page), (s) => s && (s.code || s.svg), 150000, 250);
      await v.idle();
      want(v.vendor.length > 0 && v.vendor.every((x) => x.refused), `control: the vendor request was not made and refused (${JSON.stringify(v.vendor.map((x) => [x.path, x.refused]))})`);
      want(st && st.code, `the figure did not become pre.code[data-lang="mermaid"] (${JSON.stringify(st)})`);
      want(st && !st.svg, "the figure holds an svg although the entry could not be fetched");
      const shown = await v.page.evaluate((sel) => document.querySelector(sel + ' pre.code[data-lang="mermaid"]')?.textContent ?? null, FIG);
      want(shown !== null && shown.trim() === source.trim(), `the code block does not hold the diagram's source (wanted ${JSON.stringify(source.trim().slice(0, 40))}…, got ${JSON.stringify((shown ?? "").trim().slice(0, 40))}…)`);
      want(!v.page.errors.length, `page error: ${v.page.errors[0]}`);
    } finally { await v.ctx.close(); }
  });

  await runCase("D5", "a docs page with no diagram requests nothing under assets/vendor/", async (want) => {
    want(!!plainPage, "control: every docs page has a diagram, so there is no page to judge");
    if (!plainPage) return;
    const v = await visit(`#docs/${plainPage}`);
    try {
      await v.idle();
      const figs = await v.page.locator(FIG).count();
      want(figs === 0, `control: ${plainPage} has ${figs} diagram figure(s)`);
      /* the whole page read, to its end, still asks for nothing */
      await v.page.evaluate(() => { const s = document.querySelector("#docspad .scroll"); s.scrollTop = s.scrollHeight; });
      await v.idle();
      want(v.vendor.length === 0, `${v.vendor.length} request(s) under assets/vendor/ on ${plainPage}: ${v.vendor.slice(0, 3).map((x) => x.path).join(", ")}`);
      want(!v.page.errors.length, `page error: ${v.page.errors[0]}`);
    } finally { await v.ctx.close(); }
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
  await cases();
} catch (e) {
  console.log(`FAIL docs diagram test: ${e.message.split("\n")[0]}`);
  results.push({ id: "setup", problems: [e.message] });
} finally {
  await browser?.close().catch(() => {});
  server?.kill();
}

const bad = results.filter((r) => r.problems.length);
console.log(bad.length ? `\ndocs-diagram-test: failed (${bad.map((r) => r.id).join(", ")})` : "\ndocs-diagram-test: ok");
process.exit(bad.length ? 1 : 0);
