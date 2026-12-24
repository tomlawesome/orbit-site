/*
 * The docs, imported. Each source is a markdown file in one of Orbit's
 * repositories; this fetches it, sets it in the site's own type, and writes
 * it as a page the docs landing can read — one JSON per source, an index of
 * every section for the chart, and search.json, their text for the search (#201).
 *
 *   node tools/import-docs.mjs            fetches from GitHub
 *   node tools/import-docs.mjs --from DIR reads a local checkout instead
 *                                         (orbit-launcher's from DIR-launcher)
 *   ... --out DIR                         writes there, not assets/docs
 *   ... --warnings FILE                   writes the warnings there, not
 *                                         import-warnings.txt at the checkout root
 *
 * The pictures the pages show are copied in too, as assets/docs/img/<content
 * hash>.<type>: the page's policy loads pictures from the site alone, and
 * nothing the Orbit app uses may load from an outside source (owner,
 * 2026-10-20). A picture not copied becomes a link to it, and is warned of.
 *
 * Each page has a table of its PNG, JPEG and WebP pictures, `pictures`: their
 * size and the width of a smaller copy, img/<16 hex>-<width>.webp, lossless and
 * at most 1440 wide, made only when it is smaller than the original and loses no
 * colour or movement, and made again when its pixels are not the original's (#201;
 * tools/ci/docs-shape.mjs has the format). It is kept out of the sections' html,
 * whose hash decides what is translated again.
 *
 * Every warning is also written to import-warnings.txt (#82), always, empty when
 * there are none: one per line, repo<TAB>path<TAB>kind<TAB>message, the message
 * made log-safe and cut to 300 characters; at most 200 lines and 64 KiB (the
 * first ones, then one line of kind `more` saying how many were left out). The
 * publish job refuses a file outside those rules, so the import keeps to them.
 *
 * Needs `marked` and `sharp` (npm ci --prefix tools --ignore-scripts). Nothing here runs
 * on the site.
 */
import { marked } from "marked";
import sharp from "sharp";
import { lstat, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { sanitiseHtml } from "./sanitise-html.mjs";
import { offMarkup } from "./ci/docs-markup.mjs";
import { MAX_COPY_BYTES_TOTAL } from "./ci/docs-shape.mjs";
import { plain, cleanAddress, schemeOf, resolveLink, droppedBlockWarning, logSafe, slugger, rawHeading, pictureFile, pictureName, pictureType, pngChunks, picturesUsed, MAX_PICTURE_BYTES_TOTAL } from "./import-docs-lib.mjs";

const arg = (name) => { const i = process.argv.indexOf(name); return i > -1 ? process.argv[i + 1] : null; };
const OUT = arg("--out") ?? join(dirname(fileURLToPath(import.meta.url)), "..", "assets", "docs");
const WARNINGS = arg("--warnings") ?? join(dirname(fileURLToPath(import.meta.url)), "..", "import-warnings.txt");
/* the warnings file's limits, as the publish job checks them (check_warnings in tools/ci/nightly-publish.sh) */
const MAX_WARNING_LINES = 200, MAX_WARNING_BYTES = 65536, MAX_WARNING_MESSAGE = 300;
/* a picture's size, as docs-shape.mjs and the publish job check it, how many one source may copy and how many it
   may try to fetch, missing ones included (audit 5, S4); all pictures together are MAX_PICTURE_BYTES_TOTAL (S2) */
const MAX_PICTURE = 1048576, MAX_PICTURES = 16, MAX_PICTURE_TRIES = 32;
/* a picture's table entry and smaller copy: the widest copy and the longest side docs-shape.mjs allows, the tallest WebP
   there can be, and the most pixels and seconds spent on one reading or encoding, whose bytes are another repository's */
const COPY_WIDTH = 1440, MAX_SIDE = 20000, MAX_WEBP_SIDE = 16383, MAX_PIXELS = 50_000_000, MAX_SECONDS = 120;

/* the sources: a slug for the route, the constellation's name and colour,
   where the file lives, and for the README, where the page should begin */
export const SOURCES = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "docs-sources.json"), "utf8"));
for (const s of SOURCES) if (s.slug === "index" || s.slug === "search") { console.error(`import-docs: a source is called ${s.slug}, the name of a file the import writes itself`); process.exit(1); }

