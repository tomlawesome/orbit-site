/*
 * Test fixture for #192 (the 404 page): a scratch copy of the files tools/pages.mjs reads and writes, with the
 * catalogues' two 404 keys set per language, then `node tools/pages.mjs` run in it, so a test sees what the build
 * makes from catalogues it chose without touching the real ones. Not a test (named in test-map.json's none group).
 *
 *   const f = notfoundRoot({ de: { line, link }, fr: { line } });   // every other built language has neither key
 *   f.dir, f.run(["--check"]) -> { status, text }, f.read(path), f.setCatalogue(lang, {line, link}), f.cleanup()
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
export const EN_LINE = "This page fell into a gravity well.";
export const EN_LINK = "plot a course home";

export function notfoundRoot(sets, { build = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "notfound-192-"));
  const put = (p, v) => { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), v); };
  for (const f of readdirSync(join(ROOT, "tools"))) if (/\.mjs$/.test(f)) cpSync(join(ROOT, "tools", f), join(dir, "tools", f));
  mkdirSync(join(dir, "tools/i18n"), { recursive: true });
  cpSync(join(ROOT, "tools/i18n/languages.json"), join(dir, "tools/i18n/languages.json"));
  for (const d of ["assets/door", "assets/i18n", "assets/js", "assets/notfound"]) if (existsSync(join(ROOT, d))) cpSync(join(ROOT, d), join(dir, d), { recursive: true });
  for (const f of ["index.html", "404.html", "install.html"]) cpSync(join(ROOT, f), join(dir, f));
  const langs = JSON.parse(readFileSync(join(ROOT, "tools/i18n/languages.json"), "utf8"));
  for (const k of Object.keys(langs)) if (existsSync(join(ROOT, k, "index.html"))) cpSync(join(ROOT, k), join(dir, k), { recursive: true });
  const setCatalogue = (lang, v) => {
    const p = `assets/i18n/${lang}.json`, cat = JSON.parse(readFileSync(join(dir, p), "utf8"));
    delete cat["notfound-line"]; delete cat["notfound-link"];
    if (v && v.line !== undefined) cat["notfound-line"] = v.line;
    if (v && v.link !== undefined) cat["notfound-link"] = v.link;
    put(p, JSON.stringify(cat, null, 1) + "\n");
  };
  setCatalogue("en", { line: EN_LINE, link: EN_LINK });
  for (const k of Object.keys(langs)) setCatalogue(k, sets[k]);
  const run = (args = []) => { const r = spawnSync(process.execPath, [join(dir, "tools/pages.mjs"), ...args], { cwd: dir, encoding: "utf8" }); return { status: r.status, text: `${r.stdout}${r.stderr}` }; };
  const made = build ? run() : null;
  return { dir, made, run, setCatalogue, read: (p) => (existsSync(join(dir, p)) ? readFileSync(join(dir, p), "utf8") : null), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/* the catalogues the cases use: German with characters the page must escape, Japanese, Arabic (right to left); French
   has the line only, Spanish the link only, Portuguese an empty line; the rest have neither */
export const SETS = {
  de: { line: "Diese Seite fiel in einen Schwerkraft-Brunnen & <weg>.", link: "Kurs nach Hause setzen" },
  ja: { line: "このページは重力の井戸に落ちました。", link: "家へ帰る" },
  ar: { line: "سقطت هذه الصفحة في بئر الجاذبية.", link: "ارسم مسارا إلى البيت" },
  fr: { line: "Cette page est tombée dans un puits de gravité." },
  es: { link: "traza un rumbo a casa" },
  pt: { line: "", link: "traçar rota para casa" },
};
