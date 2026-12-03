/*
 * Test for orbit-site #184, written from the specification alone: tools/ci/generated-marks.mjs [--root DIR] exits 0
 * when every file tools/pages.mjs writes (<lang>/index.html for each built language, assets/i18n/en.js, assets/notfound/words.json) is marked
 * gitlab-generated and linguist-generated as git sees it (git check-attr), and the root index.html and 404.html carry neither;
 * otherwise it exits non-zero and prints each offending path. The language list is read from the scratch root's
 * languages.json (the real one is tools/i18n/languages.json; the fixture also writes assets/i18n/languages.json, the
 * path the issue names, with the same content, so either is honoured).
 *
 *   a all marked correctly: exit 0
 *   b one language page unmarked: non-zero, names it
 *   c a language added to languages.json, its page unmarked (the others marked file by file): non-zero, names it
 *   d root index.html marked by a *.html glob: non-zero, names index.html
 *   e only one of the two attributes on en.js: non-zero, names it
 *   f an unrelated hand-written file unmarked and a translate-job file marked: still exit 0
 *   g (#192) assets/notfound/words.json (written by pages.mjs) unmarked: non-zero, names it
 *   h (#192) 404.html (hand-written between its generated slots) marked: non-zero, names it
 *
 *   node tools/ci/generated-marks-test.mjs
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const CHECK = join(dirname(fileURLToPath(import.meta.url)), "generated-marks.mjs");
const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
const git = (cwd, ...a) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd, encoding: "utf8", env });

/* languages deliberately not in alphabetical order */
const LANGS = ["pt", "de", "zh-Hans", "ar", "fr"];
const entry = (code) => ({ name: code, english: code, voice: "x", built: true, script: "latin" });
const put = (d, p, v) => { mkdirSync(dirname(join(d, p)), { recursive: true }); writeFileSync(join(d, p), v); };
const both = "gitlab-generated linguist-generated";
const marks = (langs) => [...langs.map((l) => `${l}/index.html ${both}`), `assets/notfound/words.json ${both}`, `assets/i18n/en.js ${both}`];

/* a scratch git work tree with the given languages and .gitattributes lines */
function fixture(langs, attrs, extra = {}) {
  const d = mkdtempSync(join(tmpdir(), "generated-marks-"));
  git(d, "init", "-q");
  const json = JSON.stringify(Object.fromEntries(langs.map((l) => [l, entry(l)])), null, 1);
  put(d, "tools/i18n/languages.json", json);
  put(d, "assets/i18n/languages.json", json);
  put(d, "index.html", "<!doctype html>\n");
  put(d, "404.html", "<!doctype html>\n");
  put(d, "assets/notfound/words.json", "{}\n");
  put(d, "assets/i18n/en.js", "export default {};\n");
  for (const l of langs) put(d, `${l}/index.html`, "<!doctype html>\n");
  for (const [p, v] of Object.entries(extra)) put(d, p, v);
  put(d, ".gitattributes", attrs.join("\n") + "\n");
  git(d, "add", "-A");
  return d;
}
const run = (d) => {
  const r = spawnSync("node", [CHECK, "--root", d], { encoding: "utf8", env });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};

let failed = 0;
const cases = [];
const t = (name, fn) => cases.push([name, fn]);

t("a all outputs marked correctly: exit 0", () => {
  const d = fixture(LANGS, marks(LANGS));
  const r = run(d);
  return [d, r.code === 0, `exit ${r.code}: ${r.out.slice(0, 200)}`];
});
t("b one language page unmarked: non-zero, names it", () => {
  const d = fixture(LANGS, marks(LANGS.filter((l) => l !== "ar")));
  const r = run(d);
  return [d, r.code !== 0 && r.out.includes("ar/index.html") && !r.out.includes("de/index.html"), `exit ${r.code}: ${r.out.slice(0, 200)}`];
});
t("c language added to languages.json, page unmarked: non-zero, names it", () => {
  const d = fixture([...LANGS, "ko"], marks(LANGS));
  const r = run(d);
  return [d, r.code !== 0 && r.out.includes("ko/index.html"), `exit ${r.code}: ${r.out.slice(0, 200)}`];
});
t("d root index.html marked by a *.html glob: non-zero, names index.html", () => {
  const d = fixture(LANGS, ["*.html " + both, ...marks(LANGS)]);
  const r = run(d);
  return [d, r.code !== 0 && /(^|[^/\w-])index\.html/.test(r.out), `exit ${r.code}: ${r.out.slice(0, 200)}`];
});
t("e one attribute only on en.js: non-zero, names it", () => {
  const d = fixture(LANGS, [...marks(LANGS).slice(0, -1), "assets/i18n/en.js gitlab-generated"]);
  const r = run(d);
  return [d, r.code !== 0 && r.out.includes("assets/i18n/en.js"), `exit ${r.code}: ${r.out.slice(0, 200)}`];
});
t("f unrelated unmarked hand-written file and a marked translate-job file: exit 0", () => {
  const d = fixture(LANGS, [...marks(LANGS), `assets/docs-i18n/** ${both}`, `assets/i18n/*.json ${both}`], {
    "tools/helper.mjs": "export {};\n",
    "assets/docs-i18n/de/page.json": "{}\n",
    "assets/i18n/de.json": "{}\n",
  });
  const r = run(d);
  return [d, r.code === 0, `exit ${r.code}: ${r.out.slice(0, 200)}`];
});

t("g words.json unmarked: non-zero, names it", () => {
  const d = fixture(LANGS, marks(LANGS).filter((m) => !m.startsWith("assets/notfound/")));
  const r = run(d);
  return [d, r.code !== 0 && r.out.includes("assets/notfound/words.json"), `exit ${r.code}: ${r.out.slice(0, 200)}`];
});
t("h 404.html marked: non-zero, names it", () => {
  const d = fixture(LANGS, [...marks(LANGS), `404.html ${both}`]);
  const r = run(d);
  return [d, r.code !== 0 && /(^|[^/\w-])404\.html/.test(r.out), `exit ${r.code}: ${r.out.slice(0, 200)}`];
});

for (const [name, fn] of cases) {
  let d, ok, note;
  try { [d, ok, note] = fn(); } catch (e) { ok = false; note = String(e); }
  if (d) rmSync(d, { recursive: true, force: true });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` -- ${note}`}`);
  if (!ok) failed++;
}
if (failed) { console.log(`${failed} of ${cases.length} failed`); process.exit(1); }
console.log(`all ${cases.length} passed`);
