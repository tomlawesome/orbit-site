// The lint's "docs import is split" section (#18, #52): reads .gitlab-ci.yml
// with a YAML reader (js-yaml, pinned in tools/package.json) and judges the
// jobs as GitLab sees them, not line by line. Fails closed: if js-yaml is not
// installed (npm ci --prefix tools) or the file does not parse, it fails.
//   node tools/ci/ci-split.mjs        exit 0 ok, 1 refused
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const at = (p) => `${root}${p}`;
const bad = (m) => { console.log(`   ${m}`); process.exitCode = 1; };
const stop = (m) => { console.log(`   ${m}`); process.exit(1); };

let yaml;
try {
  yaml = createRequire(new URL("../package.json", import.meta.url))("js-yaml");
} catch {
  stop(".gitlab-ci.yml: cannot load js-yaml to read it; run npm ci --prefix tools --ignore-scripts first");
}

// GitLab's `!reference [job, key]` is a tagged sequence; read it as
// { "!reference": [...] } so its names are still walked. Merge keys (<<) resolve.
// A repeated key keeps its last value, as GitLab's reader does, and the values it
// replaced are kept aside (SHADOW) so the name checks below still see them.
const reference = yaml.defineSequenceTag("!reference", {
  create: () => [],
  addItem: (c, item) => { c.push(item); },
  finalize: (c) => ({ "!reference": c }),
  identify: () => false,
});
const SHADOW = Symbol("replaced values");
// A merge key (<<) after an explicit key in the same mapping is read two ways:
// GitLab's reader (Ruby Psych) applies each << in order, so it overwrites the
// explicit key, while js-yaml keeps the explicit key. Such a mapping is refused
// (LATE), since the job GitLab runs is not the one judged here; a << before
// every explicit key reads the same in both. js-yaml asks `has` once per key a
// << brings in (and nowhere else when reading with json: true), then adds the
// keys that are not there yet with addPair: so `has` marks the next addPair of
// that key as merged, and any other addPair is an explicit key, in file order.
// Two << keys in one mapping (block or flow) are read two ways as well: Psych takes
// the second, js-yaml the first, so that mapping is refused too (TWICE), even with
// no explicit key. The list form <<: [*a, *b] is one key and both keep the first.
// Mappings are tracked while open (OPEN: pushed by create, popped by finalize), and
// each << key scalar the schema resolves counts for the innermost open mapping.
const EXPLICIT = new WeakSet(), MERGING = new WeakMap(), LATE = new WeakSet();
const OPEN = [], MERGE_KEYS = new WeakMap(), TWICE = new WeakSet();
const mergeKey = yaml.defineScalarTag(yaml.mergeTag.tagName, {
  implicit: true,
  implicitFirstChars: ["<"],
  resolve: (source, isExplicit, tagName) => {
    const r = yaml.mergeTag.resolve(source, isExplicit, tagName);
    const c = OPEN[OPEN.length - 1];
    if (r !== yaml.NOT_RESOLVED && c !== undefined) {
      const n = (MERGE_KEYS.get(c) ?? 0) + 1;
      MERGE_KEYS.set(c, n);
      if (n > 1) TWICE.add(c);
    }
    return r;
  },
  identify: () => false,
});
const map = yaml.defineMappingTag("tag:yaml.org,2002:map", {
  create: () => { const c = {}; OPEN.push(c); return c; },
  finalize: (c) => { OPEN.pop(); return c; },
  addPair: (c, key, value) => {
    if (MERGING.get(c) === key) MERGING.delete(c);
    else EXPLICIT.add(c);
    if ((key === null || typeof key !== "object") && Object.hasOwn(c, String(key))) (c[SHADOW] ??= []).push([String(key), c[String(key)]]);
    return yaml.mapTag.addPair(c, key, value);
  },
  has: (c, key) => {
    if (EXPLICIT.has(c)) LATE.add(c);
    const there = yaml.mapTag.has(c, key);
    if (!there) MERGING.set(c, key);
    return there;
  },
  keys: yaml.mapTag.keys,
  get: yaml.mapTag.get,
  identify: yaml.mapTag.identify,
});
const schema = yaml.CORE_SCHEMA.withTags(map, mergeKey, reference);
const src = fs.readFileSync(at(".gitlab-ci.yml"), "utf8");

// The file holds only tab, line feed and printable ASCII (0x20-0x7E), judged on
// the raw text before any YAML is read (#60). GitLab's reader ends a line at a
// carriage return, U+0085, U+2028 or U+2029, so a comment holding one can hide a
// job this check's reader never sees; other control characters, a byte order
// mark and any non-ASCII letter are refused too, since the rule is plain ASCII.
// Lines count line feeds; a byte that is not UTF-8 reads as U+FFFD and is refused.
{
  const found = [];
  let line = 1;
  for (const ch of src) {
    const c = ch.codePointAt(0);
    if (c === 0x0a) line++;
    else if (c !== 0x09 && !(c >= 0x20 && c <= 0x7e) && found.at(-1)?.[0] !== line) found.push([line, c]);
  }
  for (const [l, c] of found) console.log(`   .gitlab-ci.yml: line ${l}: the character U+${c.toString(16).toUpperCase().padStart(4, "0")} is not plain ASCII; the file holds only tab, line feed and printable ASCII, since GitLab's reader can split a line where this check's does not`);
  if (found.length) process.exit(1);
}

// GitLab reads the file with Ruby Psych (YAML.safe_load, Symbol permitted,
// aliases on, then deep_symbolize_keys), this check with js-yaml. Rather than
// imitate Psych, the file must keep to a subset both read the same way (#60),
// judged on js-yaml's event stream, which still shows how each node is written:
// no directive and one document; no explicit tag but !reference on a list; every
// mapping key a plain name or a quoted string, so not a quoted "<<" (Psych merges
// it, js-yaml keeps a key named <<), not a key led by a colon (Psych makes :x a
// Symbol, which GitLab folds onto x), and not a plain yes, on, y, ~, null, true,
// 1 or the like (a boolean, null or number to one reader or both). The variables
// publish_docs's image reads are defined once, in the global variables.

