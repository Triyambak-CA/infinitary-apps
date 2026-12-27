import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseServedInput } from "@shared/servedFrame";
import { describe, expect, it, vi } from "vitest";
import {
  type FakeSession,
  fakeClockEachTest,
  fakeSession,
  notifyProse,
  resumeOf,
  setup,
  tick,
} from "../../../tests/helpers/firstmateHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { BoundsWatcher } from "../session/bounds";
import type { ModelSession } from "../session/session";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import { FIRSTMATE_FAILURE_CARD_ID } from "./hostCards";
import { OPENING_LIMIT_MS } from "./seatOpening";

fakeClockEachTest();

/*
 * The captain's ask of 2026-12-27: "after being interrupted, we should inject
 * something into the next turn telling first mate the user manually
 * interrupted the last turn and likely due to it being stuck on a tool or
 * something - it should avoid getting stuck again", and their answers to its
 * plan: only a press ends a turn that ignores its limit, and the message the
 * turn was on waits, marked Interrupted, with Try again.
 */

const STOP_WAIT_MS = 5_000;
const MESSAGE = "look into the gauge";
const REPORT = "[fm-op] the rigging report is in";
const BY_HAND = "The captain interrupted your last turn by hand";

type Setup = NonNullable<Parameters<typeof setup>[0]>;

/** The app over sessions that ignore their stop unless `answers` says otherwise. */
function app(
  options: {
    answers?: boolean;
    /** Openings that never land, counted from the first. */
    hungOpenings?: number;
    setup?: Setup;
  } = {},
) {
  const sessions: FakeSession[] = [];
  const letGo: FakeSession[] = [];
  const aborts: FakeSession[] = [];
  const closes = new Map<FakeSession, () => void>();
  const ticks = new Set<(now: number) => void>();
  const watcher = new BoundsWatcher({
    now: () => Date.now(),
    register: (_name, _period, run) => {
      ticks.add(run);
      return () => ticks.delete(run);
    },
  });
  // The next conversation opens on this one's record only while its file is there.
  const sessionFile = join(scratchDir("interrupt-seat-"), "session.jsonl");
  writeFileSync(sessionFile, "");
  let hung = options.hungOpenings ?? 0;
  const lateOpenings: (() => void)[] = [];
  const open = async (): Promise<ModelSession> => {
    if (hung > 0) {
      hung -= 1;
      await new Promise<void>((resolve) => lateOpenings.push(resolve));
    }
    const session = fakeSession();
    const closed = new Promise<void>((resolve) => closes.set(session, resolve));
    session.closed = () => closed;
    session.resume = () => ({ backend: "pi", sessionFile });
    session.abort = async (failure?: string) => {
      aborts.push(session);
      if (!options.answers) return;
      session.emitTurnFailed(failure ?? "Request was aborted.");
      session.resolveNextPrompt();
    };
    // Pi's own dispose waits for the run it aborts.
    session.dispose = vi.fn(() => {
      if (!session.isStreaming()) closes.get(session)?.();
    });
    session.letGoNow = () => {
      letGo.push(session);
      closes.get(session)?.();
    };
    sessions.push(session);
    return session;
  };
  const f = setup({
    now: () => Date.now(),
    piSeat: async (spec) =>
      watcher
        .factory({ backend: "pi", controlProfile: fakeSession().controlProfile, open })
        .open(spec),
    ...options.setup,
  });
  const at = (index: number): FakeSession => {
    const session = sessions.at(index);
    if (!session) throw new Error(`no session ${index}`);
    return session;
  };
  const press = async (id = f.agent.stop.interruptible()?.id ?? "nothing runs") => {
    const pressed = f.agent.stop.interrupt(id);
    await vi.advanceTimersByTimeAsync(STOP_WAIT_MS);
    const result = await pressed;
    await tick();
    await tick();
    return result;
  };
  const finish = async (text = "Noted.") => {
    at(-1).emitTurnEnd(text);
    at(-1).resolveNextPrompt();
    await tick();
    await tick();
  };
  const minutes = async (count: number) => {
    for (let minute = 0; minute < count; minute += 1) {
      await vi.advanceTimersByTimeAsync(60_000);
      for (const run of [...ticks]) run(Date.now());
    }
  };
  const lane = new InboxStore(f.db);
  const waiting = () =>
    lane
      .allFor(FIRSTMATE_RECIPIENT)
      .flatMap(({ facts }) =>
        facts?.kind === "captain-turn" && facts.interrupted ? [facts.interrupted] : [],
      );
  const askId = () => f.tasks.capture.listOpenAsks()[0]?.id ?? "no open message";
  /** The reply line beside the captain's newest message, as the window reads it. */
  const reply = () => f.tasks.capture.lastTurn()?.reply;
  const served = () => sessions.flatMap((session) => session.prompts);
  const busy = () =>
    f.events.flatMap((event) => (event.type === "firstmate_state" ? [event.busy] : [])).at(-1);
  return {
    ...f,
    sessions,
    sessionFile,
    letGo,
    aborts,
    lateOpenings,
    at,
    press,
    finish,
    minutes,
    lane,
    waiting,
    askId,
    reply,
    served,
    busy,
    close: (session: FakeSession) => closes.get(session)?.(),
  };
}

