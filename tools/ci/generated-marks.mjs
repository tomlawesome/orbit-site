/*
 * The pages tools/pages.mjs writes are marked generated (#184), run by the lint beside `node tools/pages.mjs --check`:
 * <lang>/index.html for each built language of tools/i18n/languages.json, assets/i18n/en.js and assets/notfound/words.json carry both
 * gitlab-generated and linguist-generated (git check-attr, file by file in .gitattributes), so the audit counter leaves
 * them out; the root index.html and 404.html, written by hand, carry neither. Prints each offending path and exits 1.
 *
 *   node tools/ci/generated-marks.mjs [--root DIR]      (DIR defaults to the repository root)
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const i = process.argv.indexOf("--root");
const root = i > 0 ? resolve(process.argv[i + 1]) : join(dirname(fileURLToPath(import.meta.url)), "../..");
const ATTRS = ["gitlab-generated", "linguist-generated"];
/* the same rule as languages() in tools/pages.mjs, which is fixed to the real root */
const langs = Object.entries(JSON.parse(readFileSync(join(root, "tools/i18n/languages.json"), "utf8")))
  .filter(([, l]) => l && l.built === true).map(([k]) => k).sort();
const want = [...langs.map((l) => `${l}/index.html`), "assets/notfound/words.json", "assets/i18n/en.js"];

const r = spawnSync("git", ["check-attr", ...ATTRS, "--", ...want, "index.html", "404.html"], { cwd: root, encoding: "utf8" });
if (r.status !== 0) { console.error(r.stderr || "git check-attr failed"); process.exit(1); }
const set = new Map();
for (const line of r.stdout.split("\n").filter(Boolean)) {
  const [, path, attr, val] = line.match(/^(.*): (\S+): (.*)$/);
  if (val === "set") set.set(path, (set.get(path) || 0) + 1);
}
const bad = [
  ...want.filter((p) => set.get(p) !== ATTRS.length).map((p) => `${p} is not marked ${ATTRS.join(" and ")}`),
  ...(set.has("index.html") ? ["index.html (hand-written) must not be marked generated"] : []),
  ...(set.has("404.html") ? ["404.html (hand-written between its generated slots) must not be marked generated"] : []),
];
for (const b of bad) console.log(`   ${b}`);
process.exit(bad.length ? 1 : 0);
