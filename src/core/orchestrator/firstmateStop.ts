import { randomUUID } from "node:crypto";
import { inLanguage } from "@shared/i18n/current";
import { SOURCE_LANGUAGE } from "@shared/i18n/languages";
import * as m from "@shared/i18n/messages.generated";
import { said, saidLine } from "@shared/i18n/said";
import type { ModelSession, SessionEvent } from "../session/session";
import { FIRSTMATE_RECIPIENT } from "../storage/inboxStore";
import type { AnswerDeliveryCheck } from "./answerDeliveryCheck";
import type { AskCapture } from "./askCapture";
import type { CommandWaits } from "./commandWaits";
import type { DecisionCapture } from "./decisionCapture";
import type { FirstmateAgentOptions, FirstmateTurnOutcome } from "./firstmateAgentOptions";
import {
  type InterruptedRun,
  type Interruptible,
  type InterruptResult,
  openingRun,
  TurnActivity,
} from "./firstmateInterrupt";
import type { FirstmateLane } from "./firstmateLane";
import type { FirstmateQuiet } from "./firstmateQuiet";
import type { FirstmateSeat } from "./firstmateSeat";
import type { FirstmateSteers } from "./firstmateSteers";
import type { FirstmateTurn, LateTurn } from "./firstmateTurn";
import type { TakeBacks } from "./takeBack";

/** A held message has no turn of its own to name: its lane row does. */
const heldId = (row: number): string => `held:${row}`;

type ServedRows = readonly { id: number; attempts: number }[] | undefined;

/** What the stop borrows from the agent, which runs the turn it ends. */
export type FirstmateStopHost = {
  options: FirstmateAgentOptions;
  now(): number;
  turn: FirstmateTurn;
  seat: FirstmateSeat;
  lane: FirstmateLane;
  steers: FirstmateSteers;
  asks: AskCapture;
  takeBacks: TakeBacks;
  delivery: AnswerDeliveryCheck;
  decisions: DecisionCapture;
  quiet: FirstmateQuiet;
  commandWaits: CommandWaits<LateTurn>;
  disposed(): boolean;
  running(): boolean;
  /** The turn no longer runs. */
  ended(): void;
  engaged(): boolean;
  /** Every word of the captain's the turn read. */
  heldWords(): string[];
  recordDigest(): void;
  settled(outcome: FirstmateTurnOutcome): void;
  /** Ends a turn the client started itself, which no prompt of the agent's settles. */
  release(): void;
  /** The interrupted turn is closed: what the agent kept of it goes. */
  closed(): void;
  inWords<T>(work: () => T): T;
  drain(): void;
};

/**
 * The captain's stop (docs/firstmate-runaway-hardening.md, "The person's
 * stop"): what it can end, how it ends it, and how the turn it ended closes.
 * The agent owns the turn and lends what these need (`FirstmateStopHost`).
 */
export class FirstmateStop {
  /** The running turn, or the last one: what an interrupt names, so a late press ends no later turn. */
  private turnId = "";
  /** The session the running turn is on, which a purge may have let go of meanwhile. */
  private turnSession: ModelSession | undefined;
  /** What the running turn has open, for the line after an interrupt. */
  private readonly activity = new TurnActivity();
  /** Told once the running turn has ended. */
  private turnWaiters: (() => void)[] = [];

  constructor(private readonly host: FirstmateStopHost) {}

  turnBegan(): void {
    this.turnId = randomUUID();
    this.turnSession = undefined;
    this.activity.began(this.host.now());
  }

  serving(session: ModelSession): void {
    this.turnSession = session;
  }

  heard(event: SessionEvent): void {
    if (this.host.running()) this.activity.heard(event, this.host.now());
  }

  turnEnded(): void {
    for (const tell of this.turnWaiters.splice(0)) tell();
  }

  /**
   * The turn's end always frees the first mate, whatever failed in the
   * record keeping around it: what the fault left in flight is due again one
   * grace later, so a lasting fault is never served in a loop.
   */
  freeTurn(unanswered: boolean, inboxRows: ServedRows): void {
    const { inbox } = this.host.options;
    const live = this.host.turn.liveCaptain;
    this.host.turn.liveCaptain = undefined;
    const parked = [...(live && unanswered ? [live] : []), ...this.host.steers.leaveFreed()];
    const interrupted = this.host.turn.interrupted !== undefined;
    this.host.ended();
    const steps: (() => void)[] = [
      () =>
        inbox.release(
          (inboxRows ?? []).map((row) => row.id).filter((id) => inbox.get(id)?.deliveredAt),
        ),
      ...parked.map((steer) => () => {
        if (unanswered || !steer.askId || !this.host.turn.read.has(steer.askId))
          this.host.steers.park(steer);
      }),
      () => this.host.lane.turnEnded(),
      () => {
        if (interrupted) this.host.seat.leaveInterrupted();
      },
      () => this.host.steers.releaseHeld(),
      () => this.host.quiet.clear(),
      () => this.host.delivery.clear(),
    ];
    for (const step of steps) {
      try {
        step();
      } catch (caught) {
        console.warn("[firstmate] a step of freeing the turn failed:", caught);
      }
    }
    this.host.turn.pendingReads = [];
    this.host.turn.read.clear();
    this.host.turn.interrupted = undefined;
    this.host.options.broadcastEvent({ type: "firstmate_state", busy: this.host.engaged() });
    this.host.drain();
  }

