#!/bin/sh
# The cheap checks: every module parses, every file the page and the
# service worker name exists, and nothing has been left in the tree that
# Pages would serve by accident. Runs in CI (lint stage) and by hand.
# shellcheck disable=SC2016 # the single quotes in this file hold JavaScript for node, where the $ is literal
set -eu
cd "$(dirname "$0")/../.."
fail=0

# Sections, in the order they run: `sh tools/ci/lint.sh` runs them all (CI does);
# `sh tools/ci/lint.sh ci-split names` runs only those, in this order, so a test
# that plants one fault pays for one section (#65); `--list` names them. An
# unknown name runs nothing and exits 2, so a typo cannot pass.
sections="parse refs door types docs-index docs-shape docs-markup milkyway proxy ci-split media csp loads names stray npm-pins test-map"
if [ "$#" = 1 ] && [ "$1" = --list ]; then printf '%s\n' "$sections" | tr ' ' '\n'; exit 0; fi
for s in "$@"; do
  case " $sections " in *" $s "*) ;; *) echo "lint.sh: no section named '$s' (sections: $sections)"; exit 2 ;; esac
done
chosen=" $* "
on() { [ "$chosen" = "  " ] || case "$chosen" in *" $1 "*) ;; *) false ;; esac; }

# every built language's page, one per line, the list read from tools/i18n/languages.json and never written here
# (#186, #199); a list that cannot be read fails the section that asked for it
lang_pages() {
  node -e 'const a = JSON.parse(require("fs").readFileSync("tools/i18n/languages.json", "utf8"));
    for (const k of Object.keys(a)) if (a[k] && a[k].built === true) console.log(k + "/index.html");'
}

if on parse; then
echo "== modules parse"
# one Node for every file, not one or two per file (#67): V8 parses each without
# running it, as a module (compiled, never linked or evaluated) and, for a .js
# that is not one, as a CommonJS script inside Node's own wrapper, as node --check does;
# a file that is neither is reported with the module parse error
node --experimental-vm-modules --no-warnings -e '
  const vm = require("vm"), fs = require("fs");
  for (const f of process.argv.slice(1)) {
    let src, why;
    try { src = fs.readFileSync(f, "utf8"); } catch (e) { console.log(`   ${f} does not parse: ${e.message}`); process.exitCode = 1; continue; }
    try { new vm.SourceTextModule(src, { identifier: f }); continue; } catch (e) { why = e; }
    if (!f.endsWith(".mjs")) {
      try { vm.compileFunction(src, ["exports", "require", "module", "__filename", "__dirname"], { filename: f }); continue; } catch {}
    }
    console.log(`   ${f} does not parse: ${why.name}: ${why.message}`);
    process.exitCode = 1;
  }
' sw.js assets/js/*.js assets/i18n/*.js assets/door/*.js assets/notfound/*.js tests/*.js tools/*.mjs tools/i18n/*.mjs tools/ci/*.mjs || fail=1
fi