// The global variable the jobs' images read, defined once and pinned. A job
// holding a secret does not read it: a pipeline variable outranks the file's
// own variables, so it names its image itself, the same text (secretImage).
const IMAGE_VARS = new Set(["NODE_IMAGE"]);
const PINNED_IMAGE = /^[a-z0-9_-]+(?:\/[a-z0-9._-]+)*:[A-Za-z0-9._-]+@sha256:[a-f0-9]{64}$/;
const NAME = /^\.?[A-Za-z_][A-Za-z0-9_.:/ -]*$/, NOT_NAME = /^(y|n|yes|no|on|off|true|false|null|\.inf|\.nan)$/i;
const E = yaml.EVENT_ID, STYLE = yaml.SCALAR_STYLE;
let events;
try {
  events = yaml.parseEvents(src, {});
} catch (e) {
  stop(`.gitlab-ci.yml: does not parse as YAML: ${String(e.message).split("\n")[0]}`);
}
const lineAt = (i) => src.slice(0, Math.max(i, 0)).split("\n").length;
const startOf = (e) => (e.type === E.SCALAR ? e.valueStart : e.type === E.ALIAS ? e.anchorStart : e.start);
let ev = 0;
const node = () => {
  const e = events[ev++];
  if (e.type === E.SCALAR || e.type === E.ALIAS) return { e };
  const items = [];
  while (events[ev].type !== E.POP) items.push(node());
  ev++;
  return { e, items };
};
const docs = [];
while (ev < events.length) {
  const d = events[ev++];
  docs.push({ d, root: events[ev].type === E.POP ? null : node() });
  ev++;
}
const imageVars = []; // [name, path, line] for every key naming a variable the image reads
// The value nodes of GIT_DEPTH and GIT_STRATEGY written under each publishing job's variables
// (#60 round 5): js-yaml reads 1.0, 1e0, 0o1, 0x1 and +1 all as 1, GitLab's reader
// (Psych) does not, so they are judged on how they are written, not on the value read.
const GIT_RAW = ["GIT_DEPTH", "GIT_STRATEGY"];
// the jobs in the docs-import environment, which holds the publish token (#125 adds the second)
const PUBLISHERS = ["publish_docs", "publish_translations"];
// ...and the job holding the Anthropic API key, judged the same way (#125, review finding 3)
const RAW_JOBS = [...PUBLISHERS, "translate_docs"];
const gitRaw = Object.fromEntries(RAW_JOBS.map((j) => [j, { GIT_DEPTH: [], GIT_STRATEGY: [] }]));
const at_ = (path, e) => `line ${lineAt(startOf(e))}${path.length ? `, in ${path.join(" > ")}` : ""}`;
const walk = (n, path) => {
  const e = n.e;
  if (e.tagStart >= 0) {
    const t = src.slice(e.tagStart, e.tagEnd);
    if (!(t === "!reference" && e.type === E.SEQUENCE)) bad(`.gitlab-ci.yml: ${at_(path, e)}: the explicit tag ${t}; GitLab's reader can read a tagged node differently from this check's, so no tag but !reference [...] is allowed`);
  }
  if (e.type === E.SEQUENCE) n.items.forEach((x, i) => walk(x, [...path, String(i)]));
  if (e.type !== E.MAPPING) return;
  for (let i = 0; i + 1 < n.items.length; i += 2) {
    const k = n.items[i], v = n.items[i + 1];
    walk(k, path);
    let name = null;
    const ke = k.e;
    if (ke.type !== E.SCALAR || ![STYLE.PLAIN, STYLE.SINGLE_QUOTED, STYLE.DOUBLE_QUOTED].includes(ke.style)) {
      bad(`.gitlab-ci.yml: ${at_(path, ke)}: a key that is an alias, a list, a mapping or a block scalar is not a plain string to both readers; write keys as names`);
    } else {
      const t = yaml.getScalarValue(src, ke);
      if (ke.style !== STYLE.PLAIN && t === "<<") bad(`.gitlab-ci.yml: ${at_(path, ke)}: a quoted merge key ${src.slice(ke.valueStart - 1, ke.valueEnd + 1)}; GitLab's reader (Ruby Psych) merges it as <<, this check's reader keeps a key named <<, so it is an ambiguous merge key: write << unquoted`);
      else if (t.startsWith(":")) bad(`.gitlab-ci.yml: ${at_(path, ke)}: the key ${t} starts with a colon; GitLab's reader makes it a symbol and folds it onto ${t.slice(1) || "an empty key"}, which this check's reader does not, so the job GitLab runs is not the one judged here`);
      else if (ke.style === STYLE.PLAIN && t !== "<<" && (!NAME.test(t) || NOT_NAME.test(t))) bad(`.gitlab-ci.yml: ${at_(path, ke)}: the key ${t || "(empty)"} is not a plain string to both readers (GitLab's reader takes yes, on, ~, null, true, numbers and the like as a boolean, a null or a number); write a key as a name (a letter, _ or . first, then letters, digits, spaces or _ . : / -) or quote it`);
      else name = t;
    }
    if (name !== null && IMAGE_VARS.has(name)) imageVars.push([name, path, lineAt(ke.valueStart)]);
    if (GIT_RAW.includes(name) && path.length === 2 && RAW_JOBS.includes(path[0]) && path[1] === "variables") gitRaw[path[0]][name].push(v.e);
    walk(v, [...path, name ?? "?"]);
  }
};
if (docs.length !== 1) stop(`.gitlab-ci.yml: holds ${docs.length} YAML documents; GitLab's reader takes the first and this check's reader refuses more than one, so the file is one document`);
if (docs[0].d.directives.length) bad(".gitlab-ci.yml: has a %YAML or %TAG directive; it can change how either reader reads tags, so the file has none");
if (docs[0].root !== null) walk(docs[0].root, []);
for (const v of IMAGE_VARS) {
  const defs = imageVars.filter(([n]) => n === v);
  const global = defs.filter(([, p]) => p.length === 1 && p[0] === "variables");
  if (global.length !== 1) bad(`.gitlab-ci.yml: ${v} is defined ${global.length} times in the global variables${global.length > 1 ? ` (a duplicate key, lines ${global.map(([, , l]) => l).join(", ")})` : ""}; publish_docs's image reads it, so it is defined once there, pinned`);
  for (const [, p, l] of defs.filter((d) => !global.includes(d))) bad(`.gitlab-ci.yml: line ${l}, in ${p.join(" > ") || "the top level"}: sets ${v}; publish_docs's image reads it, so it is defined once, pinned, in the global variables and nowhere else (not in workflow rules, default, a job or a template)`);
}

let doc;
try {
  doc = yaml.load(src, { schema, json: true });
} catch (e) {
  stop(`.gitlab-ci.yml: does not parse as YAML: ${String(e.message).split("\n")[0]}`);
}
if (doc === null || typeof doc !== "object" || Array.isArray(doc)) stop(".gitlab-ci.yml: is not a mapping of jobs");

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
// A job holding a secret names its own image, written and as GitLab runs it: a
// string with no variable in it, pinned to a digest, and the global NODE_IMAGE's
// text, so Renovate's one bump moves all of them or this fails. A pipeline
// variable outranks the file's own variables, so $NODE_IMAGE there would be the
// starter's image, run beside the secret.
const secretImage = (name, own, ex, what) => {
  const want = isObj(doc.variables) ? doc.variables.NODE_IMAGE : undefined;
  const ok = (v) => typeof v === "string" && !v.includes("$") && PINNED_IMAGE.test(v) && v === want;
  if (!(ok(own.image) && ex.image === own.image)) bad(`.gitlab-ci.yml: ${name} must set its own image to the global NODE_IMAGE's text, written out (${JSON.stringify(want ?? null)}): no variable in it, pinned to a digest; found: ${Object.hasOwn(own, "image") ? JSON.stringify(ex.image) : "none of its own"}; a pipeline variable outranks the file's variables, and the image runs beside the ${what}`);
};
// the one global definition of each variable the image reads is pinned to a digest
for (const v of IMAGE_VARS) {
  const val = isObj(doc.variables) ? doc.variables[v] : undefined;
  if (!(typeof val === "string" && PINNED_IMAGE.test(val))) bad(`.gitlab-ci.yml: the global ${v} must be a string that is a plain Docker Hub name (no registry host, no variable) and pins a digest, found: ${JSON.stringify(val ?? null)}; publish_docs's image reads it`);
}
// whether a mapping in the set (LATE or TWICE) is in v, replaced values included
const within = (set, v, seen = new Set()) => {
  if (v === null || typeof v !== "object" || seen.has(v)) return false;
  seen.add(v);
  if (set.has(v)) return true;
  if (Array.isArray(v)) return v.some((x) => within(set, x, seen));
  return Object.values(v).some((x) => within(set, x, seen)) || (v[SHADOW] || []).some(([, x]) => within(set, x, seen));
};
const late = (v) => within(LATE, v), twice = (v) => within(TWICE, v);
const lateMsg = "a merge key (<<) after an explicit key in the same mapping; GitLab's reader lets the later << overwrite the explicit key and this check's reader keeps it, so the job GitLab runs is not the one judged here: put the << first";
if (LATE.has(doc)) bad(`.gitlab-ci.yml: the top level has ${lateMsg}`);
for (const [k, v] of Object.entries(doc)) if (late(v)) bad(`.gitlab-ci.yml: ${k} has ${lateMsg}`);
for (const [k, v] of doc[SHADOW] || []) if (late(v)) bad(`.gitlab-ci.yml: ${k} (an earlier, replaced ${k}) has ${lateMsg}`);
const twiceMsg = "two merge keys (<<) in one mapping; GitLab's reader (Ruby Psych) takes the second and this check's reader the first, so the job GitLab runs is not the one judged here: use one << with a list (<<: [*a, *b])";
if (TWICE.has(doc)) bad(`.gitlab-ci.yml: the top level has ${twiceMsg}`);
for (const [k, v] of Object.entries(doc)) if (twice(v)) bad(`.gitlab-ci.yml: ${k} has ${twiceMsg}`);
for (const [k, v] of doc[SHADOW] || []) if (twice(v)) bad(`.gitlab-ci.yml: ${k} (an earlier, replaced ${k}) has ${twiceMsg}`);
const lines = (v) => (Array.isArray(v) ? v.flat(Infinity) : v === undefined ? [] : [v]).map((l) => (typeof l === "string" ? l : JSON.stringify(l)));
const envName = (v) => (typeof v === "string" ? v : isObj(v) ? v.name : undefined);
// every scalar string in a value, mapping keys and replaced values included
const strings = (v, out = []) => {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) for (const x of v) strings(x, out);
  else if (isObj(v)) {
    for (const [k, x] of Object.entries(v)) { out.push(k); strings(x, out); }
    for (const [, x] of v[SHADOW] || []) strings(x, out);
  }
  return out;
};
// every value under an `environment` key, at any depth
const environments = (v, out = []) => {
  if (Array.isArray(v)) for (const x of v) environments(x, out);
  else if (isObj(v)) {
    for (const [k, x] of Object.entries(v)) { if (k === "environment") out.push(x); environments(x, out); }
    for (const [k, x] of v[SHADOW] || []) { if (k === "environment") out.push(x); environments(x, out); }
  }
  return out;
};

