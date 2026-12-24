/*
 * Live test for the docs star chart on the wide screen, in English and in Arabic (#205), written from the brief alone:
 *
 *   Names clear of results     every constellation name lies wholly left or wholly right of the results column and inside the window
 *   Name on its own side       a name left of the window's middle ends at its anchor, one right of it starts there
 *   Hover label away from star the label of the leftmost star lies right of it, of the rightmost star left of it (1280x800)
 *   Same place in both         a name on /ar/ and / has the same box, both drawn from the English index: after an import the
 *                              translation can be a section behind, and one section more moves every later star
 *   Word order                 on /ar/ the label of a mixed Arabic and Latin title draws its Arabic to the right of its Latin
 *   Narrow and mid             at 600 and 900 wide the chart is not wide and each name is centred on its anchor
 *   Page chart                 on /ar/#docs/using every page-chart label starts right of its own star
 *
 * The docs are replaced nightly: nothing here depends on how many names there are or what they say, only that there
 * is at least one on each side. Tolerance 1 px. Reduced motion. Whatever browser BROWSER names.
 *
 *   PLAYWRIGHT_ROOT=$(ls -d ~/projects/orbit/node_modules/.pnpm/playwright@*\/node_modules/playwright | sort -V | tail -1) \
 *     BROWSER=chromium node tools/ci/docs-chart-sides-test.mjs
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { freePort, openBrowser } from "./live-lib.mjs";

const playwright = createRequire(import.meta.url)(process.env.PLAYWRIGHT_ROOT || "playwright");
const BROWSER = process.env.BROWSER || "chromium";
const SITE = process.env.SITE || `http://127.0.0.1:${await freePort()}/`;
const here = dirname(fileURLToPath(import.meta.url));
const server = process.env.SITE ? null : spawn(process.execPath, [join(here, "serve.mjs"), new URL(SITE).port], { stdio: ["ignore", "ignore", "inherit"] });

const TOL = 1;
const SIZES = [[1100, 800], [1280, 800], [1600, 900]];
let failed = false;
const check = (name, ok, detail) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${detail}`); if (!ok) failed = true; };
const f = (n) => Number(n).toFixed(1);

/* in the page: where each name sits, and where the results column is */
const NAMES = () => {
  const chart = document.querySelector(".pad.docs .chart"), res = document.querySelector(".pad.docs .results").getBoundingClientRect();
  return {
    iw: innerWidth, res: { l: res.left, r: res.right },
    names: [...chart.querySelectorAll(".con .name text")].map((t) => {
      const b = t.getBoundingClientRect(), m = t.getScreenCTM(), x = +t.getAttribute("x");
      return { text: t.textContent, l: b.left, r: b.right, anchorX: m.a * x + m.e, anchor: t.getAttribute("text-anchor") };
    }),
  };
};
/* waits until the chart is wide and has names on both sides of the window's middle */
const READY = () => {
  const chart = document.querySelector(".pad.docs .chart");
  if (!chart || !chart.classList.contains("wide")) return false;
  const ts = [...chart.querySelectorAll(".con .name text")].map((t) => { const b = t.getBoundingClientRect(); return (b.left + b.right) / 2; });
  return ts.some((c) => c < innerWidth / 2) && ts.some((c) => c >= innerWidth / 2);
};

let browser = null;
const open = async (path, w, h, englishIndex = false) => {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, reducedMotion: "reduce", serviceWorkers: "block" });
  const page = await ctx.newPage();
  if (englishIndex) await page.route(/\/assets\/docs-i18n\/ar\/index\.json(\?.*)?$/, (route) => route.fulfill({ path: join(here, "../../assets/docs/index.json"), contentType: "application/json" }));
  await page.goto(`${SITE}${path}`, { waitUntil: "load" });
  return { page, close: () => ctx.close() };
};
const openWide = async (path, w, h, englishIndex) => {
  const s = await open(path, w, h, englishIndex);
  try { await s.page.waitForFunction(READY, null, { timeout: 20000 }); } catch { /* the checks say it */ }
  await s.page.waitForTimeout(700);
  return s;
};