const localRoot = arg("--from");

/* a file of one of the repositories, as bytes, or a reason it could not be had; at most `max` bytes */
async function fetchFile(repo, path, max = Infinity) {
  if (localRoot) {
    const dir = repo.endsWith("orbit-launcher") ? `${localRoot}-launcher` : localRoot;
    const b = await readFile(join(dir, path)).catch((e) => e.code);
    return typeof b === "string" ? { why: `cannot be read (${b})` } : b.length > max ? { why: `is larger than ${max} bytes` } : { bytes: b };
  }
  const url = `https://raw.githubusercontent.com/${repo}/main/${path}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
    if (!res.ok) return { why: `cannot be fetched (${res.status})` };
    const parts = []; let n = 0;
    for await (const part of res.body) { n += part.length; if (n > max) return { why: `is larger than ${max} bytes` }; parts.push(part); }
    return { bytes: Buffer.concat(parts) };
  } catch (e) { return { why: `cannot be fetched (${e.name})` }; }
}
async function fetchSource(src) {
  const got = await fetchFile(src.repo, src.path);
  if (!got.bytes) throw new Error(`${src.repo}/${src.path} ${got.why}`);
  return got.bytes.toString("utf8");
}
const REPOS = [...new Set(SOURCES.map((s) => s.repo))];

/* every warning of this import, { repo, path, kind, message }, told in the log as it comes and written to the
   warnings file at the end. A new kind goes in the publish's allowed kinds too (tools/ci/nightly-publish.sh,
   check_warnings), or the publish refuses the artifact (ALL-F21, #138; nightly-import-test.sh W11 checks) */
const warnings = [];
function warn(src, kind, message) {
  let m = logSafe(message);
  if (m.length > MAX_WARNING_MESSAGE) m = m.slice(0, MAX_WARNING_MESSAGE).replace(/[\ud800-\udbff]$/, "");
  warnings.push({ repo: src.repo, path: src.path, kind, message: m });
  console.warn(`import-docs: ${logSafe(src.repo)}/${logSafe(src.path)}: ${m}`);
}

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const unescapeHtml = (s) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/* render(md, src, bySourcePath, pics): pics.seen(href) hears of every picture address, pics.map is what was copied,
   pics.warn says why one was not; render runs twice, first only to learn which pictures to copy */
function render(md, src, bySourcePath, pics) {
  const id = slugger();
  const headings = [];
  const say = pics.seen ? () => {} : (kind, m) => warn(src, kind, m);
  /* every address is cleaned before it is judged (#82); a scheme but http, https or mailto gives null */
  const address = (href) => {
    const { address: a, changed } = cleanAddress(href ?? "");
    if (changed) say("link-cleaned", `link address cleaned (tab, newline or edge control characters removed): ${logSafe(href).slice(0, 80)}`);
    return a;
  };
  const dropped = (a, to) => {
    if (to === null) say("link-dropped", `link dropped, its text kept: scheme "${logSafe(schemeOf(a))}" is not http, https or mailto: ${logSafe(a).slice(0, 80)}`);
    return to;
  };
  const linkTo = (href) => { const a = address(href); return dropped(a, resolveLink(a, src, bySourcePath, false)); };
  const picture = (href) => {
    const a = address(href);
    pics.seen?.(a);
    const to = dropped(a, resolveLink(a, src, bySourcePath, true, pics.map));
    if (to !== null && !to.startsWith("assets/")) pics.warn?.(a);
    return to;
  };
  const renderer = {
    heading({ tokens, depth }) {
      const text = this.parser.parseInline(tokens);
      const hid = id(unescapeHtml(text.replace(/<[^>]+>/g, "")));
      headings.push({ id: hid, depth, text: unescapeHtml(text.replace(/<[^>]+>/g, "")) });
      return `<h${depth} id="${hid}"><a class="anchor" href="#docs/${src.slug}/${hid}" aria-label="Link to this heading">#</a>${text}</h${depth}>\n`;
    },
    link({ href, title, tokens }) {
      const text = this.parser.parseInline(tokens);
      const to = linkTo(href);
      if (to === null) return text;
      const out = /^https?:/i.test(to) ? ' target="_blank" rel="noopener"' : "";
      return `<a href="${esc(to)}"${title ? ` title="${esc(title)}"` : ""}${out}>${text}</a>`;
    },
    image({ href, title, text }) {
      const to = picture(href);
      if (to === null) return esc(text || "picture");
      if (!to.startsWith("assets/")) return `<a href="${esc(to)}"${/^https?:/i.test(to) ? ' target="_blank" rel="noopener"' : ""}>${esc(text || "picture")}</a>`;
      return `<img src="${esc(to)}" alt="${esc(text || "")}"${title ? ` title="${esc(title)}"` : ""} loading="lazy" />`;
    },
    code({ text, lang }) {
      if ((lang || "").trim() === "mermaid") return `<figure class="diagram" data-mermaid><pre hidden>${esc(text)}</pre><figcaption>a diagram, drawing…</figcaption></figure>\n`;
      /* a language label only of the shape the publish check allows (tools/ci/docs-markup.mjs) */
      const l = /^[\w+#.-]{1,20}$/.exec((lang || "").trim().split(/\s+/)[0])?.[0];
      return `<pre class="code"${l ? ` data-lang="${esc(l)}"` : ""}><code>${esc(text)}</code></pre>\n`;
    },
    blockquote({ tokens }) {
      /* GitHub's alerts: > [!NOTE] and friends, set as asides */
      const first = tokens[0];
      const m = first?.type === "paragraph" && /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i.exec(first.raw);
      if (m) {
        const kind = m[1].toLowerCase();
        const rest = first.raw.replace(/^\[!\w+\]\s*/i, "");
        const inner = [...marked.lexer(rest), ...tokens.slice(1)];
        return `<aside class="alert ${kind}"><b>${kind}</b>${this.parser.parse(inner)}</aside>\n`;
      }
      return `<blockquote>${this.parser.parse(tokens)}</blockquote>\n`;
    },
    html({ text }) {
      const out = sanitiseHtml(text, {
        link: linkTo,
        image: picture,
        warn: (m) => say("block-unclosed", m),
      });
      // text the page no longer shows is told in the import's log
      const lost = droppedBlockWarning(src, text, out);
      const at = `import-docs: ${logSafe(src.repo)}/${logSafe(src.path)}: `;
      if (lost) say("block-lost-text", lost.startsWith(at) ? lost.slice(at.length) : lost);
      return out;
    },
  };
  marked.use({ gfm: true, renderer });
  /* a heading written as raw html becomes a heading token, so it takes the markdown heading's path: id, anchor, section, contents */
  let tokens = marked.lexer(md).map((t) => {
    const h = t.type === "html" && t.block ? rawHeading(t.text) : null;
    return h ? { type: "heading", raw: t.raw, depth: h.depth, text: h.text, tokens: marked.Lexer.lexInline(h.text) } : t;
  });
  /* the page begins at the named heading; what comes before is the repository's own banner */
  if (src.from) {
    const at = tokens.findIndex((t) => t.type === "heading" && t.text.trim() === src.from);
    if (at < 0) { console.error(`import-docs: ${logSafe(src.repo)}/${logSafe(src.path)}: the start heading "${logSafe(src.from)}" is not in the file`); process.exit(1); }
    tokens = tokens.slice(at);
  }
  const h1 = tokens.find((t) => t.type === "heading" && t.depth === 1);
  const title = src.title || (h1 ? h1.text.trim() : src.name);
  tokens = tokens.filter((t) => !(t.type === "heading" && t.depth === 1));
  /* sections at each second-level heading; anything before the first is the opening */
  const groups = []; let cur = { heading: null, tokens: [] };
  for (const t of tokens) {
    if (t.type === "heading" && t.depth === 2) { if (cur.heading || cur.tokens.length) groups.push(cur); cur = { heading: t, tokens: [t] }; }
    else cur.tokens.push(t);
  }
  if (cur.heading || cur.tokens.length) groups.push(cur);
  /* a skip entry that matches no heading is warned of, so an upstream rename cannot quietly bring the section back (#124) */
  for (const name of src.skip || []) {
    if (!groups.some((g) => g.heading && g.heading.text.trim() === name)) say("skip-unmatched", `skip heading "${name}" is not a second-level heading of the file`);
  }
  /* sections the site leaves out (the README's picture tour shows an older Orbit) */
  const sections = groups.filter((g) => !(g.heading && (src.skip || []).includes(g.heading.text.trim()))).map((g) => {
    const before = headings.length;
    const html = marked.parser(g.tokens);
    const own = headings.slice(before);
    const body = g.tokens.filter((t) => t.type !== "heading");
    const firstPara = body.find((t) => t.type === "paragraph" || t.type === "list" || t.type === "table");
    const summary = plain(firstPara ? [firstPara] : []).slice(0, 170).replace(/\s\S*$/, (m, off, s) => (s.length >= 170 ? "…" : m));
    return {
      id: g.heading ? own[0].id : "top",
      title: g.heading ? own[0].text : title,
      html, summary,
      text: plain(g.tokens),
      subs: own.filter((h) => h.depth === 3).map((h) => ({ id: h.id, title: h.text })),
    };
  });
  return { title, sections };
}