// expire_in as GitLab reads it (a ChronicDuration string: "1 day", "24 hours",
// "30 min", "1h 30m", "2 hrs and 20 mins"; a bare number is seconds), in
// seconds; NaN for anything else ("never" included), which is refused.
const UNIT = { s: 1, m: 60, h: 3600, d: 86400, w: 604800, mo: 2592000, y: 31557600 };
const UNITS = [
  [/^(s|secs?|seconds?)$/, "s"], [/^(m|mins?|minutes?)$/, "m"], [/^(h|hrs?|hours?)$/, "h"],
  [/^(d|days?)$/, "d"], [/^(w|wks?|weeks?)$/, "w"], [/^(mos?|months?)$/, "mo"], [/^(y|yrs?|years?)$/, "y"],
];
const seconds = (v) => {
  if (typeof v === "number") return Number.isFinite(v) ? v : NaN;
  if (typeof v !== "string") return NaN;
  const t = v.trim().toLowerCase();
  if (/^\d+$/.test(t)) return Number(t);
  const parts = t.replace(/,|\band\b/g, " ").match(/\d+(?:\.\d+)?\s*[a-z]+|\S+/g) || [];
  if (parts.length === 0) return NaN;
  let total = 0;
  for (const p of parts) {
    const m = /^(\d+(?:\.\d+)?)\s*([a-z]+)$/.exec(p);
    const u = m && UNITS.find(([re]) => re.test(m[2]));
    if (!u) return NaN;
    total += Number(m[1]) * UNIT[u[1]];
  }
  return total;
};

const RULE = `$CI_PIPELINE_SOURCE == "schedule" && $IMPORT_DOCS == "true" && $CI_COMMIT_BRANCH == "dev"`;
// the translation (#125) runs on the import's schedule, or when the owner starts a
// pipeline by hand with TRANSLATE=true on dev or a batch branch: those two rules, exactly
const TRANSLATE_RULES = [RULE, `$CI_PIPELINE_SOURCE == "web" && $TRANSLATE == "true" && $CI_COMMIT_BRANCH =~ /^(dev|batch-a|batch-b)$/`];
const job = (n) => (isObj(doc[n]) ? doc[n] : null);
const imp = job("import_docs"), pub = job("publish_docs"), trn = job("translate_docs"), ptr = job("publish_translations");
for (const [name, j] of [["import_docs", imp], ["publish_docs", pub], ["translate_docs", trn], ["publish_translations", ptr]]) if (j === null) bad(`.gitlab-ci.yml: there is no ${name} job`);
for (const [name, j] of [["import_docs", imp], ["publish_docs", pub]]) {
  if (j === null) continue;
  const rules = Array.isArray(j.rules) ? j.rules : j.rules === undefined ? [] : [j.rules];
  const one = rules.length === 1 && isObj(rules[0]) && Object.keys(rules[0]).length === 1 && rules[0].if === RULE;
  if (!one) bad(`.gitlab-ci.yml: ${name} rules must be the one schedule-only rule on dev (if: ${RULE}), found: ${rules.map((r) => JSON.stringify(r)).join(" | ") || "none"}`);
}
for (const [name, j] of [["translate_docs", trn], ["publish_translations", ptr]]) {
  if (j === null) continue;
  const rules = Array.isArray(j.rules) ? j.rules : j.rules === undefined ? [] : [j.rules];
  const two = rules.length === TRANSLATE_RULES.length && rules.every((r, i) => isObj(r) && Object.keys(r).length === 1 && r.if === TRANSLATE_RULES[i]);
  if (!two) bad(`.gitlab-ci.yml: ${name} rules must be exactly the two translation rules (if: ${TRANSLATE_RULES.join(" ; if: ")}), found: ${rules.map((r) => JSON.stringify(r)).join(" | ") || "none"}`);
}
if (imp !== null) {
  if ("environment" in imp) bad(".gitlab-ci.yml: import_docs has an environment; only publish_docs and publish_translations join docs-import, or the token reaches the job that runs npm");
  if (strings(imp).some((t) => t.includes("ORBIT_SITE_IMPORT_TOKEN"))) bad(".gitlab-ci.yml: import_docs names ORBIT_SITE_IMPORT_TOKEN");
  if (!lines(imp.script).some((l) => /nightly-import\.sh/.test(l))) bad(".gitlab-ci.yml: import_docs does not run tools/ci/nightly-import.sh");
  const art = isObj(imp.artifacts) ? imp.artifacts : {};
  const paths = Array.isArray(art.paths) ? art.paths : art.paths === undefined ? [] : [art.paths];
  // the pages and the import's warnings (#82), exactly: the publish job requires both and refuses anything else
  if (JSON.stringify(paths) !== JSON.stringify(["assets/docs/", "import-warnings.txt"])) bad(`.gitlab-ci.yml: import_docs artifacts must be exactly assets/docs/ and import-warnings.txt, found: ${paths.join(", ") || "none"}`);
  const life = seconds(art.expire_in);
  if (!(life > 0 && life <= 86400)) bad(`.gitlab-ci.yml: import_docs artifacts need a short expire_in (at most 1 day), found: ${art.expire_in ?? "none"}`);
}

// each environment holds tokens scoped to it: no top-level entry but its own job
// (another job, a hidden template, default) may name it. Judged on the parsed
// value, merge keys resolved: `environment: e`, `environment: { name: e }` or any
// other string that is exactly e is refused; e inside a longer string
// (renovate.json, a renovate/ branch) is not a name and passes.
const envs = { "docs-import": PUBLISHERS, "renovate": ["renovate"], "translate": ["translate_docs"] };
const named = new Set(); // `${k}\n${e}` already refused for naming e
const varied = new Set(); // k already refused for a variable in an environment name
for (const [k, v] of Object.entries(doc)) {
  for (const [e, j] of Object.entries(envs)) {
    if (!j.includes(k) && strings(v).some((s) => s.trim() === e)) { named.add(`${k}\n${e}`); bad(`.gitlab-ci.yml: ${k} names the ${e} environment; only ${j.join(" and ")} may, since the tokens there are scoped to it`); }
  }
  // a variable in an environment name ($A, ${A} or %A%, which GitLab also
  // expands) could resolve to a scoped one
  for (const env of environments(v)) {
    const n = envName(env);
    if (typeof n === "string" && /[$%]/.test(n)) { varied.add(k); bad(`.gitlab-ci.yml: ${k} has environment ${n}, which holds a variable; it could resolve to ${Object.keys(envs).join(" or ")}, so environment names are written out`); }
  }
}

// The variables the three snippets' job_rule read (dev-landing, catchup-check, batch-intake); the snippets cannot
// be seen from here, so the names are listed. When workflow:rules is read nothing has set them, so a value there came
// from outside, and the first rule must refuse such a pipeline (audit SEC-1, #194).
const SNIPPET_VARS = ["DEV_LANDING", "CATCHUP_CHECK", "BATCH_INTAKE"];
{
  const rules = isObj(doc.workflow) ? doc.workflow.rules : undefined;
  const r = Array.isArray(rules) ? rules[0] : undefined;
  const why = (m) => bad(`.gitlab-ci.yml: workflow: the first rule must refuse a pipeline holding ${SNIPPET_VARS.join(", ")} (if: ${SNIPPET_VARS.map((v) => "$" + v).join(" || ")}, when: never); ${m}`);
  const at = Array.isArray(rules) ? rules.findIndex((x) => isObj(x) && typeof x.if === "string" && /\$(DEV_LANDING|CATCHUP_CHECK|BATCH_INTAKE)\b/.test(x.if) && x.when === "never") : -1;
  if (!isObj(r) || Object.hasOwn(r, "!reference")) why(at > 0 ? "it is not first" : "it is missing, or the first entry is a !reference");
  else {
    const names = typeof r.if === "string" ? r.if.trim().split(/\s*\|\|\s*/) : [];
    const terms = names.map((t) => /^\$([A-Z_]+)$/.exec(t)?.[1]);
    if (typeof r.if !== "string" || terms.some((t) => t === undefined)) why("its if must be only bare $NAME terms joined by ||");
    else if (SNIPPET_VARS.some((v) => !terms.includes(v)) || terms.some((t) => !SNIPPET_VARS.includes(t))) why("its if must name exactly those three variables, one is missing or extra");
    else if (r.when !== "never") why("it must have when: never");
    else if (Object.keys(r).some((k) => k !== "if" && k !== "when")) why("it may hold only if and when: another key (changes, exists, ...) would narrow it");
  }
}
// A job can also inherit a scoped environment without naming it (#52): by
// `extends` (a name or a list, followed recursively, later parents and then the
// job's own keys winning, mappings deep-merged as GitLab does) or by
// `!reference [job, ..., environment]`. Each top-level key's environment is
// resolved that way and judged by its name. Fails closed: an extends target
// that is missing, an extends cycle, or a !reference that does not resolve is
// refused, since the environment it would give cannot be judged.
const GLOBAL = new Set(["default", "workflow", "variables", "stages", "include", "spec"]);
const merge = (a, b) => {
  if (!isObj(a) || !isObj(b)) return b;
  const out = { ...a };
  for (const [k, x] of Object.entries(b)) out[k] = Object.hasOwn(a, k) ? merge(a[k], x) : x;
  return out;
};
// The shared snippets a pinned include may bring in besides private-details (ai/agent-infra#114, and
// dev-landing for #113); each adds hidden keys and, for catchup-check, one job that sets no environment
// and holds no token. Of dev-landing only .dev-landing is resolved; its .dev-landing-check is not used
// here, so a reference to it is refused like any key not in the file.
const SNIPPETS = { ".catchup-check": "scripts/catchup-check/ci-template.yml", ".batch-intake": "scripts/batch-intake/ci-template.yml", ".dev-landing": "scripts/dev-landing/ci-template.yml" };
const PRIVATE_DETAILS = "scripts/private-details/ci-template.yml";
const includeOk = (e) => isObj(e) && Object.keys(e).sort().join() === "file,project,ref" && e.project === "ai/agent-infra"
  && typeof e.ref === "string" && /^[0-9a-f]{40}$/.test(e.ref) && (e.file === PRIVATE_DETAILS || Object.values(SNIPPETS).includes(e.file));