try {
  browser = await openBrowser(playwright, BROWSER);
  const seen = {};   /* "<size>" -> the English names, for the same-place check */

  for (const [w, h] of SIZES) {
    for (const [lang, path] of [["ar", "ar/#docs"], ["en", "#docs"]]) {
      const tag = `${lang} ${w}x${h}`, s = await openWide(path, w, h);
      const m = await s.page.evaluate(NAMES);
      const ok = m.names.length > 0 && m.names.some((n) => (n.l + n.r) / 2 < m.iw / 2) && m.names.some((n) => (n.l + n.r) / 2 >= m.iw / 2);
      check(`Names present on both sides, ${tag}`, ok, (ok ? `${m.names.length} names` : `${m.names.length} names; the chart never went wide with a name on each side of the middle`));
      if (!ok) { await s.close(); continue; }
      if (lang === "en") seen[`${w}x${h}`] = m.names;

      const bad = m.names.filter((n) => !((n.r <= m.res.l + TOL || n.l >= m.res.r - TOL) && n.l >= -TOL && n.r <= m.iw + TOL));
      check(`Names clear of the results, ${tag}`, bad.length === 0,
        bad.length ? `${bad.length} of ${m.names.length} names touch the results column (${f(m.res.l)} to ${f(m.res.r)}) or leave the window (0 to ${m.iw}): ${bad.map((n) => `"${n.text}" ${f(n.l)} to ${f(n.r)}`).join("; ")}` : `${m.names.length} names clear`);

      const off = m.names.filter((n) => ((n.l + n.r) / 2 < m.iw / 2 ? Math.abs(n.r - n.anchorX) : Math.abs(n.l - n.anchorX)) > TOL);
      check(`Name on its own side, ${tag}`, off.length === 0,
        off.length ? `${off.length} names are not at their anchor: ${off.map((n) => `"${n.text}" box ${f(n.l)} to ${f(n.r)}, anchor ${f(n.anchorX)}`).join("; ")}` : "all at their anchors");

      if (w === 1280) {
        const tips = await s.page.evaluate(() => {
          const stars = [...document.querySelectorAll(".pad.docs .chart .star")].map((g) => { const b = g.querySelector(".dot").getBoundingClientRect(); return { g, cx: (b.left + b.right) / 2 }; });
          const tipBox = (g) => { g.focus(); const b = document.querySelector(".pad.docs .chart .tip text").getBoundingClientRect(); g.blur(); return { l: b.left, r: b.right }; };
          const lo = stars.reduce((a, s) => (s.cx < a.cx ? s : a)), hi = stars.reduce((a, s) => (s.cx > a.cx ? s : a));
          return { n: stars.length, lo: { cx: lo.cx, ...tipBox(lo.g) }, hi: { cx: hi.cx, ...tipBox(hi.g) } };
        });
        check(`Hover label away from its star, ${tag}`, tips.n > 0 && tips.lo.l >= tips.lo.cx - TOL && tips.hi.r <= tips.hi.cx + TOL,
          `leftmost star at ${f(tips.lo.cx)}, label ${f(tips.lo.l)} to ${f(tips.lo.r)} (must start right of it); rightmost star at ${f(tips.hi.cx)}, label ${f(tips.hi.l)} to ${f(tips.hi.r)} (must end left of it)`);
      }

      if (lang === "ar" && w === 1280) {
        const wo = await s.page.evaluate(() => {
          const arabic = /\p{Script=Arabic}/u, latin = /\p{Script=Latin}/u;
          const stars = [...document.querySelectorAll(".pad.docs .chart .star")].filter((g) => { const t = g.getAttribute("aria-label") || ""; return arabic.test(t[[...t].findIndex((c) => /\p{L}/u.test(c))] || "") && latin.test(t); });
          if (!stars.length) return { n: 0 };
          const bad = [];
          for (const g of stars) {
            g.focus();
            const t = document.querySelector(".pad.docs .chart .tip text"), s = t.textContent;
            const ia = [...s].findIndex((c) => arabic.test(c)), il = [...s].findIndex((c) => latin.test(c));
            const xa = t.getExtentOfChar(ia).x, xl = t.getExtentOfChar(il).x;
            if (!(xa > xl)) bad.push(`"${s}" Arabic at ${xa.toFixed(1)}, Latin at ${xl.toFixed(1)}`);
            g.blur();
          }
          return { n: stars.length, bad };
        });
        check("Word order in the hover label (ar)", wo.n > 0 && wo.bad.length === 0, wo.n === 0 ? "no star title begins with an Arabic letter and holds a Latin one" : wo.bad.length ? `Arabic is not right of Latin: ${wo.bad.join("; ")}` : `${wo.n} titles drawn right to left`);
      }
      await s.close();
    }
  }

  for (const [w, h] of SIZES) {
    const en = seen[`${w}x${h}`];
    if (!en) continue;   /* said above */
    const s = await openWide("ar/#docs", w, h, true), ar = (await s.page.evaluate(NAMES)).names, diff = [];
    await s.close();
    for (const e of en) {
      const a = ar.find((n) => n.text === e.text);
      if (!a) diff.push(`"${e.text}" is not on the Arabic chart`);
      else if (Math.abs(e.l - a.l) > TOL || Math.abs(e.r - a.r) > TOL) diff.push(`"${e.text}" ar ${f(a.l)} to ${f(a.r)}, en ${f(e.l)} to ${f(e.r)}`);
    }
    check(`Same place in both languages, ${w}x${h}`, diff.length === 0, diff.length ? `${diff.length} names differ: ${diff.join("; ")}` : `${en.length} names sit in the same box`);
  }

  for (const [w, h] of [[600, 900], [900, 800]]) {
    const s = await open("ar/#docs", w, h);
    try { await s.page.waitForFunction(() => document.querySelectorAll(".pad.docs .chart .con .name text").length > 0, null, { timeout: 20000 }); } catch { /* said below */ }
    await s.page.waitForTimeout(700);
    const m = await s.page.evaluate(() => {
      const chart = document.querySelector(".pad.docs .chart");
      return { wide: !!chart && chart.classList.contains("wide"), names: [...(chart ? chart.querySelectorAll(".con .name text") : [])].map((t) => { const b = t.getBoundingClientRect(), mm = t.getScreenCTM(); return { text: t.textContent, c: (b.left + b.right) / 2, a: mm.a * +t.getAttribute("x") + mm.e }; }) };
    });
    const off = m.names.filter((n) => Math.abs(n.c - n.a) > TOL);
    check(`Narrow and mid, ar ${w}x${h}`, m.names.length > 0 && !m.wide && off.length === 0,
      m.names.length === 0 ? "no names drawn" : m.wide ? "the chart is wide" : off.length ? `${off.length} names off centre: ${off.map((n) => `"${n.text}" centre ${f(n.c)}, anchor ${f(n.a)}`).join("; ")}` : `${m.names.length} names centred`);
    await s.close();
  }

  {
    const s = await open("ar/#docs/using", 1280, 800);
    try { await s.page.waitForFunction(() => document.querySelectorAll(".pagechart .pstar text").length > 0, null, { timeout: 20000 }); } catch { /* said below */ }
    await s.page.waitForTimeout(700);
    const m = await s.page.evaluate(() => [...document.querySelectorAll(".pagechart .pstar")].map((g) => { const d = g.querySelector(".dot").getBoundingClientRect(), t = g.querySelector("text").getBoundingClientRect(); return { text: g.querySelector("text").textContent, cx: (d.left + d.right) / 2, l: t.left }; }));
    const bad = m.filter((p) => p.l < p.cx - TOL);
    check("Page chart labels right of their stars (ar)", m.length > 0 && bad.length === 0, m.length === 0 ? "no page-chart stars drawn" : bad.length ? `${bad.length} labels start left of their star: ${bad.map((p) => `"${p.text}" ${f(p.l)} vs ${f(p.cx)}`).join("; ")}` : `${m.length} labels clear`);
    await s.close();
  }
} catch (e) {
  check("harness", false, String(e && e.stack || e));
} finally {
  if (browser) await browser.close();
  if (server) server.kill();
}
process.exit(failed ? 1 : 0);
