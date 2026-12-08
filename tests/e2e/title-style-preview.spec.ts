import { test, expect, Page } from "@playwright/test";
import {
  defaultTestConfig,
  navigateToTab,
  openSettingsSection,
  setupBasicInputs,
  setupTestEnvironment,
  TabId,
  uploadTimingsFile,
} from "./utils";

function previewAudio(page: Page) {
  return page.locator(".submit-tab .preview-container audio");
}

function previewState(page: Page) {
  return previewAudio(page).evaluate((el: HTMLAudioElement) => ({
    paused: el.paused,
    time: el.currentTime,
  }));
}

async function playFrom(page: Page, time: number): Promise<void> {
  await previewAudio(page).evaluate((el: HTMLAudioElement, time) => {
    el.muted = true;
    el.currentTime = time;
    return el.play();
  }, time);
  await expect.poll(async () => (await previewState(page)).time).toBeGreaterThan(time);
}

function styleRow(page: Page, name: string) {
  return page.locator(".style-override-row").filter({ hasText: name });
}

test.describe("Title style in the preview", () => {
  test.beforeEach(async ({ page }) => {
    await setupTestEnvironment(page);
    await setupBasicInputs(
      page,
      defaultTestConfig.audioFile,
      defaultTestConfig.lyricsFile,
      defaultTestConfig.artist,
      defaultTestConfig.title,
    );
    await uploadTimingsFile(page, defaultTestConfig.timingsFile);
    await navigateToTab(page, TabId.Submit);
    await openSettingsSection(page, "Fonts and Colors");
    await expect
      .poll(() => previewAudio(page).evaluate((el: HTMLAudioElement) => el.readyState))
      .toBeGreaterThan(0);
  });

  test("editing the title or artist style pauses the preview on the title", async ({ page }) => {
    const title = styleRow(page, "Title");
    await playFrom(page, 6);
    await title.getByRole("combobox").selectOption("Georgia");
    await expect.poll(() => previewState(page)).toEqual({ paused: true, time: 1 });

    const artist = styleRow(page, "Artist");
    await playFrom(page, 6);
    await artist.getByText("Custom style").click();
    expect((await previewState(page)).paused).toBe(false);
    await artist.getByRole("textbox", { name: "Artist primary color hex code" }).fill("#ff0000");
    await expect.poll(() => previewState(page)).toEqual({ paused: true, time: 1 });

    await playFrom(page, 6);
    await artist.getByText("Custom style").click();
    await expect.poll(() => previewState(page)).toEqual({ paused: true, time: 1 });
  });

  test("editing the lyrics style leaves the preview playing", async ({ page }) => {
    await playFrom(page, 6);
    await page
      .getByRole("textbox", { name: "primary color hex code", exact: true })
      .fill("#ff0000");
    await expect.poll(async () => (await previewState(page)).time).toBeGreaterThan(7);
    expect((await previewState(page)).paused).toBe(false);
  });
});
