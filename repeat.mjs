// node repeat.mjs <with folder> <without folder> <seconds> <at once> <busy loops>
// Runs the script threadsEndIdle's "record's thread" case gives runAlone, with a stamp on stderr at each phase.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { availableParallelism, loadavg, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
const [withDir, withoutDir, seconds, atOnce, busy] = process.argv.slice(2);
const cap = 120_000;
const { startLoadClock, linuxDiskWaits } = await import(pathToFileURL(join(resolve(withDir), "tests/helpers/budgets.ts")).href);
const clock = startLoadClock(undefined, undefined, undefined, linuxDiskWaits());
function prepare(name, dir) {
const root = resolve(dir);
const test = readFileSync(join(root, "src/core/threadsEndIdle.integration.test.ts"), "utf8");
const source = /function everyOrderOfTwoAsks[\s\S]*?\n\}\n/.exec(test)[0];
const everyOrderOfTwoAsks = new Function(`${stripTypeScriptTypes(source)}; return everyOrderOfTwoAsks;`)();
const scratch = mkdtempSync(join(tmpdir(), "hang-probe-"));
const userData = join(scratch, "home");
mkdirSync(join(userData, "crewmates", "t1"), { recursive: true });
writeFileSync(join(userData, "firstmate.db"), "SQLite format 3\0");
writeFileSync(join(userData, "crewmates", "t1", "transcript.jsonl"), '{"line":1}\n');
const work = everyOrderOfTwoAsks(["list", "look", "bytes"],
  `new thread.LookThread(thread.recordPlaces(${JSON.stringify(userData)}, null), () => {})`,
  `(kind === "list" ? subject.list([]) : kind === "bytes" ? subject.bytes() : subject.look([], () => observe(name + " changed")))`,
  "subject.close()")
  .replace("cases += 1;", 'cases += 1; stamp("case " + cases);')
  .replace("await exited;", 'stamp("closing " + cases); await exited; stamp("closed " + cases);');
if ((work.match(/stamp\(/g) ?? []).length !== 3) throw new Error("the stamps did not land");
const script = join(scratch, "run.mjs");
writeFileSync(script, `const t0 = performance.now(); const stamp = (at) => process.stderr.write(JSON.stringify([at, Math.round(performance.now() - t0)]) + "\\n");
const { openModuleRunner } = await import(${JSON.stringify(pathToFileURL(join(root, "scripts/moduleRunner.ts")).href)});
const runner = await openModuleRunner();
stamp("runner open");
const thread = await runner.import(${JSON.stringify(join(root, "src/core/standby/lookThread.ts"))});
stamp("module loaded");
await runner.close();
stamp("runner closed");
process.once("beforeExit", async () => {
stamp("work starts");
${work}
stamp("work done");
});
`);
return () => new Promise((done) => {
  const began = performance.now(), counted = clock.now();
  const child = spawn(process.execPath, [script], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "", err = "", hung = false;
  child.stdout.on("data", (part) => { out += part; });
  child.stderr.on("data", (part) => { err += part; });
  const timer = setTimeout(() => { hung = true; child.kill("SIGKILL"); }, Number(cap));
  child.once("close", (code, signal) => {
    clearTimeout(timer);
    const stamps = err.split("\n").filter((line) => line.startsWith("[")).map((line) => JSON.parse(line));
    const at = (name) => stamps.find(([label]) => label === name)?.[1];
    done({ version: name, loadClock: Math.round(clock.now() - counted), wall: Math.round(performance.now() - began), load: at("module loaded"), start: at("work starts"), work: at("work done") - at("work starts"),
      ok: code === 0 && out === '{"cases":22,"wrong":[]}\n', hung, code, signal,
      ...(hung || code !== 0 || out !== '{"cases":22,"wrong":[]}\n' ? { last: stamps.at(-1), out: out.slice(0, 300), err: err.split("\n").filter((line) => !line.startsWith("[")).join("\n").slice(0, 600) } : {}) });
  });
});
}
const versions = [prepare("with", withDir), prepare("without", withoutDir)];
const loops = Array.from({ length: Number(busy) }, () => spawn(process.execPath, ["-e", "for(;;);"], { stdio: "ignore" }));
const results = [];
const until = performance.now() + Number(seconds) * 1000;
let turn = 0;
await Promise.all(Array.from({ length: Number(atOnce) }, async () => { while (performance.now() < until) results.push(await versions[turn++ % 2]()); }));
for (const loop of loops) loop.kill("SIGKILL");
const pick = (list, q) => list[Math.min(list.length - 1, Math.floor(q * list.length))];
for (const version of ["with", "without"]) {
  const mine = results.filter((r) => r.version === version);
  const sum = (key) => { const s = mine.map((r) => r[key]).filter(Number.isFinite).sort((a, b) => a - b); return [pick(s, 0), pick(s, 0.5), pick(s, 0.95), s.at(-1)]; };
  console.log("RESULT " + JSON.stringify({ version, busy: Number(busy), atOnce: Number(atOnce), cpus: availableParallelism(), loadavg: Number(loadavg()[0].toFixed(1)), runs: mine.length,
    ok: mine.filter((r) => r.ok).length, hung: mine.filter((r) => r.hung).length, pastLimit: mine.filter((r) => r.loadClock > 4500).length,
    minP50P95Max: { wall: sum("wall"), loadClock: sum("loadClock"), start: sum("start"), work: sum("work") } }));
}
for (const r of results) if (!r.ok) console.log("NOT OK " + JSON.stringify(r));
process.exit(0);
