/*
 * Test for the docs pad's picture sizing (#201 part 2, check a), written from the specification alone. assets/js/pads.js
 * exports a pure function
 *
 *   sized(html, pictures, prefix) -> html
 *
 * html is a section's html, pictures the page's table (`pictures`: { "<16hex>.<ext>": { w, h, v } }, w and h the
 * original's size, v the widths of its copies, ascending, possibly empty; a copy is
 * assets/docs/img/<16hex>-<width>.webp), prefix what a language's folder puts before "assets/" ("" at the root,
 * "../" in a language's folder). For an <img> whose picture has a valid entry it adds width and height (the entry's w
 * and h) unless the tag already has either, and, when v is not empty, srcset (the copies) and sizes. With no table, a
 * name the table does not have, or a bad entry (anything but exactly w, h, v; integers 1 to 20000; each v at most 1440
 * and at most w) the html comes back unchanged. In a language's folder srcset has the same prefix as src.
 *
 * The pictures here are given as a section holds them after the pad has put its prefix on the src: the root's
 * `assets/docs/img/<name>`, a language folder's `../assets/docs/img/<name>`.
 *
 *   A1  an entry adds width, height, srcset and sizes
 *   A2  a tag with width="92%" gets only srcset and sizes; a tag with a height only likewise
 *   A3  an entry with no copies adds width and height only
 *   A4  no table, an unknown name or a bad entry: unchanged
 *   A5  in a language's folder srcset has the same prefix as src
 *   A6  several imgs are each judged; the rest of the html is left alone; the function is pure
 *
 *   node tools/ci/docs-pictures-test.mjs
 *
 * No dependencies and no browser. pads.js loads in Node once matchMedia exists.
 */
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });

let failed = false;
const check = (name, ok, detail) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${detail}`);
  if (!ok) failed = true;
};
const show = (v) => JSON.stringify(v);

const { sized } = await import("../../assets/js/pads.js");
check("sized is exported from pads.js", typeof sized === "function", `typeof sized is ${typeof sized} (want function)`);
if (typeof sized !== "function") process.exit(1);

const NAME = "0123456789abcdef.png", OTHER = "fedcba9876543210.jpg", NO = "00ffeeddccbbaa99.png";
const img = (src, extra = "") => `<img src="${src}" alt="a screen"${extra} loading="lazy">`;
const at = (prefix, name = NAME) => `${prefix}assets/docs/img/${name}`;
const ENTRY = { w: 2880, h: 1800, v: [1440] };
const table = (e = ENTRY, name = NAME) => ({ [name]: e });

/* the attributes of the first img of some html, as a map (either quote) */
const attrs = (html) => {
  const m = /<img\b([^>]*)>/i.exec(html);
  if (!m) return null;
  const out = {};
  for (const a of m[1].matchAll(/([a-zA-Z][\w-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) out[a[1].toLowerCase()] = a[2] ?? a[3] ?? a[4] ?? "";
  return out;
};
const run = (...args) => { try { return { v: sized(...args) }; } catch (e) { return { threw: e.message }; } };
const eq = (name, args, want) => {
  const r = run(...args);
  check(name, !r.threw && r.v === want, r.threw ? `threw ${r.threw}` : `got ${show(r.v)} (want ${show(want)})`);
};

/* A1 */
{
  const html = img(at(""));
  const r = run(html, table(), ""), a = r.threw ? null : attrs(r.v);
  check("A1 sized runs and gives an img", !!a, r.threw ? `threw ${r.threw}` : `got ${show(r.v)}`);
  if (a) {
    check("A1 width is the entry's w", a.width === "2880", `width ${show(a.width)} (want "2880")`);
    check("A1 height is the entry's h", a.height === "1800", `height ${show(a.height)} (want "1800")`);
    check("A1 srcset names the copy and its width", typeof a.srcset === "string" && new RegExp(`(^|\\s|,)assets/docs/img/0123456789abcdef-1440\\.webp\\s+1440w(\\s*,|\\s*$)`).test(a.srcset), `srcset ${show(a.srcset)}`);
    check("A1 sizes is not empty", typeof a.sizes === "string" && a.sizes.trim().length > 0, `sizes ${show(a.sizes)}`);
    check("A1 src, alt and loading are kept", a.src === at("") && a.alt === "a screen" && a.loading === "lazy", show({ src: a.src, alt: a.alt, loading: a.loading }));
  }
  /* two copies: both named with their own widths */
  const two = attrs(run(html, table({ w: 2880, h: 1800, v: [720, 1440] }), "").v ?? "");
  check("A1 two copies are both in srcset, each with its width", !!two && /-720\.webp\s+720w/.test(two.srcset || "") && /-1440\.webp\s+1440w/.test(two.srcset || ""), `srcset ${show(two && two.srcset)}`);
  /* the limits themselves are valid: 1 and 20000, a copy as wide as the original */
  const lim = attrs(run(html, table({ w: 20000, h: 1, v: [1, 1440] }), "").v ?? "");
  check("A1 the limits (w 20000, h 1, a copy 1 wide) are valid", !!lim && lim.width === "20000" && lim.height === "1" && /-1\.webp\s+1w/.test(lim.srcset || ""), show(lim));
  const small = attrs(run(html, table({ w: 1000, h: 500, v: [1000] }), "").v ?? "");
  check("A1 a copy as wide as the original is valid", !!small && /-1000\.webp\s+1000w/.test(small.srcset || ""), show(small));
}

/* A2 */
{
  const pct = attrs(run(img(at(""), ' width="92%"'), table(), "").v ?? "");
  check("A2 width=\"92%\": width stays, no height added", !!pct && pct.width === "92%" && !("height" in pct), show(pct));
  check("A2 width=\"92%\": srcset and sizes are added", !!pct && /-1440\.webp\s+1440w/.test(pct.srcset || "") && (pct.sizes || "").trim().length > 0, show(pct));
  const hOnly = attrs(run(img(at(""), ' height="50"'), table(), "").v ?? "");
  check("A2 a tag with a height only: height stays, no width added", !!hOnly && hOnly.height === "50" && !("width" in hOnly), show(hOnly));
  check("A2 a tag with a height only: srcset and sizes are added", !!hOnly && /-1440\.webp\s+1440w/.test(hOnly.srcset || "") && (hOnly.sizes || "").trim().length > 0, show(hOnly));
  const both = attrs(run(img(at(""), ' width="300" height="200"'), table(), "").v ?? "");
  check("A2 a tag with both keeps them", !!both && both.width === "300" && both.height === "200", show(both));
}

/* A3 */
{
  const none = attrs(run(img(at("")), table({ w: 640, h: 400, v: [] }), "").v ?? "");
  check("A3 an entry with no copies: width and height", !!none && none.width === "640" && none.height === "400", show(none));
  check("A3 an entry with no copies: no srcset, no sizes", !!none && !("srcset" in none) && !("sizes" in none), show(none));
}

/* A4: the html comes back as it came */
{
  const html = `<p>${img(at(""))}</p>`;
  eq("A4 no table (undefined)", [html, undefined, ""], html);
  eq("A4 no table (null)", [html, null, ""], html);
  eq("A4 an empty table", [html, {}, ""], html);
  eq("A4 a name the table does not have", [html, table(ENTRY, OTHER), ""], html);
  eq("A4 a table that is not an object (a string)", [html, "x", ""], html);
  eq("A4 a table that is a list", [html, [ENTRY], ""], html);
  const bad = (what, entry) => eq(`A4 a bad entry: ${what}`, [html, table(entry), ""], html);
  bad("null", null);
  bad("a list", [2880, 1800, [1440]]);
  bad("a string", "2880x1800");
  bad("no v", { w: 2880, h: 1800 });
  bad("no h", { w: 2880, v: [1440] });
  bad("no w", { h: 1800, v: [1440] });
  bad("an extra key", { w: 2880, h: 1800, v: [1440], x: 1 });
  bad("w of 0", { w: 0, h: 1800, v: [1440] });
  bad("h of 0", { w: 2880, h: 0, v: [1440] });
  bad("w of 20001", { w: 20001, h: 1800, v: [1440] });
  bad("h of 20001", { w: 2880, h: 20001, v: [1440] });
  bad("w negative", { w: -5, h: 1800, v: [1440] });
  bad("w a fraction", { w: 2880.5, h: 1800, v: [1440] });
  bad("h a fraction", { w: 2880, h: 1800.5, v: [1440] });
  bad("w a string", { w: "2880", h: 1800, v: [1440] });
  bad("h a string", { w: 2880, h: "1800", v: [1440] });
  bad("w NaN", { w: NaN, h: 1800, v: [1440] });
  bad("v not a list", { w: 2880, h: 1800, v: 1440 });
  bad("a copy wider than 1440", { w: 2880, h: 1800, v: [1441] });
  bad("a copy wider than the original", { w: 1000, h: 800, v: [1200] });
  bad("one good copy and one wider than 1440", { w: 2880, h: 1800, v: [720, 1500] });
  bad("a copy of 0", { w: 2880, h: 1800, v: [0, 1440] });
  bad("a copy that is a fraction", { w: 2880, h: 1800, v: [720.5] });
  bad("a copy that is a string", { w: 2880, h: 1800, v: ["1440"] });
  /* an entry that is bad is bad for its own picture only */
  const mixed = `${img(at("", NAME))}${img(at("", OTHER))}`;
  const r = run(mixed, { [NAME]: { w: 0, h: 1, v: [] }, [OTHER]: { w: 100, h: 50, v: [] } }, "");
  const imgs = r.threw ? [] : [...r.v.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
  check("A4 a bad entry leaves its img as it was, the good one beside it is sized", imgs.length === 2 && imgs[0] === img(at("", NAME)) && /width="?100/.test(imgs[1]), r.threw ? `threw ${r.threw}` : show(imgs));
  /* an img that is not a docs picture (the mark, an outside address) is never touched */
  const mark = `<p>${img("assets/img/mark.svg")}</p>`;
  eq("A4 the mark is left alone", [mark, table(), ""], mark);
  const noimg = '<h2 id="a">A</h2><p>No pictures, only <code>&lt;img src="x"&gt;</code> in text.</p>';
  eq("A4 html with no img is unchanged", [noimg, table(), ""], noimg);
}

/* A5 */
{
  const lang = run(img(at("../")), table(), "../"), a = lang.threw ? null : attrs(lang.v);
  check("A5 in a language's folder, srcset has the prefix of src", !!a && a.src === at("../") && (a.srcset || "").trim().startsWith("../assets/docs/img/0123456789abcdef-1440.webp"), a ? show({ src: a.src, srcset: a.srcset }) : `threw ${lang.threw}`);
  const prefix = (s) => (/^(.*?)assets\//.exec(s || "") || [])[1];
  check("A5 the two prefixes are equal", !!a && prefix(a.src) !== undefined && prefix(a.src) === prefix((a.srcset || "").trim()), a ? show({ src: prefix(a.src), srcset: prefix((a.srcset || "").trim()) }) : "no img");
  const root = attrs(run(img(at("")), table(), "").v ?? "");
  check("A5 at the root both have no prefix", !!root && root.src === at("") && (root.srcset || "").trim().startsWith("assets/docs/img/"), show(root));
}

/* A6 */
{
  const html = `<h2 id="x">Screens</h2>\n<p class="centred">\n  ${img(at(""))}\n  ${img(at("", OTHER), ' width="45%"')}\n  ${img(at("", NO))}\n</p>\n<p>after</p>`;
  const pics = { [NAME]: ENTRY, [OTHER]: { w: 1000, h: 800, v: [500] } };
  const copy = JSON.stringify(pics);
  const r = run(html, pics, ""), out = r.threw ? "" : r.v;
  const tags = [...out.matchAll(/<img\b[^>]*>/g)].map((m) => attrs(m[0]));
  check("A6 each img is judged on its own", tags.length === 3 && tags[0].width === "2880" && tags[1].width === "45%" && !("height" in tags[1]) && /-500\.webp\s+500w/.test(tags[1].srcset || "") && !("width" in tags[2]) && !("srcset" in tags[2]), r.threw ? `threw ${r.threw}` : show(tags));
  check("A6 the rest of the html is left alone", out.startsWith('<h2 id="x">Screens</h2>\n<p class="centred">\n  ') && out.endsWith("\n</p>\n<p>after</p>"), show(out.slice(0, 60)));
  check("A6 the table is not changed", JSON.stringify(pics) === copy, JSON.stringify(pics));
  const again = run(html, pics, "");
  check("A6 the same input gives the same output", !again.threw && again.v === out, again.threw ? `threw ${again.threw}` : "differs");
  const a1 = attrs(run(img(at("")), table(), "").v ?? ""), a2 = attrs(run(img(at("")), table(), "").v ?? "");
  check("A6 srcset names no copy the table does not list", !!a1 && !/-(720|1000)\.webp/.test(a1.srcset || "") && show(a1) === show(a2), show(a1));
}

process.exit(failed ? 1 : 0);
