import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { GOOGLE_DATA_KEPT } from "@shared/integrations";
import { fencedAnswer, GOOGLE_DATA_FENCE } from "@shared/outsideData";
import { outsideDataDeletedNote } from "@shared/savedOutsideData";
import type { IntegrationAsk } from "@shared/writeAsk";
import { expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { type AppPaths, appPathsFor } from "../paths";
import { openInMemoryDatabase } from "../storage/db";
import { InboxStore } from "../storage/inboxStore";
import { ScheduleStore } from "../storage/scheduleStore";
import { SettingsStore } from "../storage/settingsStore";
import { KeptFilesStore } from "../tasks/keptFilesStore";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { OutsideReads } from ".";
import { startHomeSavedOutsideData } from "./homeSavedOutsideData";

const DAY = 24 * 60 * 60 * 1000;
const COMPUTER = "mac-studio";

type Composed = Parameters<typeof startHomeSavedOutsideData>[0];

/** The pass the app composes over these, whose sweep it answers, with nothing due but what a test puts there. */
function passOver({
  now,
  ...given
}: { now: () => number } & Pick<Composed, "paths" | "tasks" | "settings"> & {
    [Part in keyof Composed]?: unknown;
  }) {
  let tick: () => unknown = () => {};
  startHomeSavedOutsideData({
    outsideReads: new OutsideReads((given.paths as AppPaths).integrationsDir),
    integrations: {
      kept: () => [{ label: GOOGLE_DATA_FENCE, ...GOOGLE_DATA_KEPT }],
      legacyCalls: () => [],
    },
    claudeLoginFolders: () => [],
    firstmate: { conversationBusy: () => false },
    supervisor: {
      sessions: { conversationBusy: () => false, conversationHeld: () => false },
      cards: { scheduleBroadcast: () => {} },
    },
    placed: { cleaningOutputs: () => [], deleteOutside: async () => "unchanged" },
    scheduleStore: { rewriteRuns: () => 0 },
    inbox: { rewritePending: () => new Set() },
    panelOutside: { sweep: async () => {} },
    jobs: { runningOutputs: () => [] },
    ...given,
    ticker: {
      now,
      register: (_name: string, _every: number, run: () => unknown) => {
        tick = run;
      },
    },
  } as unknown as Composed);
  return () => tick();
}

// INF-17915: "Google or X content past its days ... also goes from the long
// command output ... saved in live places ... also in working files kept
// longer than a week". What was saved before the pass read such files is
// named by no ledger, so the pass the app composes finds it by its tasks.
it("reads once the outputs of each task that can still hold some, those in kept working files here and on another computer included", async () => {
  const paths = appPathsFor(join(scratchDir("infinitary-outputs-owed-"), "userData"));
  const db = openInMemoryDatabase();
  const tasks = new TaskService({ db, strict: true });
  const settings = new SettingsStore(db);
  const closedAt = Date.now();
  const readAt = closedAt - DAY;
  seedTask(tasks, { id: "t-live", title: "Answer Lena", status: "idle", deviceId: COMPUTER });
  for (const id of ["t-kept-there", "t-gone"])
    seedTask(tasks, { id, title: "File the invoice", status: "cancelled", deviceId: COMPUTER });
  seedTask(tasks, { id: "t-kept-here", title: "Send the invoice", status: "cancelled" });
  settings.setKeptFilesThere({
    [COMPUTER]: [{ task: "t-kept-there", key: "INV-3", closedAt, bytes: 4_096 }],
  });
  const temp = join(paths.crewmatesDir, "t-kept-here", "temp");
  const output = join("claude-501", "-work", "b0cd136b", "tasks", "b7k2x9qpd.output");
  mkdirSync(dirname(join(temp, output)), { recursive: true });
  const words = fencedAnswer("Payment is due by Nov 4.", {
    label: GOOGLE_DATA_FENCE,
    value: "8c70499a67b71008",
    at: readAt,
  });
  writeFileSync(join(temp, output), `Building the invoices.\n${words}\n42 invoices built.\n`);
  await new KeptFilesStore(paths.keptFilesDir, paths.worktreeTrashDir, async () => []).keepTemp(
    "t-kept-here",
    temp,
    { key: "INV-2", title: "Send the invoice", closedAt, at: closedAt, until: null },
  );

  const asked: string[] = [];
  const tick = passOver({
    paths,
    tasks,
    settings,
    now: () => closedAt + 40 * DAY,
    placed: {
      cleaningOutputs: () => [COMPUTER],
      deleteOutside: async ({ id }: { id: string }) => {
        asked.push(id);
        return "changed";
      },
    },
  });

  await tick();
  expect(asked.sort()).toEqual(["t-kept-there", "t-live"]);
  expect(readFileSync(join(paths.keptFilesDir, "INV-2", "temp", output), "utf8")).toBe(
    `Building the invoices.\n${outsideDataDeletedNote(GOOGLE_DATA_KEPT.what)}\n42 invoices built.\n`,
  );

  await tick();
  expect(asked).toHaveLength(2);
});

// INF-18075: "Google or X content past its days also goes from every message still waiting for a
// crewmate on the first mate's computer, at the first pass after its days, whether or not the first
// mate itself read anything due in that hour." So the ledger here names nothing.
it("cleans waiting messages, timelines and kept asks at the first pass after their days, though no conversation read anything due", async () => {
  const paths = appPathsFor(join(scratchDir("infinitary-rows-owed-"), "userData"));
  const db = freshDatabase();
  const tasks = new TaskService({ db, strict: true });
  const inbox = new InboxStore(db);
  let now = Date.now();
  const words = (said: string, at: number) =>
    fencedAnswer(said, { label: GOOGLE_DATA_FENCE, value: "8c70499a67b71008", at });
  const old = words("Lena says the invoice is paid.", now - DAY);
  const fresh = words("Lena says the shoot moved.", now + 20 * DAY);
  const ask = (id: string, message: string): IntegrationAsk => ({
    id,
    kind: "integration",
    integration: "google",
    place: "Google",
    action: "send_message",
    input: "{}",
    at: now,
    confirm: { message, options: [], state: "{}" },
  });
  seedTask(tasks, { id: "t-waits", title: "Answer Lena", status: "queued" });
  seedTask(tasks, { id: "t-asks", title: "Send the invoice", status: "idle" });
  for (const said of [old, fresh]) {
    inbox.enqueue("t-waits", `While you waited:\n${said}`);
    tasks.note("t-waits", `Nothing was sent: ${said}`, { news: false });
  }
  seedDelivery(tasks, "t-asks", { writeAsks: [ask("ia-old", old), ask("ia-fresh", fresh)] });
  let redrawn = 0;
  const tick = passOver({
    paths,
    tasks,
    settings: new SettingsStore(db),
    inbox,
    scheduleStore: new ScheduleStore(db),
    now: () => now,
    supervisor: {
      sessions: { conversationBusy: () => false, conversationHeld: () => false },
      cards: {
        scheduleBroadcast: () => {
          redrawn += 1;
        },
      },
    },
  });
  const saved = () => ({
    messages: inbox.allFor("t-waits").map((row) => JSON.stringify(row)),
    timeline: tasks.timeline("t-waits").map((event) => event.text),
    asks: (tasks.get("t-asks")?.delivery?.writeAsks ?? []).map((one) => JSON.stringify(one)),
  });
  const before = saved();

  await tick();
  expect(saved()).toEqual(before);
  expect(redrawn).toBe(0);

  now += (GOOGLE_DATA_KEPT.days + 1) * DAY;
  await tick();
  const after = saved();
  for (const place of ["messages", "timeline", "asks"] as const) {
    const text = after[place].join("\n");
    expect(text, place).not.toContain("the invoice is paid");
    expect(text, place).toContain(outsideDataDeletedNote(GOOGLE_DATA_KEPT.what));
    expect(text, place).toContain("the shoot moved");
    expect(after[place], place).toHaveLength(before[place].length);
  }
  // An open card draws its question from the ask, so the captain's screens hear that it went.
  expect(redrawn).toBe(1);
});