/* a picture's pixels as a browser would show them: turned, 8-bit sRGB with alpha, black where nothing shows (a lossless
   WebP drops an opaque alpha and may change a colour under full transparency); `shape` may resize it first */
async function pixels(bytes, limit, shape = (p) => p) {
  const { data, info } = await shape(sharp(bytes, { limitInputPixels: limit, ignoreIcc: true }).autoOrient())
    .toColourspace("srgb").ensureAlpha().raw({ depth: "uchar" }).timeout({ seconds: MAX_SECONDS }).toBuffer({ resolveWithObject: true });
  for (let i = 3; i < data.length; i += 4) if (!data[i]) data[i - 3] = data[i - 2] = data[i - 1] = 0;
  return { data, width: info.width, height: info.height };
}
/* the bytes of the copy already there, if it is a still, plain WebP file under `max` bytes with exactly these pixels, else
   null; no more pixels than these are ever decoded */
async function goodCopy(file, want, max) {
  try {
    const st = await lstat(file);
    if (!st.isFile() || st.size >= max) return null;
    const had = await readFile(file), limit = want.width * want.height;
    if (pictureType(had) !== "webp") return null;
    const meta = await sharp(had, { limitInputPixels: limit }).metadata();
    if (meta.pages > 1 || meta.hasProfile || meta.exif || meta.width !== want.width || meta.height !== want.height) return null;
    return (await pixels(had, limit)).data.equals(want.data) ? had : null;
  } catch { return null; }
}
/* a picture's entry in its page's table, { w, h, v }, with its copy put in `copies` (name -> bytes, null for a good one
   already there, which is not encoded again), or why it has none: it cannot be read. One that can be read but whose copy
   cannot be made, or not in time, has v empty. Lossless: a lossy copy banded the dark skies (owner, 2026-12-24) */
