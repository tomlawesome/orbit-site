/*
 * Test for orbit-site #189 step 1: translate-fixture.mjs exports quarantined(issue, name, fn), a block that runs fn like
 * T.attempt but whose failed checks (and throws) print "QUARANTINED FAIL <check> (<issue>, not gating): <detail>" and do
 * not set T.failed. Passing checks print ok as usual; checks outside the block still gate.
 *
 * Each case runs a small script as a child process, so T.done()'s process.exit can be observed.
 *
 *   Q1 a failing check inside: exit 0, the QUARANTINED FAIL line names the check, the issue and the detail
 *   Q2 a throw inside: exit 0, the line names the attempt and carries the message
 *   Q3 a passing check inside prints an ok line and no QUARANTINED line
 *   Q4 a failing check outside, after a quarantined block: exit 1
 *   Q5 a quarantined failure does not hide a later real failure (exit 1, FAIL line present)
 *   Q6 after the block T.check is normal again (T.failed set by a later failure; not by the earlier one)
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { T } from "./translate-fixture.mjs";

const fixture = fileURLToPath(new URL("./translate-fixture.mjs", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "quarantine-"));
let n = 0;
const run = (body) => {
  const f = join(dir, `case${++n}.mjs`);
  writeFileSync(f, `import { T, quarantined } from ${JSON.stringify(fixture)};\n${body}\nT.done();\n`);
  const r = spawnSync(process.execPath, [f], { encoding: "utf8", timeout: 20000 });
  return { code: r.status, out: (r.stdout || "") + (r.stderr || "") };
};
const has = (r, s) => r.out.includes(s);
const tail = (r) => r.out.trim().split("\n").slice(-3).join(" | ").slice(0, 300);

try {
  let r = run(`await quarantined("#189", "T49c", async () => { T.check("inner check", false, "boom detail"); });`);
  T.check("Q1 failing check inside: exit 0", r.code === 0, `exit ${r.code}; ${tail(r)}`);
  T.check("Q1 QUARANTINED FAIL line", has(r, "QUARANTINED FAIL inner check (#189, not gating): boom detail"), tail(r));

  r = run(`await quarantined("#189", "T49c", async () => { throw new Error("kaboom"); });`);
  T.check("Q2 throw inside: exit 0", r.code === 0, `exit ${r.code}; ${tail(r)}`);
  T.check("Q2 line names the attempt", has(r, "QUARANTINED FAIL T49c (#189, not gating): kaboom"), tail(r));

  r = run(`await quarantined("#189", "T49c", async () => { T.check("fine", true, "all good"); });`);
  T.check("Q3 passing check inside: exit 0", r.code === 0, `exit ${r.code}; ${tail(r)}`);
  T.check("Q3 ok line, no QUARANTINED", has(r, "ok   fine: all good") && !has(r, "QUARANTINED"), tail(r));

  r = run(`await quarantined("#189", "T49c", async () => { T.check("inner", false, "d"); });\nT.check("outer", false, "real");`);
  T.check("Q4 failing check outside after block: exit 1", r.code === 1 && has(r, "FAIL outer: real"), `exit ${r.code}; ${tail(r)}`);

  r = run(`await quarantined("#189", "T49c", async () => { T.check("inner", false, "d"); });\nT.check("later", false, "real failure");`);
  T.check("Q5 later real failure not hidden", r.code === 1 && has(r, "FAIL later: real failure") && has(r, "QUARANTINED FAIL inner"), `exit ${r.code}; ${tail(r)}`);

  r = run(`await quarantined("#189", "T49c", async () => { T.check("inner", false, "d"); });\nT.check("after ok", true, "x");\nconsole.log("FLAG " + T.failed);\nT.check("after bad", false, "y");\nconsole.log("FLAG " + T.failed);`);
  T.check("Q6 T.check normal after the block", has(r, "FLAG false") && has(r, "FLAG true") && has(r, "FAIL after bad: y") && r.code === 1, `exit ${r.code}; ${tail(r)}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
T.done();
