import { type ComputerResourcesView, memoryHeld } from "@shared/resources";

/**
 * The computers read as the first mate gets it: one line for each computer and one for each task on
 * it. The whole reading ran to about 40,000 characters with two computers, most of it spelled-out
 * field names and the identifiers of heavy runs. The first line names what only a computer's whole
 * reading holds and the args that answer it.
 */

type Computer = ComputerResourcesView["computers"][number];
type Reading = Extract<Computer["reading"], { status: "fresh" }>;
type Share = {
  processCount: number;
  residentBytes: number;
  heldBytes?: number;
  cpuCores?: number;
  graphicsFraction?: number;
};
type Run = NonNullable<Computer["load"]>["runs"][number];

const gb = (bytes: number): string => (bytes / 1024 ** 3).toFixed(1);
const percent = (fraction: number): string => `${Math.round(fraction * 100)}%`;

function age(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return `${Math.round(ms / 1000)} s`;
  // i18n-exempt: served to the first mate, a model, never shown
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

function shareWords(share: Share): string {
  // i18n-exempt: served to the first mate, a model, never shown
  return [
    share.cpuCores === undefined
      ? "processor use unknown"
      : `${share.cpuCores.toFixed(1)} processors`,
    `${gb(memoryHeld(share))} GB`,
    ...(share.graphicsFraction === undefined
      ? []
      : [`graphics ${percent(share.graphicsFraction)}`]),
    `${share.processCount} programs`,
  ].join(", ");
}

function runWords(run: Run): string {
  // i18n-exempt: served to the first mate, a model, never shown
  const asks = `asks ${run.demand.cpu} processors and ${gb(run.demand.memoryBytes)} GB`;
  // i18n-exempt: served to the first mate, a model, never shown
  const signs = [
    ...(run.quietMs && run.quietMs >= 60_000 ? [`quiet ${age(run.quietMs)}`] : []),
    ...(run.processesLeft ? [`its program ended, ${run.processesLeft} processes left`] : []),
    ...(run.overAsk ? ["over its ask"] : []),
    ...(run.fillsGraphics ? ["fills the graphics chip"] : []),
  ];
  if (run.state !== "waiting")
    // i18n-exempt: served to the first mate, a model, never shown
    return [
      `heavy run ${run.state}${run.runningMs === undefined ? "" : ` ${age(run.runningMs)}`}`,
      asks,
      ...signs,
    ].join(", ");
  // i18n-exempt: served to the first mate, a model, never shown
  return [
    `heavy run waiting${run.ageMs === undefined ? "" : ` ${age(run.ageMs)}`} with ${run.ahead} ahead${run.reason ? ` (${run.reason})` : ""}`,
    asks,
    ...(run.priority === undefined ? [] : [`priority ${run.priority}`]),
    ...(run.free
      ? [`the line has ${run.free.cpu.toFixed(1)} processors and ${gb(run.free.memoryBytes)} GB`]
      : []),
    ...(run.diskFreeBytes === undefined
      ? []
      : [`held for disk space, ${gb(run.diskFreeBytes)} GB free`]),
  ].join(", ");
}

function readingWords({ observation, memoryUsedBytes, disks, ageMs }: Reading): string[] {
  const { cpu, memory, graphics, disk, processes, someoneUsing } = observation;
  const warned = disk?.volumes.filter((volume) => volume.state !== "normal") ?? [];
  const growing = disk?.volumes.flatMap((volume) => volume.growth).length ?? 0;
  // i18n-exempt: served to the first mate, a model, never shown
  return [
    `read ${age(ageMs)} ago`,
    `processors ${percent(1 - cpu.idleFraction)} busy of ${cpu.logicalCpus}`,
    `memory ${memoryUsedBytes === undefined ? "use unknown" : `${gb(memoryUsedBytes)} GB used`} of ${gb(memory.totalBytes)} GB${memory.memoryPressure ? `, pressure ${memory.memoryPressure}` : ""}${memory.swapUsedBytes === undefined ? "" : `, ${gb(memory.swapUsedBytes)} GB swapped`}`,
    ...(graphics ? [`graphics ${percent(graphics.busyFraction)} busy`] : []),
    ...(disks ?? []).map(
      ({ name, freeBytes, totalBytes }) =>
        `disk ${name} ${gb(freeBytes)} GB free of ${gb(totalBytes)} GB`,
    ),
    ...warned.map(({ state, freeBytes }) => `a disk with ${gb(freeBytes)} GB free is ${state}`),
    ...(disk?.incomplete ? ["a disk could not be read"] : []),
    ...(growing ? [`${growing} fast-growing files or folders`] : []),
    ...(disk?.paused?.length ? [`${disk.paused.length} programs paused for disk space`] : []),
    ...(someoneUsing === undefined ? [] : [someoneUsing ? "someone is using it" : "nobody at it"]),
    ...(processes?.status === "sampled"
      ? [`outside tasks ${shareWords(processes.other)}`]
      : ["use by task unknown"]),
  ];
}

function lineWords(load: NonNullable<Computer["load"]>): string[] {
  const waiting = load.runs.filter((run) => run.state === "waiting").length;
  // i18n-exempt: served to the first mate, a model, never shown
  return [
    `heavy-run line ${load.runs.length - waiting} let in, ${waiting} waiting${load.status === "unknown" ? ", as last known, not now" : ""}`,
    ...(load.scheduler === "off" ? ["its scheduler is off"] : []),
    ...(load.stopped ? [`the line is stopped (${load.stopped.cause})`] : []),
    ...(load.captureStops?.length
      ? [`${load.captureStops.length} programs stopped for opening a device`]
      : []),
    ...(load.privacyWaits?.length ? [`${load.privacyWaits.length} programs held by macOS`] : []),
    ...(load.crew?.events.length ? [`${load.crew.events.length} crew memory events`] : []),
  ];
}

function computerLines({ computerId, label, reading, load }: Computer): string[] {
  const processes = reading.status === "fresh" ? reading.observation.processes : undefined;
  const sampled = processes?.status === "sampled" ? processes : undefined;
  const shares = new Map(sampled?.tasks.map((task) => [task.taskId, task]));
  const runs = new Map<string, Run[]>();
  for (const run of load?.runs ?? []) runs.set(run.taskId, [...(runs.get(run.taskId) ?? []), run]);
  // i18n-exempt: served to the first mate, a model, never shown
  const facts = [
    ...(reading.status === "fresh"
      ? readingWords(reading)
      : [`no reading now (${reading.reason})`]),
    ...(load ? lineWords(load) : []),
  ];
  // i18n-exempt: served to the first mate, a model, never shown
  return [
    `${label} (${computerId ?? "the first mate's own"}): ${facts.join("; ")}`,
    ...(sampled?.machines ?? []).map(
      ({ kind, name, taskIds, ...share }) =>
        `- machine ${kind}${name ? ` ${name}` : ""} of ${taskIds.join(", ")}: ${shareWords(share).replace("processor use unknown, ", "")}`,
    ),
    ...[...new Set([...shares.keys(), ...runs.keys()])].map((taskId) => {
      const share = shares.get(taskId);
      const words = [
        ...(share ? [shareWords(share)] : []),
        ...(runs.get(taskId) ?? []).map(runWords),
      ];
      return `- task ${taskId}: ${words.join("; ")}`;
    }),
  ];
}

/** Every computer's reading in lines; `one` says how to read one computer whole. */
export function computersInLines(view: ComputerResourcesView, one: string): string {
  // i18n-exempt: served to the first mate, a model, never shown
  return [
    `Computers: ${view.computers.length}. ${one} answers one whole, with what these lines leave out: memory by kind, each heavy run's id and state, each disk's growth and pauses, the macOS file change service.`,
    ...view.computers.flatMap(computerLines),
  ].join("\n");
}
