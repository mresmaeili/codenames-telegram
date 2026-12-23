import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright";
import { createServer } from "vite";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const clientRoot = resolve(repoRoot, "client");
const vite = await createServer({
  configFile: resolve(clientRoot, "vite.config.ts"),
  root: clientRoot,
  logLevel: "error",
  server: {
    host: "127.0.0.1",
    port: 0,
  },
});

let browser;

try {
  await vite.listen();
  const address = vite.httpServer?.address();
  if (!address || typeof address === "string") {
    throw new Error("Vite did not provide a local HTTP server address.");
  }

  const baseUrl = `http://127.0.0.1:${address.port}/?prototype=1`;
  browser = await chromium.launch({ headless: true });

  for (const viewport of [
    { width: 375, height: 667, name: "mobile" },
    { width: 1440, height: 900, name: "desktop" },
  ]) {
    const page = await browser.newPage({
      viewport: { width: viewport.width, height: viewport.height },
    });

    try {
      await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: "Entry", exact: true }).click();
      await page.getByRole("button", { name: "Lobby", exact: true }).waitFor();
      await page.getByRole("button", { name: "Lobby", exact: true }).click();
      await page.getByRole("button", { name: "View as player" }).click();
      await page.getByRole("button", { name: "View as owner" }).click();
      await page.getByRole("button", { name: "Clue", exact: true }).click();

      const board = page.locator("[data-prototype-board-anchor]");
      await board.waitFor({ state: "visible" });
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      await page.evaluate(
        () =>
          new Promise((resolveFrame) =>
            requestAnimationFrame(() =>
              requestAnimationFrame(resolveFrame),
            ),
          ),
      );

      const baseline = await board.boundingBox();
      assert.ok(baseline, `${viewport.name}: board anchor was not measurable`);
      await page.getByRole("button", { name: "Reset", exact: true }).click();
      await page.evaluate(() => {
        window.__layoutShiftAudit = [];
        window.__layoutShiftAuditStart = performance.now();
        const observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (entry.startTime < window.__layoutShiftAuditStart) continue;
            const shift = entry;
            window.__layoutShiftAudit.push({
              stage: document
                .querySelector("[data-prototype-stage]")
                ?.getAttribute("data-prototype-stage"),
              value: shift.value,
              hadRecentInput: shift.hadRecentInput,
              sources: (shift.sources ?? []).map((source) => ({
                node: source.node instanceof Element
                  ? `${source.node.tagName.toLowerCase()}.${source.node.className}`
                  : String(source.node),
                parent: source.node instanceof Text
                  ? source.node.parentElement?.outerHTML.slice(0, 240)
                  : undefined,
                previousRect: source.previousRect,
                currentRect: source.currentRect,
              })),
            });
          }
        });
        observer.observe({ type: "layout-shift", buffered: true });
      });

      async function assertBoardStable(stateLabel) {
        await page.evaluate(
          () =>
            new Promise((resolveFrame) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(resolveFrame),
              ),
            ),
        );
        const current = await board.boundingBox();
        assert.ok(current, `${viewport.name}/${stateLabel}: board disappeared`);
        const deltaTop = Math.abs(current.y - baseline.y);
        const deltaHeight = Math.abs(current.height - baseline.height);
        assert.ok(
          deltaTop <= 0.5,
          `${viewport.name}/${stateLabel}: board Δtop ${deltaTop}px`,
        );
        assert.ok(
          deltaHeight <= 0.5,
          `${viewport.name}/${stateLabel}: board Δheight ${deltaHeight}px`,
        );
      }

      async function selectStage(label, stage) {
        await page.getByRole("button", { name: label, exact: true }).click();
        await page.locator(`[data-prototype-stage="${stage}"]`).waitFor();
        await assertBoardStable(label);
      }

      await selectStage("Wait", 3);
      await selectStage("Guess", 4);
      await selectStage("Select", 5);
      await selectStage("Switch", 6);
      await selectStage("Role", 7);
      await page
        .getByRole("button", { name: "Cluegiver", exact: true })
        .click();
      await assertBoardStable("Role / cluegiver");
      await page
        .getByRole("button", { name: "Operative", exact: true })
        .click();
      await assertBoardStable("Role / operative");
      await selectStage("Network", 8);
      await page.getByRole("button", { name: "reconnecting" }).click();
      await page.locator(".game-loading-bar").waitFor({ state: "visible" });
      await page.getByLabel("Reconnecting").first().waitFor({ state: "visible" });
      await assertBoardStable("Network / reconnecting");
      await page.getByRole("button", { name: "resumed" }).click();
      await page.locator(".game-loading-bar").waitFor({ state: "hidden" });
      assert.equal(await page.getByText(/Connection resumed|Reconnected/i).count(), 0);
      await assertBoardStable("Network / resumed");
      await page.getByRole("button", { name: "connected" }).click();
      await assertBoardStable("Network / connected");
      await selectStage("Finish", 9);
      async function assertFinishDockFits() {
        const metrics = await page.locator(".game-finish-sheet").evaluate((sheet) => {
          const title = sheet.querySelector(".game-finish-title");
          const winner = title?.firstElementChild;
          return {
            winner: winner
              ? { scrollWidth: winner.scrollWidth, clientWidth: winner.clientWidth }
              : null,
            buttons: Array.from(sheet.querySelectorAll("button")).map((button) => ({
              scrollWidth: button.scrollWidth,
              clientWidth: button.clientWidth,
            })),
          };
        });
        assert.ok(
          metrics.winner &&
            metrics.winner.scrollWidth <= metrics.winner.clientWidth,
          `${viewport.name}: winner text overflows the finish dock: ${JSON.stringify(metrics)}`,
        );
        assert.ok(
          metrics.buttons.every(
            (button) => button.scrollWidth <= button.clientWidth,
          ),
          `${viewport.name}: finish dock button text overflows: ${JSON.stringify(metrics.buttons)}`,
        );
      }

      await assertFinishDockFits();
      await page.getByRole("button", { name: "Show finished board" }).click();
      await assertBoardStable("Finish / inspect board");
      assert.equal(
        await page
          .getByRole("button", { name: "Hide finished board" })
          .getAttribute("aria-pressed"),
        "true",
      );
      await page.getByRole("button", { name: "Hide finished board" }).click();
      await assertFinishDockFits();
      await assertBoardStable("Finish / hide words");
      await page.getByRole("button", { name: "Replay", exact: true }).click();
      await page.locator('[data-prototype-stage="2"]').waitFor();
      await assertBoardStable("Replay");

      await page.waitForTimeout(100);
      const shiftStats = await page
        .locator("[data-prototype-layout-shifts]")
        .evaluate((element) => ({
          count: Number(element.getAttribute("data-prototype-layout-shifts")),
          total: Number(element.getAttribute("data-total-layout-shift")),
        }));
      const shiftDetails =
        shiftStats.count === 0
          ? []
          : await page.evaluate(() => window.__layoutShiftAudit);
      assert.equal(
        shiftStats.count,
        0,
        `${viewport.name}: layout-shift entries (including recent input): ${JSON.stringify(shiftDetails)}`,
      );
      assert.equal(
        shiftStats.total,
        0,
        `${viewport.name}: total layout shift value`,
      );
      console.log(
        `${viewport.name} ${viewport.width}x${viewport.height}: board stable; totalLayoutShift=0`,
      );
    } finally {
      await page.close();
    }
  }
} finally {
  await browser?.close();
  await vite.close();
}