const copies = new Map();
let copied = 0; /* the bytes of every copy, all pages together */
async function sizeOf(name, bytes) {
  let meta, want;
  try {
    meta = await sharp(bytes, { limitInputPixels: MAX_PIXELS }).metadata();
    const { width: w, height: h } = meta.autoOrient;
    if (w * h > MAX_PIXELS) return { why: `has more than ${MAX_PIXELS} pixels` };
    if (Math.max(w, h) > MAX_SIDE) return { why: `has a side of more than ${MAX_SIDE} pixels` };
    want = await pixels(bytes, MAX_PIXELS, (p) => p.resize({ width: Math.min(w, COPY_WIDTH) }));
  } catch (e) { return { why: `cannot be read (${String(e?.message).split("\n")[0].slice(0, 80)})` }; }
  const { width: w, height: h } = meta.autoOrient, none = { entry: { w, h, v: [] } };
  /* a copy would be a moving picture's first frame alone, and would lose the data these colours depend on */
  const png = meta.format === "png" ? pngChunks(bytes) : new Map(), gamma = png.get("gAMA");
  if (meta.pages > 1 || png.has("acTL")) return none;
  if (meta.hasProfile || png.has("iCCP") || (gamma && !png.has("sRGB") && !(gamma.length === 4 && gamma.readUInt32BE() === 45455))) return none;
  if (want.height > MAX_WEBP_SIDE) return none;
  const copy = `${name.slice(0, 16)}-${want.width}.webp`, had = await goodCopy(join(IMG, copy), want, bytes.length);
  const made = had ?? await sharp(want.data, { raw: { width: want.width, height: want.height, channels: 4 } })
    .webp({ lossless: true, effort: 6 }).timeout({ seconds: MAX_SECONDS }).toBuffer().catch(() => null);
  if (!made || made.length >= bytes.length || copied + made.length > MAX_COPY_BYTES_TOTAL) return none;
  copied += made.length;
  copies.set(copy, had ? null : made);
  return { entry: { w, h, v: [want.width] } };
}
/* a file written only when its bytes change; true if they did */
async function put(file, body) {
  if ((await readFile(file).catch(() => null))?.equals(Buffer.from(body))) return false;
  await writeFile(file, body);
  return true;
}

