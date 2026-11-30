/*
 * Test for #181 (the flight waits out the 6 s opening before it is ready), written from the specification alone.
 * The flight's `flight: ready` waits on the world's warm({ prove: false }) (voyage.js, through journey.warm()). The door's
 * launch hurries the chores of the flight (hurryChores("flight")); the rest of the chores wait for the 6 s opening. The
 * flight's warm must not wait out that opening, and the flight still starts with the galaxy's stars on the GPU.
 *
 *   node tools/ci/flight-ready-test.mjs
 *
 * No dependencies and no browser. One fresh Node process a case (the chore queue lives for the life of the page): this
 * file again as `--child`, on a stub page whose fake WebGL2 context counts the large vertex-buffer uploads (the stars:
 * 48000 points; the only big bufferData on the page). Real timers; the opening is 6000 ms, the bound is 3000.
 *
 *   ready   hurryChores("flight"), then warm({ prove: false }): resolves in well under 6000 ms, with the stars on the GPU
 *   held    the same, and a chore tagged only docs and galaxy (as the galaxy's own shader compile is) has not run well
 *           into the opening (3000 ms), and has run once the opening is over
 *   docs    hurryChores(["flight", "docs"]) (the docs' journey): the warm resolves with the stars on the GPU
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const INDEX = "../../assets/door/index.js";
const CHORES = "../../assets/door/chores.js";
const OPENING = 6000, BOUND = 3000;

if (process.argv[2] === "--child") {
  const how = process.argv[3];                 /* "ready" | "held" | "docs" */
  let bigBuffers = 0;
  const any = () => new Proxy(function () {}, {
    get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : k === "then" ? undefined : any()),
    set: () => true,
    apply: () => any(),
  });
  const glBase = {
    RGBA: 1, UNSIGNED_BYTE: 2, RENDERER: 0x1f01,
    isContextLost: () => false,
    getError: () => 0,
    getExtension(name) {
      if (name === "WEBGL_lose_context") return { loseContext() {} };
      if (name === "WEBGL_debug_renderer_info") return null;
      return { COMPLETION_STATUS_KHR: 0x91b1 };
    },
    getParameter: () => "ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11 vs_5_0 ps_5_0)",
    getProgramParameter: () => true, getShaderParameter: () => true,
    getProgramInfoLog: () => "", getShaderInfoLog: () => "",
    getActiveUniform: (p, i) => ({ name: `u${i}` }),
    getUniformLocation: (p, n) => ({ n }),
    checkFramebufferStatus: () => 0x8cd5, FRAMEBUFFER_COMPLETE: 0x8cd5,
    readPixels() {},
    clientWaitSync: () => 1,
    getBufferSubData(t, o, out) { out[0] = 0; out[1] = 1; },
    bufferData(t, data) { if (data && data.length >= 100000) bigBuffers++; },
  };
  const gl = new Proxy(glBase, { get: (t, k) => (k in t ? t[k] : typeof k === "string" && /^[A-Z0-9_]+$/.test(k) ? 1 : () => any()) });
  const mkCanvas = () => {
    const c = {
      width: 300, height: 150, style: {}, id: "", setAttribute() {}, remove() {}, addEventListener() {}, removeEventListener() {},
      getContext(kind) { return kind === "webgl2" ? gl : any(); },
    };
    return c;
  };
  const stubEl = () => ({
    style: {}, classList: { add() {}, remove() {}, contains: () => false }, dataset: {}, setAttribute() {}, getAttribute: () => null,
    addEventListener() {}, removeEventListener() {}, clientWidth: 1280, clientHeight: 800,
    getBoundingClientRect: () => ({ left: 0, top: 0, x: 0, y: 0, width: 1280, height: 800, right: 1280, bottom: 800 }),
  });
  globalThis.document = {
    hidden: false, baseURI: "http://localhost/", body: stubEl(), documentElement: stubEl(),
    addEventListener() {}, removeEventListener() {},
    querySelector: () => stubEl(), querySelectorAll: () => [],
    createElement: () => mkCanvas(), createTextNode: () => any(),
  };
  globalThis.window = globalThis;
  globalThis.devicePixelRatio = 1; globalThis.screen = { width: 1280, height: 800 };
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => "" });
  globalThis.innerWidth = 1280; globalThis.innerHeight = 800;
  globalThis.addEventListener = () => {}; globalThis.removeEventListener = () => {};
  globalThis.requestAnimationFrame = (f) => setTimeout(f, 2);
  globalThis.cancelAnimationFrame = clearTimeout;
  globalThis.requestIdleCallback = (f) => setTimeout(f, 5);
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, key: () => null, length: 0 };
  globalThis.Path2D = class { constructor() { return any(); } };
  globalThis.ImageData = class { constructor() { this.probe = true; } };
  globalThis.createImageBitmap = async (src) => ({ width: 64, height: 64, probe: !!src.probe, close() {} });
  globalThis.fetch = async () => ({ ok: true, blob: async () => ({ size: 1 }) });
  console.info = () => {}; console.warn = () => {};

  const hostCanvas = () => ({ width: 300, height: 150, style: {}, parentNode: { insertBefore() {} }, getContext: () => any(), addEventListener() {}, removeEventListener() {}, setAttribute() {} });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = { error: null };
  try {
    const door = await import(INDEX);
    const { chore, hurryChores } = await import(CHORES);
    const d = door.createDoor({ typingWait: 0, flags: {} });
    const J = d.journey({ canvas: hostCanvas(), name: any(), dawnGlyph: () => null, duskGlyph: () => null, on: {} });
    let other = null;
    if (how === "held") { other = { ran: -1 }; chore(() => { other.ran = Math.round(performance.now() - t0); }, 0, ["docs", "galaxy"]); }
    const t0 = performance.now();
    hurryChores(how === "docs" ? ["flight", "docs"] : "flight");
    const w = Promise.race([J.warm({ prove: false }).then(() => "done", () => "rejected"), sleep(12000).then(() => "timeout")]);
    w.then((r) => { out.warmMs = Math.round(performance.now() - t0); out.r = r; out.stars = bigBuffers; });
    if (other) { await sleep(BOUND); out.otherEarly = other.ran; await sleep(OPENING + 1500 - BOUND); out.otherAtEnd = other.ran; }
    await w;
  } catch (e) { out.error = String(e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : e); }
  process.stdout.write("RESULT " + JSON.stringify(out) + "\n");
  process.exit(0);
}

