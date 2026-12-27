import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { readdir, readFile, readlink, stat } from "node:fs/promises";
import { promisify } from "node:util";
import { hostEnv } from "../hostEnv";
import { execFailure } from "./execFailure";

const exec = promisify(execFile);

/**
 * What programs hold open, as the system lists it: lsof on a Mac, /proc on
 * Linux. The reading of the programs holding a closed task's folders
 * (`folderHolders`) and of who asked over a loopback connection
 * (`loopbackCaller`) both read here.
 */

/**
 * What lsof lists for `select`, in numbers rather than names, or null when
 * it could not list. lsof exits 1 when some listing failed, with what it
 * could read on stdout, which is kept; a reading stopped at its time limit
 * is cut short, so it is null. `failed` hears why a null came back.
 */
export async function readLsof(
  select: readonly string[],
  options: {
    timeoutMs: number;
    maxBuffer?: number;
    requireComplete?: boolean;
    failed?: (why: string) => void;
  },
): Promise<string | null> {
  const began = performance.now();
  try {
    // `-b` keeps lsof off the kernel calls that can block on a stuck mount,
    // which once held a whole reading past its time limit. The limit is an
    // `AbortSignal.timeout`, so a unit test reading through it counts it on
    // its load clock (`requestDeadlinesOnLoadClock`) and a loaded computer
    // does not fail it.
    const { stdout } = await exec("/usr/sbin/lsof", ["-b", "-n", "-P", "-w", ...select], {
      env: hostEnv({ LC_ALL: "C" }),
      encoding: "utf8",
      signal: AbortSignal.timeout(options.timeoutMs),
      ...(options.maxBuffer ? { maxBuffer: options.maxBuffer } : {}),
    });
    return stdout;
  } catch (caught) {
    const failed = caught as { stdout?: unknown; code?: unknown; killed?: boolean };
    if (
      !options.requireComplete &&
      failed.code === 1 &&
      failed.killed !== true &&
      typeof failed.stdout === "string" &&
      failed.stdout.length > 0
    )
      return failed.stdout;
    options.failed?.(execFailure(caught, options.timeoutMs, performance.now() - began));
    return null;
  }
}

export async function procPids(): Promise<number[] | null> {
  try {
    return (await readdir("/proc")).filter((entry) => /^\d+$/.test(entry)).map(Number);
  } catch {
    return null;
  }
}

export async function procOpenFiles(pid: number): Promise<string[]> {
  const fds = await readdir(`/proc/${pid}/fd`).catch(() => [] as string[]);
  const targets = await Promise.all(
    fds.map((fd) => readlink(`/proc/${pid}/fd/${fd}`).catch(() => "")),
  );
  return targets.filter((target) => target !== "");
}

/**
 * The files and disks a program on Linux has open for writing. One with no
 * name left, such as the shared memory of a virtual machine, is left out: it
 * is no file anyone keeps.
 */
export async function procWrittenFiles(pid: number): Promise<string[]> {
  const fds = await readdir(`/proc/${pid}/fd`).catch(() => [] as string[]);
  const written = await Promise.all(
    fds.map(async (fd) => {
      try {
        const info = await readFile(`/proc/${pid}/fdinfo/${fd}`, "utf8");
        const flags = Number.parseInt(/^flags:\s*([0-7]+)/m.exec(info)?.[1] ?? "0", 8);
        if ((flags & (constants.O_WRONLY | constants.O_RDWR)) === 0) return "";
        const file = await readlink(`/proc/${pid}/fd/${fd}`);
        if (!file.startsWith("/") || file.startsWith("/memfd:") || file.endsWith(" (deleted)"))
          return "";
        const kind = await stat(`/proc/${pid}/fd/${fd}`);
        return kind.isFile() || kind.isBlockDevice() ? file : "";
      } catch {
        return "";
      }
    }),
  );
  return written.filter((file) => file !== "");
}
