import { BrowserContext, expect, Locator, test, Page } from "@playwright/test";
import { execFileSync } from "child_process";
import fs from "fs/promises";
import JSZip from "jszip";
import os from "os";
import path from "path";
import {
  defaultTestConfig,
  enableAdvancedMode,
  expectFileDownload,
  expectSuccessMessage,
  getFixturePath,
  loadAndEnterLyrics,
  loadAndEnterTimings,
  mockSeparateTrackApi,
  navigateToTab,
  openSettingsSection,
  setupTestEnvironment,
  TabId,
  uploadAudioFile,
} from "./utils";

/**
 * Load the fixture song, its lyrics and its timings, and open the Submit tab in advanced mode.
 */
async function loadFixtureProject(page: Page, context: BrowserContext): Promise<void> {
  await setupTestEnvironment(page);
  await enableAdvancedMode(page);
  await mockSeparateTrackApi(context);
  await navigateToTab(page, TabId.SongInfo);
  await uploadAudioFile(
    page,
    defaultTestConfig.audioFile,
    defaultTestConfig.artist,
    defaultTestConfig.title,
  );
  await navigateToTab(page, TabId.LyricInput);
  await loadAndEnterLyrics(page, defaultTestConfig.lyricsFile);
  await navigateToTab(page, TabId.SongTiming);
  await loadAndEnterTimings(page, defaultTestConfig.timingsFile);
  await expectSuccessMessage(page, ".song-timing-tab");
  await navigateToTab(page, TabId.Submit);
}

/**
 * Count the pixels that clearly differ between two screenshots.
 */
function differingPixels(page: Page, before: Buffer, after: Buffer): Promise<number> {
  return page.evaluate(
    async (images) => {
      const [a, b] = await Promise.all(
        images.map(async (base64) => {
          const blob = await (await fetch(`data:image/png;base64,${base64}`)).blob();
          const bitmap = await createImageBitmap(blob);
          const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
          context.drawImage(bitmap, 0, 0);
          return context.getImageData(0, 0, bitmap.width, bitmap.height).data;
        }),
      );
      let differing = 0;
      for (let i = 0; i < a.length; i += 4) {
        const most = Math.max(...[0, 1, 2].map((c) => Math.abs(a[i + c] - b[i + c])));
        differing += most > 40 ? 1 : 0;
      }
      return differing;
    },
    [before, after].map((image) => image.toString("base64")),
  );
}

/**
 * Get the canvas's pixels as a PNG. A screenshot can include a sliver of the page around it.
 */
async function canvasPicture(canvas: Locator): Promise<Buffer> {
  await settledScreenshot(canvas);
  const png = await canvas.evaluate((element: HTMLCanvasElement) => {
    const copy = document.createElement("canvas");
    copy.width = element.clientWidth * devicePixelRatio;
    copy.height = element.clientHeight * devicePixelRatio;
    copy.getContext("2d")!.drawImage(element, 0, 0, copy.width, copy.height);
    return copy.toDataURL("image/png").split(",")[1];
  });
  return Buffer.from(png, "base64");
}

/**
 * Get a frame of an MP4 as a PNG.
 */
async function videoFrame(page: Page, base64: string, time: number): Promise<Buffer> {
  const png = await page.evaluate(
    async ([base64, time]) => {
      const bytes = Uint8Array.from(atob(base64 as string), (c) => c.charCodeAt(0));
      const video = document.createElement("video");
      video.muted = true;
      video.src = URL.createObjectURL(new Blob([bytes], { type: "video/mp4" }));
      await new Promise((resolve, reject) => {
        video.onloadeddata = resolve;
        video.onerror = () => reject(new Error(video.error?.message));
      });
      const seeked = new Promise((resolve) => (video.onseeked = resolve));
      video.currentTime = time as number;
      await seeked;
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext("2d")!.drawImage(video, 0, 0);
      return canvas.toDataURL("image/png").split(",")[1];
    },
    [base64, time] as const,
  );
  return Buffer.from(png, "base64");
}

