# A place's questions

The migration `src/core/storage/migration-steps/place-questions.ts` adds no table and no column.
A question a place asks about a call,
such as Google's before it reads mail,
is kept in one row,
its ask (`task_permissions.write_asks_json`),
between the marks that say when it was read,
so it goes with the place's other words (`docs/task-retention.md`,
"Words from outside").
Asks kept before it hold the question with no marks: the migration puts them on, dated by the ask.
Such a question was also copied into its card,
that card's earlier versions and the offers recorded of it (`cards.body`,
`card_revisions.body`,
`card_observations.payload_json`):
the migration puts there the line that stands for the question on a new card,
which the captain's screens replace with the question while it is kept (`src/core/orchestrator/placeQuestion.ts`).
A card whose ask was already let go says its question is no longer kept.
`TaskDeliveryStore` alone writes the asks, `CardStore` and `CardEvidenceStore` the cards.
An older build refuses the profile, because its migration history names a migration it does not know (`docs/saved-data-compatibility.md`, "Before services start").
A note pointed at a question before the migration keeps the words it quoted in its thread and its reader's conversation, since nothing marks them there.
Nothing reverses it: the copies it took out of the cards are kept nowhere, and a backup from before the update still holds them.