if on refs; then
echo "== every local src/href in the pages exists"
pages=$(lang_pages) || { echo "   tools/i18n/languages.json could not be read"; fail=1; pages=; }
# shellcheck disable=SC2086 # one page per word: a language code holds no space
for page in index.html $pages install.html 404.html tests/index.html; do
  grep -o -E '(src|href)="[^"#?:]+"' "$page" | sed -E 's/^[a-z]+="//; s/"$//' | sort -u | while read -r ref; do
    case "$ref" in /*|data:*) continue ;; esac
    [ -e "$(dirname "$page")/$ref" ] || { echo "   $page -> $ref is missing"; exit 1; }
  done || fail=1
done
# 404.html is served by Pages at every missing address, at any depth, so what it loads is named from the root with the
# site's base (#192): a path under /orbit-site/ must exist in the repository with that base removed, and a loading
# src or href (script, stylesheet) that is relative, or root-anchored elsewhere, would break below the root
grep -o -E '<(script|link)\b[^>]*>' 404.html | grep -o -E '(src|href)="[^"]+"' | sed -E 's/^[a-z]+="//; s/"$//' | sort -u | while read -r ref; do
  case "$ref" in
    /orbit-site/*) [ -e "${ref#/orbit-site/}" ] || { echo "   404.html -> $ref is missing (as ${ref#/orbit-site/})"; exit 1; } ;;
    *) echo "   404.html loads $ref: a load in 404.html must be root-absolute under /orbit-site/ (Pages serves it at any depth)"; exit 1 ;;
  esac
done || fail=1
# and index.html's modulepreload list is the module graph of its entry (#162): every module main.js reaches by a static
# import or re-export, and no other. Left out on purpose, because they are not in that graph: dynamic import() (planets3d.js,
# loaded when wanted) and workers (new Worker: draw-worker.js, sun-worker.js, world-worker.js, loaded by their own thread)
node - <<'PRELOAD_EOF' || fail=1
const fs = require("fs"), path = require("path");
const graph = new Set(), todo = ["assets/js/main.js"];
while (todo.length) {
  const f = todo.pop();
  if (graph.has(f)) continue;
  graph.add(f);
  const src = fs.readFileSync(f, "utf8");
  for (const m of src.matchAll(/(?:^|\n)\s*(?:import|export)\s[^;"'()]*?from\s*["']([^"']+)["']|(?:^|\n)\s*import\s*["']([^"']+)["']/g)) {
    const spec = m[1] || m[2];
    if (spec.startsWith(".")) todo.push(path.normalize(path.join(path.dirname(f), spec)));
  }
}
const listed = [...fs.readFileSync("index.html", "utf8").matchAll(/<link rel="modulepreload" href="([^"]+)"/g)].map((m) => m[1]);
for (const f of [...graph].sort()) if (!listed.includes(f)) { console.log(`   index.html: ${f} is imported by the page's modules but not modulepreloaded`); process.exitCode = 1; }
for (const f of listed) if (!graph.has(f)) { console.log(`   index.html: ${f} is modulepreloaded but no module of the page imports it`); process.exitCode = 1; }
PRELOAD_EOF
fi

if on door; then
echo "== the shared door is self-contained (assets/door, ADR-0001)"
# the folder is copied into Orbit unchanged: nothing in it may reach outside it, read the address, or make a URL
# from import.meta.url (a bundler leaks that into server-rendered pages); the site's own modules use only its entry
# point, so the interface is one file. tests/ and tools/ may reach in: they are not the site
# every module specifier (import … from, export … from, a bare import, a dynamic import; either quote, over any
# number of lines, comments set aside) is read by node, so nothing slips past a line-by-line grep
node -e '
  const fs = require("fs");
  const bad = (m) => { console.log(`   ${m}`); process.exitCode = 1; };
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:\\])\/\/[^\n]*/g, "$1");
  const specifiers = (s) => {
    const out = [], q = "[\"\x27]";
    const re = new RegExp(`\\b(?:import|export)\\b[^;\"\x27\`]*?\\bfrom\\s*(${q})([^\"\x27]+)\\1|\\bimport\\s*(${q})([^\"\x27]+)\\3|\\bimport\\s*\\(\\s*(${q})([^\"\x27]+)\\5`, "g");
    let m; while ((m = re.exec(s))) out.push(m[2] ?? m[4] ?? m[6]);
    return out;
  };
  const js = (dir) => fs.readdirSync(dir).filter((n) => n.endsWith(".js")).map((n) => `${dir}/${n}`);
  for (const f of js("assets/door")) {
    const src = strip(fs.readFileSync(f, "utf8"));
    for (const sp of specifiers(src)) if (!/^\.\/[^/]+$/.test(sp)) bad(`${f}: imports ${sp} from outside the folder (a door module imports only ./name.js)`);
    if (/\blocation\s*(\.\s*search\b|\[\s*[\"\x27]search[\"\x27]\s*\])/.test(src)) bad(`${f}: reads the address (a flag is a setting: settings.js)`);
    if (/\bimport\s*\.\s*meta\s*\.\s*url\b/.test(src)) bad(`${f}: uses import.meta.url (a picture\x27s place is a setting: settings.js)`);
  }
  // nothing the Orbit app uses may load from an outside source (owner, 2026-10-20): no http, https or
  // protocol-relative address anywhere in the folder, comments too, but the SVG namespace, which loads nothing
  for (const f of [...js("assets/door"), "assets/door/door.css"]) {
    const src = fs.readFileSync(f, "utf8");
    const out = [...src.matchAll(/https?:\\?\/\\?\/[^\s"\x27`)]*|["\x27`]\/\/[^\s\/"\x27`]+|url\(\s*["\x27]?\/\/[^\s\/"\x27)]+/gi)]
      .map((m) => m[0].replace(/^(["\x27`]|url\(\s*["\x27]?)/i, "")).filter((a) => a !== "http://www.w3.org/2000/svg");
    if (out.length) bad(`${f}: names an outside address, ${out[0].slice(0, 80)} (the folder loads only from the site)`);
  }
  for (const f of ["sw.js", ...js("assets/js")]) {
    const src = strip(fs.readFileSync(f, "utf8"));
    for (const sp of specifiers(src)) if (/(^|\/)door\//.test(sp) && sp !== "../door/index.js") bad(`${f}: imports ${sp}; a site module imports assets/door/index.js alone`);
  }
  // picture bytes are decoded in one place (#113, ADR-0004 6e.2): createImageBitmap( of a blob is written in page.js
  // alone, so the route (the image loader on Firefox) is chosen there; the rest asks fetchBitmap (chores.js).
  // A crop from a bitmap (its first argument a bitmap) is not a decode and is free anywhere
  for (const f of [...js("assets/door"), ...js("assets/js")]) {
    if (f === "assets/door/page.js") continue;
    if (/\bcreateImageBitmap\s*\(\s*(?:b\b|blob\w*)|\.then\(\s*createImageBitmap\s*\)/.test(strip(fs.readFileSync(f, "utf8")))) bad(`${f}: decodes a blob with createImageBitmap (a picture is decoded by fetchBitmap, chores.js; only page.js calls createImageBitmap on a blob)`);
  }
' || fail=1
# its stylesheet reaches nothing outside the folder either: every url() in it is a fragment, data, or a file in it
# shellcheck disable=SC2013 # one word per url: the pattern excludes quotes, and the case below judges each
for ref in $(grep -o -E 'url\("?[^")]+"?\)' assets/door/door.css | sed -E 's/^url\("?//; s/"?\)$//' | sort -u); do
  case "$ref" in \#*|data:*) continue ;; /*|../*|*://*) echo "   assets/door/door.css -> $ref reaches outside the folder"; fail=1; continue ;; esac
  [ -e "assets/door/$ref" ] || { echo "   assets/door/door.css -> $ref is missing"; fail=1; }
done
# and the page carries the door's markup as the folder writes it (tools/door-markup.mjs)
node tools/door-markup.mjs --check || fail=1
# and so does each language's page (#125): tools/pages.mjs writes de/index.html from index.html and the catalogues,
# with the door's markup in that language; the catalogues, the page, the scripts and the auto-lang script agree
node tools/pages.mjs --check || fail=1
# and what it writes is marked generated, the root page is not (#184)
node tools/ci/generated-marks.mjs || fail=1
node tools/ci/i18n-check.mjs || fail=1
fi

if on types; then
echo "== the shared door type-checks strictly (assets/door, #30)"
# TypeScript's checkJs in strict mode over every module in the folder, settings in
# tools/ci/tsconfig.door.json; TypeScript is pinned in tools/package.json, so the lint
# job runs npm ci --prefix tools first. tools/ci/door-types.mjs says more.
node tools/ci/door-types.mjs || fail=1
fi

if on docs-index; then
echo "== the docs index names pages that exist"
if [ -f assets/docs/index.json ]; then
  node -e '
    const idx = require("./assets/docs/index.json"); const fs = require("fs");
    const slugs = new Set((idx.sources || idx).map((s) => s.slug).filter(Boolean));
    for (const s of slugs) if (!fs.existsSync(`assets/docs/${s}.json`)) { console.log(`   assets/docs/${s}.json is missing`); process.exitCode = 1; }
  ' || fail=1
fi
fi

if on docs-shape; then
echo "== the imported docs have the shape the import writes"
# the pad draws the index's colour, slugs and ids into innerHTML: they must be
# what tools/import-docs.mjs writes for the sources in tools/docs-sources.json
# (the publish job holds the artifact to the same check, #18)
node tools/ci/docs-shape.mjs assets/docs tools/docs-sources.json || fail=1
# each translated folder (#125 stage 2): the same shape, its source record
# (never stamped later than the committed English), the English pictures. How
# far it lags the English is printed, never failed (#125 amendments 5 and 6):
# the lag is the nightly schedule's state, which no merge request can break or
# mend; publish_docs reports a page stalled 36 hours in the warnings issue.
# --lag fails only on a page stamped later than the English, as the shape does.
# A page behind may still name a picture the English has dropped: that is
# reported with the lag, not failed; a page stamped at the English must name
# only its pictures.
for d in assets/docs-i18n/*/; do
  [ -d "$d" ] || continue
  node tools/ci/docs-i18n-shape.mjs "${d%/}" tools/docs-sources.json assets/docs || fail=1
done
node tools/ci/docs-i18n-shape.mjs --lag || fail=1
fi

if on docs-markup; then
echo "== the imported docs carry no script: only the markup the import writes"
# the stored pages are what Pages serves, set with innerHTML; a handler, a
# script or an invisible full-page link here would reach every visitor,
# whatever the importer let through. A stored section may hold only tags
# written the one way a browser and this check read alike (an ascii name, html
# whitespace, name="value" with no quote or angle bracket inside, no attributes
# on an end tag), and only the tags, attributes and values on the check's
# allow-list, which is what the import writes (audit 5, S1). Anything else is
# refused outright, however harmless it looks: the import never writes it.
node tools/ci/docs-markup.mjs assets/docs || fail=1
# the translated docs (#125 stage 2) are held to the same allow-list
for d in assets/docs-i18n/*/; do
  [ -d "$d" ] || continue
  node tools/ci/docs-markup.mjs "${d%/}" || fail=1
done
fi

if on milkyway; then
echo "== the Milky Way is drawn: no Gaia picture, credit or licence shipped"
# The install world's galaxy pictures (#119) are the site's own drawing, painted
# from world.js's SKY by tools/galaxy-bake.cjs. The rule is an allow-list: every
# galaxy*.webp the tree tracks, under any directory, must be one of the two
# shipped pictures, by git blob hash (galaxy.webp, then galaxy-2k.webp). So a
# re-encoded, cropped or renamed Gaia file, or any other third-party galaxy
# picture, is refused. Re-baking the pictures with tools/galaxy-bake.cjs means
# updating these two hashes together with sw.js MEDIA (the media section prints
# the new MEDIA). Gaia's own two blobs (CC BY-NC; as 98e1e897d deleted them) are
# named in the refusal, though the allow-list already keeps them out.
shipped_galaxy="78218df0d7cc5c4b21f650746aeea82ef9de7f87 d639bed40c9f9de01abcd4373a801b9360402521"
# Every tracked file, read NUL-separated from the index (mode, blob, stage, TAB,
# raw name), so a name with a space or a character git would quote is judged
# like any other. Gaia's blobs are refused under any name; a name with
# "galaxy" and ".webp" in any letter case must be a shipped blob.
gal_list=$(mktemp)
git ls-files -s -z | tr '\0' '\n' > "$gal_list"
# a name with a newline would arrive split over two lines and could slip past the reads below: any such name, refused
if [ "$(git ls-files -z | tr -cd '\n' | wc -c)" -gt 0 ]; then
  echo "   a tracked name holds a newline: rename it (git ls-files shows it quoted)"; fail=1
fi
while IFS= read -r line; do
  h=${line#* }; h=${h%% *}; f=${line#*	}
  case "$h" in
    e283e71534d7ec5bbc8fcad8ad44317321d89c47|5a10103ca37f94141a4b02e9e11bd2c5645097f1)
      echo "   $f is Gaia's picture (CC BY-NC): delete it, or paint it with tools/galaxy-bake.cjs"; fail=1; continue ;;
  esac
  # any letter case, matched in the shell: a tr per tracked file was most of this section's time (#197)
  case "$f" in *[Gg][Aa][Ll][Aa][Xx][Yy]*.[Ww][Ee][Bb][Pp]) ;; *) continue ;; esac
  case " $shipped_galaxy " in
    *" $h "*) ;;
    *) echo "   $f is not one of the two shipped galaxy pictures (blob $h): paint it with tools/galaxy-bake.cjs and update shipped_galaxy and sw.js MEDIA, or delete it"; fail=1 ;;
  esac
done < "$gal_list"
rm -f "$gal_list"
[ ! -e tools/galaxy.py ] || { echo "   tools/galaxy.py must be deleted"; fail=1; }
pages=$(lang_pages) || { echo "   tools/i18n/languages.json could not be read"; fail=1; pages=; }
# shellcheck disable=SC2086 # one page per word: a language code holds no space
for f in index.html $pages 404.html install.html README.md LICENSE; do
  if grep -q -i -E 'gaia|CC BY-NC 3\.0 IGO|by-nc/3\.0/igo' "$f"; then
    echo "   $f still mentions Gaia or its CC BY-NC 3.0 IGO licence"; fail=1
  fi
done
if grep -q 'svs\.gsfc\.nasa\.gov/4851' index.html; then
  echo "   index.html still links svs.gsfc.nasa.gov/4851"; fail=1
fi
grep -q 'svs\.gsfc\.nasa\.gov/4720' index.html \
  || { echo "   index.html has no link to svs.gsfc.nasa.gov/4720"; fail=1; }
fi

if on proxy; then
echo "== job images are plain Docker Hub names pinned by digest, not pulled through the Dependency Proxy"
# Registry pulls go through the runner image cache (ai/agent-infra#14, #65): the
# runner hosts' Docker daemons mirror Docker Hub, so a Docker Hub image is its
# plain name and needs no login, for bot-started pipelines too. The group
# Dependency Proxy is being retired: nothing in the pipeline may name it, and
# every *_IMAGE variable keeps its digest. NODE_IMAGE (and publish_docs' image
# that reads it) must also be a plain Docker Hub name: no registry host, no
# variable in front. PLAYWRIGHT_IMAGE is an MCR image, named through the
# runner-config variable $CI_IMAGE_CACHE_MCR (never a direct mcr.microsoft.com
# name, never an address).
if grep -n 'CI_DEPENDENCY_PROXY' .gitlab-ci.yml | sed 's/^/   .gitlab-ci.yml:/' | grep .; then
  echo "   .gitlab-ci.yml: refers to CI_DEPENDENCY_PROXY_*: pull Docker Hub images by plain name through the runner image cache"; fail=1
fi
grep -q '^  NODE_IMAGE: [a-z0-9_-][a-z0-9_-]*\(/[a-z0-9._-][a-z0-9._-]*\)*:[A-Za-z0-9._-][A-Za-z0-9._-]*@sha256:[a-f0-9]\{64\}$' .gitlab-ci.yml \
  || { echo "   .gitlab-ci.yml: NODE_IMAGE must be a plain Docker Hub name (no registry host, no variable) and pin a digest"; fail=1; }
grep -q '^  PLAYWRIGHT_IMAGE: \$CI_IMAGE_CACHE_MCR/playwright:[A-Za-z0-9._-][A-Za-z0-9._-]*@sha256:[a-f0-9]\{64\}$' .gitlab-ci.yml \
  || { echo "   .gitlab-ci.yml: PLAYWRIGHT_IMAGE must be \$CI_IMAGE_CACHE_MCR/playwright:<tag> and pin a digest"; fail=1; }
grep -E '^  [A-Z_]+_IMAGE:' .gitlab-ci.yml | grep -v -E '@sha256:[a-f0-9]{64}$' | sed 's/^  \([A-Z_]*\):.*/   .gitlab-ci.yml: \1 must pin a digest/' | grep . && fail=1
# private-details runs the gitleaks release scan:gitleaks runs, but names it after $CI_IMAGE_CACHE_GHCR, which
# Renovate cannot read: a bump moves scan:gitleaks' pin alone, so every gitleaks pin must be the same tag and
# digest (ALL-F2, #138). Only a pin is counted: the value of an `image:` or `name:` key, never a comment
gl_lines=$(grep -E '^[[:space:]]*(image|name):[[:space:]]*"?[^#[:space:]"]*gitleaks/gitleaks:' .gitlab-ci.yml || true)
gl_pins=$(printf '%s\n' "$gl_lines" | grep -oE 'gitleaks/gitleaks:[^[:space:]"]*' | sort -u)
if [ "$(printf '%s\n' "$gl_lines" | grep -c .)" -lt 2 ] || [ "$(printf '%s\n' "$gl_pins" | grep -c .)" -ne 1 ]; then
  echo "   .gitlab-ci.yml: scan:gitleaks and private-details must pin the same gitleaks image, tag and digest (Renovate bumps scan:gitleaks' alone; copy it to private-details); found: $(printf '%s\n' "$gl_pins" | tr '\n' ' ')"; fail=1
fi
fi

if on ci-split; then
echo "== the docs import is split: import_docs holds no token, exactly publish_docs and publish_translations are in the docs-import environment, translate_docs alone in translate, renovate alone in renovate"
# The import runs other people's code (npm packages) and so must hold nothing
# worth stealing; the publish holds the token, runs no third-party code, and
# exactly two jobs are in the docs-import environment, where the token is
# scoped: publish_docs (#18) and publish_translations (#125), judged alike.
# translate_docs, which holds the Anthropic API key, is alone in translate.
# Both run from the schedule on dev alone (#129), never on a merge request pipeline.
# The Renovate tokens are scoped the same way to the renovate environment,
# which only the renovate job joins, since every other job runs npm packages.
# Joining counts whether by name or inherited by extends or !reference (#52).
# Also refused (#52, #59): a << merge key after an explicit key, a child
# pipeline, a package manager in publish_docs's script or hooks (extended,
# referenced or from default:), services or a changed image beside the token,
# and import_docs artifacts kept over a day. And (#60) anything GitLab's reader
# (Ruby Psych) could read differently from js-yaml: a quoted "<<", a key led by a
# colon or read as a boolean, null or number, a tag but !reference, a %VAR% in an
# environment name; and on publish_docs, needs beyond import_docs without its
# artifacts, hooks or a cache (its own, a parent's or default:'s), or NODE_IMAGE
# set anywhere but once in the global variables.
# Read as YAML with js-yaml from tools/node_modules (#52), so the lint job runs
# npm ci --prefix tools first; without it, or if the file does not parse, this fails.
node tools/ci/ci-split.mjs || fail=1
fi

if on media; then
echo "== the service worker's picture cache name follows the pictures"
# sw.js keeps pictures in the visitor's browser under the name MEDIA; replacing
# a picture without a new name would leave the old one served for 36 hours. So
# the name is computed: orbit-media- and the first 12 hex characters of the
# SHA-256 over one line "<path> <git blob sha>" for each tracked file the
# worker caches as media (its isMedia extensions), outside assets/docs/ (the
# nightly import owns that, and its pictures in assets/docs/img/ are named by
# their content hash, so a changed one is a new file the cache has never seen),
# sorted by path in byte order. A changed, added or
# removed picture changes the name; paste the one printed here into sw.js.
node -e '
  const fs = require("fs");
  const { execFileSync } = require("child_process");
  const rows = execFileSync("git", ["ls-files", "-s", "-z"]).toString("utf8").split("\0").filter(Boolean)
    .map((r) => { const m = /^\d+ ([0-9a-f]+) \d\t([\s\S]*)$/.exec(r); return { sha: m[1], path: m[2] }; })
    .filter((r) => /\.(webp|png|jpe?g|gif|svg|exr|woff2?)$/i.test(r.path) && !r.path.startsWith("assets/docs/"))
    .sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)));
  const body = rows.map((r) => `${r.path} ${r.sha}\n`).join("");
  const want = "orbit-media-" + require("crypto").createHash("sha256").update(body).digest("hex").slice(0, 12);
  const m = /const MEDIA = "([^"]*)"/.exec(fs.readFileSync("sw.js", "utf8"));
  if (!m) { console.log("   sw.js: no const MEDIA = \"...\" found"); process.exitCode = 1; }
  else if (m[1] !== want) { console.log(`   sw.js: MEDIA is ${m[1]}, but the pictures hash to ${want}; set MEDIA to ${want}`); process.exitCode = 1; }