  /** What the captain's interrupt can end now: the running turn, a conversation opening, or a message its client still holds. */
  interruptible(): Interruptible | undefined {
    if (this.host.running())
      return this.host.turn.interrupted
        ? undefined
        : { id: this.turnId, startedAt: this.activity.since };
    const opening = this.host.seat.opening.now;
    if (opening) return { id: opening.id, startedAt: opening.startedAt };
    const [held] = this.host.steers.held;
    return held && { id: heldId(held.row), startedAt: this.activity.since };
  }

  /**
   * The captain interrupts the first mate (docs/firstmate-runaway-hardening.md,
   * "The person's stop"): the turn `id` names (`interruptible`) ends within
   * about `END_TURN_WAIT_MS`, even one that ignores its stop, and the same
   * conversation goes on. Its message waits for Try again; what the turn had
   * not read is served at once. Settles once the turn has ended.
   */
  interrupt(id: string): Promise<InterruptResult> {
    return this.host.commandWaits.outside(() => this.host.inWords(() => this.interruptInWords(id)));
  }

  private async interruptInWords(id: string): Promise<InterruptResult> {
    if (this.host.disposed()) return "over";
    const { settings } = this.host.options;
    const now = this.host.now();
    if (!this.host.running()) {
      const opening = this.host.seat.opening.now;
      if (opening?.id === id) {
        settings.setFirstmateInterrupted(openingRun(opening.startedAt, now));
        this.saidInterrupted();
        this.host.seat.opening.stop();
        return "interrupted";
      }
      if (!this.host.steers.held.some((held) => heldId(held.row) === id)) return "over";
      settings.setFirstmateInterrupted(this.activity.run(now, undefined));
      this.saidInterrupted();
      this.host.seat.leaveInterrupted();
      this.host.steers.releaseHeld();
      return "interrupted";
    }
    if (this.turnId !== id) return "over";
    const ended = new Promise<void>((resolve) => this.turnWaiters.push(resolve));
    if (!this.host.turn.interrupted) {
      this.host.turn.interrupted = this.activity.run(now, this.host.commandWaits.longestWait());
      this.saidInterrupted();
      this.host.seat.refuseCalls();
      const session = this.turnSession;
      // The stop goes out before its commands leave, so none of their answers starts another request.
      const stopped = session?.endTurn ? session.endTurn() : session?.abort();
      this.host.commandWaits.cutAll();
      try {
        await stopped;
      } catch (caught) {
        console.warn("[firstmate] the interrupted turn's session refused its stop:", caught);
      }
      // A turn the client started itself has no prompt to settle.
      if (this.host.running() && this.turnId === id) this.host.release();
    }
    await ended;
    return "interrupted";
  }

  /**
   * Try again on a message an interrupt set aside: it goes back on the lane
   * and its turn opens with what the captain interrupted. False when no such
   * message waits, as after a first press or once it was taken back.
   */
  tryAgain(askId: string): boolean {
    const { inbox, settings } = this.host.options;
    const waiting = inbox.allFor(FIRSTMATE_RECIPIENT).flatMap((row) => {
      const { facts } = row;
      return row.escalatedAt !== null && facts?.kind === "captain-turn" && facts.askId === askId
        ? [{ id: row.id, facts }]
        : [];
    });
    const run = waiting.find(({ facts }) => facts.interrupted)?.facts.interrupted;
    if (this.host.disposed() || !run) return false;
    inbox.transaction(() => {
      for (const { id, facts } of waiting) {
        const { interrupted: _, ...message } = facts;
        inbox.putBack(id, { facts: message });
      }
      settings.setFirstmateInterrupted(run);
    });
    this.host.options.tasks.capture.setAskReply(askId, null);
    this.host.drain();
    return true;
  }

  private saidInterrupted(): void {
    this.host.options.broadcastEvent({
      type: "firstmate_note",
      ...saidLine(said("feedFirstmateInterrupted")),
    });
  }

