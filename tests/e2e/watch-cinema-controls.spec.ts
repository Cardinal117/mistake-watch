import { expect, test } from "@playwright/test";
import { previewCatalogue } from "../fixtures/watch-preview-data";
test.skip(process.env.WATCH_DESIGN_QA !== "1", "Needs Watch fixture");
for (const width of [1440, 390, 320])
  test("Watch navigation and cinema " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.route("**/api/media/assets", (r) =>
      r.fulfill({ json: previewCatalogue(12) }),
    );
    await page.goto("/dev/watch-design?network=1");
    await page.waitForFunction(() => !!window.watchQA);
    const shell = page.locator(".watch-redesign");
    const bar = page.locator(".watch-viewbar");
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const mode = page.getByRole("tablist", { name: "Room mode" });
    await expect(mode).toHaveCount(1);
    await expect(mode).toBeVisible();
    await expect(button("Leave room")).toHaveAttribute("title", "Leave room");
    await expect(button("Leave room")).toBeInViewport();
    await button("Leave room").click();
    await button("No, stay here").click();
    await expect(bar.getByText("Now Playing", { exact: true })).toBeVisible();
    const video = page.locator("video");
    const node = await video.elementHandle();
    await video.click();
    await expect(shell).toHaveAttribute("data-cinema", "true");
    await expect(mode).toBeVisible();
    await expect(bar.getByText("Catalogue", { exact: true })).toBeVisible();
    await video.click();
    await expect(video).toHaveJSProperty("paused", false);
    await video.dblclick();
    await expect
      .poll(() => page.evaluate(() => !!document.fullscreenElement))
      .toBe(true);
    await expect(video).toHaveJSProperty("paused", false);
    await button("Exit fullscreen").click();
    await button("Dock player").click();
    await expect(shell).toHaveAttribute("data-cinema", "false");
    const search = bar.getByRole("searchbox");
    await search.fill("F");
    await search.press("k");
    await expect(video).toHaveJSProperty("paused", false);
    await search.blur();
    await page.keyboard.press("k");
    await expect(video).toHaveJSProperty("paused", true);
    await page.evaluate(() => window.watchQA!.setPlaybackPermission(false));
    await expect(page.locator(".watch-play")).toBeDisabled();
    await page.keyboard.press("k");
    await expect(video).toHaveJSProperty("paused", true);
    expect(await node!.evaluate((el) => el.isConnected)).toBe(true);
  });

test("keyboard shortcuts and dock fullscreen retain the room source", async ({
  page,
}) => {
  await page.goto("/dev/watch-design");
  const video = page.locator("video");
  await expect(video).toHaveJSProperty("readyState", 4);
  const shell = page.locator(".watch-redesign");
  await page.keyboard.press("c");
  await expect(shell).toHaveAttribute("data-cinema", "true");
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(() => video.evaluate((v) => (v as HTMLVideoElement).currentTime))
    .toBe(10);
  await page.keyboard.press("ArrowLeft");
  await expect
    .poll(() => video.evaluate((v) => (v as HTMLVideoElement).currentTime))
    .toBe(0);
  await page.keyboard.press("Space");
  await expect(video).toHaveJSProperty("paused", false);
  await page.keyboard.press("m");
  await expect(video).toHaveJSProperty("muted", true);
  await page.keyboard.press("c");
  await expect(shell).toHaveAttribute("data-cinema", "false");
  await page.getByRole("button", { name: "Fullscreen from dock" }).click();
  await expect
    .poll(() => page.evaluate(() => !!document.fullscreenElement))
    .toBe(true);
  await page.keyboard.press("f");
  await expect
    .poll(() => page.evaluate(() => !!document.fullscreenElement))
    .toBe(false);
});
test("native video fallback when wrapper fullscreen is unavailable", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(Element.prototype, "requestFullscreen", {
      value: undefined,
    });
    Object.defineProperty(HTMLVideoElement.prototype, "webkitEnterFullscreen", {
      value: function (this: HTMLVideoElement) {
        this.dataset.native = "entered";
      },
    });
  });
  await page.goto("/dev/watch-design");
  await page.getByRole("button", { name: "Fullscreen from dock" }).click();
  await expect(page.locator("video")).toHaveAttribute("data-native", "entered");
});