const snippetFiles = new Set((Array.isArray(doc.include) ? doc.include : []).filter(includeOk).map((e) => e.file));
const expanded = new Map(), expanding = [], parentsOf = new Map();
// v with every !reference replaced by the value it points at (GitLab allows 10 levels)
const resolve = (k, v, depth = 0) => {
  if (Array.isArray(v)) return v.map((x) => resolve(k, x, depth));
  if (!isObj(v)) return v;
  if (Object.hasOwn(v, "!reference")) {
    const path = v["!reference"];
    const shown = `!reference [${(Array.isArray(path) ? path : [path]).map((p) => (typeof p === "string" ? p : JSON.stringify(p))).join(", ")}]`;
    const no = (why) => { bad(`.gitlab-ci.yml: ${k} has ${shown}, which ${why}; the environment it gives cannot be judged`); return undefined; };
    if (depth >= 10) return no("nests more than 10 references deep");
    if (!Array.isArray(path) || path.length === 0 || !path.every((p) => typeof p === "string")) return no("is not a list of names");
    // a hidden key of a shared snippet lives in the included file (ai/agent-infra#114): its
    // workflow_rules and job_rule are only rules, no environment, so they resolve to an empty list
    if (Object.hasOwn(SNIPPETS, path[0]) && !Object.hasOwn(doc, path[0])) {
      if (!snippetFiles.has(SNIPPETS[path[0]])) return no(`points at ${path[0]}, but the include of ${SNIPPETS[path[0]]} is not there`);
      return path.length === 2 && ["workflow_rules", "job_rule"].includes(path[1]) ? [] : no(`does not resolve (${path[0]} defines workflow_rules and job_rule)`);
    }
    if (!Object.hasOwn(doc, path[0])) return no(`points at ${path[0]}, which is not in the file`);
    let at = expand(path[0]);
    for (const p of path.slice(1)) {
      if (!isObj(at) || !Object.hasOwn(at, p)) return no("does not resolve");
      at = at[p];
    }
    return resolve(k, at, depth + 1);
  }
  const out = {};
  for (const [x, y] of Object.entries(v)) out[x] = resolve(k, y, depth);
  return out;
};
// a top-level key as GitLab runs it: its extends merged in, its references resolved
function expand(k) {
  if (expanded.has(k)) return expanded.get(k);
  if (expanding.includes(k)) {
    bad(`.gitlab-ci.yml: ${k} extends or references itself (${[...expanding.slice(expanding.indexOf(k)), k].join(" -> ")}); the environment it inherits cannot be judged`);
    return {};
  }
  expanding.push(k);
  const own = resolve(k, doc[k]);
  let out = own;
  if (isObj(own) && !GLOBAL.has(k) && Object.hasOwn(own, "extends")) {
    const ext = own.extends;
    const parents = typeof ext === "string" ? [ext] : Array.isArray(ext) ? ext.flat(Infinity) : [ext];
    parentsOf.set(k, parents.filter((p) => typeof p === "string" && isObj(doc[p])));
    out = {};
    for (const p of parents) {
      if (typeof p !== "string") bad(`.gitlab-ci.yml: ${k} extends ${JSON.stringify(p)}, which is not a name; the environment it inherits cannot be judged`);
      else if (!isObj(doc[p])) bad(`.gitlab-ci.yml: ${k} extends ${p}, which is not a job or template in the file; the environment it inherits cannot be judged`);
      else out = merge(out, expand(p));
    }
    const rest = { ...own };
    delete rest.extends;
    out = merge(out, rest);
  }
  expanding.pop();
  expanded.set(k, out);
  return out;
}
// where k's environment named e came from: a !reference in its own environment,
// else the last parent in its extends that has it
const source = (k, e) => {
  const raw = isObj(doc[k]) ? doc[k] : {};
  const refs = [];
  const walk = (v) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (isObj(v)) for (const [x, y] of Object.entries(v)) { if (x === "!reference" && Array.isArray(y)) refs.push(String(y[0])); else walk(y); }
  };
  walk(raw.environment);
  if (refs.length) return `${[...new Set(refs)].join(", ")} by !reference`;
  const parents = [raw.extends].flat(Infinity).filter((p) => typeof p === "string" && isObj(doc[p]));
  const p = parents.reverse().find((q) => { const n = envName(expand(q).environment); return typeof n === "string" && n.trim() === e; });
  return p ?? "its extends";
};
for (const k of Object.keys(doc)) {
  const x = expand(k);
  if (GLOBAL.has(k) || !isObj(x)) continue;
  const n = envName(x.environment);
  if (typeof n !== "string") continue;
  for (const [e, j] of Object.entries(envs)) {
    if (!j.includes(k) && n.trim() === e && !named.has(`${k}\n${e}`)) bad(`.gitlab-ci.yml: ${k} inherits the ${e} environment from ${source(k, e)}; only ${j.join(" and ")} may, since the tokens there are scoped to it`);
  }
  if (/[$%]/.test(n) && !varied.has(k)) bad(`.gitlab-ci.yml: ${k} inherits environment ${n}, which holds a variable; it could resolve to ${Object.keys(envs).join(" or ")}, so environment names are written out`);
}
// The deprecated global keywords: GitLab still applies each at the top level to
// every job, publish_docs included, and this check judges default: instead (#60).
for (const k of ["before_script", "after_script", "cache", "services", "image", "hooks"]) {
  if (Object.hasOwn(doc, k)) bad(`.gitlab-ci.yml: has a top-level ${k}, a deprecated global keyword GitLab still applies to every job, publish_docs included; put it under default:, which this check judges`);
}
// another file could add a job this check never sees, so the only includes allowed are the
// shared private-details template (#110) and, beside it, the shared catchup-check and
// batch-intake snippets (ai/agent-infra#114) and the dev-landing snippet (ai/agent-infra#113),
// each once and pinned to a full commit: a list of one to four entries with exactly the keys
// project, file and ref, and nothing else
if ("include" in doc) {
  const inc = doc.include;
  const ok = Array.isArray(inc) && inc.length >= 1 && inc.length <= 4 && inc.every(includeOk)
    && new Set(inc.map((e) => e.file)).size === inc.length && inc.some((e) => e.file === PRIVATE_DETAILS);
  if (!ok) bad(".gitlab-ci.yml: has a top-level include that is not the one allowed; a job in another file would escape this check, so the only includes are a list of project: ai/agent-infra entries, each with a full 40-character lowercase hex commit as ref, for scripts/private-details/ci-template.yml and at most once each scripts/catchup-check/ci-template.yml, scripts/batch-intake/ci-template.yml and scripts/dev-landing/ci-template.yml");
}
// The snippets' job_rule takes a job off a catch-up or batch merge request (ai/agent-infra#114).
// Those merge onto a branch mirrored to GitHub, so the jobs that look for secrets and personal
// details must run on them too: none of the three takes a catch-up or batch-intake job_rule (lint may
// take the dev-landing one, the two scans may not), whether in its own rules, through extends or
// through a !reference in the file. Read from the file as
// written, since resolve() turns a snippet's rule into an empty list.
const SCANS = ["lint", "scan:gitleaks", "private-details"];
// the rules a key runs: its own, else those of its last parent in extends that has some
const rulesOf = (k, seen = new Set()) => {
  if (seen.has(k) || !isObj(doc[k])) return undefined;
  seen.add(k);
  if (Object.hasOwn(doc[k], "rules")) return doc[k].rules;
  const ext = doc[k].extends;
  const parents = (typeof ext === "string" ? [ext] : Array.isArray(ext) ? ext.flat(Infinity) : []).filter((p) => typeof p === "string");
  for (const p of parents.reverse()) { const r = rulesOf(p, seen); if (r !== undefined) return r; }
  return undefined;
};
// the snippets whose job_rule v takes, following each !reference to a key of the file (the
// value it names where that can be read here, else the whole key, failing closed)
const snippetRules = (v, out = new Set(), seen = new Set(), depth = 0) => {
  if (Array.isArray(v)) { for (const x of v) snippetRules(x, out, seen, depth); return out; }
  if (!isObj(v)) return out;
  if (Object.hasOwn(v, "!reference")) {
    const path = v["!reference"];
    if (!Array.isArray(path) || !path.every((p) => typeof p === "string") || depth >= 10) return out;
    if (Object.hasOwn(SNIPPETS, path[0]) && !Object.hasOwn(doc, path[0])) { if (path[1] === "job_rule") out.add(path[0]); return out; }
    const key = path.join("\n");
    if (!Object.hasOwn(doc, path[0]) || seen.has(key)) return out;
    seen.add(key);
    let at = path[1] === "rules" ? rulesOf(path[0]) : doc[path[0]];
    for (const p of path.slice(path[1] === "rules" ? 2 : 1)) at = isObj(at) && Object.hasOwn(at, p) ? at[p] : (Array.isArray(at) && /^\d+$/.test(p) ? at[Number(p)] : undefined);
    return snippetRules(at === undefined ? doc[path[0]] : at, out, seen, depth + 1);
  }
  for (const x of Object.values(v)) snippetRules(x, out, seen, depth);
  return out;
};
// The dev-landing job_rule takes a job off the push that lands a merge on dev (ai/agent-infra#113): that
// push runs scan:gitleaks and private-details only, the one look at the merge commit GitLab writes, so
// neither takes it; lint (tests, minutes long) does.
for (const j of ["scan:gitleaks", "private-details"]) {
  if (snippetRules(rulesOf(j)).has(".dev-landing")) bad(`.gitlab-ci.yml: ${j} takes !reference [.dev-landing, job_rule] in its rules, which would skip it on the push that lands a merge on dev; that push is the only pipeline to see the merge commit GitLab writes (ai/agent-infra#113). Take the line off scan:gitleaks and private-details`);
}
for (const j of SCANS) {
  for (const s of [...snippetRules(rulesOf(j))].filter((s) => s !== ".dev-landing")) bad(`.gitlab-ci.yml: ${j} takes !reference [${s}, job_rule] in its rules, which would skip the secret scan on a catch-up or batch merge request; that merge lands on a branch mirrored to GitHub, so a secret or personal detail it carried would be published unchecked. Take the line off ${SCANS.join(", ")}`);
}

