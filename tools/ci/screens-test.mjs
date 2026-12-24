/*
 * Live test for the faults a review of the site's screens found (#200), written from the specification alone and
 * judged through what a visitor sees: where things sit on the screen, what a click opens, what colour the small
 * print is. Nothing here waits on how fast the page draws: each case waits on a state, with a generous limit.
 *
 *   S1-S4   docs search at 390x844 and 820x1180, text in the box: the first result, or the "nothing found" line, starts
 *           inside the window and above the star chart's top. S5 control: with the box empty the chart is above the
 *           results. S6: at 1440x900 the chart and the results do not change place when text is typed.
 *   S7      reduced motion, the information page: the year ring's seven items sit at seven different places inside its
 *           drawing, the date is not blank or a dash, and nothing moves between two readings.
 *   S8-S10  the door behind ?preview at 390x844: a click at the centre of a planet's name (docs, install, information)
 *           opens that planet's page.
 *   S11     "Get into Orbit" still goes in when a planet's name stands over it, or over its edges (the name never wins).
 *   S12-S15 the translation notice on /de/: at 390 wide at least 340 px wide, inside the window and at most 100 px tall
 *           (door, docs); at 1440 wide its size is what it is today (560 x 71, door and docs).
 *   S16-S17 scrolled at 390x844, the fade behind the corner link, the language button and the mark is opaque (alpha
 *           .95 or more) down to the bottom of the lowest of them (docs reader, information).
 *   S18-S20 small print: its colour over a mid-grey picture, with no halo counted, or with a halo of the background
 *           colour against that background, has 4.5:1 (install foot, install credit, docs stamp).
 *   S21     the docs reader's title is left-aligned at 1440; S22 control: the docs index heading stays centred.
 *   S23     Arabic docs reader at 1440: the "on this page" chart is inside the window; S24 the same at 1100.
 *   S25     Arabic door: the brand name's font family starts with Space Grotesk.
 *   S26-S29 docs chart labels: at 390 no two group labels overlap; at 1100, 1200 and 1300 none overlaps the results.
 *   S30-S31 390x844: every year-ring label is inside the window all round the orbit, in normal and reduced motion.
 *   S32-S33 nothing scrolled, at 390 and 820: the docs index heading, the reader's first line and the information
 *           page's first line start below the fade. S34: the fade is 92 px at 1100 and wider, taller at 1099.
 *
 *   S35     reduced motion, information page opened at 844x390 then turned to 390x844: ring labels inside, date shown.
 *   S36a-b  the door at 390 and 1440: over a full turn of the planets none of their tap area or names takes a tap meant
 *           for the way in.
 *
 *   S37     /de/ and /ar/ at 390: the notice on the information and install pages meets S12's limits and the door's type
 *           size; /de/ at 1440 it is 560 x 71 on the information page.
 *
 *   PLAYWRIGHT_ROOT=<playwright package dir> HEADED=1 LIBGL_ALWAYS_SOFTWARE=1 \
 *     xvfb-run -a -s "-screen 0 1280x800x24" node tools/ci/screens-test.mjs
 *
 * BROWSER=chromium for another engine. A case that cannot be judged says so and fails, rather than passing for nothing.
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { freePort, openBrowser } from "./live-lib.mjs";

const playwright = createRequire(import.meta.url)(process.env.PLAYWRIGHT_ROOT || "playwright");
const BROWSER = process.env.BROWSER || "firefox";
/* the gate's one server when SITE is given (tools/ci/live-run.mjs), else our own on a free port */
const SITE = process.env.SITE || `http://127.0.0.1:${await freePort()}/`;
const here = dirname(fileURLToPath(import.meta.url));

const server = process.env.SITE ? null : spawn(process.execPath, [join(here, "serve.mjs"), new URL(SITE).port], { stdio: ["ignore", "ignore", "inherit"] });
const results = [];
let browser = null;

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
/* poll `read` until `ok(value)` or `ms` run out; returns the last value read */
const until = async (read, ok, ms, every = 50) => {
  const t0 = Date.now();
  let v = await read();
  while (!ok(v) && Date.now() - t0 < ms) { await sleep(every); v = await read(); }
  return v;
};

/* a case: `fn(want)` calls want(ok, what-it-should-be-and-what-was-seen) for each thing it judges; an exception
   from fn is a failure of the case, named */
