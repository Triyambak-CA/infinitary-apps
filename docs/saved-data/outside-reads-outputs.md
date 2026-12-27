# Which saved outputs the outside-data pass has read

`integrations/outside-reads.json` gains `outputsRead`,
the computers whose tasks' saved outputs were visited once more,
by device id,
this computer's being empty,
and `overflow`,
what the last pass over the first mate's `overflow/` folder left there:
the kinds it looked for,
the moment it covers every change up to,
and for each file it left some words in,
when the earliest of each kind were read (`OutsideReads`;
`docs/task-retention.md`,
"Words from outside").
It holds file names and times, none of the words.
A ledger without them reads as none read, so the next sweep visits those tasks and reads the whole folder once.
An older build ignores both and drops them at its next write, so a newer one reads everything once more.

It gains `takeOvers` too:
each takeover that made a home with this ledger,
by its time,
with the tasks open then,
until everything read before it is due and each was read once more (`OutsideReads.oweTakenOver`).
A ledger without it owes none,
and an older build drops it at its next write,
so what only the first mate before the takeover noted then stays until the captain deletes it.