let failed = false;
const check = (name, ok, detail) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${detail}`);
  if (!ok) failed = true;
};
const run = (how) => {
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--child", how], { encoding: "utf8", timeout: 60000 });
  const line = (r.stdout || "").split("\n").find((l) => l.startsWith("RESULT "));
  if (!line) return { error: `the child printed no result (exit ${r.status}): ${(r.stderr || "").split("\n").slice(0, 3).join(" | ")}` };
  return JSON.parse(line.slice(7));
};

{
  const r = run("ready"), e = r.error ? `; ${r.error}` : "";
  check("ready: after hurryChores(flight) the flight's warm resolves without waiting out the opening, with the stars on the GPU",
    !r.error && r.r === "done" && r.warmMs < BOUND && r.stars >= 1, `${JSON.stringify(r)} (want done, under ${BOUND} ms of the ${OPENING} ms opening, 1 or more star buffers uploaded)${e}`);
}
{
  const r = run("held"), e = r.error ? `; ${r.error}` : "";
  check("held: a chore tagged only docs and galaxy is still held when only the flight is hurried, and runs once the opening is over",
    !r.error && r.otherEarly === -1 && r.otherAtEnd >= OPENING - 200, `${JSON.stringify(r)} (want not run by 3000 ms, run at or after ~${OPENING} ms)${e}`);
}
{
  const r = run("docs"), e = r.error ? `; ${r.error}` : "";
  check("docs: the docs' journey (flight and docs hurried) gets the stars", !r.error && r.r === "done" && r.stars >= 1, `${JSON.stringify(r)} (want done, 1 or more star buffers uploaded)${e}`);
}
process.exit(failed ? 1 : 0);
