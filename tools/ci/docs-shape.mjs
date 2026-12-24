/*
 * The shape of assets/docs/, as tools/import-docs.mjs writes it. Two readers
 * rely on it: tools/ci/lint.sh, on what is committed, and the publish job
 * (tools/ci/nightly-publish.sh), on an artifact that came out of a job that ran
 * third-party code. The pad draws the index's colour, slugs and ids into
 * innerHTML (assets/js/pads.js), so they must be what the import writes:
 *
 *   the files are exactly <slug>.json for each source in tools/docs-sources.json,
 *   and index.json, and a folder img/ of the pictures the import copied: regular
 *   files <16 hex>.(png|jpg|webp|gif) of at most 1 MiB whose leading bytes are that
 *   type, each used by a section, together at most the import's picture budget
 *   (MAX_PICTURE_BYTES_TOTAL, 6 MiB, tools/import-docs-lib.mjs); every <img src>
 *   in a section is one of them or the mark, assets/img/mark.svg, so no picture loads from outside the site;
 *   a page has the keys slug, name, c, title, repo, path and sections, at least
 *   one; slug, name, c, repo and path are the source's own, and c is "#" and six
 *   hex digits, either case;
 *   a section has the keys id, title, html, summary, text and subs; ids (and the
 *   ids of subs) are lower-case letters, digits and dashes;
 *   the index has the keys generated (a date) and sources: one entry per source,
 *   in order, with the page's keys but no html, and the same slug, name, c, repo
 *   and path;
 *   a page may have pictures too (#201), never the index: { "<16 hex>.<type>":
 *   { w, h, v } }, each key a picture the page shows, w and h its size, v the
 *   widths of its smaller copies, ascending, whole numbers from 1 to 20000, a
 *   copy's at most 1440 and at most w. A copy is img/<16 hex>-<width>.webp: a
 *   regular file, a WebP, no larger than its original, named by a table; the
 *   copies together at most 3 MiB, apart from the originals' budget;
 *   the folder is old (every index section has text, no search.json) or new (none
 *   has, and search.json holds them: { sources: [{ slug, sections: [{ id, text }] }] },
 *   the index's sources and ids in its order). Anything between is refused.
 *
 *   node tools/ci/docs-shape.mjs <docs dir> <sources.json>   prints each problem, exits 1 if any
 *
 * What a section's html may contain is the separate markup check (docs-markup.mjs).
 */
