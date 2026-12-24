/*
 * Test for opening the site as alpha (#203), written from the spec alone (body-open-alpha, "Spec" 1 to 7), before
 * the code. Over index.html and the eight translated pages (tools/i18n/languages.json). No browser.
 *   O1  no data-maintenance on <html>, and no data-i18n-attr pair naming it (spec 1)
 *   O2  the door block and the dusk block each hold exactly one <div class="release" data-channel="alpha">alpha</div>,
 *       and the page holds no other (spec 2)
 *   O3  doorBlocks() (tools/door-markup.mjs) puts the tag back on both surfaces of a page whose tag was removed (spec 3)
 *   O4  the way back is kept: launching-soon in every catalogue, the ?preview script on every page, and main.js
 *       still reads data-maintenance (spec 4)
 *   O5  closing the site again works: in a scratch copy, the two attributes put back on index.html's <html> and
 *       `node tools/pages.mjs` run, each translated page carries the attribute with its own catalogue's words (spec 4)
 *   O6  tools/ci/i18n-check.mjs still refuses an unused key in en.json, but excuses launching-soon (used only while closed)
 *
 *   node tools/ci/open-alpha-test.mjs
 *
 * No dependencies and no browser.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
let failed = false;
const check = (name, ok, detail) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${detail}`);
  if (!ok) failed = true;
};
const read = (p, base = root) => readFileSync(join(base, p), "utf8");
const langs = Object.keys(JSON.parse(read("tools/i18n/languages.json")));
const pages = ["index.html", ...langs.map((l) => `${l}/index.html`)];
const catalogue = (l, base = root) => JSON.parse(read(`assets/i18n/${l}.json`, base));

const TAG = '<div class="release" data-channel="alpha">alpha</div>';
const RELEASE = /<div\b[^>]*class="release"[^>]*>[\s\S]*?<\/div>/g;
const htmlTag = (src) => (src.match(/<html\b[^>]*>/) || [""])[0];
/* a block of the page between its markers: `<!-- name -->` and `<!-- /name -->` */
const blockOf = (src, name) => {
  const a = src.indexOf(`<!-- ${name} -->`), b = src.indexOf(`<!-- /${name} -->`);
  return a < 0 || b < a ? null : src.slice(a, b);
};
const escAttr = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/* ---- O1. the site is open ---- */
for (const p of pages) {
  const tag = htmlTag(read(p));
  check(`O1. ${p}: <html> has no data-maintenance attribute`, !!tag && !/\sdata-maintenance=/.test(tag), tag ? (/\sdata-maintenance=/.test(tag) ? "the attribute is there" : "none") : "no <html> tag");
  const pair = (tag.match(/\sdata-i18n-attr="([^"]*)"/) || [, ""])[1];
  check(`O1. ${p}: no data-i18n-attr pair names data-maintenance`, !/data-maintenance/.test(pair), pair ? `data-i18n-attr="${pair}"` : "no data-i18n-attr on <html>");
}

/* ---- O2. the mark: one in the door, one in the dusk, and no other ---- */
for (const p of pages) {
  const src = read(p);
  for (const name of ["door", "dusk"]) {
    const b = blockOf(src, name);
    const found = b ? b.match(RELEASE) || [] : null;
    check(`O2. ${p}: the ${name} block holds exactly one release tag, ${TAG}`, !!found && found.length === 1 && found[0] === TAG, found ? `${found.length} found${found.length ? `: ${JSON.stringify(found[0])}` : ""}` : `no <!-- ${name} --> block`);
  }
  const all = src.match(RELEASE) || [];
  check(`O2. ${p}: no release tag outside the door and the dusk (two in all)`, all.length === 2, `${all.length} in the page`);
}

/* ---- O3. one place sets it: doorBlocks() writes the tag on both surfaces ---- */
{
  const { doorBlocks } = await import(pathToFileURL(join(root, "tools", "door-markup.mjs")).href);
  const en = catalogue("en");
  const bare = read("index.html").replace(/^[ \t]*<div\b[^>]*class="release"[^>]*>[\s\S]*?<\/div>\n/gm, "");
  check("O3. the test's input page has no release tag", !/class="release"/.test(bare), "tag removed from a copy of index.html");
  const out = doorBlocks(bare, en);
  for (const name of ["door", "dusk"]) {
    const b = blockOf(out, name), found = b ? b.match(RELEASE) || [] : [];
    check(`O3. doorBlocks() puts ${TAG} back in the ${name} block`, found.length === 1 && found[0] === TAG, `${found.length} found${found.length ? `: ${JSON.stringify(found[0])}` : ""}`);
  }
  check("O3. doorBlocks() writes the tag twice in all (door and dusk)", (out.match(RELEASE) || []).length === 2, `${(out.match(RELEASE) || []).length} in the page`);
  check("O3. doorBlocks() on the site's own page changes nothing (the page is as the tool writes it)", doorBlocks(read("index.html"), en) === read("index.html"), "index.html matches");
}