' || fail=1
fi

if on csp; then
echo "== the pages carry a Content-Security-Policy that covers what they run"
# Also here, because they read the same list of built languages: the language menu in index.html and the language
# list restated in .private-details-allow.toml must each name exactly the built languages.
# GitHub Pages sends no headers, so index.html, each built language's page (the list in
# tools/i18n/languages.json), 404.html and install.html each carry the policy as a
# <meta http-equiv="Content-Security-Policy">. A meta covers only what follows it, so it comes first in <head>, before
# any script, link or style. Scripts run only from the site and the page's own inline scripts, each allowed by its
# sha256 in script-src: no 'unsafe-inline' or 'unsafe-eval' for scripts, object-src 'none', base-uri 'self', and no
# inline event handler (it would need 'unsafe-inline'). An inline script edited without its hash changed is blocked in
# every visitor's browser, so a missing or stale hash prints the value to paste (audit #12). Nothing on the site loads
# from a third party (#92, owner 2026-10-27): script-src, style-src and font-src are each named and list 'self' and
# nothing else from outside the page (no host, no scheme such as https:, no wildcard); hashes for scripts and styles,
# and 'unsafe-inline' for styles, stay allowed.
node - <<'CSP_EOF' || fail=1
const fs = require("fs");
const crypto = require("crypto");
const bad = (m) => { console.log(`   ${m}`); process.exitCode = 1; };
// every built language's page is judged, the list read from tools/i18n/languages.json, never written here (#186, #199)
const all = JSON.parse(fs.readFileSync("tools/i18n/languages.json", "utf8"));
const built = Object.keys(all).filter((k) => all[k] && all[k].built === true);
// the language menu in index.html has one link for English and one for each built language, no more and no fewer
const nav = (fs.readFileSync("index.html", "utf8").match(/<nav class="langs"[\s\S]*?<\/nav>/) || [""])[0];
const menu = [...nav.matchAll(/\sdata-lang="([^"]+)"/g)].map((m) => m[1]);
for (const l of ["en", ...built]) if (!menu.includes(l)) bad(`index.html: the language menu has no entry for ${l}, a built language in tools/i18n/languages.json`);
for (const l of new Set(menu)) if (l !== "en" && !built.includes(l)) bad(`index.html: the language menu has an entry for ${l}, which is not a built language in tools/i18n/languages.json`);
if (menu.length !== new Set(menu).size) bad(`index.html: the language menu lists a language more than once`);
// the allowlist entry that restates the built languages (the alternation before /index\.html) names exactly those
const alt = fs.readFileSync(".private-details-allow.toml", "utf8").match(/\^\(([^)]*)\)\/index\\\.html\$/);
if (!alt) bad(".private-details-allow.toml: no entry of the form ^(de|fr|...)/index\\.html$ found to check against the built languages");
else {
  const named = alt[1].split("|");
  for (const l of built) if (!named.includes(l)) bad(`.private-details-allow.toml: the language alternation lacks ${l}, a built language in tools/i18n/languages.json`);
  for (const l of named) if (!built.includes(l)) bad(`.private-details-allow.toml: the language alternation names ${l}, which is not a built language in tools/i18n/languages.json`);
}
const hash = (t) => "\x27sha256-" + crypto.createHash("sha256").update(t, "utf8").digest("base64") + "\x27";
for (const page of ["index.html", ...built.map((l) => `${l}/index.html`), "404.html", "install.html"]) {
  const raw = fs.readFileSync(page, "utf8");
  // comments set aside, but keeping every offset, so a tag named in a comment is not read as a tag
  const text = raw.replace(/<!--[\s\S]*?-->/g, (c) => " ".repeat(c.length));
  const scripts = [...text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
    .map((m) => ({ at: m.index, attrs: m[1], src: /\bsrc\s*=/i.test(m[1]), body: raw.slice(m.index + m[0].indexOf(">") + 1, m.index + m[0].length - m[0].match(/<\/script\s*>$/i)[0].length) }));
  const meta = [...text.matchAll(/<meta\b[^>]*\bhttp-equiv\s*=\s*["\x27]?content-security-policy["\x27]?[^>]*>/gi)];
  if (!meta.length) { bad(`${page}: has no <meta http-equiv="Content-Security-Policy"> (Pages sends no header, so the page carries its own policy)`); continue; }
  if (meta.length > 1) bad(`${page}: has ${meta.length} policy metas; one`);
  const tag = meta[0][0], at = meta[0].index;
  const early = text.slice(0, at).match(/<(script|link|style)\b/i);
  if (early) bad(`${page}: the policy meta comes after a <${early[1].toLowerCase()}>; a meta covers only what follows it, so put it first in <head>, before any script, link or style`);
  const content = (tag.match(/\bcontent\s*=\s*"([^"]*)"/i) || tag.match(/\bcontent\s*=\s*\x27([^\x27]*)\x27/i) || [, ""])[1];
  const dir = {};
  for (const d of content.split(";").map((x) => x.trim()).filter(Boolean)) { const [n, ...v] = d.split(/\s+/); dir[n.toLowerCase()] = v; }
  const src = dir["script-src"];
  if (!src) { bad(`${page}: the policy has no script-src`); continue; }
  for (const u of ["\x27unsafe-inline\x27", "\x27unsafe-eval\x27"]) {
    if (src.includes(u)) bad(`${page}: script-src allows ${u}; allow an inline script by its hash instead`);
  }
  if (!(dir["object-src"] || []).includes("\x27none\x27")) bad(`${page}: the policy lacks object-src \x27none\x27`);
  if (!(dir["base-uri"] || []).includes("\x27self\x27")) bad(`${page}: the policy lacks base-uri \x27self\x27`);
  for (const name of ["script-src", "style-src", "font-src"]) {
    const toks = dir[name];
    if (!toks) { bad(`${page}: the policy has no ${name} (it would fall back to default-src); name it, with \x27self\x27`); continue; }
    if (!toks.includes("\x27self\x27")) bad(`${page}: ${name} does not list \x27self\x27`);
    const extra = toks.filter((t) => t !== "\x27self\x27" && !(name !== "font-src" && /^\x27sha(256|384|512)-[A-Za-z0-9+\/=]+\x27$/.test(t))
      && !(name === "style-src" && t === "\x27unsafe-inline\x27") && !(name === "script-src" && /^\x27unsafe-(inline|eval)\x27$/.test(t)));
    if (extra.length) bad(`${page}: ${name} allows ${extra.join(" ")}; nothing on the site loads from a third party (#92), so list \x27self\x27 only and host the file here`);
  }
  // a data block (type="application/json": a translated page's words, #125) is never run, so it needs no hash
  const inline = scripts.filter((s) => !s.src && !/\btype\s*=\s*["\x27]?application\/json/i.test(s.attrs)).map((s) => hash(s.body));
  for (const h of inline) if (!src.includes(h)) bad(`${page}: an inline script has no matching hash in script-src (it would be blocked); add ${h}`);
  for (const h of src.filter((t) => /^\x27sha(256|384|512)-/.test(t))) if (!inline.includes(h)) bad(`${page}: script-src has ${h}, which matches no inline script (an edited script keeps its old hash?); the inline scripts hash to ${inline.join(" ") || "nothing"}`);
  // an inline event handler (onclick=, …) or a javascript: address needs 'unsafe-inline'; attribute values and script text set aside
  const markup = text.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "<script></script>");
  for (const m of markup.matchAll(/<[a-zA-Z][^>]*>/g)) {
    const t = m[0].replace(/"[^"]*"|\x27[^\x27]*\x27/g, '""');
    const h = t.match(/\son[a-z]+\s*=/i);
    if (h) bad(`${page}: an inline event handler (${h[0].trim()}) in ${m[0].slice(0, 60)}; the policy would block it, so attach it from a script`);
    if (/\b(href|src|action|formaction)\s*=\s*["\x27]?\s*javascript:/i.test(m[0])) bad(`${page}: a javascript: address in ${m[0].slice(0, 60)}`);
  }
}
CSP_EOF
fi

if on loads; then
echo "== nothing the site loads comes from a third party (#92)"
# Owner, 2026-10-27: every font, script, style and picture is the site's own; a link to another site is fine, loading
# from one is not. The policy (csp, above) stops a visitor's browser; this names the line. Read: the pages (tests/'s
# too), their <style>s, style attributes and inline scripts; every stylesheet under assets/; the site's scripts (sw.js,
# assets/js, tests/). An outside address is http://, https:// or //host. A load is a tag that fetches (<link>, but for
# the relations that only name a page, such as canonical; <script src>, <img>, <source>, <iframe>, <embed>, <object>,
# <video>, <audio>, <track>, <input src>, <form action>), also when a script writes the tag as text; a url() or an
# @import; and, in a script, an address given to import, fetch(), new Worker() and the like, set as an element's src,
# srcset or poster, or as the href of an element made with createElement("link") or given a rel. Anything else is a
# link or text (<a href>, a.href, location, a credit, the install command) and passes. assets/door/ also has its own,
# stricter rule (the door section). And the pinned Mermaid (assets/js/pads.js: MERMAID) is the one build in assets/vendor/,
# a folder whose files together match the sha384 digest pinned beside it (#99, #201).
node - <<'LOADS_EOF' || fail=1
const fs = require("fs"), path = require("path");
const { execFileSync } = require("child_process");
const bad = (m) => { console.log(`   ${m}`); process.exitCode = 1; };
const say = (f, what, a) => bad(`${f}: loads ${what} from another site, ${a.trim().slice(0, 90)}; nothing on the site loads from a third party (#92): host it here (a link to another site is fine)`);
const OUT = /^\s*(?:https?:)?\/\//i;
const list = (d, re) => !fs.existsSync(d) ? [] : fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)
  .flatMap((e) => e.isDirectory() ? list(path.posix.join(d, e.name), re) : re.test(e.name) ? [path.posix.join(d, e.name)] : []);
const blank = (t, re) => t.replace(re, (c) => c.replace(/[^\n]/g, " "));
/* the relations of a <link> that name a page rather than fetch something for this one */
const NAMES = new Set(["canonical", "alternate", "author", "me", "license", "help", "next", "prev", "bookmark", "external", "nofollow", "noopener", "noreferrer"]);
const tags = (f, t) => {
  for (const m of t.matchAll(/<(link|script|img|source|iframe|frame|embed|object|video|audio|track|input|form)\b([^>]*)>/gi)) {
    const tag = m[1].toLowerCase(), attrs = m[2];
    const attr = (n) => { const a = attrs.match(new RegExp(`(?:^|\\s)${n}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i")); return a ? a[1] ?? a[2] ?? a[3] : ""; };
    const check = (n, what) => { const v = attr(n); if (OUT.test(v)) say(f, what, v); };
    if (tag === "link") {
      const rel = attr("rel").toLowerCase().split(/\s+/).filter(Boolean);
      if (!rel.length || rel.some((r) => !NAMES.has(r))) check("href", `<link rel="${rel.join(" ")}">`);
    } else if (tag === "form") check("action", "<form action>");
    else if (tag === "object") check("data", "<object data>");
    else {
      check("src", `<${tag} src>`); check("poster", `<${tag} poster>`);
      for (const c of attr("srcset").split(",")) { const u = c.trim().split(/\s+/)[0] || ""; if (OUT.test(u)) say(f, `<${tag} srcset>`, u); }
    }
  }
};
/* url() and @import; in a script, url( only as CSS writes it (lower case, not a call such as new URL() or x.url()) */
const css = (f, t, script) => {
  for (const m of t.matchAll(script ? /(?<![\w$.])url\(\s*(["']?)([^"')]*)\1\s*\)/g : /url\(\s*(["']?)([^"')]*)\1\s*\)/gi)) if (OUT.test(m[2])) say(f, "url()", m[2]);
  for (const m of t.matchAll(/@import\s+(["'])([^"']*)\1/gi)) if (OUT.test(m[2])) say(f, "@import", m[2]);
};
/* a script handing an address to something that fetches it */
const Q = "([\"'`])\\s*((?:https?:)?\\/\\/[^\"'`\\s]*)";
const code = (f, t) => {
  for (const m of t.matchAll(new RegExp(`\\b(import|from|fetch|importScripts|sendBeacon|EventSource|WebSocket|Worker|SharedWorker|register)\\s*\\(?\\s*${Q}`, "g"))) say(f, `${m[1]}`, m[3]);
  for (const m of t.matchAll(new RegExp(`\\.\\s*(src|srcset|poster)\\s*=\\s*${Q}`, "g"))) say(f, `.${m[1]} =`, m[3]);
  for (const m of t.matchAll(new RegExp(`\\.setAttribute\\(\\s*["'](src|srcset|poster)["']\\s*,\\s*${Q}`, "g"))) say(f, `setAttribute("${m[1]}")`, m[3]);
  /* href: a load only on a <link>, known by how the element was made or by its rel; on anything else it is a link */
  for (const m of t.matchAll(new RegExp(`([\\w$]+)\\s*\\.\\s*(?:href\\s*=|setAttribute\\(\\s*["']href["']\\s*,)\\s*${Q}`, "g"))) {
    const v = m[1].replace(/\$/g, "\\$");
    if (new RegExp(`(?<![\\w$])${v}\\s*=\\s*document\\s*\\.\\s*createElement\\(\\s*["'\`]link["'\`]`).test(t) || new RegExp(`(?<![\\w$.])${v}\\s*\\.\\s*(rel|as)\\s*=`).test(t)) say(f, "a <link>'s href", m[3]);
  }
};
const builtLangs = Object.entries(JSON.parse(fs.readFileSync("tools/i18n/languages.json", "utf8"))).filter(([, l]) => l && l.built === true).map(([k]) => k);
for (const f of ["index.html", ...builtLangs.map((l) => `${l}/index.html`), "404.html", "install.html", ...list("tests", /\.html$/)]) {
  const t = blank(fs.readFileSync(f, "utf8"), /<!--[\s\S]*?-->/g);
  tags(f, t);
  css(f, [...t.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>|\sstyle\s*=\s*"([^"]*)"|\sstyle\s*=\s*'([^']*)'/gi)].map((m) => m[1] ?? m[2] ?? m[3] ?? "").join("\n"), false);
  for (const m of t.matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script\s*>/gi)) code(f, m[1]);
}
for (const f of list("assets", /\.css$/).filter((f) => !f.startsWith("assets/docs/"))) css(f, blank(fs.readFileSync(f, "utf8"), /\/\*[\s\S]*?\*\//g), false);
for (const f of ["sw.js", ...list("assets/js", /\.js$/), ...list("assets/notfound", /\.js$/), ...list("tests", /\.js$/)]) {
  const t = fs.readFileSync(f, "utf8");
  tags(f, t); css(f, t, true); code(f, t);
}
const pin = /const MERMAID = \{ dir: "([^"]+)", entry: "([^"]+)", digest: "([^"]*)"/.exec(fs.readFileSync("assets/js/pads.js", "utf8"));
const vendored = execFileSync("git", ["ls-files", "-z", "--", "assets/vendor"]).toString("utf8").split("\0").filter(Boolean);
if (!pin) bad("assets/js/pads.js: no const MERMAID = { dir: \"...\", entry: \"...\", digest: \"...\" } found");
else {
  const dir = pin[1], inDir = vendored.filter((f) => f.startsWith(dir));
  if (!/^assets\/vendor\/mermaid-[0-9.]+\/$/.test(dir)) bad(`assets/js/pads.js: MERMAID's dir ${dir} is not assets/vendor/mermaid-<version>/`);
  // the split build is held to one digest (import() has no integrity attribute, and the files are collapsed in review): the
  // sha384 of the sorted "sha256 path" lines of every file under the directory, so an altered, added or missing file fails
  // (a link is refused below, whatever it points to: it could read right here and not be there once published)
  const lines = inDir.map((f) => `${require("crypto").createHash("sha256").update(fs.readFileSync(f)).digest("hex")} ${f.slice(dir.length)}`).sort();
  const want = `sha384-${require("crypto").createHash("sha384").update(lines.map((l) => l + "\n").join("")).digest("base64")}`;
  if (!inDir.includes(dir + pin[2])) bad(`assets/js/pads.js: MERMAID's entry ${dir}${pin[2]} is not in the repository; add the release's files (the commands are beside MERMAID)`);
  else if (!inDir.some((f) => f.startsWith(dir + "chunks/"))) bad(`${dir}: no chunks; the split build's dist/chunks/mermaid.esm.min/*.mjs belong beside the entry`);
  if (!pin[3].startsWith("sha384-")) bad(`assets/js/pads.js: MERMAID's digest is not a sha384- digest; if the files under ${dir} are the release's own (the commands are beside MERMAID), set digest: "${want}"`);
  else if (pin[3] !== want) bad(`assets/js/pads.js: MERMAID's digest does not match the files under ${dir} (they come to ${want}); a vendored file is altered, added or missing; if they are the release's own (the commands are beside MERMAID), set digest: "${want}"`);
  for (const f of vendored) if (!fs.lstatSync(f).isFile()) bad(`${f}: not a plain file; the vendored build is the release's own files, never links`);
  // nothing else of Mermaid's in assets/vendor/: only the pinned folder and the licence beside it
  for (const f of vendored) if (!f.startsWith(dir) && f !== "assets/vendor/mermaid-LICENSE.txt") bad(`${f}: not the Mermaid build assets/js/pads.js pins (${dir}); remove it`);
  // .gitleaksignore names a vendored file by path and finding line, so a version bump must change it too (#102). The one
  // entry for the old single file stays whatever is pinned: its commit is in the history the scan reads, for good
  const OLD = "assets/vendor/mermaid-12.2.0.min.js:generic-api-key:636";
  for (const l of fs.existsSync(".gitleaksignore") ? fs.readFileSync(".gitleaksignore", "utf8").split("\n") : []) {
    const m = /^(assets\/vendor\/mermaid-[^:]*):/.exec(l);
    if (m && !m[1].startsWith(dir) && l !== OLD) bad(`.gitleaksignore: names ${m[1]}, but assets/js/pads.js pins ${dir}; move the entry to a pinned file (its finding line may change: run gitleaks on it)`);
  }
}
LOADS_EOF
fi

if on names; then
echo "== no real names, host logins or private addresses (#56)"
# only sha256 digests are stored; a hit is reported as file:line, never the value (CI logs are public)
node tools/ci/no-real-names.mjs || fail=1
fi

if on stray; then
echo "== nothing stray at the root"
# what git tracks, not what is on disk: a local, ignored .agents/ or
# node_modules/ is fine; a committed one is not (#5)
for f in node_modules package.json package-lock.json .agents import-warnings.txt translate-report.json; do
  [ -z "$(git ls-files -- "$f")" ] || { echo "   $f must not be committed"; fail=1; }
done
# the import's warnings file (#82) is written at the root of every import's
# checkout: ignored, so it is never committed by hand
grep -qx -e 'import-warnings.txt' -e '/import-warnings.txt' .gitignore \
  || { echo "   .gitignore must list /import-warnings.txt"; fail=1; }
# and the translation job's report (#125 stage 2): an artifact, never committed
grep -qx -e 'translate-report.json' -e '/translate-report.json' .gitignore \
  || { echo "   .gitignore must list /translate-report.json"; fail=1; }
fi

if on npm-pins; then
echo "== the npm pins live in tools/package.json only"
# the docs import installs marked and sharp with npm ci from tools/, so the
# manifest names exact versions, the lockfile holds a hash for every package,
# and Renovate's npm manager bumps both; a version named anywhere else
# escapes all three
for f in $(grep -l -E '(marked|sharp|typescript)@[0-9]' .gitlab-ci.yml tools/ci/*.sh tools/*.mjs AGENTS.md 2>/dev/null || true); do
  echo "   $f names a marked/sharp/typescript version; the pins live in tools/package.json"; fail=1
done
node -e '
  const fs = require("fs");
  const bad = (m) => { console.log(`   ${m}`); process.exitCode = 1; };
  const lock = "tools/package-lock.json";
  if (!fs.existsSync(lock)) bad(`${lock} is missing`);
  else {
    const j = JSON.parse(fs.readFileSync(lock, "utf8"));
    if (!(j.lockfileVersion >= 3)) bad(`${lock} is lockfileVersion ${j.lockfileVersion}, want 3`);
    for (const [k, p] of Object.entries(j.packages || {})) if (k !== "" && !p.integrity) bad(`${lock}: ${k} has no integrity`);
  }
  const man = "tools/package.json";
  const deps = fs.existsSync(man) ? JSON.parse(fs.readFileSync(man, "utf8")).dependencies || {} : {};
  for (const n of ["marked", "sharp"]) {
    if (!/^\d+\.\d+\.\d+$/.test(deps[n] || "")) bad(`${man}: ${n} is ${JSON.stringify(deps[n])}, want an exact x.y.z`);
  }
  // TypeScript, for the door type check (#30), is dev-only: the docs import (npm ci --omit=dev) never installs it
  const dev = fs.existsSync(man) ? JSON.parse(fs.readFileSync(man, "utf8")).devDependencies || {} : {};
  if (!/^\d+\.\d+\.\d+$/.test(dev.typescript || "")) bad(`${man}: devDependencies.typescript is ${JSON.stringify(dev.typescript)}, want an exact x.y.z`);
  const r = require("./renovate.json");
  if (!(r.enabledManagers || []).includes("npm")) bad("renovate.json: enabledManagers lacks npm");
  for (const m of r.customManagers || []) {
    if ((m.matchStrings || []).some((s) => /marked|sharp/.test(s))) bad("renovate.json: a customManager still matches marked/sharp");
    // Renovate compiles these with RE2, which has no look-arounds: one makes it reject the whole config
    for (const s of m.matchStrings || []) if (/\(\?(=|!|<=|<!)/.test(s)) bad(`renovate.json: a matchString has a look-around, which Renovate cannot compile: ${s}`);
  }
' || fail=1
fi

if on test-map; then
echo "== the test map is complete: every file in a group, every pattern live, every test named once (#95)"
# tools/ci/test-map.json says which browser tests a change runs (ADR-0005); a path it does not know runs
# everything, and this refuses one before it merges. Reads .gitlab-ci.yml with js-yaml, as ci-split does.
node tools/ci/test-map-check.mjs || fail=1
# A quarantine takes a test out of the gate, and tools/ci/flake-gate.sh finds one by a line test alone, so every
# quarantined("#<issue>" text in tools/ci/*.mjs must be an `await` call starting its line; one in a comment, a
# string, a template literal or after other code is refused (SEC-12, #138; tools/ci/quarantine-lint.mjs)
node tools/ci/quarantine-lint.mjs || fail=1
fi

if [ "$fail" = 0 ]; then echo "lint: ok"; else echo "lint: failed"; exit 1; fi
