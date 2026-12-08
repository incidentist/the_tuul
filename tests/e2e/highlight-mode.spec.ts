import { expect, test, Page } from "@playwright/test";
import { promises as fs } from "fs";
import {
  enableAdvancedMode,
  getFixturePath,
  navigateToTab,
  openSettingsSection,
  setupTestEnvironment,
  TabId,
} from "./utils";

async function download(page: Page, name: string): Promise<string> {
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name, exact: true }).click();
  return fs.readFile((await (await downloading).path()) as string, "utf8");
}

test.describe("Highlight mode", () => {
  test.beforeEach(async ({ page }) => {
    await setupTestEnvironment(page);
    await enableAdvancedMode(page);
    await navigateToTab(page, TabId.SongInfo);
    await page
      .locator('[name="kbp-file-upload"] input[type="file"]')
      .setInputFiles(getFixturePath("song.kbp"));
    await navigateToTab(page, TabId.Submit);
    await openSettingsSection(page, "Lyric Display");
  });

  test("lights the lyrics word by word, in the subtitles and the settings file", async ({
    page,
  }) => {
    const highlight = page.getByRole("combobox", { name: "Highlight" });
    await expect(highlight).toHaveValue("sweep");
    expect(await download(page, "subtitles.ass")).toContain("\\kf");

    await highlight.selectOption({ label: "Instant by word" });
    const subtitles = await download(page, "subtitles.ass");
    const lyrics = subtitles.split("\n").filter((row) => row.includes("moon"));
    expect(lyrics.length).toBeGreaterThan(0);
    for (const row of lyrics) {
      expect(row).toMatch(/\\t\(\d+,\d+,\\1c&H[0-9A-F]{6}&\\2c&H[0-9A-F]{6}&\)/);
      expect(row).not.toContain("\\kf");
    }
    expect(await download(page, "settings.yaml")).toContain("highlightMode: word-instant");
  });

  test("is only offered in advanced mode", async ({ page }) => {
    await expect(page.getByRole("combobox", { name: "Highlight" })).toBeVisible();

    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Advanced", exact: true })
      .click();
    await expect(page.getByRole("combobox", { name: "Highlight" })).toHaveCount(0);
  });
});