// The push that lands a merge on dev runs scan:gitleaks and private-details only, "Five minutes. Max."
// (ai/agent-infra#113): each carries a job timeout of 300 seconds or less, set on the job or taken
// through extends as GitLab merges it (expand(): later parents win, the job's own key wins over all).
// Anything not read as number+unit parts (h, m, s, or the words) totalling 300 seconds or less is refused.
const timeoutSeconds = (t) => {
  if (typeof t !== "string") return undefined;
  const str = t.trim(), re = /(\d+)\s*(hours?|minutes?|seconds?|h|m|s)(?![a-z])\s*/gy;
  let total = 0, n = 0, end = 0, m;
  while ((m = re.exec(str)) !== null) { total += Number(m[1]) * { h: 3600, m: 60, s: 1 }[m[2][0]]; n++; end = re.lastIndex; }
  return n > 0 && end === str.length ? total : undefined;
};
for (const j of ["scan:gitleaks", "private-details"]) {
  const t = isObj(doc[j]) ? expand(j).timeout : undefined;
  const sec = timeoutSeconds(t);
  if (sec === undefined || sec > 300) bad(`.gitlab-ci.yml: ${j} has ${t === undefined ? "no timeout" : `timeout ${JSON.stringify(t)}`}, but it runs on the push that lands a merge on dev, which runs fast checks only: set a timeout of 5 minutes or less on it, or on a parent it extends (ai/agent-infra#113)`);
}

// the secret scan: gitleaks git reads every ref's history by default (its log options are --all), and GitLab's fetch
// brings other branches, fresh clone or not, so a pipeline failed on another branch's commit (#143). It scans the
// whole history (GIT_DEPTH 0) of the commit its pipeline is for, and nothing else; each branch's own pipelines scan it.
{
  const gl = isObj(doc["scan:gitleaks"]) ? doc["scan:gitleaks"] : {};
  const v = isObj(gl.variables) ? gl.variables : {};
  // the script is exactly these two lines: a text check of one option let an echo, `|| true`, --exit-code 0 or a
  // later --log-opts through (#146), as translate_docs's and the publish jobs' exact lines do not
  const want = ['git config --global --add safe.directory "$CI_PROJECT_DIR"', 'gitleaks git --no-banner --redact --verbose --log-opts="$CI_COMMIT_SHA" "$CI_PROJECT_DIR"'];
  const have = lines(gl.script);
  if (have.length !== want.length || have.some((l, i) => l !== want[i])) bad(`.gitlab-ci.yml: the job scan:gitleaks script must be exactly ${JSON.stringify(want)}, the whole history of the commit under test and nothing else (#143, #146), found: ${JSON.stringify(gl.script ?? null).slice(0, 300)}`);
  if (String(v.GIT_DEPTH) !== "0") bad(".gitlab-ci.yml: the job scan:gitleaks must set GIT_DEPTH: 0, or it scans only part of the history (#143)");
}

// the owner's hand-started translation (#141) leaves the test jobs unrun, never a secret scan: the entry is
// .not_translation (by alias or written out), before any entry that would run the job. It is a blocking manual
// entry (when: manual, allow_failure: false), never when: never: a pipeline whose test jobs were skipped is green
// and can stand as a merge request's passing pipeline; one with a blocking manual job shows blocked
const TRANSLATION_SKIP = '$CI_PIPELINE_SOURCE == "web" && $TRANSLATE == "true"';
const SKIPS_ON_TRANSLATION = ["live:firefox", "live:chromium", "coverage", "lint:test", "lint:import"];
// a rules list as GitLab runs it: each !reference to a key of the file replaced by the entries it names ([key, rules],
// or [key], what it holds or a job's rules through extends), so no route around the checks below (#142). A reference to a
// shared snippet's rule stays out (it only takes a job off a catch-up or batch merge request: judged above); one that
// cannot be followed here counts as an entry that runs the job, failing closed.
const UNFOLLOWED = Object.freeze({ "!unfollowed": true });
const ruleEntries = (v, seen = new Set(), depth = 0) => {
  if (Array.isArray(v)) return v.flatMap((x) => ruleEntries(x, seen, depth));
  if (!isObj(v) || !Object.hasOwn(v, "!reference")) return [v];
  const path = v["!reference"];
  if (!Array.isArray(path) || !path.length || !path.every((p) => typeof p === "string") || depth >= 10) return [UNFOLLOWED];
  if (Object.hasOwn(SNIPPETS, path[0]) && !Object.hasOwn(doc, path[0])) return [];
  const key = path.join("\n");
  if (!Object.hasOwn(doc, path[0]) || seen.has(key)) return [UNFOLLOWED];
  // [key] alone is what the key holds: a rule entry or a list as written, a job's rules (its own or by extends)
  const job = path.length === 1 && isObj(doc[path[0]]) && (Object.hasOwn(doc[path[0]], "rules") || Object.hasOwn(doc[path[0]], "extends"));
  let at = job || path[1] === "rules" ? rulesOf(path[0]) : doc[path[0]];
  for (const p of path.slice(path[1] === "rules" ? 2 : 1)) at = isObj(at) && Object.hasOwn(at, p) ? at[p] : (Array.isArray(at) && /^\d+$/.test(p) ? at[Number(p)] : undefined);
  return at === undefined ? [UNFOLLOWED] : ruleEntries(at, new Set([...seen, key]), depth + 1);
};
const isTranslationSkip = (e) => isObj(e) && typeof e.if === "string" && e.if.replace(/\s+/g, " ").trim() === TRANSLATION_SKIP
  && e.when === "manual" && e.allow_failure === false && Object.keys(e).length === 3;