/**
 * Get the mean color difference between two pictures, after drawing both at the same width.
 */
function meanDifference(page: Page, before: Buffer, after: Buffer, width = 64): Promise<number> {
  return page.evaluate(
    async ([width, ...images]) => {
      const height = ((width as number) * 9) / 16;
      const [a, b] = await Promise.all(
        images.map(async (base64) => {
          const blob = await (await fetch(`data:image/png;base64,${base64}`)).blob();
          const context = new OffscreenCanvas(width as number, height).getContext("2d")!;
          context.imageSmoothingQuality = "high";
          context.drawImage(await createImageBitmap(blob), 0, 0, width as number, height);
          return context.getImageData(0, 0, width as number, height).data;
        }),
      );
      let sum = 0;
      for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
      return sum / (a.length * 0.75);
    },
    [width, before.toString("base64"), after.toString("base64")] as const,
  );
}

/**
 * Take a screenshot of the element once it has stopped changing.
 */
async function settledScreenshot(element: Locator): Promise<Buffer> {
  await element.page().waitForTimeout(3000);
  let last = await element.screenshot();
  await expect
    .poll(async () => {
      const previous = last;
      last = await element.screenshot();
      return last.equals(previous);
    })
    .toBe(true);
  return last;
}

async function downloadSubtitles(page: Page): Promise<string> {
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "subtitles.ass", exact: true }).click();
  const download = await downloading;
  return fs.readFile((await download.path()) as string, "utf8");
}

// The folder that the repository's plugins are built into.
let builtPlugins = "";

test.beforeAll(async () => {
  builtPlugins = await fs.mkdtemp(path.join(os.tmpdir(), "plugins-"));
  execFileSync("node", ["scripts/build-plugins.mjs", builtPlugins]);
});

async function openInstallDialog(page: Page): Promise<Locator> {
  const section = page.getByRole("button", { name: "Plugins", exact: true });
  if ((await section.getAttribute("aria-expanded")) === "false") {
    await openSettingsSection(page, "Plugins");
  }
  const dialog = page.getByRole("dialog", { name: "Install a plugin" });
  await expect(dialog).toBeHidden();
  // A dialog reopened during its closing animation would close again.
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: "Install a Plugin" }).click();
  return dialog;
}

/**
 * Enter the plugin's code in the install dialog, and click Install.
 */
async function submitPlugin(page: Page, code: string): Promise<Locator> {
  const dialog = await openInstallDialog(page);
  await dialog.getByRole("textbox", { name: "Plugin code" }).fill(code);
  await dialog.getByRole("button", { name: "Install", exact: true }).click();
  return dialog;
}

/**
 * Wait until the plugin is installed, open its card and turn it on.
 */
async function turnOnPlugin(page: Page, dialog: Locator, name: string): Promise<Locator> {
  // Reading a plugin's code may take 20 s.
  await expect(dialog).toBeHidden({ timeout: 25000 });
  await openSettingsSection(page, name);
  const card = page.getByRole("group", { name, exact: true });
  await card.getByRole("checkbox", { name }).check({ force: true });
  return card;
}

async function installPlugin(page: Page, code: string, name: string): Promise<Locator> {
  return turnOnPlugin(page, await submitPlugin(page, code), name);
}

/**
 * Install one of the repository's plugins from its built file, open its card and turn it on.
 */
async function installBuiltPlugin(page: Page, id: string, name: string): Promise<Locator> {
  const dialog = await openInstallDialog(page);
  await dialog.locator('input[type="file"]').setInputFiles(path.join(builtPlugins, `${id}.js`));
  await dialog.getByRole("button", { name: "Install", exact: true }).click();
  return turnOnPlugin(page, dialog, name);
}