/* ---- O4. the way back is kept ---- */
for (const l of ["en", ...langs]) {
  const v = catalogue(l)["launching-soon"];
  check(`O4. assets/i18n/${l}.json holds launching-soon`, typeof v === "string" && v.trim() !== "", JSON.stringify(v));
}
const PREVIEW = 'if (/[?&]preview\\b/.test(location.search)) document.documentElement.removeAttribute("data-maintenance");';
for (const p of pages) check(`O4. ${p}: the ?preview script is there`, read(p).includes(`<script>${PREVIEW}</script>`), "script found or not");
check("O4. assets/js/main.js still reads data-maintenance", /hasAttribute\(["']data-maintenance["']\)/.test(read("assets/js/main.js")), "hasAttribute(\"data-maintenance\")");

/* ---- O5. closing the site again works ---- */
{
  const dir = mkdtempSync(join(tmpdir(), "open-alpha-"));
  try {
    cpSync(root, dir, { recursive: true, filter: (s) => !/(^|[\\/])(\.git|node_modules)$/.test(s) });
    const page = join(dir, "index.html");
    const src = readFileSync(page, "utf8");
    const closed = src.replace(/<html\b[^>]*>/, (t) => t.replace(/\sdata-maintenance="[^"]*"/, "").replace(/\sdata-i18n-attr="[^"]*"/, "").replace(/>$/, ' data-maintenance="Launching soon" data-i18n-attr="data-maintenance:launching-soon">'));
    check("O5. the scratch index.html is closed again", /<html\b[^>]*\sdata-maintenance="Launching soon" data-i18n-attr="data-maintenance:launching-soon">/.test(closed), "attributes put on <html>");
    writeFileSync(page, closed);
    const r = spawnSync(process.execPath, ["tools/pages.mjs"], { cwd: dir, encoding: "utf8" });
    check("O5. node tools/pages.mjs runs in the scratch copy", r.status === 0, `exit ${r.status}: ${(r.stdout + r.stderr).trim().split("\n")[0]}`);
    for (const l of langs) {
      const words = catalogue(l, dir)["launching-soon"], tag = htmlTag(read(`${l}/index.html`, dir));
      check(`O5. ${l}/index.html carries data-maintenance="${words}" (its own catalogue's words)`, tag.includes(` data-maintenance="${escAttr(words)}"`), tag.match(/\sdata-maintenance="[^"]*"/)?.[0] || "no data-maintenance");
      check(`O5. ${l}/index.html keeps the data-i18n-attr pair`, /\sdata-i18n-attr="[^"]*data-maintenance:launching-soon[^"]*"/.test(tag), tag.match(/\sdata-i18n-attr="[^"]*"/)?.[0] || "no data-i18n-attr");
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
/* ---- O6. i18n-check refuses an unused key, and excuses launching-soon ---- */
{
  const dir = mkdtempSync(join(tmpdir(), "open-alpha-i18n-"));
  try {
    cpSync(root, dir, { recursive: true, filter: (s) => !/(^|[\\/])(\.git|node_modules)$/.test(s) });
    const run = () => spawnSync(process.execPath, ["tools/ci/i18n-check.mjs"], { cwd: dir, encoding: "utf8" });
    const base = run();
    check("O6. i18n-check passes on a copy as it is (launching-soon is not refused, open or closed)", base.status === 0, `exit ${base.status}: ${(base.stdout + base.stderr).trim().split("\n")[0]}`);
    const en = JSON.parse(read("assets/i18n/en.json", dir));
    en["zz-unused-probe"] = "an invented key nothing uses";
    writeFileSync(join(dir, "assets/i18n/en.json"), JSON.stringify(en, null, 2) + "\n");
    const r = run(), text = r.stdout + r.stderr;
    check("O6. an invented unused key in en.json is refused (exit 1, named)", r.status === 1 && text.includes('"zz-unused-probe"'), `exit ${r.status}`);
    check("O6. launching-soon is not among the refused keys", !text.includes('"launching-soon"'), text.includes('"launching-soon"') ? "launching-soon named" : "not named");
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
process.exit(failed ? 1 : 0);