const IMG = join(OUT, "img");
const bySourcePath = new Map(SOURCES.map((s) => [`${s.repo}:${s.path}`, s]));
await mkdir(OUT, { recursive: true });
const index = { generated: new Date().toISOString(), sources: [] }, search = { sources: [] };
let changed = false;
/* the pictures copied, "<repo>:<path>" -> name, and each name's bytes; why one could not be */
const map = new Map(), bytesOf = new Map(), why = new Map(), used = new Set(), sizes = new Map();
let total = 0; /* the bytes of every picture copied, all sources together */
for (const src of SOURCES) {
  const md = await fetchSource(src);
  /* first pass: the sanitiser's hooks are synchronous, so the pictures are learnt by rendering once, then fetched */
  const files = new Map(), own = new Map(), past = new Map();
  let tries = 0;
  render(md, src, bySourcePath, { seen: (href) => { const f = pictureFile(href, src, REPOS); if (f) files.set(`${f.repo}:${f.path}`, f); } });
  for (const [key, f] of files) {
    if (why.has(key)) continue;
    if (own.size >= MAX_PICTURES) { past.set(key, `is past the ${MAX_PICTURES} pictures one source may copy`); continue; }
    if (!map.has(key)) {
      if (tries++ >= MAX_PICTURE_TRIES) { past.set(key, `is past the ${MAX_PICTURE_TRIES} pictures one source may fetch`); continue; }
      const got = await fetchFile(f.repo, f.path, MAX_PICTURE);
      const name = got.bytes && pictureName(got.bytes);
      if (!name) { why.set(key, got.why ?? "is not a PNG, JPEG, WebP or GIF picture"); continue; }
      /* the same bytes at another address are one file, counted once */
      const more = bytesOf.has(name) ? 0 : got.bytes.length;
      if (total + more > MAX_PICTURE_BYTES_TOTAL) { past.set(key, `is past the ${MAX_PICTURE_BYTES_TOTAL / 1048576} MiB of pictures one import may copy`); continue; }
      total += more;
      map.set(key, name); bytesOf.set(name, got.bytes);
    }
    own.set(key, map.get(key));
  }
  const page = render(md, src, bySourcePath, { map: own, warn: (href) => {
    const f = pictureFile(href, src, REPOS);
    const key = f && `${f.repo}:${f.path}`;
    const reason = (f && (past.get(key) ?? why.get(key))) ?? "is not a file of the listed repositories";
    warn(src, "picture-not-copied", `picture ${logSafe(href)} ${reason}; not copied`);
  } });
  /* what the publish job will refuse fails here, where it was written: a marked upgrade that writes something new
     breaks the import, not the publish */
  for (const s of page.sections) { const off = offMarkup(s.html); if (off) throw new Error(`${src.repo}/${src.path}: section ${s.id} carries ${off}`); }
  const pictures = {};
  for (const n of new Set(page.sections.flatMap((s) => [...picturesUsed(s.html)]))) {
    used.add(n);
    if (n.endsWith(".gif")) continue;
    if (!sizes.has(n)) sizes.set(n, await sizeOf(n, bytesOf.get(n)));
    const { entry, why: reason } = sizes.get(n);
    if (entry) pictures[n] = entry;
    else warn(src, "picture-not-sized", `picture ${[...own].find(([, name]) => name === n)[0]} ${reason}; shown without its size or a smaller copy`);
  }
  const doc = { slug: src.slug, name: src.name, c: src.c, title: page.title, repo: src.repo, path: src.path, sections: page.sections };
  if (Object.keys(pictures).length) doc.pictures = pictures;
  if (await put(join(OUT, `${src.slug}.json`), JSON.stringify(doc))) changed = true;
  index.sources.push({ slug: src.slug, name: src.name, c: src.c, title: page.title, repo: src.repo, path: src.path,
    sections: page.sections.map((s) => ({ id: s.id, title: s.title, summary: s.summary, subs: s.subs })) });
  search.sources.push({ slug: src.slug, sections: page.sections.map((s) => ({ id: s.id, text: s.text })) });
  console.log(`${src.slug}: ${page.sections.length} sections, ${page.sections.reduce((n, s) => n + s.html.length, 0)} bytes`);
}
/* the stamp says when the docs last changed, not when the import last ran:
   an unchanged import keeps the old one, so it changes nothing and the
   nightly job has nothing to merge (#17). A missing search.json is no change
   (the nightly job removes it first): its text is the pages' own */
