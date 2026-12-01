# ADR-0005: Merge requests run the tests their change touches; promotion runs everything

**Status:** Accepted 2026-10-28 (the owner's answers 16a-20a are recorded below)
**Date:** 2026-10-27
**Relates to:** #95 (cut the test gate's time); ADR-0001 (the door folder is one interface: a change there runs
everything); #14 (the coverage ratchet); #62 (`lint:test` in its own job); AGENTS.md "no test depends on how fast
the runner draws"; `feature/firefox-worker` (not merged: `draw-*-test.mjs`, self-hosted fonts and Mermaid,
`assets/door/page.js`).

Owner decisions, 2026-10-27, fixed: merge requests run only the tests linked to what changed (a change to
`assets/door/` runs everything; an unmapped file runs everything); the full suite runs only on promotion (`dev` to
`main`), not nightly; Firefox and Chromium run side by side in separate jobs; no test depends on runner speed.

Standard patterns used, each named where it applies:

- **Test impact analysis from a path-to-test map** (the shape of Bazel's affected-targets selection and Playwright's
  `--only-changed`), fail safe: a path the map does not know selects everything. The map is hand-written data,
  because the site's modules are loaded by pages, not imported by tests, so no import graph can find them.
- **Sharding by recorded durations** (Playwright `--shard`, CircleCI "split by timings"): each browser job runs as
  N parallel shards that take the longest tests first.
- **One browser server, many clients** (Playwright `launchServer()` and `connect()`): one browser per job, a fresh
  context per test, as the tests already do with contexts.
