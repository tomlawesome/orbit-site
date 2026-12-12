#!/bin/sh
# Tests the workflow check of tools/ci/ci-split.mjs (audit SEC-1, #194):
#   sh tools/ci/lint.sh ci-split
#
# The three shared snippets set DEV_LANDING, CATCHUP_CHECK and BATCH_INTAKE in their workflow rules, and thirteen
# jobs drop themselves when the variable is "true". When GitLab evaluates workflow:rules nothing has set them yet,
# so a value there came from outside (a hand-started pipeline) and would leave a green pipeline with the test jobs
# dropped. The workflow's FIRST rule must therefore refuse a pipeline holding any of the three, with when: never.
#
# Cases (a refusal names .gitlab-ci.yml and "workflow: the first rule must refuse"):
#   w0  the committed file passes ci-split, and its first workflow rule names all three variables with when: never
#   w1  control: the file with the rule inserted first passes (the starting point of the cases below)
#   w2  the rule removed: refused
#   w3  the rule moved to second place: refused
#   w4  the rule naming only two of the three variables, one case per missing name: refused
#   w5  the rule with when: always, with no when, or with when: manual: refused
#   w6  the rule with one more key (changes:, exists: or variables:, which narrow or alter when it applies): refused
#   w7  the condition altered: && in place of one ||, a == test on one name, a fourth name: refused
#       (w7a, the first entry being a !reference, is w2: removing the rule leaves the snippet reference first)
#
# The helper strips any rule naming the three variables, then inserts the wanted rule first, so the cases hold in
# both states: with the rule already committed (as now) it replaces it, and without it it adds it. Each fault is
# planted on that copy. Each w2-w7 case commits the copy and runs only the ci-split section.
#
#   sh tools/ci/ci-split-workflow-test.sh   run from anywhere inside the repository
#
# Works on a scratch copy of the current commit, so the checkout is untouched.
# shellcheck disable=SC2016 # the single quotes in this file hold JavaScript for node and CI rule text, where the $ is literal
set -eu

root=$(git rev-parse --show-toplevel)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

git -C "$root" archive HEAD | tar -x -C "$tmp"
# ci-split reads .gitlab-ci.yml with js-yaml from tools/node_modules, which the archive leaves out
[ ! -d "$root/tools/node_modules" ] || export NODE_PATH="$root/tools/node_modules"
cd "$tmp"
git init -q
# the scratch repo never leaves $tmp: the host's own commit hooks must not judge it
export GIT_CONFIG_GLOBAL=/dev/null
git add -A
git -c user.name=t -c user.email=t@t commit -q -m base
git checkout -q -B work
git branch -f main work

failed=0
out=$(mktemp)
ci=.gitlab-ci.yml
WANT='workflow: the first rule must refuse'

commit_all() {
  git add -A
  git -c user.name=t -c user.email=t@t commit -q --allow-empty -m "$1"
}