const before = await readFile(join(OUT, "index.json"), "utf8").then(JSON.parse, () => null);
if (!changed && before && JSON.stringify(before.sources) === JSON.stringify(index.sources)) index.generated = before.generated;
await put(join(OUT, "index.json"), JSON.stringify(index));
await put(join(OUT, "search.json"), JSON.stringify(search));
/* img/ holds exactly the pictures the pages use and the copies their tables name: the same bytes keep their file,
   an unused one is removed */
for (const n of bytesOf.keys()) if (!used.has(n)) bytesOf.delete(n);
if (bytesOf.size) await mkdir(IMG, { recursive: true });
for (const f of await readdir(IMG).catch(() => [])) if (!bytesOf.has(f) && !copies.has(f)) await rm(join(IMG, f), { recursive: true, force: true });
for (const [name, b] of bytesOf) await put(join(IMG, name), b);
/* what stood under a new copy's name was no usable copy, or a link: it goes first */
for (const [name, b] of copies) if (b) { await rm(join(IMG, name), { recursive: true, force: true }); await writeFile(join(IMG, name), b); }
if (!bytesOf.size) await rm(IMG, { recursive: true, force: true });
console.log(`img: ${bytesOf.size} pictures, ${copies.size} smaller copies of ${copied} bytes`);
console.log(`index: ${index.sources.reduce((n, s) => n + s.sections.length, 0)} sections in ${index.sources.length} sources`);

/* the warnings file, written always: all the warnings if they fit the line and byte caps; else the first ones
   that fit with room for one more line, of kind `more`, saying how many were left out (under the first one's
   source) */
const lines = warnings.map((w) => `${w.repo}\t${w.path}\t${w.kind}\t${w.message}\n`);
const bytes = (ls) => ls.reduce((b, l) => b + Buffer.byteLength(l), 0);
let text = lines.join("");
if (lines.length > MAX_WARNING_LINES || Buffer.byteLength(text) > MAX_WARNING_BYTES) {
  const more = (k) => { const w = warnings[k], left = warnings.length - k;
    return `${w.repo}\t${w.path}\tmore\t${left} more warning${left === 1 ? "" : "s"} left out; the import's log has them all\n`; };
  /* at least one is left out (the byte cap can bite with fewer than 200 lines of non-ASCII messages) */
  let keep = Math.min(MAX_WARNING_LINES - 1, lines.length - 1);
  while (keep > 0 && bytes(lines.slice(0, keep)) + Buffer.byteLength(more(keep)) > MAX_WARNING_BYTES) keep--;
  text = lines.slice(0, keep).join("") + more(keep);
}
await writeFile(WARNINGS, text);
console.log(`warnings: ${warnings.length}, in ${WARNINGS}`);