- **Ephemeral ports**: bind port 0 and read the number back (eight tests already do).
- **The coverage ratchet stays as it is** (#14); its floors come from CI's own full runs, lowest of three, as now.

## 1. What runs where

| Pipeline | Lint | Browser tests | Coverage ratchet |
| --- | --- | --- | --- |
| Merge request into `dev` (or a branch) | the `lint` job, whole (about 3 min) | the tests the map links to the changed paths; nothing for a docs-only change | report; gates only what was measured in full (section 6) |
| Push to `dev` after a merge | the fast checks only, `scan:gitleaks` and `private-details`, through the shared dev-landing snippet (ai/agent-infra#113, owner answer 53a, 2026-12-01): the merge request's pipeline stays the one full run, and this push is the only pipeline that sees the merge commit GitLab writes. Both scans carry a 5-minute timeout, which the lint checks. `lint` and every other job a push could start take the snippet's `job_rule` (corrected: from #138 until answer 53a this row said a push to `dev` starts no pipeline, following the first wording of #113, which the owner amended the same day; supersedes answer 17a for `dev`) | none | none |
| Merge request into `batch-a` or `batch-b` (ai/agent-infra#114) | static checks only (section 3, "Batch and catch-up merge requests") | none: the batch's merge request into `dev` runs them once for the batch | none |
| Catch-up merge request (`chore/catchup-*` into `batch-a` or `batch-b`) | `catchup-check`, `lint`, `scan:gitleaks` and `private-details` only | none | none |
| Promotion: merge request `dev` -> `main` | whole | everything, both browsers | gates, as today |
| The nightly import's merge request (`docs/import-*` -> `dev`, since #129) | whole | the `docs` group (about 5 min, today 50) | report |
| Push to `main` | whole | none (question 17) | none |
| Schedules (`import_docs`, `publish_docs`, `renovate`) | unchanged | unchanged | unchanged |

"Promotion" is `$CI_MERGE_REQUEST_TARGET_BRANCH_NAME == "main"` and `$CI_MERGE_REQUEST_SOURCE_BRANCH_NAME == "dev"`.
A pipeline variable `LIVE_ALL=true` (Run pipeline on the merge request's page, with the variable) runs everything on
any merge request by hand: for a doubtful change, or to take the full runs a new floor needs (section 6).

AGENTS.md's "the journey is never optional" becomes "never optional on promotion": a docs-only merge request runs no
browser at all, by the owner's decision; nothing reaches Pages without the full suite.

## 2. The map

`tools/ci/test-map.json`, data read by `tools/ci/test-select.mjs` (no dependency; `path.matchesGlob` from Node 24,
the lint image's Node). Two tables.

**Groups: paths to a name.** A path may match several groups; the selection is the union. `all` and `none` are
special: `all` selects every test, `none` selects nothing but counts as mapped. The initial map:

| Group | Paths | Why |
| --- | --- | --- |
| `all` | `assets/door/*.js`, `assets/door/*.css`, `assets/door/img/**`, `.gitlab-ci.yml`, `tools/ci/test-map.json`, `tools/ci/test-select.mjs`, `tools/ci/live-run.mjs`, `tools/ci/live-lib.mjs`, `tools/ci/serve.mjs`, `tools/ci/coverage-hook.mjs`, `tools/package.json`, `tools/package-lock.json` | every page uses the door (ADR-0001); the test machinery itself |
| `page` | `index.html`, `install.html`, `404.html`, `assets/site.css`, `assets/js/main.js`, `assets/js/tilt.js`, `sw.js`, `assets/img/door/**`, `assets/fonts/**`, `assets/vendor/**` | the page every live test opens; `main.js` is the switch between every stage |
| `home` | `assets/js/home.js`, `sky.js`, `tour.js`, `data.js`, `law.js`, `lock.js` | the sky, the dial, the walk |
| `docs` | `assets/js/pads.js`, `assets/docs/**`, `tools/docs-sources.json` | the docs landing and its pages |
| `worlds` | `assets/js/install.js`, `world.js`, `planets3d.js`, `assets/img/install/**` | the install and information worlds, the live planets |
| `flight` | `assets/js/journeys.js`, `assets/img/docs/**` | the site's own flights and where they land |
| `harness` | `tests/*.html` | the pages the door-only live tests open |
| `import` | `tools/import-docs.mjs`, `tools/import-docs-lib.mjs`, `tools/sanitise-html.mjs`, `tools/ci/nightly-import.sh`, `tools/ci/nightly-publish.sh`, `tools/ci/docs-shape.mjs`, `tools/ci/docs-markup.mjs` | the import's own tests |
| `tooling` | `tools/ci/lint.sh`, the lint's helpers (`ci-split.mjs`, `door-types.mjs`, `no-real-names.mjs`, `door-pow-lint.mjs`, `tools/door-markup.mjs`), `tools/ci/journey-local.sh`, `tools/ci/coverage*`, `renovate.json` | `lint:test` and the other tests of the tools |
| `none` | `docs/**`, `*.md`, `assets/door/README.md`, `LICENSE`, `.gitignore`, `.nojekyll`, `.github/**`, `tools/*.py`, `tools/*.cjs`, `tests/t-*.js`, `tests/common.js`, `tests/worker.js`, `tests/index.html`, `tests/gate.html` | words, pictures' tools, the hand-run device tests |

`assets/js/*.js` is listed file by file on purpose: a new site module matches nothing and so is unmapped (below).
A test file maps to itself: a changed `tools/ci/X-test.mjs` selects X, whatever else changed. The firefox-worker
branch slots in without a map change but two paths: `assets/door/page.js` is in `all`; its `draw-*-test.mjs` are
Node tests; its csp cases for the fonts and Mermaid are covered by `assets/fonts/**` and `assets/vendor/**` in `page`.

**Tests: name to file, groups, browsers, screen, seconds.** One entry per live test, for example
`"csp": { "file": "tools/ci/csp-test.mjs", "groups": ["page", "docs"], "browsers": ["firefox", "chromium"],
"gates": ["firefox", "chromium"], "seconds": { "firefox": 67, "chromium": 60 } }`. `browsers` is where it runs;
`gates` is whose failure fails the job (section 3); `seconds` is the last measured time, for sharding only. The
initial groups, from each test's own header:

| Test | Groups | Browsers |
| --- | --- | --- |
| `journey` | page, home, docs, worlds, flight | both |
| `csp` | page, docs | both |
| `phone-door` | page, worlds | both |
| `site-browser` | page, home, docs, worlds | both (B7 flakes in Chromium, `docs/flakes.md`: `gates: ["firefox"]` until it has an issue and a fix) |
| `freeze` | page, worlds, harness | Chromium |
| `flight-context-loss` | page, flight | both |
| `docs-planet` | page, worlds, flight | Chromium |
| `docs-sky-portrait-live` | page, flight | Chromium |
| `door-lows` | page | both |
| `upload` | harness | both (Chromium headless, Firefox headed, as now) |
| `dawn` | harness | Firefox |
| `asdawn` | harness | Firefox |
| `dropped-warning` | import | Chromium (headless, 2 s) |
| `draw-pixels` | harness, flight | Chromium (added with #85 batch 3: the worker path's pixel identity, ADR-0004 6a.7 P1) |
| `earth-look` | harness, flight | Chromium (added with #150: the flight's Earth look) |
| `draw-live` | page, flight | Firefox (added with #85 batch 3: P2 and P3) |
| `world-pixels` | harness, worlds | Chromium (added with #93 batch 3: the worlds' worker path's pixel identity, ADR-0004 6b.7 PW2) |
| `world-live` | page, worlds | Firefox (added with #93 batch 3: PW1 and PW3) |

(`pin` leaves the browser: section 5.) The door's scripts, stylesheet and pictures are in `all` (its `README.md` is `none`), so no door-only test needs a door path.

**The selection rule** (`test-select.mjs`, printed at the top of every live job's log):

1. Promotion, `LIVE_ALL=true`, a push whose `CI_COMMIT_BEFORE_SHA` is all zeros, or no CI at all: everything.
2. The changed paths: on a merge request `git diff --name-only $CI_MERGE_REQUEST_DIFF_BASE_SHA HEAD` (deletions and
   renames included); on a push, `$CI_COMMIT_BEFORE_SHA..HEAD`. The live jobs take `GIT_DEPTH: 0` as `lint` does,
   so both ends are in the clone.
3. Any changed path in `all`: everything. Any changed path matching no group: everything, and the reason printed.
4. Otherwise the union of the matched groups' tests plus every test whose own file changed. `none` adds nothing.

This is exactly the comparison GitLab's `rules:changes` makes: on a merge request pipeline it compares the source
head with the merge base against the target (`CI_MERGE_REQUEST_DIFF_BASE_SHA`), so the target moving on does not
count as the merge request's change; on a branch pipeline it compares with `CI_COMMIT_BEFORE_SHA`, all zeros on a
branch's first push, when every `changes` rule is true (`compare_to:` can name a branch instead; the instance is
19.5.1, so it is available). What `rules:changes` cannot say is "a path not in this list": it only names paths that
trigger. So the decision "an unmapped file runs everything" cannot be written in YAML; it is written in the script
(rule 3) and backed by the lint, which stops an unmapped file merging at all.

**Kept honest by the lint**, a new section `test-map` in `tools/ci/lint.sh` (`tools/ci/test-map-check.mjs`), on every
pipeline:

- every path `git ls-files` prints matches at least one group ("unmapped: `assets/js/new.js`; add it to a group in
  `tools/ci/test-map.json`, `none` if no test can see it"); and every pattern matches at least one tracked file, so a
  renamed file cannot leave a hole behind it;
- every `tools/ci/*-test.mjs`, `*-test.sh`, `journey.mjs` and `freeze.mjs` is named in exactly one place: the map's
  tests (browser), `node-tests.sh` (Node), a lint job's script in `.gitlab-ci.yml` (read with js-yaml, as
  `ci-split.mjs` reads it) or the map's `hand` list, for a test run by hand (`docsky-test.mjs` renders pictures with
  Playwright);
- every map test exists on disk, has a group that exists, a browser, a `gates` subset of its browsers, and seconds
  for each browser; `all` and `none` name no test.

The first check is what makes the map fail safe end to end: an unmapped file fails `lint`; mapping it changes
`test-map.json`, which is in `all`, so that merge request then runs everything.

## 3. The jobs

| Job | Stage | Runs | `needs` | Does |
| --- | --- | --- | --- | --- |
| `lint` | lint | every pipeline but schedules | - | as today minus the import and tool tests: `lint.sh`, the three small lint tests, `door-timing-lookup`, `no-real-names`, `node-tests.sh` (coverage to the artifact), `coverage-test`, `glow-banding`. About 3 min |
| `lint:test` | lint | every pipeline; runs `lint-test.sh` only when `test-select.mjs --group tooling` says so, else prints "not selected" and passes in seconds | - | as today (7.5 min when it runs) |
| `lint:import` | lint | same shape, group `import` | - | `nightly-import-test.sh`, `import-docs-test.mjs`, `raw-heading-test.mjs` (about 2.5 min) |
| `lint:duplication` | lint | every pipeline but schedules | - | `jscpd` over the JavaScript and shell in `assets/` and `tools/` against the threshold in `.jscpd.json` (#121); a few seconds |
| `scan:gitleaks`, `scan:shellcheck`, `scan:ruff`, `scan:zizmor`, `scan:actionlint` | lint | every pipeline but schedules | - | secrets in history, shell scripts, Python security rules, the GitHub workflow; each image pinned by digest, blocking (#120) |
| `scan:trivy` | lint | every pipeline but schedules, and the `TRIVY=true` daily schedule | - | vulnerabilities, secrets and licences, HIGH or CRITICAL; accepted findings in `.trivyignore.yaml` (#120). Secrets and licences block every pipeline; a vulnerability blocks only the daily schedule, and elsewhere is listed in the log (#138) |
| `private-details` | lint | every pipeline but schedules | - | the shared personal-details check over history after the adoption commit; defined by the include, rules on the runner host, blocking (#110) |
| `live:firefox` | live | every pipeline but schedules; `parallel: 2` | `[]` | `xvfb-run` one Xvfb, `node tools/ci/live-run.mjs firefox`: selects, takes its shard, runs |
| `live:chromium` | live | same; `parallel: 3` | `[]` | the same in Chromium, V8 coverage recorded, `coverage/` as an artifact |
| `coverage` | check (new stage) | same | `lint`, `live:chromium` | the ratchet on the union (section 6) |
| `import_docs`, `publish_docs`, `renovate` | unchanged | | | |

Why the jobs always start and select inside, rather than `rules:changes` on each: one source of truth (the map), the
fail-safe rule lives in code, and `.gitlab-ci.yml` stays static, which the ci-split lint needs (it refuses every `include`
but the three pinned ones of ai/agent-infra named under "Lint guards kept", and child pipelines, so GitLab's generated-pipeline route is closed on purpose and stays closed). The cost is a shard
that starts, selects nothing and stops: about 15 s on this runner (image cached, `npm i playwright` 3 s). Question 16
offers the other route.

`needs: []` on the live jobs: they start at once, beside `lint`, instead of after it as today (the ratchet needed
`lint`'s Node coverage; that wait moves to the `coverage` job). The gate's wall time is the slowest job, not a sum.

**Shards.** `live-run.mjs` sorts the selected tests by `seconds[browser]`, longest first, deals them to
`CI_NODE_TOTAL` bins greedily (each test to the emptiest bin), and runs bin `CI_NODE_INDEX`, tests one after
another. Serial within a shard: the runner has 4 CPUs and software GL takes them; parallel tests on one runner is the
condition door-lows L3 failed under three times (AGENTS.md), so the parallelism is across jobs, which each get a
runner slot. Coverage files take the shard's index in their name
(`browser-<test>-<CI_NODE_INDEX>-<pid>.json`) so shards cannot overwrite each other in the merged artifact.

**Gating.** A test's failure fails the job when the test's `gates` names the job's browser. Today Chromium's runs are
report-only and Firefox's gate; with the browsers side by side the default is both gate (question 19), with
`site-browser` on Firefox only until its Chromium flake (B7, `docs/flakes.md`) is fixed.

**Lint guards kept.** `publish_docs` is untouched (its one script line, variables, `needs` with `artifacts: false`,
environment, no `parallel`, no rule variables); only `publish_docs` and `publish_translations` name `docs-import`, and only `translate_docs` names `translate`; none but `renovate` names
`renovate`; `NODE_IMAGE` once in the global variables; no `include` but a list of one to four entries of project `ai/agent-infra`, each with exactly `project`, `file` and `ref`, the ref a full lowercase commit sha (owner, 2026-11-01, answer 21a, #110: a tag can be moved, a commit cannot, and any other include would let a job escape the lint), each file at most once: the shared personal-details template (`scripts/private-details/ci-template.yml`), always, and beside it the catch-up and batch-intake snippets (`scripts/catchup-check/ci-template.yml`, `scripts/batch-intake/ci-template.yml`; ai/agent-infra#114) and the dev-landing snippet (`scripts/dev-landing/ci-template.yml`, at the commit `dev-landing/v1` names; ai/agent-infra#113, answer 53a), whose `.dev-landing` `workflow_rules` and `job_rule` are the only keys of it resolved; `lint`, `scan:gitleaks` and `private-details` take neither the catch-up nor the batch-intake `job_rule`, and `scan:gitleaks` and `private-details` not the dev-landing one, by any route (their own rules, `extends`, a `!reference` or a YAML alias); no `trigger`. `parallel:` is on the live jobs only, which hold no
token. (Corrected, #138: this paragraph used to say the lint keeps the workflow rules in order, the docs-import and
bot rules before the general ones; no such check is left, and the workflow has no rule for the docs-import branch or the bot. It also
said push pipelines on `dev` are still created; since ai/agent-infra#113 a push to `dev` starts only the fast checks
(answer 53a, 2026-12-01; until then it started none), and otherwise only `main` and `hotfix/*` pushes start one.) (Corrected 2026-11-25, #159 ALL-F5: this paragraph used to say only `publish_docs` names `docs-import` and no other job does; `publish_translations` names it too, and `translate_docs` is alone in `translate`.)

**Batch and catch-up merge requests** (ai/agent-infra#114, decision 60a; recorded here by #138). Two shared
snippets of ai/agent-infra, included at a pinned commit, each set a variable from the first workflow rules and give a
`job_rule` (`when: never` while the variable is set) that a job takes at the top of its rules to stay off that merge
request. The first workflow rule that matches wins, so a merge request is one kind or the other, never both.

- *A batch merge request* (any branch but `chore/catchup-*` into `batch-a` or `batch-b`; `BATCH_INTAKE`) runs the
  static checks: `lint`, `lint:duplication`, `scan:gitleaks`, `scan:trivy`, `scan:shellcheck`, `scan:ruff`,
  `scan:zizmor`, `scan:actionlint`, `private-details` and `flake-check`. `lint:test`, `lint:import`, the live jobs and
  `coverage` take the batch-intake `job_rule` and do not run; they run once for the whole batch on its merge request
  into `dev`, which is a merge request into `dev` as in section 1.
- *A catch-up merge request* (`chore/catchup-*` into `batch-a` or `batch-b`; `CATCHUP_CHECK`) runs the snippet's own
  `catchup-check` job (dev's tip is an ancestor of the head), and `lint`, `scan:gitleaks` and `private-details`,
  because it merges onto a branch mirrored to GitHub. Every other job takes the catch-up `job_rule`.
- Schedules, pushes and merge requests into `dev` or `main` set neither variable, so the snippets change nothing
  there. (The dev-landing snippet, ai/agent-infra#113, sets its own `DEV_LANDING` on a push to `dev` only; section 1.)

**On a merge request with `LIVE_ALL` or a door change, and on promotion**, a pipeline is 2 + 3 + 3 = 8 jobs at once.
The `light` lane's concurrency decides whether shards queue; the estimates below assume they do not. If the lane
runs fewer, promotion stretches toward 15 min and the shard counts come down.

## 3a. Interfaces for batch 2

Fixed here so the tests can be written before the code, and the code built to the tests.

**`tools/ci/live-run.mjs BROWSER [--all | --changed | TEST...] [--base REF] [--dry-run]`** (BROWSER is `firefox` or
`chromium`; the job's one entry point, and `journey-local.sh`'s).

- Selection: `--all` is every map test that runs in BROWSER; `--changed` (the default) is `test-select.mjs`'s answer
  for the same environment (`--base` handed on), kept to BROWSER's tests; TEST names run those tests (a name not in
  the map: exit 2 naming it; a test that does not run in BROWSER: one line saying so, skipped).
- Shard: `CI_NODE_INDEX` (1-based, as GitLab counts) of `CI_NODE_TOTAL`; neither set means one shard. Sort by
  `seconds[BROWSER]` descending, ties by name, deal each test to the bin with the least planned time. Prints the
  selection's account (as `test-select.mjs` prints it), then `shard I/N: <names in run order>, planned S s`; after
  each test `<name>: ok|FAILED in S s` (`FAILED (not gating in BROWSER)` where its `gates` lacks BROWSER); at the end
  `shard I/N: planned S s, took S s`. Nothing in this shard: `0 of N selected` (N the map's tests), exit 0.
- `--dry-run`: the account and the plan, nothing started, exit 0.
- Server: unless `SITE` is set, starts `serve.mjs` on `freePort()` and hands `SITE` to every test; stops it at the end.
- Browser: unless `PW_WS_ENDPOINT` is set, `playwright[BROWSER].launchServer({ headless: false })` (Playwright from
  `PLAYWRIGHT_ROOT`, found as the tests find it) and hands `PW_WS_ENDPOINT` on; closes it at the end. So a test of the
  runner sets both and no server or browser is ever started.
- Each test runs as `node <file>`, one after another, in the job's environment plus `BROWSER`, `SITE`,
  `PW_WS_ENDPOINT`, `HEADED=1`, `WEBGL=required`, `LIBGL_ALWAYS_SOFTWARE=1`; a failure does not stop the rest. In
  Chromium with `COVERAGE_DIR` set, `node --import tools/ci/coverage-hook.mjs <file>`, and the hook names its file
  `browser-<test>-<CI_NODE_INDEX or 0>-<pid>.json`. The hook wraps `chromium.connect` as well as `chromium.launch`,
  since the shared browser is reached by connecting; a connected page's `page.coverage` records as a launched one's does.
- Exit 1 if any test whose `gates` names BROWSER failed; 0 otherwise; 2 for a usage error.

**`tools/ci/live-lib.mjs`**: `freePort()` (bind 0, read the number back, close); `browserPlan(env, { own })` is
`{ mode: "connect", endpoint }` when `env.PW_WS_ENDPOINT` is set and `own` is false, else `{ mode: "launch",
headless: env.HEADED !== "1" }`; `openBrowser(playwright, name, { own, launch })` follows the plan,
`playwright[name].connect(endpoint)` or `playwright[name].launch({ headless, ...launch })`. A test with its own flags
(`freeze`, `docs-sky-portrait-live`, `upload`'s headless Chromium) passes `own: true`.

**A push to `main`** (17a) selects nothing: `test-select.mjs` answers `{ all: false, tests: [] }` with the reason in its
account, so the live jobs print `0 of N selected` and the lint jobs' guards print `no`; `LIVE_ALL=true` still wins.

**`tools/ci/test-select.mjs --group NAME`**: prints `yes` when the selection is everything or NAME is among the matched
groups, else `no`; exit 0 either way (an error exits non-zero and prints no `no`, so a job written as
`[ "$(node tools/ci/test-select.mjs --group tooling)" = no ] || sh tools/ci/lint-test.sh` fails safe). For this the
map's `tooling` group gains `tools/ci/lint-test.sh` and `import` gains `tools/ci/nightly-import-test.sh`,
`tools/ci/import-docs-test.mjs` and `tools/ci/raw-heading-test.mjs`, listed before the `none` globs (a path may be in
several groups).

**`tools/ci/journey-local.sh [--browser firefox|chromium] [--all | --changed | TEST...]`**: finds Playwright as now
(exit 2 naming the variables when none), then one `xvfb-run -a -s "-screen 0 1280x800x24" node tools/ci/live-run.mjs
BROWSER ARGS` with `BROWSER`, `HEADED=1`, `WEBGL=required`, `LIBGL_ALWAYS_SOFTWARE=1` and `PLAYWRIGHT_ROOT` set; no
argument means `--changed --base dev`; an unknown option exits 64 with the usage.

**The jobs** are section 3's; the `coverage` job is `allow_failure: true` until batch 3 gates it, so a floor it
cannot judge from a partial run is visible and not a block.

## 4. Ports and browsers

- **No fixed ports.** `journey` (8787), `upload` (8793), `pin` (8794), `dawn` (8795) and `site-browser` (8796) bind
  the port the OS gives (`freePort()` in a new `tools/ci/live-lib.mjs`, the probe eight tests already carry, moved
  there); the other eight already do. The host's other worktrees stop colliding, and shards cannot.
- **One site server per job.** `live-run.mjs` starts `serve.mjs` once on a free port and hands the tests `SITE`;
  every test honours `SITE` (as `journey.mjs` does) and starts its own server only without it. Tests that reroute
  requests (door-lows L2, csp F1, dawn's held pictures) do it with `page.route`, per context, so a shared server
  changes nothing for them.
- **One browser per job, fresh contexts.** `live-run.mjs` launches `playwright[browser].launchServer({ headless:
  false })` under the job's one Xvfb and hands the tests `PW_WS_ENDPOINT`; `live-lib.mjs`'s `openBrowser()` connects
  to it, or launches as today when the test asks for its own flags. Each test keeps `newContext()` per case, which is
  the freshness they rely on (localStorage, the probe's week-long key, routes). Tests that must launch their own:
  `freeze` (`--ignore-gpu-blocklist --enable-gpu`, the machine the bug is on), `docs-sky-portrait-live`
  (`--use-angle=swiftshader`), `upload` (headless Chromium beside headed Firefox by hand; in the gate each browser's job runs its own half, by `BROWSER`). The shared browser is launched
  plain, as the rest launch today, so no test's conditions change. Saving: a browser launch (3-5 s) per test, about
  a minute per job; the real win of the item is that a crash in one test's browser no longer costs the next test its
  launch time, and the pattern is what Playwright documents for several browsers.
- **One Xvfb screen per job** (1280x800x24). `upload` asked for 1280x720; viewports are set per context and
  `tests/crop.html` sizes its own canvas, so the screen size is not load-bearing. The build confirms that first.
- Locally `journey-local.sh` runs the same `live-run.mjs`, so nothing on the shared host holds a port.

## 5. Browser tests that become Node tests

Only **`pin`** (#23). It opens `tests/pin.html`, calls `journey.fly({ at })` and `journey.descend({ at })`, and
checks which hooks fired and which body classes appeared before a deadline: timeline arithmetic, judged on a clock.
`door-stub.mjs` already gives a Node test the door through `assets/door/index.js` with a stub page and a virtual
clock (`installClock`), and `flight-waits-test.mjs` W4 already flies a pinned flight on it. Rewritten from #23's
specification, on the virtual clock, it takes under a second instead of 39 s in Firefox and 44 s in Chromium, and
nothing in it depends on the runner. `tests/pin.html` goes with it.

The rest stay, each for one reason: `upload` compares what two WebGL uploads put on the GPU; `dawn` reads a real
browser's picture loads, `decode()` and resource timing; `asdawn` measures CSS layout in pixels; `csp` needs the
browser's policy enforcement; `site-browser` and `phone-door` judge rendering, focus and `:focus-visible`;
`door-lows`, `flight-context-loss`, `docs-planet`, `docs-sky-portrait-live` and `freeze` need a WebGL context and a
page's own frames; `dropped-warning` uses the browser's HTML parse as its reference (2 s; it keeps its place in the
Chromium job, group `import`).

## 6. Coverage

The mechanism stays: Node coverage from `lint` (every run, whole) and Chromium's V8 coverage from `live:chromium`
(every shard's `browser-*.json`) are merged by the `coverage` job and held to `tools/ci/coverage-floors.json`.
`coverage-run.sh browser` goes; `coverage-hook.mjs` is loaded by `live-run.mjs` on every Chromium test, so no second
Chromium pass exists any more: the 18 min coverage pass is gone, and so are the two tests it left out (`dawn`,
`asdawn`: Firefox-only, their lines are Node-covered or small).

The `coverage` job runs `test-select.mjs --json` itself (same inputs, same answer) and `coverage.mjs` with the
selection:

- **Full run** (promotion, `LIVE_ALL`, a door or unmapped change): the ratchet as today. Below floor fails, a file
  with no floor fails, a floor whose file is gone fails; what could be raised is printed.
- **Partial run**: "gone" still fails (knowable from the tree). For a changed site file, every test the map links to
  it ran, so its measurement is complete and it is held to its floor (question 18); a false failure here means the
  map missed a test that covers the file, and the fix is the map, never the floor. Every other file is reported
  "not measured in full", never failed, and nothing is raised.
- `coverage.mjs` gains `--selection FILE`; its report says which mode it was in. A floor is never lowered to pass,
  in either mode, as the file's `about` says.

**Floors from CI, not three local runs.** `tools/ci/coverage-fetch.sh JOB_ID...` downloads a `coverage` job's
artifact (`glab job artifact`, the agent's own `GLAB_CONFIG_DIR`; read-only) into `coverage/ci-<id>/`;
`node tools/ci/coverage.mjs --raise coverage/ci-A coverage/ci-B coverage/ci-C` is unchanged: lowest of the runs
given, raise only. The three runs are the last three full runs: promotion pipelines, or `LIVE_ALL=true` runs of the
merge request by hand (about 11 min each, no local time). A new file's floor is taken the same way: its merge
request's first pipeline runs everything (the file was unmapped, or the map changed), the author runs two more with
`LIVE_ALL`, fetches the three, raises, commits. Question 20 is whether one run may do for a new file.

**Where the ratchet now bites.** On every full run; on partial runs only for the changed files. A loss that slips
past a partial run (a file whose coverage came from a test outside its group) reaches `dev` and is caught at
promotion, which then fails and sends the fix back to `dev`; `main` never takes it. The risk is accepted by the
owner's decision; question 18 is how much of it the changed-file rule takes back.

## 6a. Interfaces for batch 3

**`tools/ci/test-select.mjs --json`** also prints `changed`: the changed paths the selection was made from (`[]` when
no diff was taken: everything, or a push to `main`). So the output is `{"all": <bool>, "tests": [...], "changed": [...]}`.

**`node tools/ci/coverage.mjs [--selection FILE] [DIR]`** (FILE is `--json`'s output saved to a file; without
`--selection`, as today: a full run):

- Full run (`all` is true, or no `--selection`): the ratchet as today; the report's first line says `coverage: full
  run`.
- Partial run (`all` is false): first line `coverage: partial run (<n> changed paths)`. A floor whose file is gone
  fails as today. A measured file named in `changed` is held to its floor: below it fails with the line the full run
  prints, plus `(changed in this merge request: its group ran in full; if a test outside its group covers it, the map
  is wrong, not the floor)`. Every other measured file is printed `<file>: <percent>% (not measured in full; floor
  <floor>)` and never fails. A file with no floor is reported `NO FLOOR` and fails only when it is in `changed`;
  otherwise `(new file not in this change)` and it passes. `--raise` refuses a partial run's directory (exit 2:
  `coverage: --raise needs full runs`), reading the mode from a `selection.json` the `coverage` job saves beside the
  records.
- Exit codes as today: 0 pass, 1 a floor broken, 2 usage.

**`sh tools/ci/coverage-fetch.sh JOB_ID...`**: for each id, `${GLAB:-glab} api projects/ai%2Forbit-site/jobs/<id>/artifacts`
to a temporary zip, unpacked into `coverage/ci-<id>/` (emptied first); the job must be a `coverage` job's: its
archive holds `coverage/node/` and `coverage/selection.json` saying `all` true, else the script fails naming the id
and what was missing (`not a full run` / `no node coverage`). `GLAB` names the command for a test's stub. Prints the
folders made, then the `--raise` command to run on them. Uses the agent's own `GLAB_CONFIG_DIR` as the environment
has it; never a token argument.

**`sh tools/ci/coverage-run.sh [check]`**: no argument is the full local run: `node-tests.sh` with Node coverage into
`$COVERAGE_DIR/node`, then `live-run.mjs chromium --all` with `COVERAGE_DIR`, then the check as a full run;
`check` as today; `browser` is gone (exit 64 with the usage).

**The `coverage` job** (stage check): `node tools/ci/test-select.mjs --json > coverage/selection.json`, then
`node tools/ci/coverage.mjs --selection coverage/selection.json coverage`; `allow_failure` removed; artifacts
`coverage/`, 7 days, so `coverage-fetch.sh` can take the last three full runs.

**Docs**: README's layout rows for `tools/ci/` and the coverage row, and AGENTS.md's coverage and journey rules, say
what this ADR says: merge requests run what changed, the journey is never optional on promotion, floors come from
three full CI runs fetched by `coverage-fetch.sh`, `journey-local.sh --all` is the full local run.

## 7. Local commands

- `sh tools/ci/journey-local.sh [--browser firefox|chromium] [--changed | --all | TEST...]`: the same
  `live-run.mjs` CI runs, on the Playwright `journey-local.sh` already finds; no argument means `--changed`
  (the selection against `dev`, printed first); `--all` is the gate's full run. Firefox headed under Xvfb with
  software GL as now. `journey-local-test.sh` is rewritten to the new specification (it stubs `xvfb-run` and reads the
  exact commands, so it cannot survive the change).
- `sh tools/ci/coverage-run.sh`: a full local run (Node tests, then `live-run.mjs chromium --all` with the hook, then
  the check); `coverage-run.sh check` as now; `browser` goes. `COVERAGE_DIR` as now.
- `sh tools/ci/coverage-fetch.sh JOB...` then `node tools/ci/coverage.mjs --raise DIR DIR DIR`: floors from CI.
- `node tools/ci/test-select.mjs [--base REF] [--json]`: what a change selects and why, for a look before pushing.
- README's layout table, the coverage paragraph and AGENTS.md's coverage and journey rules change to match.

## 8. Expected times (estimates)

From pipeline 2962 (2026-10-24; `live:journey` job 39237, `lint` job 39235), one run on a shared runner; the times
move by a third between runs. Seconds per test, Firefox / Chromium: journey 48/45, upload 9/4, pin 39/44 (goes),
site-browser 85/118, phone-door 63/58, door-lows 172/275, flight-context-loss 110/177, csp 67/60, dawn 100/-,
asdawn 111/-, docs-planet -/135, docs-sky-portrait-live -/457, freeze -/205, dropped-warning -/2. Job setup about
15 s; a browser launch 3-5 s per test today.

| Pipeline | Longest job | Wall time |
| --- | --- | --- |
| Today, any merge request | `live:journey` 42-45 min after `lint` 5 min | 48-50 min |
| Promotion (everything) | `live:chromium` shards: about 1,525 s over 3, the slowest 8-9 min (docs-sky-portrait's); `live:firefox` 765 s over 2, 6.5 min; `lint:test` 7.5 min; `coverage` 1 min after Chromium | about 10-11 min |
| Docs-only, `*.md`, `docs/**` | `lint` 3 min; every other job selects nothing | about 3.5 min |
| `home.js` | journey + site-browser: Firefox 133 s, Chromium 163 s | about 4 min (`lint` is the floor) |
| `pads.js` or the nightly import (`docs`) | journey + site-browser + csp: Firefox 200 s, Chromium 223 s | about 5 min |
| `journeys.js` (`flight`) | Chromium: journey, flight-context-loss, docs-planet, docs-sky-portrait, 814 s over 3 shards, the slowest 7.6 min | about 9 min |
| `main.js`, `site.css`, `index.html` (`page`) | everything but the three harness tests: Chromium about 1,520 s over 3 | about 10 min |
| A door change | everything | as promotion, 10-11 min |
| Firefox-worker's branch (door, fonts, vendor) | everything | as promotion |

The target of about 10 minutes for an ordinary merge request is met with room for the common cases and only just
for `page`; the `page` group is where the map's granularity is a dial the owner can turn later (section 9).

## 9. Risks

- **A change breaks a page through an unmapped path.** The map is coarse on purpose (`page` runs nearly everything)
  but a rule in `site.css` that `home.js` relies on, or a picture under `assets/img/door/` the live door reads, can
  slip a merge request. Every such slip is caught at promotion, before Pages: the cost is a failed promotion and a
  fix on `dev`, not a broken site. The lint cannot judge granularity; review can, and `test-select.mjs` prints its
  reasoning in every job log so a too-small selection is visible.
- **The ratchet only on full runs** (section 6): a coverage loss can reach `dev`. The changed-file rule takes most of
  that back; the rest waits for promotion.
- **Green jobs that ran nothing.** A docs-only merge request shows five green live jobs. Each says "0 of N selected"
  in its log and the `coverage` report says "partial: no browser test ran"; question 16 can remove them.
- **Chromium now gates** (question 19): Chromium-only flakes (site-browser B7) fail merge requests; `gates` per test
  is the valve, and a test on it needs an issue, never a permanent exemption.
- **Shard balance** depends on `seconds`, which go stale; only time suffers. The build prints each shard's planned
  and real time so the field can be refreshed from a log.
- **Runner concurrency**: eight jobs at once on promotion; a lane that holds fewer queues them.
- **Merge results are not tested on CE**: a merge request's tests run on its source head, not the merged tree.
  Today's gate has the same gap. Since ai/agent-infra#113 the push to `dev` runs the fast checks only (answer 53a),
  so the merge request's own pipeline, on its source head, is the one full run, and no test sees the merged tree
  before promotion runs everything; the landing push's secret and personal-details scans do see its merge commit
  (corrected, #138: this said the push pipeline on `dev`, question 17, saw it; corrected for answer 53a, which
  replaced "starts no pipeline").
- **The map's own change runs everything**, so a one-line map edit costs a full run: that is the fail-safe working,
  not a fault.

## 10. What cannot work exactly as decided

- `rules:changes` cannot express "a file not in the map runs everything": GitLab's rule only lists paths that
  trigger. The decision is delivered by `test-select.mjs` (rule 3) at run time and by the lint, which refuses an
  unmapped file, so the YAML never needs the negative.
- GitLab's native way to decide a job list per merge request, a generated child pipeline, is refused by the ci-split
  lint (a job in a child pipeline escapes the token check, #52); it is not used, and the lint is not loosened.
- "Browsers side by side, each in its own job" holds; a browser's job is itself split into shards, because a single
  Chromium job is 26 min (docs-sky-portrait-live alone is 7.6 min) and would miss the target on promotion.

## 11. Build, in three batches, each tests first

Line counts are rough, tests included. Each batch is one merge request into `dev`, selected by the map once it
exists (the first batch's own paths are in `all`, so it runs everything).

**Batch 1: the map, the selection, the lint (about 900 lines).** Tests first, from this ADR: `test-select-test.mjs`
(the four rules, deletions, a test's own file, `none`, promotion and `LIVE_ALL`, zeros before-SHA, a base ref) and
`lint-test.sh` cases for the `test-map` section (unmapped path, stale pattern, a test named twice or nowhere, `all`
with a test). Then `test-map.json`, `test-select.mjs`, `test-map-check.mjs`, the lint section; `pin` rewritten as a
Node test from #23 (`pin-test.mjs` in `node-tests.sh`, `tests/pin.html` removed). Nothing in CI changes yet; the
lint proves the map complete on the current tree.

**Batch 2: the jobs, the runner, the ports, the browser (about 950 lines).** Tests first: `live-run-test.mjs`
(sharding by seconds, `CI_NODE_INDEX`, `SITE` and `PW_WS_ENDPOINT` handed on, `gates`, exit codes, "0 selected"),
`live-lib-test.mjs` (free port, connect-or-launch), `journey-local-test.sh` rewritten. Then `live-lib.mjs`,
`live-run.mjs`, the five fixed-port tests and every test's `SITE` and `openBrowser()` (about ten lines each),
`journey-local.sh`, `.gitlab-ci.yml` (the two live jobs with `parallel`, `lint:test` and `lint:import` selecting,
`needs: []`, the `check` stage), the `coverage` job in report-only form so the pipeline is whole. CI is its own
test: the batch's pipeline runs everything (its paths are in `all`), and one `LIVE_ALL` run on a docs-only commit
shows the empty path.

**Batch 3: coverage (about 450 lines).** Tests first: `coverage-test.mjs` cases for `--selection` (full, partial
with a changed file below its floor, partial with an untouched file below, gone), `coverage-fetch` against a stub.
Then `coverage.mjs`, `coverage-fetch.sh`, `coverage-run.sh`, the `coverage` job gating, README and AGENTS.md. The
floors file is untouched: nothing is lowered, and the first three promotions give the artifacts to raise from.

About 2,300 new lines in all, against the 15,000 ceiling.

## Questions for the owner

*Answered 2026-10-27 (owner): 16a, 17a, 18a, 19a, 20a.*

**16** How the live jobs decide to start.
16a (recommended) Always start and select inside the job: one map, the fail-safe in code, static YAML; a docs-only
merge request shows five green jobs of 15 s each.
16b Also generate `rules:changes` lists from the map into `.gitlab-ci.yml`, checked by the lint like the door's
markup (`--check`): no job at all for docs-only, at the price of a generator, a second place the map lives, and
about 150 more lines.

**17** Push pipelines on `dev` and `main`.
17a (recommended) `dev` selects against the push's range (the merged tree gets the merge request's own tests, the
one thing CE's merge request pipeline cannot see); `main` runs `lint` only (the promotion just ran everything on
`dev`'s head, and `main` differs by imported docs the lint checks).
17b Both select: `main` repeats the full run after every promotion, about 11 min more of runner time per release.
17c Both `lint` only: cheapest; the merged tree on `dev` goes untested until promotion.

**18** The ratchet on a partial run.
18a (recommended) Hold the changed site files to their floors (their whole group ran) and report the rest: most
losses are in the file that changed, and a false failure points at a hole in the map.
18b Report only on partial runs; the ratchet bites on full runs alone. Simpler, and a loss waits for promotion.

**19** Does Chromium gate?
19a (recommended) Both browsers gate, per test through `gates`; `site-browser` on Firefox only until B7 has an
issue and a fix. A Chrome-only break is a break for most visitors; today it is only a line in a log.
19b Chromium report-only, as today; the ratchet is all its run is for.

**20** A new file's floor.
20a (recommended) Three full CI runs as today's rule (the first pipeline plus two `LIVE_ALL` runs, about 11 min
each, no local time): a floor set on one lucky run fails the next promotion and cannot be lowered.
20b One run: fastest; `--raise` prints its warning and the author takes the risk.