test.describe("Visual effects", () => {
  test.describe.configure({ timeout: 300000 });

  test.beforeEach(async ({ page, context }) => {
    await loadFixtureProject(page, context);
  });

  test("the bouncing ball draws in the preview, and comes back with its subtitles", async ({
    page,
  }) => {
    const ball = await installBuiltPlugin(page, "bouncing-ball", "Bouncing Ball");
    const enabled = ball.getByRole("checkbox", { name: "Bouncing Ball" });
    const size = ball.getByRole("spinbutton", { name: "Size" });
    await size.fill("4.5");
    const preview = page.locator(".preview-stage .video-container");
    await page.locator(".preview-container audio").evaluate((audio: HTMLAudioElement) => {
      audio.currentTime = 10;
    });
    const inPreview = page.getByRole("checkbox", { name: "Effects in preview" });
    await inPreview.uncheck({ force: true });
    const plain = await settledScreenshot(preview);
    await inPreview.check({ force: true });
    // The ball isn't drawn until the lyrics' layout is measured.
    await expect
      .poll(async () => differingPixels(page, plain, await settledScreenshot(preview)), {
        timeout: 30000,
      })
      .toBeGreaterThan(50);

    const subtitles = await downloadSubtitles(page);
    expect(subtitles).toMatch(
      /^Project Settings: .*\{id: bouncing-ball, version: 1\.0\.0, .*radius: 4\.5\b/m,
    );
    expect(subtitles).not.toContain(",bouncing-ball,");

    await enabled.uncheck({ force: true });
    await navigateToTab(page, TabId.SongInfo);
    await page.locator('[name="ass-file-upload"] input[type="file"]').setInputFiles({
      name: "subtitles.ass",
      mimeType: "text/plain",
      buffer: Buffer.from(subtitles),
    });
    await page.click('.modal-card-foot button:has-text("Replace")');
    await expect(page.locator('[name="ass-file-upload"] .file-name')).toHaveText("subtitles.ass");
    await navigateToTab(page, TabId.Submit);
    await expect(enabled).toBeChecked();
    await expect(size).toHaveValue("4.5");
  });

  test("each plugin has a card of its own, in advanced mode only", async ({ page }) => {
    const ball = await installBuiltPlugin(page, "bouncing-ball", "Bouncing Ball");
    await expect(ball.getByRole("combobox", { name: "Lands On" })).toHaveValue("syllable");

    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Advanced", exact: true })
      .click();
    await expect(page.getByRole("button", { name: "Bouncing Ball" })).toHaveCount(0);
  });

  test("the vocal pulse follows the track picked for it", async ({ page }) => {
    await navigateToTab(page, TabId.SongInfo);
    await page
      .locator('[name="vocal-track-upload"] input[type="file"]')
      .setInputFiles(getFixturePath("project/vocals.mp3"));
    await navigateToTab(page, TabId.Submit);
    const pulse = await installBuiltPlugin(page, "vocal-pulse", "Vocal Pulse");
    const track = pulse.getByRole("combobox", { name: "Audio Track" });
    await expect(track).toHaveValue("auto");

    await track.selectOption("file:vocals/vocals.mp3");
    const subtitles = await downloadSubtitles(page);
    expect(subtitles).toMatch(
      /^Project Settings: .*\{id: vocal-pulse, .*tracks: \{level: file:vocals\/vocals\.mp3\}/m,
    );
  });

  test("the line being sung vibrates with the picked track, vocals or backing", async ({
    page,
  }) => {
    await navigateToTab(page, TabId.SongInfo);
    for (const [upload, file] of [
      ["vocal-track-upload", "project/vocals.mp3"],
      ["backing-track-upload", "project/backing.mp3"],
    ]) {
      await page
        .locator(`[name="${upload}"] input[type="file"]`)
        .setInputFiles(getFixturePath(file));
    }
    await navigateToTab(page, TabId.Submit);
    const vibration = await installBuiltPlugin(page, "lyric-vibration", "Lyric Vibration");
    const track = vibration.getByRole("combobox", { name: "Audio Track" });
    await expect(track).toHaveValue("auto");
    await expect(track.getByRole("option")).toHaveText([
      "Automatic",
      "Full track",
      "vocals.mp3",
      "backing.mp3",
    ]);
    await track.selectOption("file:backing/backing.mp3");
    await vibration.getByRole("spinbutton", { name: "Intensity" }).fill("3");
    await vibration.getByRole("spinbutton", { name: "Noisiness Threshold" }).fill("0.05");

    // Both times are in a pause of the line, so nothing moves without the effect.
    const preview = page.locator(".preview-stage .video-container");
    const pictures = async () => {
      const taken: Buffer[] = [];
      for (const time of [9.9, 10.05]) {
        await page
          .locator(".preview-container audio")
          .evaluate((audio: HTMLAudioElement, t) => (audio.currentTime = t), time);
        taken.push(await settledScreenshot(preview));
      }
      return taken;
    };
    const [first, second] = await pictures();
    await page.getByRole("checkbox", { name: "Effects in preview" }).uncheck({ force: true });
    const [plainFirst, plainSecond] = await pictures();
    const still = await differingPixels(page, plainFirst, plainSecond);
    expect(await differingPixels(page, first, second)).toBeGreaterThan(500 + 10 * still);

    const subtitles = await downloadSubtitles(page);
    expect(subtitles).toMatch(
      /^Project Settings: .*\{id: lyric-vibration, version: 1\.0\.0, .*noisiness: 0\.05\}, tracks: \{voice: file:backing\/backing\.mp3\}/m,
    );
  });
});

/**
 * Write a plugin whose `prepare` runs `body`.
 */
function pluginCode(id: string, name: string, body: string): string {
  return `export default { id: "${id}", version: "1.0.0", name: "${name}", description: "A test.",
    options: {}, prepare() { ${body} }, frame() { return {}; } };`;
}

test.describe("Installed plugins", () => {
  test.describe.configure({ timeout: 300000 });

  test.beforeEach(async ({ page, context }) => {
    await loadFixtureProject(page, context);
    await openSettingsSection(page, "Plugins");
  });

  test("a pasted plugin draws in the preview and the video, and survives a reload", async ({
    page,
  }) => {
    const code = await fs.readFile(getFixturePath("plugin.js"), "utf8");
    const card = await installPlugin(page, code, "Test Discs");
    await card.getByRole("spinbutton", { name: "Disc Size" }).fill("60");
    const preview = page.locator(".preview-stage .video-container");
    const inPreview = page.getByRole("checkbox", { name: "Effects in preview" });
    // On a held note.
    const seek = () =>
      page.locator(".preview-container audio").evaluate((audio: HTMLAudioElement) => {
        audio.currentTime = 15.5;
      });
    await seek();
    const drawn = await settledScreenshot(preview);
    await inPreview.uncheck({ force: true });
    const plain = await settledScreenshot(preview);
    expect(await differingPixels(page, plain, drawn)).toBeGreaterThan(5000);

    const subtitles = await downloadSubtitles(page);
    expect(subtitles).toMatch(
      /^Project Settings: .*\{id: test-discs, version: 1\.0\.0, .*size: 60\b/m,
    );
    expect(subtitles).not.toMatch(/featureAt|Dialogue: [^\n]*test-discs/);

    await page.reload();
    await navigateToTab(page, TabId.Submit);
    await openSettingsSection(page, "Test Discs");
    await expect(card.getByRole("checkbox", { name: "Test Discs" })).toBeChecked();
    await expect(card.getByRole("spinbutton", { name: "Disc Size" })).toHaveValue("60");

    await page.click('button:has-text("Create Video")');
    const zip = await JSZip.loadAsync(await fs.readFile(await expectFileDownload(page, 240000)));
    const name = Object.keys(zip.files).find((file) => file.endsWith(".mp4"))!;
    const exported = await videoFrame(page, await zip.file(name)!.async("base64"), 15.5);
    for (const file of ["settings.yaml", "subtitles.ass"]) {
      expect(await zip.file(file)!.async("string")).not.toContain("featureAt");
    }
    // The video's separation also gives the preview its vocals.
    await seek();
    const ownPixels = await canvasPicture(preview.locator("canvas.subtitle-canvas"));
    const toDrawn = await meanDifference(page, exported, ownPixels, 256);
    expect(await meanDifference(page, exported, plain, 256)).toBeGreaterThan(2 * toDrawn);

    // The project still lists the plugin after it is removed, as missing.
    await openSettingsSection(page, "Plugins");
    const plugins = page.getByRole("group", { name: "Plugins" });
    await plugins.getByRole("button", { name: "Remove Test Discs" }).click();
    await expect(page.getByRole("button", { name: "Test Discs" })).toHaveCount(0);
    await expect(plugins).toContainText("This project uses plugins that aren't installed.");
    const list = plugins.getByRole("list", { name: "Plugins" });
    await expect(list).toHaveText("test-discs (missing)");
    expect(await downloadSubtitles(page)).toContain("test-discs");
    await list.getByRole("button", { name: "Forget test-discs" }).click();
    await expect(list).toHaveCount(0);
    expect(await downloadSubtitles(page)).not.toContain("test-discs");
  });

  test("dragging a plugin in the list moves its card, and its place in the project", async ({
    page,
  }) => {
    for (const name of ["Alpha", "Beta", "Gamma"]) {
      await installPlugin(page, pluginCode(name.toLowerCase(), name, ""), name);
    }
    const list = page.getByRole("group", { name: "Plugins" }).getByRole("listitem");
    const cards = page.getByRole("button", { name: /^(Alpha|Beta|Gamma)$/ });
    const expectOrder = async (...names: string[]) => {
      await expect(list).toHaveText(names.map((name) => `${name}, version 1.0.0`));
      await expect(cards).toHaveText(names);
    };
    await expectOrder("Alpha", "Beta", "Gamma");

    // Without `exact`, the name would also match "Remove Gamma".
    const grip = page.getByRole("button", { name: "Move Gamma", exact: true });
    await grip.hover();
    await page.mouse.down();
    const first = (await list.filter({ hasText: "Alpha" }).boundingBox())!;
    await page.mouse.move(first.x + first.width / 2, first.y + 2, { steps: 5 });
    await page.mouse.up();
    await expectOrder("Gamma", "Alpha", "Beta");
    expect(await downloadSubtitles(page)).toMatch(
      /^Project Settings: .*id: gamma, .*id: alpha, .*id: beta, /m,
    );

    await grip.focus();
    await page.keyboard.press("ArrowDown");
    await expectOrder("Alpha", "Gamma", "Beta");
    await expect(grip).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expectOrder("Alpha", "Beta", "Gamma");

    await page.reload();
    await navigateToTab(page, TabId.Submit);
    await openSettingsSection(page, "Plugins");
    await expectOrder("Alpha", "Beta", "Gamma");
  });

  test("Start Over keeps the plugins, and resets their settings as asked", async ({ page }) => {
    const startOver = page.getByRole("navigation").getByRole("button", { name: "Start Over" });
    const dialog = page.getByRole("dialog");
    const confirm = dialog.getByRole("button", { name: "Start over" });
    const resets = dialog.getByRole("checkbox", { name: "Also reset the plugin settings" });
    await startOver.click();
    await expect(confirm).toBeVisible();
    await expect(resets).toHaveCount(0);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();

    const code = await fs.readFile(getFixturePath("plugin.js"), "utf8");
    const card = await installPlugin(page, code, "Test Discs");
    const enabled = card.getByRole("checkbox", { name: "Test Discs" });
    const size = card.getByRole("spinbutton", { name: "Disc Size" });
    const defaultSize = await size.inputValue();
    await size.fill("60");

    await startOver.click();
    await expect(resets).not.toBeChecked();
    await confirm.click();
    await expect(page).toHaveURL(/#song$/);
    await navigateToTab(page, TabId.Submit);
    await expect(enabled).toBeChecked();
    await expect(size).toHaveValue("60");

    await startOver.click();
    await dialog.getByText("Also reset the plugin settings").click();
    await confirm.click();
    await expect(page).toHaveURL(/#song$/);
    await navigateToTab(page, TabId.Submit);
    await expect(enabled).not.toBeChecked();
    await enabled.check({ force: true });
    await expect(size).toHaveValue(defaultSize);
  });

  test("a hostile plugin can't reach anything, and doesn't stop the others", async ({ page }) => {
    const requests: string[] = [];
    page.on("request", (request) => requests.push(request.url()));
    const reach = `const found = ["fetch", "XMLHttpRequest", "WebSocket", "indexedDB", "postMessage",
        "importScripts", "navigator", "self"].filter((name) => typeof globalThis[name] !== "undefined");
      if (found.length) throw new Error("found " + found);
      fetch("/plugin-was-here");`;
    const reaching = await installPlugin(page, pluginCode("reacher", "Reacher", reach), "Reacher");
    await expect(reaching).toContainText("'fetch' is not defined");

    const endless = await installPlugin(
      page,
      pluginCode("endless", "Endless", "for (;;) {}"),
      "Endless",
    );
    await expect(endless).toContainText("The plugin took too long and was stopped.", {
      timeout: 20000,
    });

    const deep = await installPlugin(
      page,
      pluginCode("deep", "Deep", "(function again() { again(); })();"),
      "Deep",
    );
    await expect(deep).toContainText("stack overflow", { timeout: 20000 });

    // The other plugins still draw.
    await installBuiltPlugin(page, "syllable-sparks", "Syllable Sparks");
    const preview = page.locator(".preview-stage .video-container");
    await page.locator(".preview-container audio").evaluate((audio: HTMLAudioElement) => {
      audio.currentTime = 10;
    });
    await page.waitForTimeout(8000);
    const drawn = await settledScreenshot(preview);
    await page.getByRole("checkbox", { name: "Effects in preview" }).uncheck({ force: true });
    expect(await differingPixels(page, await settledScreenshot(preview), drawn)).toBeGreaterThan(
      20,
    );
    expect(requests.filter((url) => url.includes("plugin-was-here"))).toEqual([]);
  });

  test("a plugin that the sandbox can't stop is stopped with its worker", async ({ page }) => {
    // QuickJS can't be interrupted during a native call, and this one takes hours.
    const endless = `"a".repeat(2e7).includes("a".repeat(1e7) + "b");`;
    const dialog = await submitPlugin(page, `${endless} ${pluginCode("early", "Early", "")}`);
    await expect(dialog).toContainText("The plugin took too long and was stopped.", {
      timeout: 40000,
    });
    await dialog.getByRole("button", { name: "Cancel" }).click();

    await installBuiltPlugin(page, "syllable-sparks", "Syllable Sparks");
    const card = await installPlugin(page, pluginCode("hanging", "Hanging", endless), "Hanging");
    await expect(card).toContainText("The plugin hung.", { timeout: 60000 });

    // The compositor is used again once the plugin doesn't hang.
    const replacing = await submitPlugin(page, pluginCode("hanging", "Hanging", ""));
    await expect(replacing).toBeHidden({ timeout: 25000 });
    await expect(card).not.toContainText("The plugin hung.");
    const preview = page.locator(".preview-stage .video-container");
    await page.locator(".preview-container audio").evaluate((audio: HTMLAudioElement) => {
      audio.currentTime = 10;
    });
    const drawn = await settledScreenshot(preview);
    await page.getByRole("checkbox", { name: "Effects in preview" }).uncheck({ force: true });
    expect(await differingPixels(page, await settledScreenshot(preview), drawn)).toBeGreaterThan(
      20,
    );
  });

  test("a plugin that fails stops the video, and can be disabled from the error", async ({
    page,
  }) => {
    const code = pluginCode("failing", "Failing", "throw new Error('out of order');");
    const card = await installPlugin(page, code, "Failing");
    await expect(card).toContainText("out of order", { timeout: 20000 });

    await page.click('button:has-text("Create Video")');
    const error = page.getByText("There was a problem generating the video with Failing:");
    await expect(error).toContainText("out of order", { timeout: 120000 });
    await error.getByRole("button", { name: "Disable Failing" }).click();
    await expect(error).toBeHidden();
    await expect(card.getByRole("checkbox", { name: "Failing" })).not.toBeChecked();
  });

  test("code that isn't a plugin isn't installed", async ({ page }) => {
    const alone = `import x from "https://example.com/x.js"; ${pluginCode("alone", "Alone", "")}`;
    for (const [code, message] of [
      ["hello", "The plugin failed"],
      ["export default {}", "needs a prepare() and a frame()"],
      ["for (;;) {}", "took too long"],
      [alone, "can only import"],
    ]) {
      const dialog = await submitPlugin(page, code);
      await expect(dialog).toContainText(message);
      await dialog.getByRole("button", { name: "Cancel" }).click();
    }
    await expect(page.getByRole("list", { name: "Plugins" })).toHaveCount(0);
  });
});

test.describe("Shader and text effects", () => {
  test.describe.configure({ timeout: 300000 });

  test.beforeEach(async ({ page, context }) => {
    await loadFixtureProject(page, context);
  });

  test("a shader effect draws in the preview but not in the subtitles", async ({ page }) => {
    const failures: string[] = [];
    page.on("console", (message) => {
      if (/compositor failed|doesn't compile/.test(message.text())) failures.push(message.text());
    });
    const sparks = await installBuiltPlugin(page, "syllable-sparks", "Syllable Sparks");
    await sparks.getByRole("spinbutton", { name: "Sparks" }).fill("48");
    const preview = page.locator(".preview-stage canvas.subtitle-canvas");
    await page.locator(".preview-container audio").evaluate((audio: HTMLAudioElement) => {
      // In the middle of the first line.
      audio.currentTime = 10;
    });
    const inPreview = page.getByRole("checkbox", { name: "Effects in preview" });
    await expect(inPreview).toBeChecked();
    // The switch replaces the canvas, which is blank until its first frame.
    await inPreview.uncheck({ force: true });
    const plain = await settledScreenshot(preview);
    await inPreview.check({ force: true });
    const withSparks = await settledScreenshot(preview);
    await inPreview.uncheck({ force: true });
    const plainAgain = await settledScreenshot(preview);

    expect(await differingPixels(page, plain, plainAgain)).toBe(0);
    expect(await differingPixels(page, plain, withSparks)).toBeGreaterThan(20);
    expect(failures).toEqual([]);
    expect(await downloadSubtitles(page)).not.toContain(",syllable-sparks,");
  });

  test("the background pulse moves the background with the band it follows", async ({ page }) => {
    await page
      .locator('[name="background-upload"] [type="file"]')
      .setInputFiles(getFixturePath("background.png"));
    const pulse = await installBuiltPlugin(page, "background-pulse", "Background Pulse");
    await pulse.getByRole("spinbutton", { name: "Zoom" }).fill("1");
    await pulse.getByRole("spinbutton", { name: "Glow" }).fill("1");
    const preview = page.locator(".preview-stage");
    const times = [8, 8.5, 9, 10];
    const picturesAt = async () => {
      const pictures: Buffer[] = [];
      for (const time of times) {
        await page
          .locator(".preview-container audio")
          .evaluate((audio: HTMLAudioElement, t) => (audio.currentTime = t), time);
        pictures.push(await settledScreenshot(preview));
      }
      return pictures;
    };

    const withBass = await picturesAt();
    await pulse.getByRole("combobox", { name: "Band" }).selectOption("All frequencies");
    const withAll = await picturesAt();
    await page.getByRole("checkbox", { name: "Effects in preview" }).uncheck({ force: true });
    const still = await picturesAt();
    const compare = async (from: Buffer[], to: Buffer[]) => {
      const pixels: number[] = [];
      for (const [i, picture] of to.entries()) {
        pixels.push(await differingPixels(page, from[i], picture));
      }
      return pixels;
    };
    const moved = await compare(still, withBass);
    expect(Math.max(...moved)).toBeGreaterThan(500);
    expect(Math.min(...moved)).toBeLessThan(Math.max(...moved) / 2);
    expect(Math.max(...(await compare(still, withAll)))).toBeGreaterThan(500);
    expect(Math.max(...(await compare(withBass, withAll)))).toBeGreaterThan(500);
  });

  test("shader effects look the same in the video and in the preview", async ({ page }) => {
    await page
      .locator('[name="background-upload"] [type="file"]')
      .setInputFiles(getFixturePath("background.png"));
    const pulse = await installBuiltPlugin(page, "background-pulse", "Background Pulse");
    await pulse.getByRole("spinbutton", { name: "Zoom" }).fill("1");
    await pulse.getByRole("spinbutton", { name: "Glow" }).fill("1");
    const sparks = await installBuiltPlugin(page, "syllable-sparks", "Syllable Sparks");
    await sparks.getByRole("spinbutton", { name: "Sparks" }).fill("48");
    const preview = page.locator(".preview-stage .video-container");
    await page.locator(".preview-container audio").evaluate((audio: HTMLAudioElement) => {
      audio.currentTime = 10;
    });
    const withEffects = await canvasPicture(preview.locator("canvas.subtitle-canvas"));
    const inPreview = page.getByRole("checkbox", { name: "Effects in preview" });
    await inPreview.uncheck({ force: true });
    const plain = await settledScreenshot(preview);

    await page.click('button:has-text("Create Video")');
    const zip = await JSZip.loadAsync(await fs.readFile(await expectFileDownload(page, 240000)));
    const name = Object.keys(zip.files).find((file) => file.endsWith(".mp4"))!;
    const video = await zip.file(name)!.async("base64");
    const exported = await videoFrame(page, video, 10);
    // The preview is smaller than the video, and its edges fall elsewhere. A correct video still
    // scores under 8, and one with wrongly converted colors scores 12.
    const toEffects = await meanDifference(page, exported, withEffects);
    expect(toEffects).toBeLessThan(10);
    expect(await meanDifference(page, exported, plain)).toBeGreaterThan(2 * toEffects);
  });

  test("the vocal swell enlarges the sung words in the preview and the video", async ({ page }) => {
    const swell = await installBuiltPlugin(page, "vocal-swell", "Vocal Swell");
    await swell.getByRole("spinbutton", { name: "Size" }).fill("1.6");
    await page.click('button:has-text("Create Video")');
    const zip = await JSZip.loadAsync(await fs.readFile(await expectFileDownload(page, 240000)));
    expect(await zip.file("subtitles.ass")!.async("string")).not.toContain(",vocal-swell,");

    // The video's separation also gives the preview its vocals.
    const preview = page.locator(".preview-stage .video-container");
    const inPreview = page.getByRole("checkbox", { name: "Effects in preview" });
    // On a held note, then in a pause with the lyrics still shown.
    const [sung, pause] = [15.5, 11.4];
    const pictureAt = async (time: number) => {
      await page
        .locator(".preview-container audio")
        .evaluate((audio: HTMLAudioElement, t) => (audio.currentTime = t), time);
      return settledScreenshot(preview);
    };
    const swollen = await pictureAt(sung);
    const ownPixels = await canvasPicture(preview.locator("canvas.subtitle-canvas"));
    const swollenPause = await pictureAt(pause);
    await inPreview.uncheck({ force: true });
    const plain = await pictureAt(sung);
    const plainPause = await pictureAt(pause);

    const moved = await differingPixels(page, plain, swollen);
    expect(moved).toBeGreaterThan(500);
    // The text at rest is drawn from larger letters, so its edges can fall up to a pixel away.
    expect(await differingPixels(page, plainPause, swollenPause)).toBeLessThan(moved / 2);
    const name = Object.keys(zip.files).find((file) => file.endsWith(".mp4"))!;
    const exported = await videoFrame(page, await zip.file(name)!.async("base64"), sung);
    const toSwollen = await meanDifference(page, exported, ownPixels, 256);
    expect(await meanDifference(page, exported, plain, 256)).toBeGreaterThan(2 * toSwollen);
  });
});