/* CASES=S11,S30 runs only those cases (for a quick look; the gate runs all) */
const ONLY = process.env.CASES ? process.env.CASES.split(",") : null;
const runCase = async (id, name, fn) => {
  if (ONLY && !ONLY.includes(id)) return;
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

/* a fresh context and page at a size (and motion preference); `fn(page)` is run and the context closed after it */
const withPage = async (viewport, fn, { reducedMotion = "no-preference" } = {}) => {
  const ctx = await browser.newContext({ viewport, reducedMotion });
  try {
    const page = await ctx.newPage();
    page.errors = [];
    page.on("pageerror", (e) => page.errors.push(e.message));
    return await fn(page);
  } finally { await ctx.close().catch(() => {}); }
};

const LONG = 90000;
/* a page opened at an address, with the fonts loaded and the page's own first drawing done */
const visit = async (page, path, ready) => {
  await page.goto(`${SITE}${path}`, { waitUntil: "load" });
  await page.locator(ready).first().waitFor({ state: "attached", timeout: LONG });
  await page.evaluate(() => document.fonts.ready);
  /* two frames: the page has laid out what it just drew */
  await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
};
const docsIndex = (page, path = "?preview#docs") => visit(page, path, "#docspad .skymap .chart .con .name text");
const door = async (page, path = "?preview") => {
  await page.goto(`${SITE}${path}`, { waitUntil: "load" });
  await page.locator("#gate").waitFor({ state: "visible", timeout: LONG });
  await page.locator("body.lit").waitFor({ state: "attached", timeout: LONG });
  /* the door takes a press only once its flight is ready */
  await page.locator("body.ready-flight").waitFor({ state: "attached", timeout: LONG });
  await page.evaluate(() => document.fonts.ready);
};

/* the box of an element, as a plain object (null when it is not there) */
const box = (page, sel) => page.evaluate((s) => {
  const e = document.querySelector(s);
  if (!e) return null;
  const r = e.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
}, sel);
const fmt = (b) => (b ? `${Math.round(b.left)},${Math.round(b.top)} ${Math.round(b.width)}x${Math.round(b.height)}` : "missing");

/* the server is up and the browser open before the first case */
await new Promise((ok, no) => {
  const t0 = Date.now();
  (async function poll() {
    try { await fetch(SITE); ok(); } catch { Date.now() - t0 > 10000 ? no(new Error("server did not start")) : setTimeout(poll, 100); }
  })();
});
browser = await openBrowser(playwright, BROWSER);

/* ── S1 to S6: the docs search ──────────────────────────────────────────────────────────────────────── */
const searchAt = async (page, text) => {
  await page.locator("#docspad .search input").fill(text);
  /* what the search says: entries for a word that matches, the "nothing" section for one that does not */
  await page.locator(text === "zzzzqq" ? "#docspad .results .none" : "#docspad .results .entry").first().waitFor({ state: "attached", timeout: LONG });
  await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
};
const resultsAbove = (size, id, kind) => runCase(id, `${size.width}x${size.height}: the ${kind === "hit" ? "first result" : "'nothing found' line"} is in the window and above the chart`, async (want) => {
  await withPage(size, async (page) => {
    await docsIndex(page);
    await searchAt(page, kind === "hit" ? "a" : "zzzzqq");
    const chart = await box(page, "#docspad .skymap");
    const first = await box(page, kind === "hit" ? "#docspad .results .entry" : "#docspad .results .none");
    want(!!chart && !!first, `control: the chart (${fmt(chart)}) and the ${kind === "hit" ? "first result" : "nothing line"} (${fmt(first)}) are both on the page`);
    if (!chart || !first) return;
    want(first.top >= 0 && first.top < size.height, `the ${kind === "hit" ? "first result" : "'nothing found' line"} should start inside the ${size.height} px window, but its top is ${Math.round(first.top)}`);
    want(first.top < chart.top, `the ${kind === "hit" ? "first result" : "'nothing found' line"} should be above the chart (top ${Math.round(chart.top)}), but its top is ${Math.round(first.top)}`);
  });
});
await resultsAbove({ width: 390, height: 844 }, "S1", "hit");
await resultsAbove({ width: 820, height: 1180 }, "S2", "hit");
await resultsAbove({ width: 390, height: 844 }, "S3", "none");
await resultsAbove({ width: 820, height: 1180 }, "S4", "none");

await runCase("S5", "390x844 and 820x1180: with the box empty the chart is above the results", async (want) => {
  for (const size of [{ width: 390, height: 844 }, { width: 820, height: 1180 }]) {
    await withPage(size, async (page) => {
      await docsIndex(page);
      await page.locator("#docspad .results .entry").first().waitFor({ state: "attached", timeout: LONG });
      const chart = await box(page, "#docspad .skymap"), res = await box(page, "#docspad .results");
      want(chart && res && chart.top < res.top, `${size.width} wide, box empty: the chart (top ${chart && Math.round(chart.top)}) should be above the results (top ${res && Math.round(res.top)})`);
    });
  }
});

await runCase("S6", "1440x900: the chart and the results do not change place when text is typed", async (want) => {
  await withPage({ width: 1440, height: 900 }, async (page) => {
    await docsIndex(page);
    await page.locator("#docspad .results .entry").first().waitFor({ state: "attached", timeout: LONG });
    const before = { chart: await box(page, "#docspad .skymap"), res: await box(page, "#docspad .results") };
    await searchAt(page, "a");
    const after = { chart: await box(page, "#docspad .skymap"), res: await box(page, "#docspad .results") };
    for (const k of ["chart", "res"]) {
      want(before[k] && after[k] && Math.abs(before[k].top - after[k].top) < 2 && Math.abs(before[k].left - after[k].left) < 2,
        `the ${k === "res" ? "results" : "chart"} should stay where it was (${fmt(before[k])}), but is now at ${fmt(after[k])}`);
    }
  });
});

/* ── S7: the information page's year ring, in reduced motion ────────────────────────────────────────── */
await runCase("S7", "reduced motion: the year ring's seven items sit apart, still, and the date is shown", async (want) => {
  await withPage({ width: 1440, height: 900 }, async (page) => {
    await visit(page, "?preview#info", "#infopad .yearring .bodies g");
    await page.locator("#infopad:not([hidden])").waitFor({ state: "attached", timeout: LONG });
    await page.evaluate(() => document.querySelector("#infopad .yearring").scrollIntoView({ block: "center" }));
    const read = () => page.evaluate(() => {
      const svg = document.querySelector("#infopad .yearring svg"), s = svg.getBoundingClientRect();
      const items = [...svg.querySelectorAll(".bodies g")].map((g) => { const r = g.querySelector("circle:nth-of-type(2)").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
      return { svg: { left: s.left, top: s.top, right: s.right, bottom: s.bottom }, items, date: svg.querySelector(".date")?.textContent ?? null };
    });
    const one = await read();
    want(one.items.length === 7, `control: the ring should have seven items, it has ${one.items.length}`);
    const near = [];
    for (let i = 0; i < one.items.length; i++) for (let j = i + 1; j < one.items.length; j++) if (Math.hypot(one.items[i].x - one.items[j].x, one.items[i].y - one.items[j].y) < 8) near.push(`${i}/${j}`);
    want(near.length === 0, `the seven items should sit at seven different places, but these pairs share one (within 8 px): ${near.join(" ") || "none"}`);
    const outside = one.items.filter((p) => p.x < one.svg.left || p.x > one.svg.right || p.y < one.svg.top || p.y > one.svg.bottom).length;
    want(outside === 0, `every item should be inside the ring's drawing (${Math.round(one.svg.left)},${Math.round(one.svg.top)} to ${Math.round(one.svg.right)},${Math.round(one.svg.bottom)}), but ${outside} are outside it`);
    want(!!one.date && !/^\s*[-–—]*\s*$/.test(one.date), `the date should not be blank or a dash, but it reads ${JSON.stringify(one.date)}`);
    /* a second reading after thirty drawn frames (frames, not seconds: however slowly the machine draws) */
    await page.evaluate(() => new Promise((ok) => { let n = 0; const tick = () => (++n >= 30 ? ok() : requestAnimationFrame(tick)); requestAnimationFrame(tick); }));
    const two = await read();
    const moved = one.items.filter((p, i) => Math.hypot(p.x - two.items[i].x, p.y - two.items[i].y) > 1).length;
    want(moved === 0 && one.date === two.date, `nothing should move between two readings, but ${moved} items moved and the date went from ${JSON.stringify(one.date)} to ${JSON.stringify(two.date)}`);
  }, { reducedMotion: "reduce" });
});

/* ── S8 to S11: the door's planets ──────────────────────────────────────────────────────────────────── */
const PHONE = { width: 390, height: 844 };
const planetName = (section, pad) => runCase(`S${section === "docs" ? 8 : section === "install" ? 9 : 10}`, `390x844: a click on the centre of the ${section} planet's name opens its page`, async (want) => {
  await withPage(PHONE, async (page) => {
    await door(page);
    /* the name's centre, where it is now, and a click there in the same breath (a name moves a few px a second at most) */
    const where = await until(() => page.evaluate((s) => {
      const t = document.querySelector(`#door .planet[data-section=${s}] .tag`);
      if (!t) return null;
      const r = t.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      /* a name whose centre is over its own planet's body is no test: that spot already answers today. The names
         ride their planets round, so one moment or another the centre is clear of it */
      const h = t.closest(".planet").querySelector(".hit").getBoundingClientRect(), pad = 6;
      const clear = x < h.left - pad || x > h.right + pad || y < h.top - pad || y > h.bottom + pad;
      return r.width > 0 && clear && x > 0 && x < innerWidth && y > 0 && y < innerHeight ? { x, y, text: t.textContent } : null;
    }, section), (v) => !!v, 120000, 100);
    want(!!where, `control: the ${section} planet's name was never in the window with its centre clear of its planet within 120 s`);
    if (!where) return;
    await page.mouse.click(where.x, where.y);
    const hash = await until(() => page.evaluate(() => location.hash), (h) => h === `#${section}`, 20000, 100);
    want(hash === `#${section}`, `a click on the name "${where.text}" (at ${Math.round(where.x)},${Math.round(where.y)}) should open #${section}, but the address is ${JSON.stringify(hash)}`);
    if (hash !== `#${section}`) return;
    const shown = await until(() => page.evaluate((id) => !document.getElementById(id).hidden, pad), (v) => v, 180000, 250);
    want(shown, `the ${section} page (#${pad}) never opened within 180 s`);
  });
});
await planetName("docs", "docspad");
await planetName("install", "installpad");
await planetName("info", "infopad");

await runCase("S11", "390x844: 'Get into Orbit' still goes in with a planet's name over it or over its edges", async (want) => {
  /* each name is moved over the button in turn (a later animation on the name replaces the ring's): over its edges and
     its centre the button must still be what is under every point of itself; then, with the name over its centre, the
     button is pressed. One page for each name */
  for (const section of ["docs", "install", "info"]) {
    await withPage(PHONE, async (page) => {
      await door(page);
      for (const at of ["left edge", "right edge", "top edge", "centre"]) {
        const got = await page.evaluate(({ s, at }) => {
          const gate = document.querySelector("#gate"), tag = document.querySelector(`#door .planet[data-section=${s}] .tag`);
          const centre = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
          const put = (dx, dy) => { for (const a of tag.getAnimations()) if (a.id === "screens-test") a.cancel(); const a = tag.animate([{ transform: `translate(${dx}px,${dy}px)` }], { duration: 1, fill: "forwards" }); a.id = "screens-test"; a.finish(); return centre(tag); };
          /* how a move on the name shows on the screen: two probes give the matrix, which solves the move wanted */
          const c0 = put(0, 0), cx = put(100, 0), cy = put(0, 100);
          const m = [[(cx.x - c0.x) / 100, (cy.x - c0.x) / 100], [(cx.y - c0.y) / 100, (cy.y - c0.y) / 100]];
          const det = m[0][0] * m[1][1] - m[0][1] * m[1][0];
          const g = gate.getBoundingClientRect();
          const goal = at === "centre" ? { x: g.left + g.width / 2, y: g.top + g.height / 2 }
            : at === "left edge" ? { x: g.left, y: g.top + g.height / 2 }
            : at === "right edge" ? { x: g.right, y: g.top + g.height / 2 } : { x: g.left + g.width / 2, y: g.top };
          const ex = goal.x - c0.x, ey = goal.y - c0.y;
          put((ex * m[1][1] - ey * m[0][1]) / det, (m[0][0] * ey - m[1][0] * ex) / det);
          const gr = gate.getBoundingClientRect(), over = tag.getBoundingClientRect();
          const overlaps = over.left < gr.right && over.right > gr.left && over.top < gr.bottom && over.bottom > gr.top;
          const points = [[.5, .5], [.1, .2], [.9, .2], [.1, .8], [.9, .8], [.5, .1], [.5, .9]].map(([fx, fy]) => ({ x: gr.left + gr.width * fx, y: gr.top + gr.height * fy }));
          const wrong = points.filter((p) => { const el = document.elementFromPoint(p.x, p.y); return !(el && (el === gate || gate.contains(el))); }).length;
          return { overlaps, wrong, centre: { x: gr.left + gr.width / 2, y: gr.top + gr.height / 2 } };
        }, { s: section, at });
        want(got.overlaps, `control: the ${section} name was not moved over the button (${at})`);
        want(got.wrong === 0, `with the ${section} name over the button's ${at}, ${got.wrong} of 7 points of the button answer to something other than the button`);
        if (at !== "centre") continue;
        await page.mouse.click(got.centre.x, got.centre.y);
        const went = await until(() => page.evaluate(() => location.hash === "#home" || /launching/.test(document.body.className)), (v) => v, 30000, 100);
        want(went, `a click on 'Get into Orbit' with the ${section} name over its centre should go in (#home or launching), but nothing happened`);
      }
    });
  }
});

/* ── S12 to S15: the translation notice ─────────────────────────────────────────────────────────────── */
const noticeBox = (page, sel) => box(page, sel);
const noticeNarrow = (id, where) => runCase(id, `/de/ at 390: the notice on the ${where} is at least 340 px wide, inside the window and at most 100 px tall`, async (want) => {
  await withPage(PHONE, async (page) => {
    if (where === "door") { await door(page, "de/?preview"); } else { await docsIndex(page, "de/?preview#docs"); await page.locator("#docspad:not([hidden])").waitFor({ state: "attached", timeout: LONG }); }
    const b = await noticeBox(page, where === "door" ? "#door .ai-notice" : "#docspad .ai-notice");
    want(!!b, "control: the notice is not on the page");
    if (!b) return;
    want(b.width >= 340, `the notice should be at least 340 px wide, but is ${Math.round(b.width)} px (${fmt(b)})`);
    want(b.left >= 0 && b.right <= PHONE.width && b.top >= 0 && b.bottom <= PHONE.height, `the notice should be inside the ${PHONE.width}x${PHONE.height} window, but is at ${fmt(b)}`);
    want(b.height <= 100, `the notice should be at most 100 px tall, but is ${Math.round(b.height)} px (${fmt(b)})`);
  });
});
await noticeNarrow("S12", "door");
await noticeNarrow("S13", "docs");
/* today's size at 1440 wide, measured before the fix: 560 x 71 on both, kept within a small tolerance */
const noticeWide = (id, where) => runCase(id, `/de/ at 1440: the notice on the ${where} is the size it is today (560 x 71)`, async (want) => {
  await withPage({ width: 1440, height: 900 }, async (page) => {
    if (where === "door") { await door(page, "de/?preview"); } else { await docsIndex(page, "de/?preview#docs"); await page.locator("#docspad:not([hidden])").waitFor({ state: "attached", timeout: LONG }); }
    const b = await noticeBox(page, where === "door" ? "#door .ai-notice" : "#docspad .ai-notice");
    want(!!b, "control: the notice is not on the page");
    if (!b) return;
    want(Math.abs(b.width - 560) <= 6 && Math.abs(b.height - 71) <= 6, `the notice should stay 560 x 71 (give or take 6 px), but is ${Math.round(b.width)} x ${Math.round(b.height)}`);
  });
});
await noticeWide("S14", "door");
await noticeWide("S15", "docs");

/* ── S16, S17: the fade behind the corner links ─────────────────────────────────────────────────────── */
/* the alpha of a computed linear-gradient at `y` px down a box `h` px tall, read as the browser reports it (colour stops
   in px or %), blended in premultiplied space as both engines do; null when the value is not a gradient this can read */
const gradientAlpha = (css, h, y) => {
  const m = /^linear-gradient\((.*)\)$/s.exec(css.trim());
  if (!m) return null;
  const parts = []; let depth = 0, cur = "";
  for (const ch of m[1]) { if (ch === "(") depth++; if (ch === ")") depth--; if (ch === "," && depth === 0) { parts.push(cur.trim()); cur = ""; } else cur += ch; }
  parts.push(cur.trim());
  if (/^(to |[-\d.]+deg)/.test(parts[0])) { if (!/^(to bottom|180deg)$/.test(parts[0])) return null; parts.shift(); }
  const stops = parts.map((p) => {
    const pos = /\s+(-?[\d.]+)(px|%)\s*$/.exec(p);
    const colour = pos ? p.slice(0, pos.index).trim() : p;
    let a;
    if (/^transparent$/i.test(colour)) a = 0;
    else { const c = /^rgba?\(([^)]*)\)$/.exec(colour) || /^color\(.*\/\s*([\d.%]+)\s*\)$/.exec(colour); if (!c) return null; const n = c[1].split(/[\s,\/]+/).filter(Boolean); a = /^rgba?\(/.test(colour) ? (n.length > 3 ? +n[3] : 1) : parseFloat(c[1]) / (c[1].endsWith("%") ? 100 : 1); }
    return { a, at: pos ? (pos[2] === "%" ? (+pos[1] / 100) * h : +pos[1]) : null };
  });
  if (stops.some((s) => !s)) return null;
  if (stops[0].at === null) stops[0].at = 0;
  if (stops[stops.length - 1].at === null) stops[stops.length - 1].at = h;
  for (let i = 1; i < stops.length; i++) if (stops[i].at === null) { let j = i; while (stops[j].at === null) j++; const lo = stops[i - 1].at, n = j - i + 1; for (let k = i; k < j; k++) stops[k].at = lo + ((stops[j].at - lo) * (k - i + 1)) / n; }
  if (y <= stops[0].at) return stops[0].a;
  for (let i = 1; i < stops.length; i++) if (y <= stops[i].at) { const s = stops[i - 1], e = stops[i]; return e.at === s.at ? e.a : s.a + ((e.a - s.a) * (y - s.at)) / (e.at - s.at); }
  return stops[stops.length - 1].a;
};
const topfadeAt = (id, name, path, ready, pad, scroll) => runCase(id, `390x844, scrolled: the fade behind the corner links of ${name} is opaque down to the bottom of the lowest`, async (want) => {
  await withPage(PHONE, async (page) => {
    await visit(page, path, ready);
    await page.locator(`#${pad}:not([hidden])`).waitFor({ state: "attached", timeout: LONG });
    await page.evaluate(([p, s]) => { const sc = document.querySelector(`#${p} .scroll`); sc.scrollTop = s; return sc.scrollTop; }, [pad, scroll]);
    const st = await until(() => page.evaluate((p) => document.querySelector(`#${p} .scroll`).scrollTop, pad), (v) => v > 100, 10000, 100);
    want(st > 100, `control: the page should be scrolled, but scrollTop is ${st}`);
    const g = await page.evaluate((p) => {
      const rect = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return b.width ? { top: b.top, bottom: b.bottom } : null; };
      const tf = document.querySelector(`#${p} .topfade`), cs = getComputedStyle(tf), r = tf.getBoundingClientRect();
      return { image: cs.backgroundImage, colour: cs.backgroundColor, top: r.top, h: r.height, langs: rect(".langs button"), back: rect(`#${p} .back`), mark: rect(`#${p} .mark-row`) };
    }, pad);
    const lows = [g.langs, g.back, g.mark].filter(Boolean).map((b) => b.bottom - g.top);
    want(g.langs && lows.length >= 2, `control: the language button and at least one other corner control are shown (${JSON.stringify({ langs: !!g.langs, back: !!g.back, mark: !!g.mark })})`);
    const y = Math.max(...lows);
    const a = g.image === "none" ? (/rgba?\([^)]*\)/.test(g.colour) ? (g.colour.match(/[\d.]+/g)[3] ?? 1) : null) : gradientAlpha(g.image, g.h, y);
    if (a === null) throw new Error(`the fade's background could not be read (${g.image} on ${g.colour})`);
    want(+a >= 0.95, `the fade should be at least 95% opaque down to ${Math.round(y)} px (the bottom of the lowest corner control), but it is ${(+a * 100).toFixed(0)}% there (${g.image}, ${Math.round(g.h)} px tall)`);
  });
});
await topfadeAt("S16", "the docs reader", "?preview#docs/overview", "#docspad .reader:not([hidden]) .body > *", "docspad", 600);
await topfadeAt("S17", "the information page", "?preview#info", "#infopad .about .hero", "infopad", 600);

/* ── S18 to S20: small print ────────────────────────────────────────────────────────────────────────── */
const GREY = [150, 140, 125];
const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const over = (c, a, under) => c.map((v, i) => v * a + under[i] * (1 - a));
const smallPrint = (id, name, path, ready, pad, sels) => runCase(id, `${name}: its colour has 4.5:1 over a mid-grey picture (or has a halo and has it against the background)`, async (want) => {
  await withPage(PHONE, async (page) => {
    await visit(page, path, ready);
    await page.locator(`#${pad}:not([hidden])`).waitFor({ state: "attached", timeout: LONG });
    /* the chrome's own fade-in is done: the opacity it ends on is what is judged */
    await until(() => page.evaluate((ss) => ss.map((s) => { let o = 1; for (let x = document.querySelector(s); x; x = x.parentElement) o *= +getComputedStyle(x).opacity; return o; }).every((o) => o >= 0.99), sels), (v) => v, 20000, 100);
    const got = await page.evaluate(({ ss, p }) => {
      const probe = document.createElement("i"); probe.style.cssText = "position:absolute;width:0;height:0;background:var(--bg)"; document.getElementById(p).appendChild(probe);
      const bg = getComputedStyle(probe).backgroundColor; probe.remove();
      return { bg, items: ss.map((s) => {
        const e = document.querySelector(s); if (!e) return { s, missing: true };
        const cs = getComputedStyle(e); let o = 1; for (let x = e; x; x = x.parentElement) o *= +getComputedStyle(x).opacity;
        return { s, color: cs.color, shadow: cs.textShadow, opacity: o, text: e.textContent.trim().slice(0, 30) };
      }) };
    }, { ss: sels, p: pad });
    const nums = (c) => (c.match(/[\d.]+/g) || []).map(Number);
    const bgc = nums(got.bg).slice(0, 3);
    want(bgc.length === 3, `control: the page background could not be read (${got.bg})`);
    for (const it of got.items) {
      want(!it.missing, `control: ${it.s} is not on the page`);
      if (it.missing) continue;
      const c = nums(it.color), a = (c[3] ?? 1) * it.opacity, col = c.slice(0, 3);
      const plain = ratio(over(col, a, GREY), GREY);
      /* a halo: a text-shadow of the background colour, drawn at least half opaque */
      const halo = (it.shadow.match(/rgba?\([^)]*\)/g) || []).some((s) => { const n = nums(s); return n.slice(0, 3).every((v, i) => Math.abs(v - bgc[i]) <= 6) && (n[3] ?? 1) >= 0.5; });
      const haloed = halo ? ratio(over(col, a, bgc), bgc) : 0;
      want(plain >= 4.5 || (halo && haloed >= 4.5), `${it.s} ("${it.text}", colour ${it.color}, opacity ${it.opacity}) should have 4.5:1 over rgb(${GREY}) with no halo counted (it has ${plain.toFixed(2)}:1), or a halo of the background colour and 4.5:1 against it (${halo ? `halo, ${haloed.toFixed(2)}:1` : "no halo"})`);
    }
  });
});
await smallPrint("S18", "the install page's foot", "?preview#install", "#installpad .doorfoot.by", "installpad", ["#installpad .doorfoot.by", "#installpad .doorfoot.by a"]);
await smallPrint("S19", "the install page's NASA credit", "?preview#install", "#installpad .credit", "installpad", ["#installpad .credit", "#installpad .credit a"]);
await smallPrint("S20", "the docs stamp", "?preview#docs", "#docspad .skymap .chart .con .name text", "docspad", ["#docspad .stamp"]);

