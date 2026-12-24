/*
 * Turns a copy of assets/docs into the old layout (#201), whichever layout it is in: each index section has its text, no
 * search.json, no table of pictures on a page, no smaller copies in img/. The tests start from this, so that they test
 * the same things before and after the nightly import that first writes the new layout. It goes when the old layout does.
 *
 *   node tools/ci/docs-old-layout.mjs <folder>      never the committed folder: a copy of it
 */
import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const edit = (file, fn) => { const j = JSON.parse(readFileSync(file, "utf8")); if (fn(j)) writeFileSync(file, JSON.stringify(j)); };

export function oldLayout(dir) {
  const search = join(dir, "search.json"), img = join(dir, "img");
  if (existsSync(search)) {
    const text = new Map(JSON.parse(readFileSync(search, "utf8")).sources.flatMap((s) => s.sections.map((x) => [`${s.slug}/${x.id}`, x.text])));
    edit(join(dir, "index.json"), (j) => { for (const s of j.sources) for (const x of s.sections) x.text = text.get(`${s.slug}/${x.id}`); return true; });
    unlinkSync(search);
  }
  for (const f of readdirSync(dir)) if (f.endsWith(".json") && f !== "index.json") edit(join(dir, f), (j) => "pictures" in j && delete j.pictures);
  if (existsSync(img)) for (const f of readdirSync(img)) if (/-\d+\.webp$/.test(f)) unlinkSync(join(img, f));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) oldLayout(process.argv[2]);