/** Whether the input delivers these words, rather than the context naming them. */
const delivers = (input: string, words: string): boolean =>
  (parseServedInput(input) ?? []).some(
    (segment) => segment.kind !== "context" && segment.body.includes(words),
  );

const toolStart = {
  type: "tool_start",
  taskId: "firstmate",
  callId: "t1",
  toolName: "bash",
} as const;

describe("a turn that will not stop, once the captain interrupts it", () => {
  it.each([
    ["a model request", false],
    ["a tool", true],
  ])(
    "ends within 5 seconds on %s that ignores its stop, and the same conversation goes on",
    async (_, tool) => {
      const f = app();
      await f.agent.converse(MESSAGE);
      if (tool) f.at(0).emit(toolStart);
      const pressed = f.agent.stop.interrupt(f.agent.stop.interruptible()?.id ?? "");
      await vi.advanceTimersByTimeAsync(STOP_WAIT_MS - 1);
      expect(f.agent.isBusy()).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(await pressed).toBe("interrupted");
      expect(f.busy()).toBe(false);
      expect(f.letGo).toEqual([f.at(0)]);

      await f.agent.converse("are you there?");
      await tick();
      expect(f.sessions).toHaveLength(2);
      expect(resumeOf(f.specs[1])).toEqual({ backend: "pi", sessionFile: f.sessionFile });
      expect(f.at(1).prompts).toHaveLength(1);
      expect(f.at(1).prompts[0]).toContain("are you there?");
      f.agent.dispose();
    },
  );

  it("ends at once when the session answers its stop, and is never called a failure", async () => {
    const f = app({ answers: true });
    await f.agent.converse(MESSAGE);
    expect(await f.agent.stop.interrupt(f.agent.stop.interruptible()?.id ?? "")).toBe(
      "interrupted",
    );
    expect(f.busy()).toBe(false);
    expect(f.letGo).toEqual([]);
    expect(f.turns).toEqual([{ trigger: "captain", failed: false }]);
    expect(f.cards()).toEqual([]);
    f.agent.dispose();
  });

  it("ends when its session closed with the turn still open", async () => {
    const f = app();
    await f.agent.converse(MESSAGE);
    f.close(f.at(0));
    await tick();
    expect(f.agent.isBusy()).toBe(true);
    await f.press();
    expect(f.busy()).toBe(false);
    await f.agent.converse("are you there?");
    await tick();
    expect(f.at(1).prompts[0]).toContain("are you there?");
    f.agent.dispose();
  });
});