# wf_js: helpers for the edit. wf(y, f) hands f the text of the workflow's rules list and puts back what it returns;
# strip() takes out any rule naming one of the three variables (so the cases hold once the committed file has it);
# first(y, rule) puts rule at the head of the list; second(y, rule) puts it after the first entry.
wf_js='
  const VARS = ["DEV_LANDING", "CATCHUP_CHECK", "BATCH_INTAKE"];
  const rule = (cond, when, extra) => "    - if: " + cond + (when ? "\n      when: " + when : "") + (extra ? "\n      " + extra : "") + "\n";
  const ALL = VARS.map((v) => "$" + v).join(" || ");
  const wf = (y, f) => {
    const m = /\nworkflow:\n(?:[ \t#].*\n|\n)*/.exec(y);
    if (!m) throw new Error("no workflow block");
    const at = m[0].indexOf("  rules:\n");
    if (at < 0) throw new Error("no workflow rules");
    const head = m[0].slice(0, at + 9);
    return y.slice(0, m.index) + head + f(m[0].slice(at + 9)) + y.slice(m.index + m[0].length);
  };
  const strip = (y) => wf(y, (b) => b.replace(/^    - if: [^\n]*\$(?:DEV_LANDING|CATCHUP_CHECK|BATCH_INTAKE)[^\n]*\n(?:      [^\n]*\n)*/gm, ""));
  const first = (y, r) => wf(strip(y), (b) => r + b);
  const second = (y, r) => wf(strip(y), (b) => {
    const i = b.search(/^    - /m);
    if (i < 0) throw new Error("no first rule");
    const j = b.indexOf("\n", i) + 1;
    return b.slice(0, j) + r + b.slice(j);
  });'

# wf_case <label> <fail|pass> <js>: <js> edits the string y (the committed file) with the helpers above. A fail case
# must be refused with exit 1 and a line naming .gitlab-ci.yml and $WANT; a pass case must exit 0.
wf_case() {
  F="$ci" Y="$(cat "$ci")" JS="$wf_js$3" node -e '
    let y = process.env.Y;
    y = new Function("y", process.env.JS + "; return y;")(y);
    require("fs").writeFileSync(process.env.F, y + "\n");
  ' || { echo "FAIL $1 (the test edit did not apply)"; failed=1; return; }
  commit_all "$1"
  rc=0
  sh tools/ci/lint.sh ci-split > "$out" 2>&1 || rc=$?
  if [ "$2" = fail ]; then
    if [ "$rc" -eq 1 ] && grep -Eq "\\.gitlab-ci\\.yml: .*$WANT" "$out"; then
      echo "ok   $1 fails"
    else
      echo "FAIL $1 fails (exit $rc, want 1 naming $ci: $WANT)"
      sed 's/^/     /' "$out"
      failed=1
    fi
  elif [ "$rc" -eq 0 ]; then
    echo "ok   $1 passes"
  else
    echo "FAIL $1 passes (exit $rc, want 0)"
    sed 's/^/     /' "$out"
    failed=1
  fi
  git reset -q --hard HEAD~1
}

# w0: the committed file passes, and carries the rule: first, three names, when: never
rc=0
sh tools/ci/lint.sh ci-split > "$out" 2>&1 || rc=$?
has=0
node -e '
  const y = require("js-yaml").load(require("fs").readFileSync(".gitlab-ci.yml", "utf8").replace(/!reference /g, ""));
  const r = y.workflow.rules[0];
  const ok = r && typeof r.if === "string" && r.when === "never" && ["DEV_LANDING", "CATCHUP_CHECK", "BATCH_INTAKE"].every((v) => r.if.includes("$" + v));
  if (!ok) { console.log("the first workflow rule is " + JSON.stringify(r)); process.exit(1); }
' >> "$out" 2>&1 || has=1
if [ "$rc" -eq 0 ] && [ "$has" -eq 0 ]; then
  echo "ok   w0: the committed workflow starts with the refusing rule and ci-split passes it"
else
  echo "FAIL w0: the committed workflow starts with the refusing rule and ci-split passes it (ci-split exit $rc, want 0; first rule wrong: $has)"
  sed 's/^/     /' "$out"
  failed=1
fi

wf_case "w1: the refusing rule inserted first" pass '
  y = first(y, rule(ALL, "never"));'
wf_case "w2: the refusing rule removed" fail '
  y = strip(y);'
wf_case "w3: the refusing rule second, not first" fail '
  y = second(y, rule(ALL, "never"));'
for v in DEV_LANDING CATCHUP_CHECK BATCH_INTAKE; do
  wf_case "w4: the refusing rule not naming $v" fail '
  y = first(y, rule(VARS.filter((v) => v !== "'"$v"'").map((v) => "$" + v).join(" || "), "never"));'
done
wf_case "w5a: the refusing rule with when: always" fail '
  y = first(y, rule(ALL, "always"));'
wf_case "w5b: the refusing rule with no when" fail '
  y = first(y, rule(ALL, ""));'
wf_case "w5c: the refusing rule with when: manual" fail '
  y = first(y, rule(ALL, "manual"));'
wf_case "w6a: the refusing rule with a changes: key" fail '
  y = first(y, rule(ALL, "never", "changes: [\"**/*.md\"]"));'
wf_case "w6b: the refusing rule with an exists: key" fail '
  y = first(y, rule(ALL, "never", "exists: [\"README.md\"]"));'
wf_case "w6c: the refusing rule with a variables: key" fail '
  y = first(y, rule(ALL, "never", "variables: {X: \"1\"}"));'
wf_case "w7b: && in place of one ||" fail '
  y = first(y, rule("$DEV_LANDING && $CATCHUP_CHECK || $BATCH_INTAKE", "never"));'
wf_case "w7c: a == test on one name" fail '
  y = first(y, rule("$DEV_LANDING == \"true\" || $CATCHUP_CHECK || $BATCH_INTAKE", "never"));'
wf_case "w7d: a fourth name added" fail '
  y = first(y, rule(ALL + " || $OTHER", "never"));'

rm -f "$out"
exit "$failed"
