import { test, expect } from "@playwright/test";
test.skip(process.env.WATCH_DESIGN_QA !== "1", "Needs Watch fixture");
for (const mode of ["listen", "watch"])
  test(
    mode + " drag preview stays local until release and keyboard commits once",
    async ({ page }) => {
      await page.goto("/dev/" + mode + "-design");
      await page.waitForFunction(() => !!window.watchQA);
      const slider = page.getByRole("slider", {
        name: mode === "watch" ? "Playback position" : "Listen progress",
      });
      const bounds = (await slider.boundingBox())!;
      const count = () =>
        page.evaluate(
          () =>
            window.watchQA!.calls.filter((c) => c.action === "playback").length,
        );
      await page.mouse.move(bounds.x + 10, bounds.y + bounds.height / 2);
      await page.mouse.down();
      await page.mouse.move(
        bounds.x + bounds.width * 0.65,
        bounds.y + bounds.height / 2,
        { steps: 8 },
      );
      expect(await count()).toBe(0);
      expect(Number(await slider.inputValue())).toBeGreaterThan(20);
      await page.mouse.up();
      await slider.blur();
      expect(await count()).toBe(1);
      await slider.focus();
      await page.keyboard.down("ArrowRight");
      await page.keyboard.down("ArrowRight");
      expect(await count()).toBe(1);
      await page.keyboard.up("ArrowRight");
      expect(await count()).toBe(2);
    },
  );