describe("a conversation that will not open", () => {
  it("ends on a press, and what opens later is let go of and serves nothing", async () => {
    const f = app({ hungOpenings: 1 });
    void f.agent.converse(MESSAGE);
    await vi.waitFor(() => expect(f.lateOpenings).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(20_000);
    await f.press();
    expect(f.waiting()).toEqual([{ on: "opening", seconds: 20, turnSeconds: 20 }]);

    await f.agent.converse("are you there?");
    await tick();
    expect(f.at(0).prompts).toHaveLength(1);
    expect(f.at(0).prompts[0]).toContain(BY_HAND);
    expect(f.at(0).prompts[0]).toContain("Your conversation was still opening, for 20 seconds");
    f.lateOpenings[0]?.();
    await tick();
    expect(f.sessions).toHaveLength(2);
    expect(f.at(1).prompts).toEqual([]);
    expect(f.at(1).dispose).toHaveBeenCalled();
    await f.finish();
    expect(f.at(0).prompts).toHaveLength(1);
    f.agent.dispose();
  });

  it("says so on the failure card after 5 minutes with no press", async () => {
    const f = app({ hungOpenings: 1 });
    void f.agent.converse(MESSAGE);
    await vi.waitFor(() => expect(f.lateOpenings).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(OPENING_LIMIT_MS - 1_000);
    expect(f.cards()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.waitFor(() =>
      expect(f.cards().map((card) => card.id)).toEqual([FIRSTMATE_FAILURE_CARD_ID]),
    );
    expect(f.waiting()).toEqual([]);
    f.agent.dispose();
  });
});

describe("the message an interrupted turn was on", () => {
  it("waits, marked Interrupted, until Try again serves it once", async () => {
    const f = app();
    await f.agent.converse(MESSAGE);
    const askId = f.askId();
    await f.press();
    expect(f.reply()).toEqual({
      text: "Interrupted",
      interrupted: true,
    });
    expect(f.events).toContainEqual({
      type: "firstmate_reply",
      text: "Interrupted",
      interrupted: true,
      askId,
    });
    await f.minutes(30);
    f.agent.pokeInbox();
    await tick();
    expect(f.served()).toHaveLength(1);

    expect(f.agent.stop.tryAgain(askId)).toBe(true);
    expect(f.agent.stop.tryAgain(askId)).toBe(false);
    await tick();
    expect(f.served()).toHaveLength(2);
    const again = f.served()[1] ?? "";
    expect(again).toContain(MESSAGE);
    expect(again.indexOf(BY_HAND)).toBeGreaterThan(-1);
    expect(again.indexOf(BY_HAND)).toBeLessThan(again.lastIndexOf(MESSAGE));
    expect(f.reply()).toBeNull();
    await f.finish();
    expect(f.served()).toHaveLength(2);
    expect(f.lane.allFor(FIRSTMATE_RECIPIENT)).toEqual([]);
    f.agent.dispose();
  });

  it("still waits after a restart, and Try again then serves it with its line", async () => {
    const before = app();
    await before.agent.converse(MESSAGE);
    const askId = before.askId();
    before.at(0).emit(toolStart);
    await vi.advanceTimersByTimeAsync(180_000);
    await before.press();
    before.agent.dispose();

    const f = app({ setup: { db: before.db } });
    f.agent.pokeInbox();
    await tick();
    await tick();
    expect(f.served()).toEqual([]);
    expect(f.reply()).toMatchObject({ interrupted: true });
    expect(f.agent.stop.tryAgain(askId)).toBe(true);
    await tick();
    expect(f.served()).toHaveLength(1);
    expect(f.served()[0]).toContain(MESSAGE);
    expect(f.served()[0]).toContain("your tool call bash, which had run for 3 minutes");
    f.agent.dispose();
  });

  it("is served by no Try again that names a message nothing interrupted", async () => {
    const f = app();
    await f.agent.converse(MESSAGE);
    expect(f.agent.stop.tryAgain(f.askId())).toBe(false);
    await f.finish();
    expect(f.served()).toHaveLength(1);
    f.agent.dispose();
  });
});

describe("what the turn after an interrupt reads", () => {
  it("opens with who interrupted, why, what ran and for how long, once", async () => {
    const f = app();
    await f.agent.converse(MESSAGE);
    await vi.advanceTimersByTimeAsync(60_000);
    f.at(0).emit(toolStart);
    await vi.advanceTimersByTimeAsync(240_000);
    await f.press();
    await f.agent.converse("are you there?");
    await tick();
    const next = f.at(1).prompts[0] ?? "";
    expect(next).toContain(
      `[fm-op] ${BY_HAND}, likely because it was stuck on a tool or something else. It was on your tool call bash, which had run for 4 minutes. The whole turn had run for 5 minutes. Avoid getting stuck again`,
    );
    expect(next.indexOf(BY_HAND)).toBeLessThan(next.indexOf("are you there?"));
    await f.finish();
    await f.agent.converse("and now?");
    await tick();
    expect(f.at(1).prompts[1]).not.toContain(BY_HAND);
    f.agent.dispose();
  });

  it("serves a background update the turn was reading again, at once and without the captain's go", async () => {
    const f = app();
    notifyProse(f.db, f.agent, REPORT, "crewmate-report");
    await tick();
    expect(f.at(0).prompts[0]).toContain(REPORT);
    await f.press();
    expect(f.at(1).prompts).toHaveLength(1);
    expect(f.at(1).prompts[0]).toContain(REPORT);
    expect(f.at(1).prompts[0]).toContain(BY_HAND);
    f.agent.dispose();
  });

  it("serves a message the turn never read at once, and holds one it had read", async () => {
    const f = app();
    await f.agent.converse(MESSAGE);
    await f.agent.converse("count the lanterns");
    f.at(0).holdSteers();
    await f.agent.converse("mind the anchor");
    await f.press();
    expect(f.at(1).prompts).toHaveLength(1);
    const next = f.at(1).prompts[0] ?? "";
    expect(delivers(next, "mind the anchor")).toBe(true);
    expect(delivers(next, "count the lanterns")).toBe(false);
    expect(delivers(next, MESSAGE)).toBe(false);
    expect(f.waiting()).toHaveLength(2);
    f.agent.dispose();
  });
});

describe("what an interrupt is not", () => {
  it("counts no failure, outage or runaway, however often the captain presses", async () => {
    const f = app();
    for (let round = 0; round < 4; round += 1) {
      await f.agent.converse(`${MESSAGE} ${round}`);
      await tick();
      await f.press();
    }
    expect(f.turns).toEqual(
      Array.from({ length: 4 }, () => ({ trigger: "captain", failed: false })),
    );
    expect(f.cards()).toEqual([]);
    expect(f.events.filter((event) => event.type === "turn_failed")).toEqual([]);
    expect(f.lane.allFor(FIRSTMATE_RECIPIENT).map((row) => row.nextAttemptAt)).toEqual([
      null,
      null,
      null,
      null,
    ]);
    await f.agent.converse("are you there?");
    await tick();
    expect(f.at(-1).prompts.at(-1)).toContain("are you there?");
    f.agent.dispose();
  });

  it("never happens by itself: a turn that ignores its limit is stopped once and stays open", async () => {
    const f = app();
    await f.agent.converse(MESSAGE);
    await f.minutes(90);
    expect(f.aborts).toHaveLength(1);
    expect(f.letGo).toEqual([]);
    expect(f.agent.isBusy()).toBe(true);
    expect(f.waiting()).toEqual([]);
    await f.press();
    expect(f.busy()).toBe(false);
    f.agent.dispose();
  });

  it("leaves a slow turn alone, and a press for a turn that already ended changes nothing", async () => {
    const f = app();
    await f.agent.converse(MESSAGE);
    const id = f.agent.stop.interruptible()?.id ?? "";
    for (let step = 0; step < 4; step += 1) {
      await f.minutes(4);
      f.at(0).emit({ type: "request_started" });
    }
    expect(f.aborts).toEqual([]);
    await f.finish();
    await f.agent.converse("are you there?");
    await tick();
    expect(await f.agent.stop.interrupt(id)).toBe("over");
    expect(f.agent.isBusy()).toBe(true);
    expect(f.waiting()).toEqual([]);
    f.agent.dispose();
  });
});

describe("a fault in the record keeping at a turn's end", () => {
  it.each([
    ["a turn that ended", false],
    ["an interrupted turn", true],
  ])("never holds the first mate, after %s", async (_, interrupted) => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const f = app();
    await f.agent.converse(MESSAGE);
    const locked = () => {
      throw new Error("the record is locked");
    };
    const fault = interrupted
      ? vi.spyOn(f.settings, "setFirstmateInterrupted").mockImplementation(locked)
      : vi.spyOn(InboxStore.prototype, "endOutage").mockImplementation(locked);
    if (interrupted) await f.press();
    else await f.finish();
    fault.mockRestore();
    expect(f.agent.isBusy()).toBe(false);
    expect(warned.mock.calls.flat().map(String)).toContainEqual(
      expect.stringContaining("the record is locked"),
    );
    await f.agent.converse("are you there?");
    await tick();
    expect(f.at(-1).prompts.at(-1)).toContain("are you there?");
    f.agent.dispose();
  });
});
