import { expect, type Locator, test } from "@playwright/test";
import { scratchDir } from "../helpers/scratchDirs";
import {
  seedAccountAuth,
  seedAccountRegistry,
  seedAccountRoot,
  seedAccountStore,
} from "./accountFixtures";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { focusOn, pressKey, pressWindowKey } from "./windowKeys";

/** A throwaway look at the Intelligence settings, for a picture before and after. */

let launched: LaunchedApp | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

function seedGrok(userDataDir: string, kind: "subscription_oauth" | "api_key"): void {
  seedAccountRoot(userDataDir);
  seedAccountStore(userDataDir, "xai", "acct-grok");
  seedAccountAuth(userDataDir, "xai", "acct-grok", {
    xai:
      kind === "subscription_oauth"
        ? {
            type: "oauth",
            access: "a",
            refresh: "r",
            expires: Date.now() + 30 * 24 * 60 * 60 * 1000,
          }
        : { type: "api_key", key: "xai-invented-key-for-tests" },
  });
  seedAccountRegistry(userDataDir, [
    {
      id: "acct-grok",
      providerId: "xai",
      kind,
      label: "Personal",
      enabled: true,
      createdAt: Date.parse("2026-08-01T00:00:00Z"),
    },
  ]);
}

async function openIntelligence(app: LaunchedApp): Promise<Locator> {
  await pressWindowKey(app.app, ",", ["meta"]);
  const tab = app.page.locator('[role="tab"][id$="-tab-subscriptions"]');
  await focusOn(tab);
  await pressKey(tab, "Enter");
  await expect(app.page.locator("[data-intelligence-block='web-search']")).toBeVisible();
  return app.page.locator("[data-intelligence-block='image-generation']");
}

test("the Intelligence settings around Image generation", async () => {
  const userDataDir = scratchDir("infinitary-video-look-");
  seedGrok(userDataDir, "subscription_oauth");
  launched = await launchApp({ userDataDir, withMockProvider: true });
  await resizeWindow(launched.app, launched.page, { width: 1440, height: 900 });
  const images = await openIntelligence(launched);
  await expect(images).toBeVisible();
  await images.evaluate((node) => node.scrollIntoView({ block: "start" }));
  await launched.page.waitForTimeout(500);
  await launched.page.screenshot({
    path: test.info().outputPath("evidence", "intelligence.png"),
  });
});
