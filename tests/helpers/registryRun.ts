/**
 * The registry workflow's jobs run in their order over ./registryGitHub.ts, with the app's own
 * listing check on a real folder; only the reviewer's answers are the caller's.
 */

import { cpSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { type AppTools, checkPull, checkReport } from "../../scripts/registry/check.ts";
import { review } from "../../scripts/registry/review.mjs";
import { reserve, settlePull, settleReport } from "../../scripts/registry/settle.mjs";
import { checkListing } from "../../src/core/plugins/listingCheck";
import { type Listing, listingIndexSchema, listingSchema } from "../../src/shared/listings";
import { FakeRegistry } from "./registryGitHub";
import { scratchDir } from "./scratchDirs";

export const DAY = "2026-12-24";
export const octocat = { id: 583231, login: "octocat" };
export const mona = { id: 2, login: "mona" };
export const COMMIT = "7fd1a60b01f91b314f59955a4e4d4e80d8edf11d";
export const LICENCE = "MIT License\n";
export const SAFE = { verdict: "safe", reason: "Draws a clock." };
export const MATCH = { verdict: "match", reason: "It is that clock." };

/** The sample panel as its author would push it, with a licence and their name. */
export function panelFolder(change: Record<string, string | Buffer> = {}) {
  const dir = join(scratchDir("registry-panel"), "tokyo-clock");
  cpSync(join(process.cwd(), "tests/fixtures/personal-skills/tokyo-clock"), dir, {
    recursive: true,
  });
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  writeFileSync(
    join(dir, "manifest.json"),
    JSON.stringify({ ...manifest, name: "octocat", version: "1.0.0" }),
  );
  writeFileSync(join(dir, "LICENSE"), LICENCE);
  for (const [name, content] of Object.entries(change)) writeFileSync(join(dir, name), content);
  return dir;
}

export const tools = (dir: string): AppTools => ({
  checkListing: () => checkListing({ folder: dir }, join(process.cwd(), "resources/runbooks")),
  fetchFiles: async () =>
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .map((path) => ({ path: relative(dir, path), bytes: readFileSync(path) })),
  parseListing: (value) => {
    const read = listingSchema.safeParse(value);
    return read.success ? { listing: read.data } : { why: read.error.message };
  },
});

export const listing = (change: Partial<Listing> = {}): Listing => ({
  id: "tokyo-clock",
  kind: "panel",
  name: "Tokyo clock",
  description: "The time in Tokyo.",
  author: "octocat",
  repository: "https://github.com/octocat/tokyo-clock",
  repositoryId: 1296269,
  license: "MIT",
  versions: [{ version: "1.0.0", commit: COMMIT, listedOn: DAY }],
  ...change,
});
export const file = (value: Listing) => ({
  [`listings/${value.id}.json`]: `${JSON.stringify(value, null, 2)}\n`,
});

export function registry() {
  const hub = new FakeRegistry();
  hub.repositories.set("octocat/tokyo-clock", {
    id: 1296269,
    private: false,
    owner: { id: octocat.id },
  });
  return hub;
}

export const answering =
  (harm: object, match: object = MATCH) =>
  async (reading: string) => ({ answer: reading === "harm" ? harm : match });

/** The workflow's four jobs, in its order. */
export async function run(
  hub: FakeRegistry,
  number: number,
  {
    dir = panelFolder(),
    ask = answering(SAFE) as Parameters<typeof review>[1],
    kind = "pull",
  } = {},
) {
  const gh = hub.client();
  const checked = await (kind === "pull" ? checkPull : checkReport)({
    gh,
    number,
    tools: tools(dir),
  });
  if (checked.action === "done") return "done";
  if (!("head" in checked)) throw new Error(`a pull request was read as ${checked.action}`);
  let verdict = null;
  if (checked.action === "review") {
    const go = await reserve({ gh, kind, number, checked, day: DAY });
    if (go === "review") verdict = await review(checked.input, ask);
  }
  const listed = "input" in checked ? checked.input.listing : undefined;
  const settle = kind === "pull" ? settlePull : settleReport;
  return settle({ gh, number, checked: { ...checked, listing: listed }, review: verdict });
}

export const index = (hub: FakeRegistry) =>
  listingIndexSchema.parse(JSON.parse(hub.files()["index.json"] as string)).listings;
