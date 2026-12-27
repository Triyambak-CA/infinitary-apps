// A throwaway reading: two integration cases on this branch and on main, side by side on one busy machine.
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
const repo = process.cwd();
const main = process.env.PAIR_MAIN ?? join(repo, "..", "main-pair");
const SPAN_MS = Number(process.env.PAIR_SPAN_MS ?? 11 * 60_000);
const LANES = Number(process.env.PAIR_LANES ?? cpus().length + 2);
const EACH = Number(process.env.PAIR_EACH ?? 6);
const COMBINE = "src/core/orchestrator/crewPrograms.test.ts";
const THREADS = "src/core/threadsEndIdle.integration.test.ts";
const git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: "inherit" });

if (!existsSync(main)) {
  git(repo, "worktree", "add", "--detach", main, "HEAD");
  git(main, "apply", "--whitespace=nowarn", join(repo, "tests/e2e/pair-main.patch"));
  symlinkSync(join(repo, "node_modules"), join(main, "node_modules"));
  execFileSync(process.execPath, ["scripts/generate-messages.ts", "--compiled"], { cwd: main, stdio: "inherit" });
}
const READING = `
import { beforeEach as probeEach } from "vitest";
probeEach((context) => {
  const clock = (globalThis as any)[Symbol.for("infinitary.unitLoadClock")];
  const began = performance.now(), counted = clock?.now() ?? 0;
  return () => {
    process.stderr.write("PROBE " + JSON.stringify({ name: context.task.name, ms: Math.round(performance.now() - began), counted: Math.round((clock?.now() ?? 0) - counted), state: context.task.result?.state, errors: context.task.result?.errors?.map((e) => e.message.slice(0, 120)) }) + "\\n");
  };
});
`;
for (const tree of [repo, main]) {
  for (const file of [COMBINE, THREADS]) {
    let text = readFileSync(join(tree, file), "utf8");
    if (text.includes("probeEach")) continue;
    if (file === COMBINE) {
      const was = 'it(\n    "combines two parts begun';
      if (text.split(was).length !== 2) throw new Error("the combining case reads otherwise");
      text = text.replace(was, 'it.each(Array.from({ length: Number(process.env.PROBE_N) }, (_, i) => i))(\n    "combines two parts begun');
    }
    writeFileSync(join(tree, file), READING + text);
  }
}
// Git as on a slow machine: a branch deletion holds .git/config.lock for 0.3 s before it deletes, and a
// branch's mark starts SLOW_MARK seconds late. Each deletion and each mark git refuses is logged.
const shim = mkdtempSync(join(tmpdir(), "slow-git-"));
const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
writeFileSync(join(shim, "git"), `#!/bin/bash
if [[ "$3" == "branch" && "$4" == "-D" ]]; then
  common=$("${real}" -C "$2" rev-parse --path-format=absolute --git-common-dir)
  until ( set -C; : > "$common/config.lock" ) 2>/dev/null; do sleep 0.01; done
  echo "deletion" >> "$SLOW_LOG"
  sleep 0.3; rm -f "$common/config.lock"
elif [[ "$3" == "config" && "$4" == branch.*.infinitaryTask ]]; then
  sleep "$SLOW_MARK"
  "${real}" "$@"; code=$?
  echo "mark $code" >> "$SLOW_LOG"
  exit $code
fi
exec "${real}" "$@"
`);
chmodSync(join(shim, "git"), 0o755);
const DELAYS = (process.env.PAIR_DELAYS ?? "0 0.1 0.2 0.3 0.5 0.8").split(" ");
const ROUNDS = Number(process.env.PAIR_ROUNDS ?? 3);
const once = (tree, delay) =>
  new Promise((done) => {
    const { NODE_OPTIONS: _node, ...env } = process.env;
    const log = join(shim, `${tree}-${delay}.log`);
    writeFileSync(log, "");
    const run = spawn(process.execPath, ["node_modules/vitest/vitest.mjs", "run", "--project", "integration", "--maxWorkers=1", "-t", "combines two parts begun", COMBINE], { cwd: tree === "main" ? main : repo, env: { ...env, PROBE_N: String(ROUNDS), SLOW_MARK: delay, SLOW_LOG: log, PATH: `${shim}:${env.PATH}` }, stdio: ["ignore", "pipe", "pipe"] });
    let said = "";
    run.stdout.on("data", (d) => (said += d));
    run.stderr.on("data", (d) => (said += d));
    run.on("close", (code) => {
      const cases = said.split("\n").filter((l) => l.startsWith("PROBE ")).map((l) => JSON.parse(l.slice(6)));
      const lines = readFileSync(log, "utf8").split("\n").filter(Boolean);
      const refused = lines.filter((l) => l.startsWith("mark ") && l !== "mark 0");
      console.log(`RACE ${tree} | mark ${delay} s late | rounds ${cases.length} failed ${cases.filter((c) => c.state === "fail").length} | wall ms ${cases.map((c) => c.ms).join(" ")} | deletions ${lines.filter((l) => l === "deletion").length} marks ${lines.filter((l) => l.startsWith("mark ")).length} refused ${refused.length} ${[...new Set(refused)].join(",")} | ${cases.flatMap((c) => c.errors ?? []).join("; ") || (cases.length ? "" : said.slice(-1500))}`);
      done();
    });
  });
const jobs = DELAYS.flatMap((delay) => ["main", "branch"].map((tree) => [tree, delay]));
await Promise.all(Array.from({ length: Number(process.env.PAIR_LANES ?? 3) }, async () => { while (jobs.length) await once(...jobs.shift()); }));
console.log(`RACE ${execFileSync(real, ["--version"], { encoding: "utf8" }).trim()} on ${process.platform}`);
rmSync(shim, { recursive: true, force: true });