/* ── S21 to S25: the smaller ones ───────────────────────────────────────────────────────────────────── */
await runCase("S21", "1440x900: the docs reader's title is left-aligned", async (want) => {
  await withPage({ width: 1440, height: 900 }, async (page) => {
    await visit(page, "?preview#docs/overview", "#docspad .reader:not([hidden]) .body > *");
    const a = await page.evaluate(() => getComputedStyle(document.querySelector("#docspad .reader h1")).textAlign);
    want(a === "left" || a === "start", `the reader's title should be left-aligned, but text-align is ${a}`);
  });
});
await runCase("S22", "1440x900: the docs index heading stays centred", async (want) => {
  await withPage({ width: 1440, height: 900 }, async (page) => {
    await docsIndex(page);
    const a = await page.evaluate(() => getComputedStyle(document.querySelector("#docspad .index h1")).textAlign);
    want(a === "center", `the index heading should be centred, but text-align is ${a}`);
  });
});
const arabicChart = (id, width) => runCase(id, `Arabic, ${width}x900: the reader's 'on this page' chart is inside the window`, async (want) => {
  await withPage({ width, height: 900 }, async (page) => {
    await visit(page, "ar/?preview#docs/overview", "#docspad .reader:not([hidden]) .pagechart text");
    const r = await page.evaluate(() => {
      const all = [document.querySelector("#docspad .onpage"), ...document.querySelectorAll("#docspad .pagechart text, #docspad .pagechart circle")].map((e) => e.getBoundingClientRect()).filter((b) => b.width);
      return { n: all.length, left: Math.min(...all.map((b) => b.left)), right: Math.max(...all.map((b) => b.right)), w: innerWidth };
    });
    want(r.n > 5, `control: the chart should have its labels and stars, but ${r.n} boxes were found`);
    want(r.left >= 0 && r.right <= r.w, `the chart should be inside the window (0 to ${r.w}), but it runs from ${Math.round(r.left)} to ${Math.round(r.right)}`);
  });
});
await arabicChart("S23", 1440);
await arabicChart("S24", 1100);
await runCase("S25", "Arabic door: the brand name's font family starts with Space Grotesk", async (want) => {
  await withPage({ width: 1440, height: 900 }, async (page) => {
    await door(page, "ar/?preview");
    const f = await page.evaluate(() => getComputedStyle(document.querySelector("#door .name")).fontFamily);
    want(/^["']?Space Grotesk/i.test(f), `the name's font family should start with Space Grotesk, but is ${f}`);
  });
});

/* ── S26 to S29: the docs chart's labels ────────────────────────────────────────────────────────────── */
const labels = (page) => page.evaluate(() => [...document.querySelectorAll("#docspad .chart .con .name text")].map((t) => { const r = t.getBoundingClientRect(); return { t: t.textContent, left: r.left, top: r.top, right: r.right, bottom: r.bottom }; }));
const hits = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
await runCase("S26", "390x844: no two group labels of the docs chart overlap", async (want) => {
  await withPage(PHONE, async (page) => {
    await docsIndex(page);
    const ls = await labels(page);
    want(ls.length >= 5, `control: the chart should have its group labels, but ${ls.length} were found`);
    const clash = [];
    for (let i = 0; i < ls.length; i++) for (let j = i + 1; j < ls.length; j++) if (hits(ls[i], ls[j])) clash.push(`"${ls[i].t}" and "${ls[j].t}"`);
    want(clash.length === 0, `no two group labels should overlap, but these do: ${clash.join("; ")}`);
  });
});
for (const [id, width] of [["S27", 1100], ["S28", 1200], ["S29", 1300]]) {
  await runCase(id, `${width}x900: no group label of the docs chart overlaps the results column`, async (want) => {
    await withPage({ width, height: 900 }, async (page) => {
      await docsIndex(page);
      await page.locator("#docspad .results .entry").first().waitFor({ state: "attached", timeout: LONG });
      const ls = await labels(page), res = await box(page, "#docspad .results");
      want(ls.length >= 5 && !!res, `control: the chart has ${ls.length} labels and the results column is ${fmt(res)}`);
      const under = ls.filter((l) => res && hits(l, res)).map((l) => l.t);
      want(under.length === 0, `no group label should be under the results column (${fmt(res)}), but these are: ${under.join("; ")}`);
    });
  });
}

/* ── S30 to S33: the year ring's labels on a phone ─────────────────────────────────────────────────── */
/* Motion is sampled on the page's own clock, not the wall's: the browser's clock is replaced (page.clock) and run on
   in 1 s steps, so a full turn of the ring (about 90 s of the page's time, the dates run a month a second) takes as
   long as the machine needs to draw it, not 90 s. What could slip through: a label out of the window for less than
   1 s of page time, between two samples. */
const ringLabels = (page) => page.evaluate(() => ({
  date: document.querySelector("#infopad .yearring .date")?.textContent ?? "",
  labels: [...document.querySelectorAll("#infopad .yearring .bodies g text")].map((t) => { const r = t.getBoundingClientRect(); return { t: t.textContent, left: r.left, right: r.right, width: r.width }; }),
  w: innerWidth,
}));
const ringCase = (id, reducedMotion) => runCase(id, `390x844, ${reducedMotion === "reduce" ? "reduced motion" : "normal motion"}: every year-ring label is inside the window all round the orbit`, async (want) => {
  await withPage(PHONE, async (page) => {
    await visit(page, "?preview#info", "#infopad .yearring .bodies g");
    await page.locator("#infopad:not([hidden])").waitFor({ state: "attached", timeout: LONG });
    await page.evaluate(() => document.querySelector("#infopad .yearring").scrollIntoView({ block: "center" }));
    const first = await until(() => ringLabels(page), (r) => r.labels.length === 7 && r.labels.every((l) => l.width > 0), 30000, 100);
    want(first.labels.length === 7, `control: the ring should have seven labels, it has ${first.labels.length}`);
    const out = new Map(); const dates = new Set();
    const judge = (r) => { dates.add(r.date); for (const l of r.labels) if (l.left < 0 || l.right > r.w) out.set(l.t.replace(/^✓ /, ""), `${Math.round(l.left)} to ${Math.round(l.right)}`); };
    judge(first);
    if (reducedMotion !== "reduce") {
      await page.clock.install();
      for (let i = 0; i < 100; i++) { await page.clock.runFor(1000); judge(await ringLabels(page)); }
      want(dates.size >= 60, `control: the ring should have turned (its date changed ${dates.size} times in 100 s of the page's time)`);
    }
    want(out.size === 0, `every label should be inside 0 to ${first.w}, but these were not: ${[...out].map(([k, v]) => `${k} (${v})`).join("; ")}`);
  }, { reducedMotion });
});
await ringCase("S30", "no-preference");
await ringCase("S31", "reduce");

/* ── S32 to S34: what is at rest sits below the fade; the fade's height by width ───────────────────── */
const restBelowFade = (id, width) => runCase(id, `${width} wide, nothing scrolled: the docs index heading, the reader's first line and the information page's first line start below the fade`, async (want) => {
  const size = { width, height: 900 };
  await withPage(size, async (page) => {
    await docsIndex(page);
    const r = await page.evaluate(() => ({ fade: document.querySelector("#docspad .topfade").getBoundingClientRect().bottom, top: document.querySelector("#docspad .index h1").getBoundingClientRect().top }));
    want(r.top >= r.fade, `the docs index heading should start below the fade (bottom ${Math.round(r.fade)}), but starts at ${Math.round(r.top)}`);
  });
  await withPage(size, async (page) => {
    await visit(page, "?preview#docs/overview", "#docspad .reader:not([hidden]) .body > *");
    const r = await page.evaluate(() => ({ st: document.querySelector("#docspad .scroll").scrollTop, fade: document.querySelector("#docspad .topfade").getBoundingClientRect().bottom, top: document.querySelector("#docspad .reader .readhead .corner.from").getBoundingClientRect().top }));
    want(r.st === 0, `control: the reader should be unscrolled, scrollTop is ${r.st}`);
    want(r.top >= r.fade, `the reader's first line should start below the fade (bottom ${Math.round(r.fade)}), but starts at ${Math.round(r.top)}`);
  });
  await withPage(size, async (page) => {
    await visit(page, "?preview#info", "#infopad .about .hero h1");
    await page.locator("#infopad:not([hidden])").waitFor({ state: "attached", timeout: LONG });
    const r = await page.evaluate(() => ({ st: document.querySelector("#infopad .scroll").scrollTop, fade: document.querySelector("#infopad .topfade").getBoundingClientRect().bottom, top: document.querySelector("#infopad .about .hero h1").getBoundingClientRect().top }));
    want(r.st === 0, `control: the information page should be unscrolled, scrollTop is ${r.st}`);
    want(r.top >= r.fade, `the information page's first line (its title) should start below the fade (bottom ${Math.round(r.fade)}), but starts at ${Math.round(r.top)}`);
  });
});
await restBelowFade("S32", 390);
await restBelowFade("S33", 820);

/* the original fade is 92 px tall; under 1100 px it is taller (the star chart is not dimmed at 1100 and wider) */
await runCase("S34", "the fade is 92 px tall at 1100 and wider and taller under 1100 (1099 and 1100)", async (want) => {
  const heights = {};
  for (const width of [1099, 1100, 1440]) {
    await withPage({ width, height: 900 }, async (page) => {
      await docsIndex(page);
      heights[width] = await page.evaluate(() => document.querySelector("#docspad .topfade").getBoundingClientRect().height);
    });
  }
  want(Math.abs(heights[1100] - 92) < 1 && Math.abs(heights[1440] - 92) < 1, `the fade should be its original 92 px at 1100 and 1440, but is ${heights[1100]} and ${heights[1440]}`);
  want(heights[1099] > 92 + 1, `the fade should be taller than 92 px at 1099, but is ${heights[1099]}`);
});

/* ── S35: the ring after a turn of the phone ────────────────────────────────────────────────────────── */
await runCase("S35", "reduced motion: the information page opened at 844x390 and turned to 390x844 has every year-ring label inside the window and a date", async (want) => {
  await withPage({ width: 844, height: 390 }, async (page) => {
    await visit(page, "?preview#info", "#infopad .yearring .bodies g");
    await page.locator("#infopad:not([hidden])").waitFor({ state: "attached", timeout: LONG });
    await page.setViewportSize(PHONE);
    await page.evaluate(() => document.querySelector("#infopad .yearring").scrollIntoView({ block: "center" }));
    /* the page settles by itself after the resize: waited on up to 30 s, until every label is inside */
    const inside = (r) => r.labels.length === 7 && r.labels.every((l) => l.width > 0 && l.left >= 0 && l.right <= r.w);
    const r = await until(() => ringLabels(page), inside, 30000, 100);
    want(r.labels.length === 7, `control: the ring should have seven labels, it has ${r.labels.length}`);
    const out = r.labels.filter((l) => l.left < 0 || l.right > r.w).map((l) => `${l.t} (${Math.round(l.left)} to ${Math.round(l.right)})`);
    want(out.length === 0, `every label should be inside 0 to ${r.w} after the turn, but these were not: ${out.join("; ")}`);
    want(!!r.date && !/^\s*[-–—]*\s*$/.test(r.date), `the date should not be blank or a dash, but it reads ${JSON.stringify(r.date)}`);
  }, { reducedMotion: "reduce" });
});

/* the button's rounded corners are left out of the points: what answers there is the button's own box */
/* ── S36: the planets never take a tap meant for the way in ─────────────────────────────────────────── */
/* The planets turn on CSS and Web Animations, which the page's clock (page.clock) does not drive, so the turn is
   stepped by setting each planet's animations to the same fraction of their own length, 72 steps from 0 to 1: one full
   turn of every planet, each on its own. What could slip through: a planet and a name crossing the button only
   between two steps (5 degrees of turn), and two planets' phases against each other (the planets cannot reach the
   button together: each is judged alone, with the others at the same fraction, never at the same phase as a real turn). */
for (const [id, width, height] of [["S36a", 390, 844], ["S36b", 1440, 900]]) {
  await runCase(id, `${width}x${height}: over a full turn of the planets nothing of theirs (tap area or name) takes a tap meant for 'Get into Orbit'`, async (want) => {
    await withPage({ width, height }, async (page) => {
      await door(page);
      const got = await page.evaluate(() => {
        const gate = document.querySelector("#gate");
        const anims = document.getAnimations().filter((a) => a.effect?.target?.closest?.("#door .planet"));
        for (const a of anims) a.pause();
        const bad = new Map(); let n = 0;
        for (let k = 0; k < 72; k++) {
          for (const a of anims) { const d = a.effect.getComputedTiming().duration; if (typeof d === "number" && d > 0) a.currentTime = (k / 72) * d; }
          const g = gate.getBoundingClientRect();
          for (let i = 0; i <= 6; i++) for (let j = 0; j <= 4; j++) {
            const el = document.elementFromPoint(g.left + g.width * (0.2 + 0.6 * (i / 6)), g.top + g.height * (0.25 + 0.5 * (j / 4)));
            n++;
            if (!(el && (el === gate || gate.contains(el)))) { const pl = el?.closest?.(".planet"); bad.set(`${pl ? pl.dataset.section : "other"} ${el?.className || el?.tagName}`, (bad.get(`${pl ? pl.dataset.section : "other"} ${el?.className || el?.tagName}`) || 0) + 1); }
          }
        }
        return { anims: anims.length, n, bad: [...bad] };
      });
      want(got.anims > 0, "control: the planets have no animations to step, so nothing was turned");
      want(got.bad.length === 0, `the button should answer at all ${got.n} points over a full turn, but these took points of it: ${got.bad.map(([k, v]) => `${k} x${v}`).join("; ")}`);
    });
  });
}

/* ── S37: the translation notice on the information and install pages ──────────────────────────────── */
for (const lang of ["de", "ar"]) {
  for (const [pad, hash] of [["infopad", "info"], ["installpad", "install"]]) {
    await runCase(`S37-${lang}-${hash}`, `/${lang}/ at 390: the notice on the ${hash} page is at least 340 px wide, inside the window, at most 100 px tall and as big in type as the door's`, async (want) => {
      await withPage(PHONE, async (page) => {
        await visit(page, `${lang}/?preview#${hash}`, `#${pad} .ai-notice`);
        await page.locator(`#${pad}:not([hidden])`).waitFor({ state: "attached", timeout: LONG });
        const b = await box(page, `#${pad} .ai-notice`);
        const sizes = await page.evaluate((p) => ({ pad: getComputedStyle(document.querySelector(`#${p} .ai-notice`)).fontSize, door: getComputedStyle(document.querySelector("#door .ai-notice")).fontSize }), pad);
        want(!!b, "control: the notice is not on the page");
        if (!b) return;
        want(b.width >= 340, `the notice should be at least 340 px wide, but is ${Math.round(b.width)} px (${fmt(b)})`);
        want(b.left >= 0 && b.right <= PHONE.width && b.top >= 0 && b.bottom <= PHONE.height, `the notice should be inside the ${PHONE.width}x${PHONE.height} window, but is at ${Math.round(b.left)} to ${Math.round(b.right)} across, ${Math.round(b.top)} to ${Math.round(b.bottom)} down (${fmt(b)})`);
        want(b.height <= 100, `the notice should be at most 100 px tall, but is ${Math.round(b.height)} px (${fmt(b)})`);
        want(sizes.pad === sizes.door, `the notice's text should be the door's size (${sizes.door}), but is ${sizes.pad}`);
      });
    });
  }
}
await runCase("S37-wide", "/de/ at 1440: the notice on the information page is 560 x 71, as on the docs", async (want) => {
  await withPage({ width: 1440, height: 900 }, async (page) => {
    await visit(page, "de/?preview#info", "#infopad .ai-notice");
    await page.locator("#infopad:not([hidden])").waitFor({ state: "attached", timeout: LONG });
    const b = await box(page, "#infopad .ai-notice");
    want(!!b && Math.abs(b.width - 560) <= 6 && Math.abs(b.height - 71) <= 6, `the notice should be 560 x 71 (give or take 6 px), but is ${fmt(b)}`);
  });
});

/* ── done ───────────────────────────────────────────────────────────────────────────────────────────── */
await browser?.close().catch(() => {});
server?.kill();
const bad = results.filter((r) => r.problems.length);
console.log(bad.length ? `\nscreens-test: failed (${bad.map((r) => r.id).join(", ")})` : "\nscreens-test: ok");
process.exit(bad.length ? 1 : 0);
