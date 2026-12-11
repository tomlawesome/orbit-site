# Capabilities: shipping the best version each machine can carry

The goal: find, reliably and within the first quarter second, the highest-quality version of the door that this
machine and browser can run smoothly, and ship exactly that. Never a stutter to find out; never something shown
and then taken away.

(Decided 8 October 2026, from the measurements below. The code that follows it: `assets/door/capability.js`, which
every other module reads its level from; nothing decides on its own.)

## Two rules

1. **Prove before you show.** Every step up the ladder is measured first, unseen (a compile timed under the loading
   ring, frames drawn into an off-screen target). The visitor only ever sees a level that has already passed.
2. **Probe before you pay.** Cheap checks come before expensive work: a compile's duration before the next compile, a
   small synthetic draw before megabytes of maps are fetched or uploaded.

Uploads during the door's reveal are bounded per frame: one band of a picture, under ~5 ms (assets/door/upload.js). The
`reveal:` line in the console measures them: how many ran, and the reveal's longest frame gap.

## What a browser can tell us

| Signal | How good | When known | Used for |
|---|---|---|---|
| Screen size, pixel ratio, window size | exact | 0 s | map tier (lights strip 120/180/240 px a degree), drawing density |
| Whether shaders compile in the background (`KHR_parallel_shader_compile`) or on the page's thread (Firefox) | exact | 0 s | where compiles may happen: anywhere (background) or only under the ring (page thread: a compile stalls everything, the compositor's animations included); or, on the page thread, in a worker (see "A worker's compile", below) |
| WebGL2, float render targets, anisotropic filtering | exact | 0 s | whether the live door is possible at all |
| Reduced motion, save-data, battery saver (where exposed) | exact where present | 0 s | still door; no sharp strip |
| GPU name (vague on Firefox), memory class (Chrome/Edge only), cores (capped) | hints only | 0 s | tie-breakers, never a decision |
| **Compiler speed**: the probe shader's compile time | measured | ~0.1 s | predicts every later compile (the laptop's compiler was 3x the desktop's on each shader) |
| **GPU speed**: the probe shader drawn four times into 512x512, read back | measured | ~0.15 s | predicts ms per million pixels, scaled to this screen's band |
| The real compiles and draws, timed as they happen | measured | 0.5 s on | confirmation; the real measures still gate every step |

## The probe (step one, before the ring turns; the live door's alone)

Since #2 (ADR-0002) the probe runs only for the live door (`?door3d`) and only where the GPU gate accepted the page
(`assets/door/fitness.js`, `gpu()`: one WebGL2 context asked with `failIfMajorPerformanceCaveat`, a software renderer
refused). It is measured on that gate's context, which it leaves as it found it. Without `?door3d`, or on a refused page,
it makes and draws nothing and the level is 0. Below, as it was measured:

One context (the gate's, which also says whether compiles are in the background), one shader of known moderate size, a few thousand
characters of the same arithmetic and texture reads the Earth does. Compile it, timed: on a page-thread compiler a
stall of 50-150 ms while nothing moves yet. Draw it four times into a 512x512 target with a read-back, timed. Two
numbers: compile ms (predicts the ring budget) and ms per million pixels (predicts frame cost). Then release what it
made. Calibration points from the real shaders: see the measurements.

As built (`assets/door/capability.js`, `probe()`, 8 October 2026): where compiles are in the background the probe is
compiled twice (salted, two programs) and the second is the one timed, since a fresh context's first compile is
3-5x the rest on Safari; on the page's thread once, since each is a stall. The result is kept in `localStorage` for
**7 days**, keyed by the user agent, the screen's width and height and the pixel ratio, and while it is that fresh
the probe is skipped altogether (the console says `stored` instead of `fresh`). Only a probe that worked is kept.
`doorWeight()` turns it into the door's weight: the rich Earth predicted at ms per Mpx × the band's Mpx × 0.55,
"rich" at 24 ms or less, "both" (lean first, rich tried by the ladder) at 40 or less, "lean" above; no probe, "both".
`level()` turns it into the level (the ladder, below), once a page view, and the console says which and why on every
page: `level 0: still (compiles stall the page; probe 197 ms)`, `level 2: live rich (predicted 12 ms of 40, background
compiles)`. (*Superseded 2026-10: the first example is out of date; a page-thread compiler now gets `level 1: live lean
(compiles stall the page; probe 197 ms: lean, after the ways in)`.*) `liveDoor()` is the one test every module asks:
`?door3d`, and level 1 or 2.

## The ladder

| Level | What ships | Proof required, in order |
|---|---|---|
| **0 Still** | the baked door (`assets/door/img/dawn/dawn.webp`, 3200x720 from the NASA sources: static Earth, static clouds, high fidelity) and its picture planets; the flight with its classic Earth (the lighter, pre-slab shader); the dives and planets as before the live door | none: the floor, always ready. Chosen where there is no WebGL2 or the probe failed; with reduced motion or save-data; where shaders compile on the page's thread (the probe's `background` false: each compile stalls the page, so the live door's could go nowhere but under the ring, and its loops would then run beside a page that stalls on every later compile); or where the probe predicts a lean frame over 16 ms. Nothing of the live door is compiled or made |
| **1 Live lean** | the live Earth with flat clouds, turning slowly; sphere and world planets; the flight's lean Earth (the rich one never compiled); near maps, the small lights strip and the device's own faded in | compiles in the background; the probe's ms per million pixels, scaled to the band, predicts lean <= 16 ms a frame and rich over 40, *before* the maps are fetched; then the first lean frame drawn unseen and measured (drawn coarser, to half, if over 40 ms) before it is shown; the world planets start only once that measure is taken |
| **2 Live rich** | the cloud slab (dawn.py's physics); the device's sharp lights strip, faded in | as 1, with the rich predicted <= 40 ms; the weight then by the same prediction (`doorWeight`): the rich alone at 24 ms or less, its first frames drawn unseen and measured, kept at 40 (coarser first, to half), else the lean one made and shown instead; "both" at 40 or less, the lean shown first as at 1 and the rich tried after (that measure is on the shown canvas) |

*Superseded 2026-10: the ladder above sends a browser that compiles on the page's thread (Firefox) to level 0. Now
`assets/door/capability.js` gives it level 1, the lean door, started late (`lateDoor`) once every way in is open, and
what is called "classic" above is now called "lean". See PERFORMANCE.md, "The live door late, where compiles stall the
page".*

`?level=0`, `?level=1` or `?level=2` in the address replaces the rule's choice of level (the console then says `level 2:
live rich (?level=2)`), but only under `?door3d` and once the GPU is accepted and the probe has worked: without those
there is no probe, the level is 0 and `?level=` changes nothing. It never grants the GPU. Under save-data the probe
never runs (`capability.js` asks the GPU for nothing there), so `?level=` is ignored and the level is 0. Where the probe
has run, it beats reduced motion, a lean frame predicted over 16 ms and page-thread compiles. At level 2 `&rich` and `&lean` still force
the weight, at level 1 the weight is lean whatever they say.
`?fit=skip` does not run the flight world's speed test and takes the world as fit (`flight world: on (fitness skipped)`), with the drawing size fixed at its floor (0.4), no measure and no resize by frame time, so a tool's pictures do not depend on the runner's speed (#196); for CI tests on software GL, where frame times prove nothing. It grants no GPU.
While the live door is tried it is drawn only with `?door3d`: without it every level ships the still door, and the
level line is all that changes.

Continuous knobs inside a level, all by measure: drawing density (down to 0.5x), the world planets at half scale,
the lights strip tier by screen.

No browser is named in the rules. The names only explain where a machine lands.

## Where the machines we have measured land

| Machine | Browser | Probe-equivalent facts | Level |
|---|---|---|---|
| Desktop, high-end discrete GPU, 3840x2160 at 1.5x | Edge | compiles in background; lean 13-16 ms at 3.3 Mpx | 2 |
| Desktop, high-end discrete GPU | Firefox | page-thread compiles: install world 0.5-1 s, door lean 0.37-0.41 s, rich 0.5-0.7 s, flight ~1.9 s classic / 3.1 s with the slab Earth; lean 4-7 ms | 0: compiles stall the page (`?level=2` shows the live door) |
| Laptop, integrated GPU, 1920x1080 at 1.25x | Edge | compiles in background (install 1.4 s, flight 1.8 s, galaxy 0.4 s); lean 18 ms a frame; uploads and first draws ~5 s after the reveal | 1 or 2 by the prediction; its runs predicted the rich at 23-25 ms of 40: 2 |
| Laptop, same | Firefox | install 1.6 s, flight 3.1 s, door 0.4 + 0.7 s, planets 0.24, galaxy 0.18: 6.2 s of compiles, each a stall; lean 11 ms, rich 23 ms, world planets 11.9 ms (halved) | 0: compiles stall the page |
| Phone, high-density screen (drawn at 2x) | Safari | WebGL2, float targets, compiles in background (130-170 ms each); lean 3.3 ms, rich 5.7 ms at 0.48 Mpx; uploads in tens of ms; frames at 30 a second during the test (a power-saving mode?) | 2 |
| Second laptop, 2x screen, 8 cores | Safari | compiles in background (150-167 ms each; the very first compile of the context 503 ms, see below); probe 10.2 ms per Mpx, as fast as the desktop; lean 4.3 ms, rich 6.7 ms at 2.06 Mpx; uploads 5-47 ms; frame gaps 20 ms around the rich compile | 2, the most headroom measured |

Readiness measured on 8 October 2026 (cold, private window), after the ordering work: desktop Edge ways in 5.3 s,
button 6.0 s; desktop Firefox 8.7 s / 9.3 s (before compiles were moved under the ring); laptop Edge 8.6 s / 9.5 s;
laptop Firefox 15.4 s / 16.1 s. The flight's compile grew from ~1.9 s to 3.1 s on Firefox with the slab Earth: level
0 restores the classic Earth to the flight.

*Superseded 2026-10: the Firefox rows above (level 0) and the sentence about level 0 and the classic Earth predate
the late lean door: Firefox now lands on level 1. See PERFORMANCE.md, "The live door late, where compiles stall the
page", and `assets/door/capability.js`.*

## Testing across devices

The tests live at `tests/` (`https://tomlawesome.github.io/orbit-site/tests/`): eight small tests, one task each, and a
runner that runs them all and copies one report: `machine` (what the browser says, WebGL2 and its extensions, the GPU's
name), `compile` (the probe shader and the real door and flight Earth shaders, salted against the shader cache),
`draw` (the probe at 512x512 for ms per million pixels, then the real lean and rich door shaders at this screen's own
band with maps of noise so every path runs), `upload` (maps of the site's sizes put on the GPU with their mipmaps), `upload-bands` (a map put on
the GPU in bands as the site does, against whole: 0 bytes apart is the pass),
`stall` (a spinner turns while the rich shader compiles: the frame gaps, and the eye's verdict on the spinner),
`worker` (whether a worker can compile a shader without the page standing still), and
`network` (two of the maps fetched fresh). Numbers from each device go into the table above. A laptop's power state changes everything: the laptop on battery
compiled the probe in 315 ms and drew the rich door at 24 ms a frame, on mains 197 ms and 11 ms. Say which when
pasting a run, and compare runs in the same state only (or against the probe in the same run).

A readout page (`?probe` in the address; not built yet, the console's lines are the readout for now) that runs the probe and prints its report on the screen as well as the
console (phones have no console to hand), as copyable text: browser class, screen, extensions, compile ms, ms per
million pixels, the level chosen and why, and then the real measures as they come. The same lines are printed on the
normal door (`orbit · …`). Devices to hand: the desktop (Edge, Firefox), the laptop (Edge, Firefox), one WebKit phone;
no WebKit desktop of our own (a friend's Mac can be asked). The probe page must work on a phone, and its report must
be short enough to paste from one: a friend with a Mac should be able to open the link and send back the text.

## Measured with the tests (8 October 2026)

| | Desktop, high-end discrete GPU (1920x1080 at 1.25x, reduced motion on) | Laptop, integrated GPU, 1920x1080 at 1.25x |
|---|---|---|
| Compile, Firefox (each a stall): probe 2k / door lean 16k / door rich / flight head 28k / flight rich | 199 / 279 / 439 / 346 / 537 ms | 317 / 457 / 772 / 583 / 934 ms |
| Compile, Edge (background, same programs) | 200 / 286 / 450 / 398 / 543 ms | 308 / 421 / 1039 / 777 / 1393 ms |
| Trivial program / probe rolled (the real shaders: no gain, see below) | not yet measured | 8-13 / 129 ms (Firefox); 9-13 / 124 ms (Edge) |
| Draw at this band (0.83 Mpx): probe ms per Mpx / door lean / door rich | 9-13 / 1.7-2.0 / 4.7-4.8 ms | 40-48 / 9.6-12.7 / 22-24 ms |
| Upload 4096x2048 with mipmaps | ~50 ms | ~70-130 ms |
| Stall of the page for the rich compile, Firefox | 445 ms | 520 ms |

**WebKit, both devices (8 October).** The phone: compiles 130-170 ms each in the background (probe 168, the
salted probe again 88), lean 3.3 / rich 5.7 ms at 0.48 Mpx, uploads <= 45 ms. The Safari laptop,
at 2x: probe 503 ms then 91; door lean 152, rich 167, flight head 151, rich 166 ms; probe 10.2 ms per Mpx;
lean 4.3 / rich 6.7 ms at the band's 2.06 Mpx (first frames 96 and 110 ms); uploads 5-47 ms; rich compile 158 ms with
frame gaps of 20 ms either side; 40 Mbit/s. Two Safari habits to design for: the *first* compile of a fresh context is
3-5x the rest (503 vs 91 on the Safari laptop, 168 vs 88 on the phone), so the probe's second compile is the honest one and the
first is warm-up to be discounted; and "mipmaps 0 ms" every time means they are built lazily, on first use, so the
first draw of a real shader carries ~100 ms there (which the unseen proving draw absorbs, as it should).

**The finding, corrected twice: a program's fixed cost is ~10 ms; the rest grows faster than its size, and it is not
the loops.** A trivial program compiles in 8-13 ms on the laptop. The 2k-character probe takes 315 ms with its loops
countable and 129 ms with them rolled (a uniform, always 0, in each count), drawing at the same speed: true of the
probe, whose cost is one nested loop. Done to every loop in the site's shaders (8 October, measured the same day
against the unchanged probe in the same run), the real shaders gained nothing: the rich door 2.4x the probe before,
2.5x after; the flight head 3.2x and 3.0x. Taken out again. What is known to hold: a big shader costs more than its
parts (the flight's effects, measured one at a time, add to more than the whole), so splitting a program saves time
and merging costs it, and the only lever left on a slow compiler is less code before the door (the ladder).

**What it implied, before the loops were measured:** fewer programs, same picture. (Status as of 8 October 2026; see
PERFORMANCE.md. Built on the belief above that the count was the cost; the count turned out to cost ~10 ms a program,
so this bought little on Windows, and the rolled loops are what bought the compile time.)
- **Done.** The flight's two bloom passes and film become one program with a mode switch (saves two compiles). The
  install/information world's the same (two more).
- **Done.** The live door compiles rich only, when the probe says rich fits; lean only otherwise (saves one). Between
  the two ("both") it is as before: lean first, rich if the ladder finds room. The lean one is compiled after a rich
  start only if the rich one is still over budget at half density.
- **Done**, the second way: the cloud field and glow passes are folded into the rich Earth's own program (saves both,
  in the door's context and in the flight's).
- **Deferred** to a later build: the planets compile once (one context, the far half blitted). They still compile
  their one program twice.
- **Done** for the docs' galaxy where compiles are in the background: it is compiled before the live door's
  own chore (`assets/door/chores.js`, `ORDER`: the galaxy ranks ahead of `"door"`), not after the door is live. On the page's thread it stays under the ring (there is no better slot). The flight's rich overlay
  is compiled only where the door's weight needs it: in place of the lean one where the door is rich, as before where
  it is "both", never where it is lean.
On the laptop that is roughly 1.5-2 s less under the ring on Firefox, and on Edge the same work off the background.

**A worker's compile (8 October, the `worker` test, laptop on mains).** A WebGL2 context in a worker (OffscreenCanvas)
compiles the same sources as the page does: Firefox probe 175 / rich door 455 / flight head 525 ms, Edge about the
same. What the page feels meanwhile differs by browser, and the answer settles the design for each:
- *Firefox.* While the worker compiles, the compositor's animations (a CSS spinner, the ring) and the page's own
  frames (2D canvas, DOM) stay perfectly smooth: 16.7 ms gaps through every compile, the Firefox Profiler's
  Compositor and Renderer tracks unbroken. But any WebGL the page draws during the compile stalls for the compile's
  length (the GPU process serves one at a time; the page's canvas cannot present): 433 and 517 ms gaps with a triangle
  on the page. And the worker's compile warms nothing: the same source compiled on the page afterwards costs the
  full 184 / 476 / 532 ms (no shared program cache). So on Firefox a worker only helps if everything WebGL is compiled
  *and drawn* in the worker, and the page draws no WebGL of its own while a compile is running.
- *Edge.* A worker's compile stalls the page's frames and the spinner for the compile's length, polling the
  completion flag or not (150-517 ms gaps; by eye both stalled), while the page's own compiles, polled, stall nothing.
  And its GPU process shares one program cache across contexts: the same source on the page afterwards costs 3 / 8 /
  11 ms. So on Edge the worker is no use for smoothness (the page path already has it) and only a cache-warmer, which
  the page's background compiles already are. Edge keeps the page path.
- *Safari (a real phone, 22 October 2026).* A worker has WebGL2 there and its compiles run in the background: probe
  315 ms (page drawing 2D) / 259 ms (page drawing WebGL too), rich door 338 / 333, flight head 332 / 336. The page's
  longest frame gap meanwhile was 34 ms with 2D and 74 ms with its own WebGL (idle: 37 / 41 ms), and the animations
  looked smooth. The same source compiled on the page afterwards cost probe 4 ms, rich door 12, flight head 14: a
  worker's compile warms the page's, as on Edge. The `stall` test (the page's own compile of the rich door, with the
  page's loop running), twice: 550 and 398 ms in the background, frame gaps 33 / 29 ms before and 34 / 34 after, the
  spinner turning throughout. So Safari has no compile freeze to fix, keeps the page path, and gets no worker
  pre-warm (ADR-0004).
- *Chrome:* not measured on its own; it compiles in the background on the page like Edge, so the question is Firefox's.
- *Built for Firefox (#85, ADR-0004 6a).* On Firefox the flight and the docs galaxy are drawn in a module worker that
  owns both canvases (`?draw=worker|page` forces one; otherwise the rule in `fitness.js` `drawnAside()`), compiled
  there, so the page draws no WebGL while they compile. The install and info worlds are drawn in a second module
  worker by the same rule (#93, ADR-0004 6b; `assets/js/world-worker.js`), after which the page's WebGL context is let
  go. The page path is unchanged and every other browser keeps it. Pixel identity of the two paths is tested
  (`tools/ci/draw-pixels-test.mjs` for the flight, `tools/ci/world-pixels-test.mjs` for the worlds); how much smoother
  it is on a real desktop is not yet measured (the owner's M3 and M4 runs, ADR-0004 6a.10 and 6b.10), so no number
  here is for the worker path.

**Calibration from the probe:** lean ≈ 0.18-0.25 of the probe's ms per Mpx (the Safari laptop 0.20), rich ≈ 0.3-0.55 (the Safari laptop 0.32, the PCs 0.45-0.55); a compile ≈ the
probe's compile time scaled by the shader's rolled size (the per-character rule from before the loops were rolled no
longer holds; to be re-fitted from the next laptop run). Firefox's GPU name is made up ("GTX 980",
"R9 200 Series"); Edge's is real.

## Open questions

- Whether the worker path makes the ring and the reveal smooth on a real Firefox: the flight and the docs galaxy are
  drawn in a worker there now (#85), and the install and info worlds too (#93); the owner's runs are to come
  (ADR-0004 6a.10 and 6b.10).
- Whether level 1 on a weak GPU keeps the world planets (two world draws a frame) or only the spheres.
- Calibration of the probe against the real shaders: four points (the desktop, the laptop, the phone, the Safari laptop);
  rich's ratio spreads 0.3-0.55, so the real rich measure, unseen, stays the gate and the probe only decides whether
  to try it.
