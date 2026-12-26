import { randomBytes } from "node:crypto";
import { fenced, GOOGLE_DATA_FENCE } from "@shared/outsideData";
import type { Migration } from "../migration";

/** A question's card before its words left it: the message, then its question line when it had one. */
const QUESTION =
  /^<p style="white-space:pre-wrap">[\s\S]*?<\/p>(?:<p><strong>[^<]*<\/strong><\/p>)?/;
const CARD_ID = "integration-ask-";
/** Every id `CARD_ID` starts: `.` is the character after `-`, so each query reads a range of its index. */
const CARD_IDS = [CARD_ID, "integration-ask."] as const;

type Kept = {
  at?: unknown;
  confirm?: { message?: unknown; question?: unknown };
};

/**
 * A question Google asked is kept once, in its ask, marked as words read when
 * it was asked, so it goes with them (docs/saved-data/place-questions.md;
 * `placeQuestion.ts`). Asks kept earlier hold it with no marks, and their
 * cards hold a copy: the marks are put on the first, dated by the ask, and
 * the line that stands for the question takes the place of the second.
 * `TaskDeliveryStore` alone writes the asks, `CardStore` and
 * `CardEvidenceStore` the cards. Nothing reverses it: a question whose ask
 * was already let go is no longer kept anywhere.
 */
export const migration: Migration = (db) => {
  // i18n-exempt: SQL, never shown to a person
  const asks = db.prepare(
    "SELECT task_id AS id, write_asks_json AS text FROM task_permissions WHERE instr(write_asks_json, '\"confirm\":') > 0",
  );
  // i18n-exempt: SQL, never shown to a person
  const keep = db.prepare("UPDATE task_permissions SET write_asks_json = ? WHERE task_id = ?");
  for (const row of asks.all() as { id: string; text: string }[]) {
    const kept = JSON.parse(row.text) as Kept[];
    if (kept.map(marked).some(Boolean)) keep.run(JSON.stringify(kept), row.id);
  }
  for (const [table, id, key] of [
    ["cards", "id", "rowid"],
    ["card_revisions", "card_id", "id"],
  ] as const) {
    const cards = db.prepare(
      // i18n-exempt: SQL, never shown to a person
      `SELECT ${key} AS key, ${id} AS id, body FROM ${table} WHERE ${id} >= ? AND ${id} < ?`,
    );
    // i18n-exempt: SQL, never shown to a person
    const write = db.prepare(`UPDATE ${table} SET body = ? WHERE ${key} = ?`);
    for (const row of cards.all(...CARD_IDS) as { key: number; id: string; body: string }[]) {
      const body = withoutQuestion(row.id, row.body);
      if (body !== row.body) write.run(body, row.key);
    }
  }
  // i18n-exempt: SQL, never shown to a person
  const offers = db.prepare(
    "SELECT seq, card_id AS id, payload_json AS text FROM card_observations WHERE card_id >= ? AND card_id < ? AND kind = 'offer'",
  );
  // i18n-exempt: SQL, never shown to a person
  const offer = db.prepare("UPDATE card_observations SET payload_json = ? WHERE seq = ?");
  for (const row of offers.all(...CARD_IDS) as { seq: number; id: string; text: string }[]) {
    const payload = JSON.parse(row.text) as { body?: unknown };
    if (typeof payload.body !== "string") continue;
    const body = withoutQuestion(row.id, payload.body);
    if (body !== payload.body) offer.run(JSON.stringify({ ...payload, body }), row.seq);
  }
};

function marked({ at, confirm }: Kept): boolean {
  if (!confirm || typeof at !== "number") return false;
  let changed = false;
  for (const key of ["message", "question"] as const) {
    const words = confirm[key];
    if (typeof words !== "string" || words.includes(" fence=")) continue;
    const value = randomBytes(8).toString("hex");
    confirm[key] = fenced(words, { label: GOOGLE_DATA_FENCE, value, at });
    changed = true;
  }
  return changed;
}

function withoutQuestion(cardId: string, body: string): string {
  // i18n-exempt: the app words this line again each time a screen draws the card
  const line = `<p data-inf-place-question="${cardId.slice(CARD_ID.length)}">The question’s own words show only on this card.</p>`;
  return body.replace(QUESTION, () => line);
}