const mentionsTranslate = (e) => isObj(e) && typeof e.if === "string" && /\$TRANSLATE\b/.test(e.if);
for (const j of SKIPS_ON_TRANSLATION) {
  const list = ruleEntries(rulesOf(j) ?? []);
  if (list.some((e) => mentionsTranslate(e) && e.when === "never")) bad(`.gitlab-ci.yml: the job ${j} skips the translation pipeline with when: never, which leaves that pipeline green with no test run, so it could stand as a merge request's passing pipeline; its entry is - *not_translation (when: manual, allow_failure: false)`);
  const at = list.findIndex(isTranslationSkip);
  const runs = list.findIndex((e) => !(isObj(e) && (e.when === "never" || isTranslationSkip(e))));
  if (at < 0 || (runs >= 0 && runs < at)) bad(`.gitlab-ci.yml: the job ${j} must not run in the owner's translation pipeline (#141) and must leave it blocked, not passed: put - *not_translation (if: ${TRANSLATION_SKIP}, when: manual, allow_failure: false, nothing else) in its rules, before any entry that runs it`);
}
// the workflow admits the hand-started translation on dev and the batches only, the two translation jobs' own
// rule: on any other branch it has nothing to run, and that branch is tested by its merge request
{
  const admits = ruleEntries(isObj(doc.workflow) ? doc.workflow.rules ?? [] : []).filter(mentionsTranslate);
  if (!(admits.length === 1 && admits[0].if === TRANSLATE_RULES[1])) bad(`.gitlab-ci.yml: the workflow must admit the hand-started translation pipeline ($TRANSLATE) by exactly one rule, if: ${TRANSLATE_RULES[1]}, found: ${admits.map((r) => JSON.stringify(r)).join(" | ") || "none"}`);
}
for (const j of SCANS) {
  if (ruleEntries(rulesOf(j) ?? []).some(mentionsTranslate)) bad(`.gitlab-ci.yml: the job ${j} has a rule entry on the translation pipeline ($TRANSLATE), manual or never; the secret scans and the lint run on every pipeline (#141)`);
}

// so could a child pipeline (trigger: include, a file, a list or an artifact),
// whether the job writes it, extends it or takes it by !reference
for (const k of Object.keys(doc)) {
  const own = isObj(doc[k]) ? doc[k].trigger : undefined, x = expand(k);
  if ([own, isObj(x) ? x.trigger : undefined].some((t) => isObj(t) && Object.hasOwn(t, "include"))) bad(`.gitlab-ci.yml: ${k} starts a child pipeline (trigger: include); a job in that pipeline would escape this check`);
}

const ren = job("renovate");
if (ren !== null && envName(ren.environment) !== "renovate") bad(".gitlab-ci.yml: renovate has no environment named renovate, where the Renovate tokens are scoped");
// the job holding the publish token (docs-import), judged as written and as GitLab
// runs it: publish_docs takes the import, publish_translations the translation (#125)
const publishJob = (name, pub, need, PUBLISH_LINE) => {
  if (envName(pub.environment) !== "docs-import") bad(`.gitlab-ci.yml: ${name} has no environment named docs-import, where the token is scoped`);
  if (!(isObj(pub.variables) && pub.variables.GIT_STRATEGY === "clone")) bad(`.gitlab-ci.yml: ${name} needs GIT_STRATEGY: clone, a fresh checkout and not a reused build folder`);
  if (!lines(pub.script).some((l) => /nightly-publish\.sh/.test(l))) bad(`.gitlab-ci.yml: ${name} does not run tools/ci/nightly-publish.sh`);
  // what runs beside the token is judged on the job as GitLab runs it: extends
  // and !reference resolved, and default:'s hooks where the job sets none
  const ex = isObj(expand(name)) ? expand(name) : {};
  const def = isObj(doc.default) && isObj(expand("default")) ? expand("default") : {};
  // needs is one entry, import_docs without its artifacts: another entry would
  // bring that job's artifacts (artifacts defaults to true), dotenv reports included
  const needs = ex.needs;
  const one = Array.isArray(needs) && needs.length === 1 && isObj(needs[0]) && Object.keys(needs[0]).length === 2 && needs[0].job === need && needs[0].artifacts === false;
  if (!one) bad(`.gitlab-ci.yml: ${name} needs must take ${need} without its artifacts (artifacts: false) and nothing else, exactly one entry { job: ${need}, artifacts: false }, found: ${JSON.stringify(needs ?? null)}; artifacts from any job could carry a dotenv report that sets this job's variables`);
  // hooks run shell commands, and a cache is files other jobs (which run npm)
  // can write, both beside the token: neither on publish_docs, on anything it
  // extends (at any depth), nor under default:, which every job takes
  const ancestors = (k, out = []) => { for (const p of parentsOf.get(k) || []) if (!out.includes(p)) { out.push(p); ancestors(p, out); } return out; };
  const has = (key, ...vs) => vs.some((v) => isObj(v) && Object.hasOwn(v, key));
  for (const [key, what, why] of [["hooks", "hooks", "a hook runs shell commands beside the token"], ["cache", "a cache", "a cache holds files other jobs, which run npm, can write"]]) {
    const from = ancestors(name).filter((p) => has(key, doc[p], expand(p)));
    // its own, or by !reference, where no parent gives it
    if (has(key, pub) || (has(key, ex) && from.length === 0)) bad(`.gitlab-ci.yml: ${name} has ${what}; ${why}`);
    for (const p of from) bad(`.gitlab-ci.yml: ${name} extends ${p}, which has ${what}; ${why}`);
    if (has(key, doc.default, expand("default"))) bad(`.gitlab-ci.yml: default has ${what}, which ${name} takes; ${why}`);
  }
  // dependencies, whatever its value, would be a second say in which artifacts
  // publish_docs takes beside needs: none, its own or through extends (#60)
  const depWhy = "whatever its value, it is a second say in which jobs' artifacts (dotenv reports included) reach the job holding the token; needs alone decides that";
  const depFrom = ancestors(name).filter((p) => has("dependencies", doc[p], expand(p)));
  if (has("dependencies", pub) || (has("dependencies", ex) && depFrom.length === 0)) bad(`.gitlab-ci.yml: ${name} has dependencies; ${depWhy}`);
  for (const p of depFrom) bad(`.gitlab-ci.yml: ${name} extends ${p}, which has dependencies; ${depWhy}`);
  const pm = (l) => /\b(npm|npx|yarn|pnpm)\b/.test(l);
  for (const h of ["script", "before_script", "after_script"]) {
    const from = Object.hasOwn(ex, h) ? "" : Object.hasOwn(def, h) ? " from default" : null;
    if (from === null || !lines(from ? def[h] : ex[h]).some(pm)) continue;
    if (h === "script" && !from) bad(`.gitlab-ci.yml: ${name} runs npm or another package manager; it holds the token and runs no third-party code`);
    else bad(`.gitlab-ci.yml: ${name} runs npm or another package manager ${from ? `in the ${h} it takes from default` : `in its ${h}`}; it holds the token and runs no third-party code`);
  }
  // the image runs beside the token, so the job names its own (secretImage)
  secretImage(name, pub, ex, "token");
  if (isObj(ex.variables) && Object.hasOwn(ex.variables, "NODE_IMAGE")) bad(`.gitlab-ci.yml: ${name} sets NODE_IMAGE in its variables, which would change its image; the image runs beside the token`);
  if (Object.hasOwn(ex, "services")) bad(`.gitlab-ci.yml: ${name} has services; a service container runs beside the token`);
  // What runs beside the token is exactly what is written (#60 round 4): the
  // job's shape is allowlisted, judged as GitLab runs it (extends and
  // !reference resolved, default:'s hooks where the job sets none), rather than
  // the commands in it denylisted.
  // No parallel, in any form: a matrix can override the job's variables, GIT_STRATEGY included.
  if (Object.hasOwn(ex, "parallel")) bad(`.gitlab-ci.yml: ${name} has parallel (${JSON.stringify(ex.parallel)}); a parallel matrix can override the job's variables, GIT_STRATEGY included, so the job holding the token runs once, as written`);
  // No rule sets variables: a rule's variables override the job's own.
  const rulesOf = Array.isArray(ex.rules) ? ex.rules.flat(Infinity) : ex.rules === undefined ? [] : [ex.rules];
  if (rulesOf.some((r) => isObj(r) && Object.hasOwn(r, "variables"))) bad(`.gitlab-ci.yml: ${name} has rules that set variables; a rule's variables override the job's own, GIT_STRATEGY included, so no rule of the job holding the token sets any`);
  // The script is the one line that runs the publish script, nothing beside it.
  const script = lines(ex.script);
  if (!(script.length === 1 && script[0] === PUBLISH_LINE)) bad(`.gitlab-ci.yml: ${name} script must be exactly one line, ${PUBLISH_LINE}, found: ${JSON.stringify(ex.script ?? null)}; nothing else runs beside the token`);
  // No before_script or after_script: the job's own (extends and !reference
  // included), or default:'s where the job sets none. An empty list is none.
  const empty = (v) => v === undefined || v === null || (Array.isArray(v) && v.flat(Infinity).length === 0);
  for (const h of ["before_script", "after_script"]) {
    const own = Object.hasOwn(ex, h) && ex[h] !== null;
    const v = own ? ex[h] : def[h];
    if (!empty(v)) bad(`.gitlab-ci.yml: ${name} ${own ? "has" : "takes"} ${h === "after_script" ? "an" : "a"} ${h}${own ? "" : " from default"} (${JSON.stringify(v)}); nothing runs beside the token but ${PUBLISH_LINE}`);
  }
  // Its own variables are exactly GIT_DEPTH: 1 and GIT_STRATEGY: clone, as
  // written (GIT_DEPTH a number, not "1"), and so are they with what it extends.
  const VARS = { GIT_DEPTH: 1, GIT_STRATEGY: "clone" };
  const exact = (v) => isObj(v) && Object.keys(v).length === Object.keys(VARS).length && Object.entries(VARS).every(([k, x]) => Object.hasOwn(v, k) && v[k] === x);
  const varsWhy = "a variable on the job holding the token can change what the runner or its programs do";
  if (!exact(pub.variables)) bad(`.gitlab-ci.yml: ${name} variables must be exactly GIT_DEPTH: 1 and GIT_STRATEGY: clone, found: ${JSON.stringify(pub.variables ?? null)}; ${varsWhy}`);
  else if (!exact(ex.variables)) bad(`.gitlab-ci.yml: ${name} variables, with what it extends, must be exactly GIT_DEPTH: 1 and GIT_STRATEGY: clone, found: ${JSON.stringify(ex.variables ?? null)}; ${varsWhy}`);
  // ...and as written (#60 round 5): GIT_DEPTH the plain scalar 1 (not 1.0, 1e0,
  // 0o1, 0x1 or +1, which GitLab's reader can take as a float or a string), and
  // GIT_STRATEGY the plain or quoted text clone. Each is written out under
  // publish_docs's own variables, not brought in by an alias or a merge key, and
  // every time it is written (a repeated key included) it is written that way.
  const RAW = {
    GIT_DEPTH: ["the plain number 1", (e) => e.type === E.SCALAR && e.style === STYLE.PLAIN && yaml.getScalarValue(src, e) === "1"],
    GIT_STRATEGY: ["the plain or quoted text clone", (e) => e.type === E.SCALAR && [STYLE.PLAIN, STYLE.SINGLE_QUOTED, STYLE.DOUBLE_QUOTED].includes(e.style) && yaml.getScalarValue(src, e) === "clone"],
  };
  for (const [v, [want, ok]] of Object.entries(RAW)) {
    if (gitRaw[name][v].length === 0) bad(`.gitlab-ci.yml: ${name} ${v} is not written out as ${want} in the job itself; GitLab's reader can read a value brought in another way differently from this check's`);
    for (const e of gitRaw[name][v].filter((x) => !ok(x))) {
      const quoted = e.style === STYLE.SINGLE_QUOTED || e.style === STYLE.DOUBLE_QUOTED;
      const shown = e.type !== E.SCALAR ? "as an alias, a list or a mapping" : quoted ? src.slice(e.valueStart - 1, e.valueEnd + 1) : e.style === STYLE.PLAIN ? src.slice(e.valueStart, e.valueEnd) : "as a block scalar";
      bad(`.gitlab-ci.yml: line ${lineAt(startOf(e))}: ${name} ${v} is written ${shown}; write it as ${want}, since GitLab's reader can read another spelling as a float or a string where this check's reads ${v === "GIT_DEPTH" ? "1" : "clone"}`);
    }
  }
  // Its own keys are an allowlist (#60 round 5): anything else (tags, retry,
  // id_tokens, extends, a keyword GitLab adds later) is refused, naming only the
  // key found. extends is refused too: the job is written out in full.
  const OWN = new Set(["stage", "image", "interruptible", "needs", "environment", "rules", "variables", "script"]);
  for (const k of Object.keys(pub)) if (!OWN.has(k)) bad(`.gitlab-ci.yml: ${name} has ${k}, a key the job holding the token does not take; that job is written out in full and holds nothing else`);
  // stage exactly publish, interruptible exactly false (a boolean), its own: a
  // missing interruptible takes default:'s, which is true
  if (pub.stage !== "publish") bad(`.gitlab-ci.yml: ${name} stage must be publish, its own, found: ${Object.hasOwn(pub, "stage") ? JSON.stringify(pub.stage) : "none"}`);
  if (pub.interruptible !== false) bad(`.gitlab-ci.yml: ${name} interruptible must be false (a boolean), its own, found: ${Object.hasOwn(pub, "interruptible") ? JSON.stringify(pub.interruptible) : "none"}; a newer pipeline must not cancel the job holding the token midway`);
};
if (pub !== null) publishJob("publish_docs", pub, "import_docs", "sh tools/ci/nightly-publish.sh");
if (ptr !== null) publishJob("publish_translations", ptr, "translate_docs", "sh tools/ci/nightly-publish.sh translations");

