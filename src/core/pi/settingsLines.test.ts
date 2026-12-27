import { ACTION_NAMES, ACTIONS } from "@shared/actions";
import { describe, expect, it } from "vitest";
import { type ActionReading, actionLines, LINE_VALUE_MAX } from "./settingsLines";

// Intent: INF-19696's approved plan, part `short-help`: an area answers "one line for each action;
// an action's own page keeps every word", with "every option, action and figure reachable and named
// in the answer". So a line either shows a thing whole or says that the action's page holds it.

const reading = (action: ActionReading["action"], current: unknown): ActionReading => ({
  action,
  area: ACTIONS[action].area,
  tier: ACTIONS[action].tier,
  line: ACTIONS[action].line,
  firstmateAllowed: true,
  allowedNow: true,
  current,
});
const linesOf = (readings: ActionReading[]) =>
  actionLines("general", readings, "--action").split("\n");

describe("an area's lines", () => {
  // Bounded: every action of the catalog, with its own words.
  it("name every action, and point to its page wherever its words were cut", () => {
    const lines = linesOf(ACTION_NAMES.map((name) => reading(name, null)));
    expect(lines).toHaveLength(ACTION_NAMES.length + 1);
    for (const [at, name] of ACTION_NAMES.entries()) {
      const line = lines[at + 1] ?? "";
      expect(line.startsWith(`- ${name} (${ACTIONS[name].tier}, allowed now): `)).toBe(true);
      const said = line.slice(line.indexOf("): ") + 3);
      if (said.endsWith(" (more on its page)"))
        expect(ACTIONS[name].line.startsWith(said.slice(0, -" (more on its page)".length))).toBe(
          true,
        );
      else expect(said).toBe(ACTIONS[name].line.trim());
    }
  });

  it("show a value whole, the action that shows the same one, or its length", () => {
    const rules = { rules: [{ id: "rule-1", name: "Morning review", state: "on" }] };
    const long = { rules: "x".repeat(LINE_VALUE_MAX) };
    const [, first, second, third, fourth, fifth] = linesOf([
      reading("automation-state", rules),
      reading("automation-delete", rules),
      reading("automation-edit", long),
      reading("theme", {}),
      { ...reading("purge", { on: true }), firstmateAllowed: false, allowedNow: false },
    ]);
    expect(first).toContain(
      ' Now: {"rules":[{"id":"rule-1","name":"Morning review","state":"on"}]}',
    );
    expect(second).toContain(" Now: as automation-state.");
    expect(third).toContain(" Now: 4012 characters, on its page.");
    expect(fourth).not.toContain(" Now: ");
    expect(fifth).toContain(", captain only): ");
    expect(fifth).toContain(' Now: {"on":true}');
  });
});