  /**
   * These lane rows carry the messages the interrupted turn was on: each is
   * set aside for the captain's Try again. Answers the messages.
   */
  private holdForTryAgain(rows: readonly number[], run: InterruptedRun): string[] {
    const { inbox } = this.host.options;
    return rows.flatMap((id) => {
      const facts = inbox.get(id)?.facts;
      if (facts?.kind !== "captain-turn" || !facts.askId) return [];
      inbox.holdBack(id, { facts: { ...facts, interrupted: run } });
      return [facts.askId];
    });
  }

  private markInterrupted(askIds: readonly string[]): void {
    // Saved English beside the fact (docs/i18n.md, "Saved facts"); the window words it when shown.
    const text = inLanguage(SOURCE_LANGUAGE, () => m.shellLastTurnInterrupted());
    const reply = { text, interrupted: true } as const;
    for (const askId of askIds) {
      if (this.host.options.tasks.capture.getAsk(askId)?.takenBackAt !== undefined) continue;
      this.host.options.tasks.capture.setAskReply(askId, reply);
      this.host.options.broadcastEvent({ type: "firstmate_reply", ...reply, askId });
    }
  }

  /** The captain stopped the conversation opening for these rows: its messages wait, the rest is due again. */
  openingStopped(rows: readonly number[]): void {
    const run = this.host.options.settings.getFirstmateInterrupted();
    if (run) this.markInterrupted(this.holdForTryAgain(rows, run));
    this.host.drain();
  }

  /**
   * The end of a turn the captain interrupted (docs/inbox.md, "A turn the
   * captain interrupted"). No failure, outage or runaway is counted: the
   * messages it was on are set aside for Try again, and everything else it
   * was served, or was sent and never read, is due again at once, a pending
   * Start among it.
   */
  close(session: ModelSession, run: InterruptedRun, inboxRows: ServedRows): void {
    const { inbox, tasks, settings } = this.host.options;
    const served = (inboxRows ?? []).flatMap(({ id }) => inbox.get(id) ?? []);
    const live = this.host.turn.liveCaptain;
    const readAsks = [...this.host.turn.read];
    const trigger = live || this.host.heldWords().length > 0 ? "captain" : "operation";
    this.host.recordDigest();
    const held = inbox.transaction(() => {
      // A purge meanwhile deleted the message, so it goes nowhere.
      const words = live && (!live.askId || tasks.capture.getAsk(live.askId)) ? [live] : [];
      const messages = served.filter(
        (row) => row.facts?.kind === "captain-turn" && row.facts.askId !== undefined,
      );
      const on = [
        ...words.map((steer) => this.host.steers.park(steer)),
        ...messages.map((row) => row.id),
        ...this.host.steers.parkInterrupted(this.host.turn.read),
      ];
      const rest = served.filter((row) => !messages.includes(row));
      // This interrupt's own line replaces an earlier one's the turn was opened with.
      const told = rest.filter(
        (row) => row.facts?.kind === "turn-resumed" && row.facts.stopped === "interrupted",
      );
      inbox.ack(told.map((row) => row.id));
      inbox.reparkUndelivered(rest.filter((row) => !told.includes(row)).map((row) => row.id));
      settings.setFirstmateInterrupted(run);
      return this.holdForTryAgain(on, run);
    });
    this.host.steers.leftInterrupted(this.host.turn.read);
    this.host.turn.liveCaptain = undefined;
    this.host.takeBacks.beforeFloor();
    this.host.asks.select(undefined);
    this.host.decisions.finish({
      served: session.servedState(),
      outcome: "interrupted",
      inbox: served.length > 0 ? "released" : "none",
      asks: held.map((id) => {
        const ask = tasks.capture.getAsk(id);
        return { id, taskId: ask?.taskId ?? null, via: ask?.attachedVia ?? null };
      }),
    });
    this.host.settled({ trigger, failed: false });
    this.host.ended();
    this.host.lane.turnEnded();
    this.host.seat.leaveInterrupted();
    this.host.steers.releaseHeld();
    this.host.quiet.clear();
    this.markInterrupted(held);
    this.host.options.broadcastEvent({ type: "firstmate_state", busy: this.host.engaged() });
    this.host.turn.aboutCardId = undefined;
    this.host.options.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
    const unread = [...this.host.steers.unreadAsks];
    this.host.steers.unreadAsks.clear();
    const stopped = [...new Set([...readAsks, ...held])];
    this.host.delivery.endTurn({ asks: stopped, held: true, unread });
    this.host.takeBacks.ended(stopped);
    this.host.turn.pendingReads = [];
    this.host.turn.read.clear();
    this.host.turn.interrupted = undefined;
    this.host.closed();
    this.host.drain();
  }
}
