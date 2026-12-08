/**
 * Navigation helpers for Playwright tests
 */
import { Page, expect } from "@playwright/test";

/**
 * Tab IDs used in the application
 */
export enum TabId {
  SongInfo = "song-info-tab-header",
  LyricInput = "lyric-input-tab-header",
  SongTiming = "song-timing-tab-header",
  TimingAdjustment = "timing-adjustment-tab-header",
  VideoPreview = "video-preview-tab-header",
  Submit = "submit-tab-header",
  Help = "help-tab-header",
}

/**
 * Opens the drawer that holds the tabs on a narrow screen. Elsewhere the tabs are always shown.
 */
export async function showTabs(page: Page): Promise<void> {
  const menu = page.getByRole("navigation").getByRole("button", { name: "Menu" });
  if (await menu.isVisible()) {
    await menu.click();
    await expect(menu).toHaveAttribute("aria-expanded", "true");
  }
}

/**
 * Navigates to a specific tab and verifies it's visible
 */
export async function navigateToTab(page: Page, tabId: TabId): Promise<void> {
  await showTabs(page);
  await page.click(`nav.tabs .${tabId}`);

  // Map of tab IDs to expected header text for verification
  const tabHeaderMap = {
    [TabId.SongInfo]: "Files",
    [TabId.LyricInput]: "Lyrics",
    [TabId.SongTiming]: "Song Timing",
    [TabId.TimingAdjustment]: "Timing",
    [TabId.VideoPreview]: "Video Preview",
    [TabId.Submit]: "More Settings",
    [TabId.Help]: "Help",
  };

  // Exact, since "Timing" is also part of "Song Timing".
  await expect(
    page.getByRole("heading", { level: 2, name: tabHeaderMap[tabId], exact: true }),
  ).toBeVisible();
}

/**
 * Checks if a tab is enabled (not disabled)
 */
export async function isTabEnabled(page: Page, tabId: TabId): Promise<boolean> {
  const hasDisabledClass = await page
    .locator(`.${tabId}`)
    .evaluate((el) => el.classList.contains("is-disabled"));
  return !hasDisabledClass;
}

/**
 * Waits for a tab to become enabled
 */
export async function waitForTabToBeEnabled(
  page: Page,
  tabId: TabId,
  timeoutMs = 5000,
): Promise<void> {
  await expect(page.locator(`.${tabId}`)).not.toHaveClass(/is-disabled/, { timeout: timeoutMs });
}

/**
 * Waits for a tab to become disabled
 */
export async function waitForTabToBeDisabled(
  page: Page,
  tabId: TabId,
  timeoutMs = 5000,
): Promise<void> {
  await expect(page.locator(`.${tabId}`)).toHaveClass(/is-disabled/, { timeout: timeoutMs });
}

/**
 * Turns on advanced mode with the navbar button, which shows the Edit tab, the Karaoke Builder
 * Studio files and line display times.
 */
export async function enableAdvancedMode(page: Page): Promise<void> {
  const toggle = page
    .getByRole("navigation")
    .getByRole("button", { name: "Advanced", exact: true });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
}

/**
 * Open a settings section on the Submit tab, unless it is already open, and wait for its
 * animation to end.
 * During the animation, a forced click on a switch in the section may hit the header instead.
 */
export async function openSettingsSection(page: Page, name: string): Promise<void> {
  const header = page.getByRole("button", { name, exact: true });
  if ((await header.getAttribute("aria-expanded")) !== "true") {
    await header.click();
  }
  await expect(header).toHaveAttribute("aria-expanded", "true");
  const body = page.locator(`[id="${await header.getAttribute("aria-controls")}"]`);
  await expect.poll(() => body.evaluate((el) => el.getAnimations().length)).toBe(0);
}
