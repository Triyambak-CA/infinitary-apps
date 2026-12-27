// A throwaway reading: two integration cases on this branch and on main, side by side on one busy machine.
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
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
// Git as on a slow machine: each branch deletion holds .git/config.lock for 0.3 s before it deletes.
const shim = mkdtempSync(join(tmpdir(), "slow-git-"));
const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
writeFileSync(join(shim, "git"), `#!/bin/bash
if [[ "$3" == "branch" && "$4" == "-D" ]]; then
  common=$("${real}" -C "$2" rev-parse --path-format=absolute --git-common-dir)
  until ( set -C; : > "$common/config.lock" ) 2>/dev/null; do sleep 0.01; done
  sleep 0.3; rm -f "$common/config.lock"
fi
exec "${real}" "$@"
`);
chmodSync(join(shim, "git"), 0o755);

const all = [];
const once = (phase, tree, kind, n, slow) =>
  new Promise((done) => {
    const { NODE_OPTIONS: _node, ...env } = process.env;
    const args = ["node_modules/vitest/vitest.mjs", "run", "--project", "integration", "--maxWorkers=1", ...(kind === "combine" ? ["-t", "combines two parts begun", COMBINE] : [THREADS])];
    const run = spawn(process.execPath, args, { cwd: tree === "main" ? main : repo, env: { ...env, PROBE_N: String(n), ...(slow ? { PATH: `${shim}:${env.PATH}` } : {}) }, stdio: ["ignore", "pipe", "pipe"] });
    let said = "";
    run.stdout.on("data", (d) => (said += d));
    run.stderr.on("data", (d) => (said += d));
    run.on("close", (code) => {
      const cases = said.split("\n").filter((l) => l.startsWith("PROBE ")).map((l) => JSON.parse(l.slice(6)));
      const took = /Duration.*?\((.*)\)/.exec(said.replace(/\x1b\[[0-9;]*m/g, ""))?.[1];
      for (const one of cases) all.push({ phase, tree, kind, ...one });
      if (code || !cases.length) console.log(`PAIR ${phase} ${tree} ${kind} exit ${code} ${took} ${cases.filter((c) => c.state === "fail").map((c) => `${c.ms} ms: ${c.errors?.[0]}`).join("; ") || said.slice(-1500)}`);
      if (kind === "threads" && took) all.push({ phase, tree, kind: "threads", name: "file loaded and built, outside any limit", ms: Math.round(1000 * Number(/import ([\d.]+)s/.exec(took)?.[1] ?? (Number(/import ([\d.]+)ms/.exec(took)?.[1]) / 1000))), counted: 0 });
      done();
    });
  });
const quiet = async () => { for (const kind of ["combine", "threads"]) for (const tree of ["main", "branch"]) await once("quiet", tree, kind, 3); };
const slow = async () => { for (const tree of ["main", "branch"]) await once("slow deletion", tree, "combine", 3, true); };
const busy = async () => {
  const until = Date.now() + SPAN_MS;
  const jobs = [["main", "combine"], ["branch", "combine"], ["main", "threads"], ["branch", "threads"], ["branch", "combine"], ["main", "combine"]];
  let next = 0;
  await Promise.all(Array.from({ length: LANES }, async () => { while (Date.now() < until) { const [tree, kind] = jobs[next++ % jobs.length]; await once("busy", tree, kind, EACH); } }));
};
await quiet(); await slow(); await busy();
const groups = Map.groupBy(all, (r) => `${r.phase} | ${r.name.slice(0, 74)} | ${r.tree}`);
const at = (rows, key, q) => rows.map((r) => r[key]).sort((a, b) => a - b)[Math.min(rows.length - 1, Math.floor(rows.length * q))];
console.log(`PAIR cpus ${cpus().length} lanes ${LANES} ${execFileSync(real, ["--version"], { encoding: "utf8" }).trim()}`);
for (const [name, rows] of [...groups].sort()) console.log(`PAIR ${name} | n ${rows.length} | wall median ${at(rows, "ms", 0.5)} p90 ${at(rows, "ms", 0.9)} max ${at(rows, "ms", 1)} | counted median ${at(rows, "counted", 0.5)} max ${at(rows, "counted", 1)} | failed ${rows.filter((r) => r.state === "fail").length}`);
