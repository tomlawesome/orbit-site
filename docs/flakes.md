# Flakes

A check that failed and passed again on unchanged code. One heading per flake, one line per sighting
(`date · commit · job · symptom`); the third line files the issue and quarantines the check. `tools/ci/flake-gate.sh` enforces this in CI (#106).
A fixed flake's heading comes off with the fix; its issue, if any, and git history keep the record.

## Docker image pull from the dependency proxy: not found

- 2026-10-12 · 0acc271 (and 3 other Renovate heads) · pipelines 2547-2550 lint · node:22-bookworm digest "not found" from the dependency proxy; 2547 passed on retry 2026-10-13

## site-browser B7, Chromium: the install page's second dive is still flat

- 2026-10-23 · d4662e0 · coverage-run.sh site-browser, Chromium, agent host · lit false, flat true after ~10 s (a pass takes 36-39 s); failed 3 runs in a row, then passed 3 of 3 on the same code; Firefox, which gates it, passed in journey-local.sh
- 2026-10-27 · a621f59 · site-browser-test.mjs alone, BROWSER=chromium, headless with no xvfb or software GL (sixth audit's engines pass), agent host · lit false, flat true; 'formed' after 31 frames; passed 9 of 9 on the rerun under xvfb with software GL, as journey-local.sh runs

## journey L1, L2 #116, Chromium: "the gate waits for the world and the flight, then flies; nothing is stored under fit=skip" (preview): the gate's click times out

- 2026-11-05 · 0ad4298 · journey.mjs, Chromium, agent host (load average about 70), 5th of 5 runs · locator.click: Timeout 30000ms exceeded; passed in runs 1-4 on the same code, and in 5 of 5 at 4x CPU throttling straight after

## journey L6 #116, Chromium: "the docs' Back is closed until the flight is ready, then opens" (preview): the descent never shows the dawn

- 2026-11-05 · 0ad4298 · journey.mjs, Chromium, agent host (load average about 70), 5th of 5 runs, the same run as L1, L2 · body classes seen: instrument, arrived, ready-flight, holding, withdrawing, dispersing, showwarp, at-door, lit; passed in runs 1-4 on the same code, and in 5 of 5 at 4x CPU throttling straight after
- 2026-11-24 · 3ecf0a1 · journey.mjs L6, second sighting, live:chromium 2/3, CI job 64233, MR !178 · failed once; the change touched only the names lint and its tests

## draw-live P2a, Firefox: "the real worker loads with no CSP violation, the flight is drawn in it and lands"

- 2026-11-05 · 5fb7428 · !120 pipeline 3690 live:firefox job 47094 (retry of 47071) · the flight never landed within 150 s (body classes stopped at holding/arming/showwarp); passed on the next retry (job 47105)
- 2026-11-21 · 4f3659a4 · !175 pipeline 5171 live:firefox 2/2 job 61996 · P2a failed; passed when re-run on the same code (job 62145)

## Runner interrupted mid-job (host)

- 2026-10-23 · 9e6311b · pipeline 2935, lint (job 38943) and lint:test (job 38944) · both stopped `runner_interrupted` at the same second (12:37:33 UTC), mid-test; passed on retry
- 2026-11-21 · d4f224fe · !160 pipeline 5121, lint:test job 61231 · "execution took longer than 1h0m0s" (job_execution_timeout); retried as job 61476, which passed

## draw-pixels P1a, Chromium: "fly(UP) at 2600: the worker's picture is the page's, pixel for pixel"

- 2026-11-08 · 00fa35be · pipeline 3802 live:chromium 3/3 job 48251 · 997,225 of 1,024,000 pixels differ between draw=page and draw=worker; P1b in the same run 0 differ; passed 3 of 3 on the same code with journey-local.sh, Chromium, agent host
- 2026-11-10 · 14f919ea · journey-local.sh earth-look draw-pixels, Chromium, agent host (load average about 49) · this time P1b ("demoFlight with two named households at 1500"): 997,701 of 1,024,000 pixels differ between draw=page and draw=worker; P1a in the same run 0 differ; passed 2 of 2 straight after on the same code

## door-lows L1, Chromium: "a lost context gives the door its Earth and limb pictures back"

- 2026-11-10 · 16b2cc87 · journey-local.sh door-lows, Chromium, agent host under heavy load · first run ran past a 190 s limit, second failed L1 ("canvas shows 0.365 of its box"), third passed on the same code; not run on the base (e97ceba2)

## journey, Firefox: console.error NS_BINDING_ABORTED from the driver's own worker script

- 2026-11-21 · 407cdcab · pipeline 5074 live:firefox 1/2 job 60756 · every step passed; the run failed on `console.error: [JavaScript Error: "NS_BINDING_ABORTED: " {file: "chrome://juggler/content/content/WorkerMain.js" line: 6}]`, logged by Playwright's Firefox driver rather than at a site address, with no failed site request; the same journey passed in Firefox on pipelines 5048 and 5062. Console errors now carry the step's name, so the next sighting names the step

## draw-pixels P1b, Chromium: "demoFlight with two named households at 1500: pixel for pixel"

- 2026-11-21 · d4f224fe · !160 pipeline 5121 live:chromium 3/3 job 61245 · failed in the same job (61245) as a freeze 5 failure (its heading is gone since #165: "the count sees the readying" saw 7 non-soft chores, wants 8); passed when re-run on the same code

## hurry, node: "control: hurryChores([flight, docs]) once: the docs and second flight chores are done at once"

- 2026-11-25 · 0e80520f · local `sh tools/ci/node-tests.sh` on a loaded host (load about 49) · flight-2 done 894 ms after the held chore, the others within 136 ms; passed when re-run on the same code

## scan:trivy: the vulnerability database download times out (host)

- 2026-12-07 · 79fd2f2b · !218 pipeline 6747 scan:trivy job 80942 · the download from mirror.gcr.io timed out after 5 minutes, before anything was scanned; passed when re-run on the same code (job 80969)

## Runner too slow preparing a container: the 5-minute scans time out (host)

- 2026-12-08 · 42760909 · !222 pipeline 6782, scan:gitleaks (job 81130) and private-details (job 81128) · both reached their 5-minute limit while the runner was preparing the container, before scanning; passed when re-run on the same code (jobs 81167, 81168)

## draw-pixels P1d [#196](https://gitlab.tomlawson.io/ai/orbit-site/-/issues/196), Chromium: "descend() at 1800: pixel for pixel"

- 2026-12-08 · a28e23c0 · !228 pipeline 6846 live:chromium 3/3 job 81719 · 985,917 of 1,024,000 pixels differ: the same moment, the worker's picture drawn at a lower resolution than the page's; P1d passed on the same code in job 81666 and again in job 81772

## freeze 11, Chromium: "journey.later: descend() before then drops it"

- 2026-12-08 · a28e23c0 · !228 pipeline 6846 live:chromium 3/3 job 81666 · the descent did not reach its farewell within 60 s (watched 63.7 s; it takes about 41 s on a quiet runner); runner load about 40; passed on the same code in jobs 81719 and 81772

## docs-sky-portrait-live, Chromium: "the run's deadline (900 s) passed"

- 2026-12-08 · a28e23c0 · !228 pipeline 6846 live:chromium 1/3 job 81664 · every case run had passed when the 900 s deadline stopped the run; runner load about 40; passed on the same code in job 81718

## lint:test runs past its one-hour job limit on a busy runner [#197](https://gitlab.tomlawson.io/ai/orbit-site/-/issues/197), [ai/agent-infra#170](https://gitlab.tomlawson.io/ai/agent-infra/-/issues/170) (host)

- 2026-12-08 · a28e23c0 · !228 pipeline 6846 lint:test job 81652 · stopped at 60 minutes, no case failed before the stop; passed on retry (job 81717, 54 minutes)
- 2026-12-08 · 52914f84 · !229 pipeline 6871 lint:test job 81821 · stopped at 60 minutes, one second after its last case passed
- 2026-12-08 · 52914f84 · !229 pipeline 6871 lint:test job 81916 · stopped at 60 minutes, no case failed; passed on retry once the runner was quiet (job 82048, 51 minutes)