// translate_docs holds the Anthropic API key (scoped to the translate environment, which
// only it may name, above): it takes no other job's artifacts, runs no package
// manager and so no third-party code, and runs on the pinned image (#125 spec §4).
// It is judged as strictly as the jobs holding the publish token (review finding 3):
// its keys an allowlist, no before_script or after_script, no parallel, no rule
// setting variables, its variables exactly GIT_DEPTH: 1 and GIT_STRATEGY: clone.
if (trn !== null) {
  const ex = isObj(expand("translate_docs")) ? expand("translate_docs") : {};
  const def = isObj(doc.default) && isObj(expand("default")) ? expand("default") : {};
  if (envName(trn.environment) !== "translate") bad(".gitlab-ci.yml: translate_docs has no environment named translate, where the key is scoped");
  // a key written twice is judged by the last, which GitLab may not take: none on this job
  for (const [k] of trn[SHADOW] || []) bad(`.gitlab-ci.yml: translate_docs has ${k} written twice; the job holding the key is written once, as judged`);
  const needs = ex.needs === undefined ? [] : Array.isArray(ex.needs) ? ex.needs : [ex.needs];
  if (needs.some((n) => !(isObj(n) && n.artifacts === false))) bad(`.gitlab-ci.yml: translate_docs needs takes another job's artifacts (found: ${JSON.stringify(ex.needs)}); a dotenv report in them would set variables of the job holding the key, so each need says artifacts: false`);
  if (Object.hasOwn(ex, "dependencies")) bad(".gitlab-ci.yml: translate_docs has dependencies; another job's artifacts do not reach the job holding the key");
  // with no needs a job takes the artifacts of every earlier stage, dotenv reports included: it says needs: [] itself
  if (!(Array.isArray(trn.needs) && trn.needs.length === 0 && Array.isArray(ex.needs) && ex.needs.length === 0)) bad(`.gitlab-ci.yml: translate_docs must say needs: [] itself, found: ${JSON.stringify(ex.needs ?? null)}; without it the job holding the key takes every earlier stage's artifacts, and a dotenv report in them would set its variables`);
  const pm = (l) => /\b(npm|npx|yarn|pnpm)\b/.test(l);
  for (const h of ["script", "before_script", "after_script"]) {
    const from = Object.hasOwn(ex, h) ? "" : Object.hasOwn(def, h) ? " from default" : null;
    if (from !== null && lines(from ? def[h] : ex[h]).some(pm)) bad(`.gitlab-ci.yml: translate_docs runs npm or another package manager in ${from ? `the ${h} it takes from default` : `its ${h}`}; it holds the key and runs no third-party code`);
  }
  for (const [key, why] of [["hooks", "a hook runs shell commands beside the key"], ["cache", "a cache holds files other jobs, which run npm, can write"], ["services", "a service container runs beside the key"]]) {
    if (Object.hasOwn(ex, key) || Object.hasOwn(def, key)) bad(`.gitlab-ci.yml: translate_docs has ${key}${Object.hasOwn(ex, key) ? "" : " from default"}; ${why}`);
  }
  secretImage("translate_docs", trn, ex, "key");
  if (isObj(ex.variables) && Object.hasOwn(ex.variables, "NODE_IMAGE")) bad(".gitlab-ci.yml: translate_docs sets NODE_IMAGE in its variables, which would change its image; the image runs beside the key");
  const LINE = "sh tools/ci/nightly-translate.sh";
  const script = lines(ex.script);
  if (!(script.length === 1 && script[0] === LINE)) bad(`.gitlab-ci.yml: translate_docs script must be exactly one line, ${LINE}, found: ${JSON.stringify(ex.script ?? null)}`);
  const empty = (v) => v === undefined || v === null || (Array.isArray(v) && v.flat(Infinity).length === 0);
  for (const h of ["before_script", "after_script"]) {
    const own = Object.hasOwn(ex, h) && ex[h] !== null;
    const v = own ? ex[h] : def[h];
    if (!empty(v)) bad(`.gitlab-ci.yml: translate_docs ${own ? "has" : "takes"} ${h === "after_script" ? "an" : "a"} ${h}${own ? "" : " from default"} (${JSON.stringify(v)}); nothing runs beside the key but ${LINE}`);
  }
  if (Object.hasOwn(ex, "parallel")) bad(`.gitlab-ci.yml: translate_docs has parallel (${JSON.stringify(ex.parallel)}); a parallel matrix can override the job's variables, so the job holding the key runs once, as written`);
  const rulesOf = Array.isArray(ex.rules) ? ex.rules.flat(Infinity) : ex.rules === undefined ? [] : [ex.rules];
  if (rulesOf.some((r) => isObj(r) && Object.hasOwn(r, "variables"))) bad(".gitlab-ci.yml: translate_docs has rules that set variables; a rule's variables override the job's own, so no rule of the job holding the key sets any");
  const VARS = { GIT_DEPTH: 1, GIT_STRATEGY: "clone" };
  const exact = (v) => isObj(v) && !(v[SHADOW] || []).length && Object.keys(v).length === Object.keys(VARS).length && Object.entries(VARS).every(([k, x]) => Object.hasOwn(v, k) && v[k] === x);
  const varsWhy = "a variable on the job holding the key can change what the runner or the tool does (TRANSLATE_MAX_TOKENS, the cap, is read from the environment of a hand-started pipeline only)";
  if (!exact(trn.variables)) bad(`.gitlab-ci.yml: translate_docs variables must be exactly GIT_DEPTH: 1 and GIT_STRATEGY: clone, each written once, found: ${JSON.stringify(trn.variables ?? null)}; ${varsWhy}`);
  else if (!exact(ex.variables)) bad(`.gitlab-ci.yml: translate_docs variables, with what it extends, must be exactly GIT_DEPTH: 1 and GIT_STRATEGY: clone, found: ${JSON.stringify(ex.variables ?? null)}; ${varsWhy}`);
  const RAW = {
    GIT_DEPTH: ["the plain number 1", (e) => e.type === E.SCALAR && e.style === STYLE.PLAIN && yaml.getScalarValue(src, e) === "1"],
    GIT_STRATEGY: ["the plain or quoted text clone", (e) => e.type === E.SCALAR && [STYLE.PLAIN, STYLE.SINGLE_QUOTED, STYLE.DOUBLE_QUOTED].includes(e.style) && yaml.getScalarValue(src, e) === "clone"],
  };
  for (const [v, [want, ok]] of Object.entries(RAW)) {
    if (gitRaw.translate_docs[v].length === 0) bad(`.gitlab-ci.yml: translate_docs ${v} is not written out as ${want} in the job itself; GitLab's reader can read a value brought in another way differently from this check's`);
    if (gitRaw.translate_docs[v].some((x) => !ok(x))) bad(`.gitlab-ci.yml: translate_docs ${v} is written other than as ${want}; GitLab's reader can read another spelling differently from this check's`);
  }
  const OWN = new Set(["stage", "image", "interruptible", "timeout", "resource_group", "environment", "rules", "needs", "variables", "script", "artifacts"]);
  for (const k of Object.keys(trn)) if (!OWN.has(k)) bad(`.gitlab-ci.yml: translate_docs has ${k}, a key the job holding the key does not take; that job is written out in full and holds nothing else`);
  if (trn.interruptible !== false) bad(`.gitlab-ci.yml: translate_docs interruptible must be false (a boolean), its own, found: ${Object.hasOwn(trn, "interruptible") ? JSON.stringify(trn.interruptible) : "none"}; a newer pipeline must not cancel a paid batch midway`);
  if (trn.resource_group !== "translate") bad(`.gitlab-ci.yml: translate_docs resource_group must be translate, found: ${JSON.stringify(trn.resource_group ?? null)}; two runs at once would each submit a paid batch`);
}
// The cap is read from the environment (review finding 4): no line of the
// pipeline sets it, for translate_docs or for every job (global variables), in
// any key or value; it is raised only by hand, on a pipeline started from the web.
for (const t of strings(doc)) if (t.includes("TRANSLATE_MAX_TOKENS")) { bad(".gitlab-ci.yml: names TRANSLATE_MAX_TOKENS outside a comment; the translation's cap is never set by the pipeline file, only by hand on a pipeline started from the web"); break; }

