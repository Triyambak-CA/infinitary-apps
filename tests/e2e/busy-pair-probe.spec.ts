/** A throwaway reading for a diagnostic branch, never merged: two integration cases on this branch and on main. */
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

test("reads two integration cases on a busy machine", async () => {
  test.setTimeout(40 * 60_000);
  const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const run = spawn(process.execPath, ["tests/e2e/busy-pair.mjs"], { cwd: repo, stdio: "inherit" });
  expect(await new Promise((done) => run.once("close", done))).toBe(0);
});