import { readdirSync, readFileSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { htmlTokens } from "../sanitise-html.mjs";
import { pictureType, MAX_PICTURE_BYTES_TOTAL } from "../import-docs-lib.mjs";

const ID = /^[a-z0-9-]+$/;
/* the same rule as the docs pad's SAFE_COLOUR (assets/js/pads.js): either case */
const COLOUR = /^#[0-9a-fA-F]{6}$/;
const MAX_SECTIONS = 300, MAX_SUBS = 300, MAX_TEXT = 1_000_000;
const PICTURE = /^[0-9a-f]{16}\.(png|jpg|webp|gif)$/, MAX_PICTURE = 1048576, MARK = "assets/img/mark.svg";
/* a picture's smaller copy, and the budget of all of them */
export const COPY = /^[0-9a-f]{16}-[1-9]\d{0,3}\.webp$/, MAX_COPY_BYTES_TOTAL = 3145728;
const MAX_SIDE = 20000, MAX_COPY_WIDTH = 1440;

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const sameKeys = (o, want) => {
  const have = Object.keys(o).sort().join(","), need = [...want].sort().join(",");
  return have === need;
};

/* why a picture table's entry is not one, or "" (the pad's own check of it: goodEntry in assets/js/pads.js) */
const side = (n) => Number.isInteger(n) && n >= 1 && n <= MAX_SIDE;
const entryFault = (e) => {
  if (!isObj(e) || !sameKeys(e, ["w", "h", "v"])) return "does not have exactly w, h, v";
  if (!side(e.w) || !side(e.h)) return `has a size that is not a whole number from 1 to ${MAX_SIDE}`;
  if (!Array.isArray(e.v) || !e.v.every((x, k) => side(x) && x <= MAX_COPY_WIDTH && x <= e.w && (!k || x > e.v[k - 1]))) return `has copies that are not ascending widths of at most ${MAX_COPY_WIDTH} and its own`;
  return "";
};

/* opts (the translated folders, docs-i18n-shape.mjs): extraPageKeys, keys a page and an index entry carry besides
   the English shape's; pictures, a folder of pictures (the English img/) a section may use in place of its own (its copies are
   judged with the English folder, not here);
   noImgDir, an img/ folder of its own is refused; extraSectionKeys, keys each section carries besides the English shape's;
   behind, the page files made from older English, and stalePicture(f, where, src), called in place of a problem for
   a picture name (assets/docs/img/<16 hex>.<type>) on such a page that is in neither folder */
export function checkDocs(dir, sources, opts = {}) {
  const problems = [];
  const bad = (m) => problems.push(m);
  if (!Array.isArray(sources) || !sources.length || sources.some((s) => !isObj(s) || !ID.test(s.slug || "") || !COLOUR.test(s.c || ""))) {
    return ["the sources file is not a list of sources with a slug and a colour"];
  }
  /* their page files would be the index's and search.json's */
  const taken = sources.find((s) => s.slug === "index" || s.slug === "search");
  if (taken) return [`the sources file has a source called ${taken.slug}, the name of a file the import writes itself`];
  const want = new Set([...sources.map((s) => `${s.slug}.json`), "index.json"]);
  let have;
  try { have = readdirSync(dir); } catch { return [`${dir} cannot be read`]; }
  const newLayout = have.includes("search.json");
  if (newLayout) want.add("search.json");
  for (const f of have) if (!want.has(f) && (f !== "img" || opts.noImgDir)) bad(`${f}: not a file the import writes${f === "img" ? " (a translated folder has no img/: its pages show the English pictures)" : ""}`);
  /* the pictures: judged from lstat, so a link is never followed */
  const pictures = new Map(), used = new Set(), copies = new Map(), named = new Set(); /* name -> bytes, for each kind */
  let total = 0, copied = 0;
  if (have.includes("img") && !opts.noImgDir) {
    let names = [];
    if (!lstatSync(join(dir, "img")).isDirectory()) bad("img: not a file the import writes (a folder of pictures)");
    else names = readdirSync(join(dir, "img"));
    for (const f of names) {
      const st = lstatSync(join(dir, "img", f)), copy = COPY.test(f), m = copy ? [f, "webp"] : PICTURE.exec(f);
      if (!m || st.isDirectory()) bad(`img/${f}: not a file the import writes`);
      else if (!st.isFile()) bad(`img/${f}: is not a regular file`);
      else if (st.size > MAX_PICTURE) bad(`img/${f}: is larger than ${MAX_PICTURE} bytes`);
      else if (pictureType(readFileSync(join(dir, "img", f))) !== m[1]) bad(`img/${f}: its leading bytes are not a ${m[1]} picture`);
      else if (copy) { copies.set(f, st.size); copied += st.size; }
      else { pictures.set(f, st.size); total += st.size; }
    }
    if (total > MAX_PICTURE_BYTES_TOTAL) bad(`img: its pictures come to ${total} bytes, more than the ${MAX_PICTURE_BYTES_TOTAL} one import may copy`);
    if (copied > MAX_COPY_BYTES_TOTAL) bad(`img: its smaller copies come to ${copied} bytes, more than ${MAX_COPY_BYTES_TOTAL}`);
  }
  /* a translated folder's pictures are the English folder's, judged as that folder's own are */
  const shared = new Set();
  if (opts.pictures) {
    let names = [];
    try { names = readdirSync(opts.pictures); } catch { bad(`${opts.pictures}: the English pictures cannot be read`); }
    for (const f of names) { const m = PICTURE.exec(f), st = lstatSync(join(opts.pictures, f)); if (m && st.isFile() && st.size <= MAX_PICTURE) shared.add(f); }
  }
  /* each <img> of a section's html, read as a browser reads it: its src as written must be a picture above or the mark */
  const shown = new Map(); /* page file -> the pictures its sections name */
  const imgs = (f, where, html) => {
    for (const t of htmlTokens(html)) {
      if (typeof t === "string" || t.name !== "img" || t.closing || !t.at) continue;
      const src = t.at.get("src"), name = src?.startsWith("assets/docs/img/") ? src.slice(16) : null;
      if (name !== null) shown.set(f, (shown.get(f) || new Set()).add(name));
      if (pictures.has(name)) used.add(name);
      else if (shared.has(name)) { /* an English picture */ }
      /* a page behind the English may name a picture of the older English it was made from, which the import has
         since replaced or dropped: the caller reports it with the lag; any other unknown src is still a problem */
      else if (opts.behind && opts.behind.has(f) && opts.stalePicture && name !== null && PICTURE.test(name)) opts.stalePicture(f, where, src);
      else if (src !== undefined && src !== MARK) bad(`${f}: ${where} has a picture ${JSON.stringify(src).slice(0, 80)}, not one in img/ or the mark`);
      if (t.at.has("srcset")) bad(`${f}: ${where} has a picture with a srcset`);
    }
  };
  for (const f of want) if (!have.includes(f)) bad(`${f}: missing`);

  const load = (f) => {
    if (!have.includes(f) || !want.has(f)) return null;
    try {
      if (!lstatSync(join(dir, f)).isFile()) { bad(`${f}: not a regular file`); return null; }
      const j = JSON.parse(readFileSync(join(dir, f), "utf8"));
      if (!isObj(j)) { bad(`${f}: not a JSON object`); return null; }
      return j;
    } catch { bad(`${f}: not JSON`); return null; }
  };
  const str = (f, where, v) => { if (typeof v !== "string") { bad(`${f}: ${where} is not a string`); return false; } if (v.length > MAX_TEXT) { bad(`${f}: ${where} is too long`); return false; } return true; };
  const subs = (f, where, list) => {
    if (!Array.isArray(list) || list.length > MAX_SUBS) return bad(`${f}: ${where}.subs is not a short list`);
    list.forEach((x, k) => {
      if (!isObj(x) || !sameKeys(x, ["id", "title"])) return bad(`${f}: ${where}.subs[${k}] does not have exactly id and title`);
      if (typeof x.id !== "string" || !ID.test(x.id)) bad(`${f}: ${where}.subs[${k}].id is not lower-case letters, digits and dashes`);
      str(f, `${where}.subs[${k}].title`, x.title);
    });
  };
  /* a page's table of pictures, once its sections are read */
  const table = (f, t) => {
    if (!isObj(t)) return bad(`${f}: pictures is not a table`);
    for (const [name, e] of Object.entries(t)) {
      const at = `${f}: pictures[${JSON.stringify(name).slice(0, 80)}]`, why = entryFault(e);
      if (!PICTURE.test(name) || !shown.get(f)?.has(name)) bad(`${at} is not a picture the page shows`);
      else if (why) bad(`${at} ${why}`);
      else if (!opts.pictures) for (const w of e.v) {
        const c = `${name.slice(0, 16)}-${w}.webp`;
        named.add(c);
        if (!copies.has(c)) bad(`${at} names img/${c}, which is not there as a WebP copy`);
        else if (copies.get(c) > pictures.get(name)) bad(`img/${c}: is larger than its original, ${name}`);
      }
    }
  };
  const sections = (f, list, withHtml) => {
    /* at least one: a source with nothing to chart, search or read is an import that went wrong (an empty or
       heading-only file, or every section skipped), not a page */
    if (!Array.isArray(list) || !list.length || list.length > MAX_SECTIONS) return bad(`${f}: sections is not a list of 1 to ${MAX_SECTIONS}`);
    const keys = [...(withHtml ? ["id", "title", "html", "summary", "text", "subs"] : ["id", "title", "summary", ...(newLayout ? [] : ["text"]), "subs"]), ...(opts.extraSectionKeys || [])];
    list.forEach((s, k) => {
      const where = `sections[${k}]`;
      if (!isObj(s) || !sameKeys(s, keys)) return bad(`${f}: ${where} does not have exactly ${keys.join(", ")}${withHtml ? "" : newLayout ? " (its text is in search.json)" : " (there is no search.json to hold its text)"}`);
      if (typeof s.id !== "string" || !ID.test(s.id)) bad(`${f}: ${where}.id is not lower-case letters, digits and dashes`);
      for (const key of keys.filter((k) => ["title", "summary", "text", "html"].includes(k))) str(f, `${where}.${key}`, s[key]);
      if (withHtml && typeof s.html === "string") imgs(f, where, s.html);
      subs(f, where, s.subs);
    });
  };
  const head = (f, p, src) => {
    for (const key of ["slug", "name", "c", "repo", "path"]) {
      if (p[key] !== src[key]) bad(`${f}: ${key} is ${JSON.stringify(String(p[key])).slice(0, 60)}, want the source's ${JSON.stringify(src[key])}`);
    }
    str(f, "title", p.title);
  };
  const pageKeys = ["slug", "name", "c", "title", "repo", "path", "sections", ...(opts.extraPageKeys || [])];

  for (const src of sources) {
    const f = `${src.slug}.json`, p = load(f);
    if (!p) continue;
    const pics = Object.hasOwn(p, "pictures");
    if (!sameKeys(p, pics ? [...pageKeys, "pictures"] : pageKeys)) { bad(`${f}: does not have exactly ${pageKeys.join(", ")} (and optionally pictures)`); continue; }
    head(f, p, src);
    sections(f, p.sections, true);
    if (pics) table(f, p.pictures);
  }
  for (const c of copies.keys()) if (!named.has(c)) bad(`img/${c}: no page's pictures name it`);
  for (const p of pictures.keys()) if (!used.has(p)) bad(`img/${p}: no section uses it`);
  const idx = load("index.json");
  if (idx) {
    const f = "index.json";
    if (!sameKeys(idx, ["generated", "sources"])) bad(`${f}: does not have exactly generated, sources`);
    else {
      if (typeof idx.generated !== "string" || !/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(idx.generated) || Number.isNaN(Date.parse(idx.generated))) bad(`${f}: generated is not an ISO date`);
      if (!Array.isArray(idx.sources) || idx.sources.length !== sources.length) bad(`${f}: sources is not a list of ${sources.length}`);
      else idx.sources.forEach((e, k) => {
        const g = `${f} sources[${k}]`;
        if (!isObj(e) || !sameKeys(e, pageKeys)) return bad(`${g} does not have exactly ${pageKeys.join(", ")}`);
        head(g, e, sources[k]);
        sections(g, e.sections, false);
      });
    }
  }
  /* search.json: the index's sections again, each with its text alone */
  const found = load("search.json"), same = (list, want) => Array.isArray(list) && Array.isArray(want) && list.length === want.length;
  if (found) {
    const f = "search.json";
    if (!sameKeys(found, ["sources"]) || !same(found.sources, idx?.sources)) bad(`${f}: does not have exactly sources, one for each of the index's`);
    else found.sources.forEach((e, k) => {
      const g = `${f} sources[${k}]`, of = idx.sources[k];
      if (!isObj(e) || !sameKeys(e, ["slug", "sections"]) || e.slug !== of?.slug || !same(e.sections, of.sections)) return bad(`${g} does not have exactly the index's slug, and sections, one for each of the index's`);
      e.sections.forEach((s, i) => {
        const where = `sections[${i}]`;
        if (!isObj(s) || !sameKeys(s, ["id", "text"]) || s.id !== of.sections[i]?.id) return bad(`${g}: ${where} does not have exactly the index's id, and text`);
        str(g, `${where}.text`, s.text);
      });
    });
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dir, srcFile] = process.argv.slice(2);
  let sources;
  try { sources = JSON.parse(readFileSync(srcFile, "utf8")); } catch { console.log(`${srcFile} cannot be read as JSON`); process.exit(1); }
  const problems = checkDocs(dir, sources);
  for (const p of problems.slice(0, 20)) console.log(`   ${p}`);
  if (problems.length > 20) console.log(`   ... and ${problems.length - 20} more`);
  process.exit(problems.length ? 1 : 0);
}