// The key's name appears only in the job that holds it, the script it runs and
// the tool that reads it (#125 spec §4): any other file naming it may be reading it.
{
  const KEY = ["ANTHROPIC", "API", "KEY"].join("_");
  const ALLOWED = new Set(["tools/ci/translate.mjs", "tools/ci/nightly-translate.sh", ".gitlab-ci.yml"]);
  const MAX = 64; // directories deep, and 20 MB a file: past either, refused, not skipped
  const scan = (rel, depth) => {
    if (depth > MAX) { bad(`${rel}: nested more than ${MAX} folders deep; the ${KEY} scan cannot judge it`); return; }
    for (const d of fs.readdirSync(at(rel || "."), { withFileTypes: true })) {
      const f = rel ? `${rel}/${d.name}` : d.name;
      if (d.isDirectory()) { if (d.name !== ".git" && d.name !== "node_modules") scan(f, depth + 1); continue; }
      if (!d.isFile() || ALLOWED.has(f)) continue;
      const size = fs.statSync(at(f)).size;
      if (size > 20e6) { bad(`${f}: larger than 20 MB; the ${KEY} scan cannot judge it`); continue; }
      if (fs.readFileSync(at(f)).includes(KEY)) bad(`${f}: names ${KEY}; only ${[...ALLOWED].join(", ")} may, so no other file reads the key`);
    }
  };
  scan("", 0);
}
if (isObj(doc.default) && (Object.hasOwn(doc.default, "services") || (isObj(expand("default")) && Object.hasOwn(expand("default"), "services")))) bad(".gitlab-ci.yml: default has services; they would run beside the token in publish_docs");

const read = (p) => (fs.existsSync(at(p)) ? fs.readFileSync(at(p), "utf8") : null);
// Release readiness (#156): `release_readiness` runs only on a merge request from dev into main (that rule, then
// `when: never`, so no other pipeline gets it), and every other job waits for it, by stage or by an optional need.
// A job with an empty `needs` would start beside it, so none has one but `private-details` (cheap; judged by
// nothing the readiness depends on) and translate_docs. `scan:gitleaks` has no `needs` and waits by stage, as
// .gitlab-ci.yml says; it is only exempt from the empty-needs check below. translate_docs is one the check
// above holds to `needs: []` itself (a need on another job could bring a dotenv report into the job with the key;
// it never runs on a merge request).
const READY_RULES = [`$CI_PIPELINE_SOURCE == "merge_request_event" && $CI_MERGE_REQUEST_SOURCE_BRANCH_NAME == "dev" && $CI_MERGE_REQUEST_TARGET_BRANCH_NAME == "main"`];
const ready = job("release_readiness");
if (ready === null) bad(".gitlab-ci.yml: there is no release_readiness job");
else {
  const rules = Array.isArray(ready.rules) ? ready.rules : ready.rules === undefined ? [] : [ready.rules];
  const exact = rules.length === 2 && isObj(rules[0]) && Object.keys(rules[0]).length === 1 && rules[0].if === READY_RULES[0]
    && isObj(rules[1]) && Object.keys(rules[1]).length === 1 && rules[1].when === "never";
  if (!exact) bad(`.gitlab-ci.yml: release_readiness rules must be exactly the dev into main merge request rule (if: ${READY_RULES[0]}) followed by when: never, found: ${rules.map((r) => JSON.stringify(r)).join(" | ") || "none"}`);
}
const MAY_START_BESIDE = ["scan:gitleaks", "private-details", "release_readiness", "translate_docs"];
for (const [name, j] of Object.entries(doc)) {
  if (name.startsWith(".") || !isObj(j) || MAY_START_BESIDE.includes(name)) continue;
  if (Array.isArray(j.needs) && j.needs.length === 0) bad(`.gitlab-ci.yml: ${name} has needs: [], so it would start beside release_readiness; say needs: [{ job: release_readiness, optional: true }] (only the secret scans start beside it)`);
}

const imps = read("tools/ci/nightly-import.sh"), pubs = read("tools/ci/nightly-publish.sh");
if (imps === null) bad("tools/ci/nightly-import.sh: is missing");
else {
  const code = imps.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
  if (/ORBIT_SITE_IMPORT_TOKEN|PRIVATE-TOKEN/.test(imps)) bad("tools/ci/nightly-import.sh: names the token; it runs other people's code and must not");
  if (/\bcurl\b|\bgit\b[^\n]*\bpush\b/.test(code)) bad("tools/ci/nightly-import.sh: calls curl or git push; the import makes no API call and no push");
}
if (pubs === null) bad("tools/ci/nightly-publish.sh: is missing");
else {
  const code = pubs.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
  if (/\b(npm|npx|yarn|pnpm)\b/.test(code)) bad("tools/ci/nightly-publish.sh: runs npm or another package manager; it holds the token and runs no third-party code");
}
