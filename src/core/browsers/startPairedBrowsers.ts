import { join } from "node:path";
import { remoteAllowed } from "@shared/remoteAccess";
import type { CoreEventSink } from "../events";
import type { ManagedPolicyOwner } from "../policy/managedPolicy";
import type { StandIns } from "../standIns";
import { HomeBrowserDoor } from "./homeBrowserDoor";
import { tailscaleAppCommand } from "./tailscaleApp";

/**
 * The browsers the captain pairs (docs/browser-door.md): a window that is a
 * view as any other, kept apart from the devices, whose list it never joins.
 */
export function startPairedBrowsers(input: {
  paths: { userData: string };
  app: { packaged: boolean };
  standIns: StandIns;
  policy: Pick<ManagedPolicyOwner, "current" | "subscribe">;
  emit: CoreEventSink;
}) {
  const { standIns, policy, emit } = input;
  const pairedBrowsers = new HomeBrowserDoor({
    dir: join(input.paths.userData, "browsers"),
    tailscaleCommand: tailscaleAppCommand(input.app.packaged, process.env),
    ...(standIns.browserDoorPort !== undefined ? { port: standIns.browserDoorPort } : {}),
    allows: () => remoteAllowed(policy.current().effective, "computer-windows"),
    emit: (view) => emit("inf:browsers", view),
    onProblem: (text) => console.warn(`[browsers] ${text}`),
  });
  const stopPolicy = policy.subscribe(() => void pairedBrowsers.read());
  return {
    pairedBrowsers,
    /**
     * A removal changes the list at once and its file after; the quit and a home move wait for it,
     * so a removed browser never comes back paired.
     */
    stopPairedBrowsers: (): Promise<void> => {
      stopPolicy();
      const saved = pairedBrowsers.pairing.saved();
      pairedBrowsers.close();
      return saved;
    },
  };
}
