import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright";
import { createServer } from "vite";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const clientRoot = resolve(repoRoot, "client");
const outputDirectory = resolve(repoRoot, "artifacts", "ui-audit");
const viewport = { width: 375, height: 667, deviceScaleFactor: 2 };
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
let page;

const capturedStates = [];
let baselineBoard = null;

async function waitForFrames(targetPage) {
  await targetPage.evaluate(
    () =>
      new Promise((resolveFrame) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(resolveFrame),
        ),
      ),
  );
}

async function selectStage(controls, label, targetPage) {
  await controls.getByRole("button", { name: label, exact: true }).click();
  await waitForFrames(targetPage);
}

async function captureState(controls, state) {
  const screenshotPath = join(outputDirectory, state.file);
  const previousDisplay = await controls.evaluate(
    (element) => element.style.display,
  );

  await controls.evaluate((element) => {
    element.style.display = "none";
  });

  try {
    await waitForFrames(page);
    const metrics = await page.evaluate(
      ({ viewportSize, boardBaseline }) => {
        function rectFor(element) {
          if (!element) return null;
          const rect = element.getBoundingClientRect();
          return {
            top: Number(rect.top.toFixed(2)),
            bottom: Number(rect.bottom.toFixed(2)),
            width: Number(rect.width.toFixed(2)),
            height: Number(rect.height.toFixed(2)),
          };
        }

        function isVisible(element) {
          const rect = element.getBoundingClientRect();
          if (
            rect.width <= 0 ||
            rect.height <= 0 ||
            rect.bottom <= 0 ||
            rect.top >= window.innerHeight ||
            rect.right <= 0 ||
            rect.left >= window.innerWidth
          ) {
            return false;
          }

          for (
            let current = element;
            current instanceof HTMLElement;
            current = current.parentElement
          ) {
            const style = window.getComputedStyle(current);
            if (
              style.display === "none" ||
              style.visibility === "hidden" ||
              Number(style.opacity) === 0
            ) {
              return false;
            }
          }

          return true;
        }

        function selectorFor(element) {
          if (element.id) return `#${CSS.escape(element.id)}`;
          const testId = element.getAttribute("data-testid");
          if (testId) return `[data-testid="${CSS.escape(testId)}"]`;
          const classes =
            typeof element.className === "string"
              ? element.className
                  .split(/\s+/)
                  .filter(Boolean)
                  .slice(0, 2)
                  .map((className) => `.${CSS.escape(className)}`)
                  .join("")
              : "";
          return `${element.tagName.toLowerCase()}${classes}`;
        }

        const hud =
          document.querySelector(
            ".gameplay-stage-content > div:first-child",
          ) ??
          document.querySelector(".lobby-header") ??
          document.querySelector("main header");
        const board = document.querySelector("[data-prototype-board-anchor]");
        const dock = document.querySelector(".gameplay-action-dock");
        const rects = {
          hud: rectFor(hud),
          board: rectFor(board),
          dock: rectFor(dock),
        };
        const boardDelta =
          rects.board && boardBaseline
            ? {
                dTop: Number(
                  (rects.board.top - boardBaseline.top).toFixed(2),
                ),
                dHeight: Number(
                  (rects.board.height - boardBaseline.height).toFixed(2),
                ),
              }
            : null;

        const truncatedElements = Array.from(
          document.querySelectorAll("body *"),
        )
          .filter((element) => element instanceof HTMLElement && isVisible(element))
          .flatMap((element) => {
            const rect = element.getBoundingClientRect();
            const text = Array.from(element.childNodes)
              .filter((node) => node.nodeType === Node.TEXT_NODE)
              .map((node) => node.textContent ?? "")
              .join(" ")
              .replace(/\s+/g, " ")
              .trim();
            if (
              !text ||
              (element.scrollWidth <= element.clientWidth + 1 &&
                element.scrollHeight <= element.clientHeight + 1)
            ) {
              return [];
            }

            return [
              {
                text,
                selector: selectorFor(element),
                testid: element.getAttribute("data-testid"),
                width: Number(rect.width.toFixed(2)),
                scrollWidth: element.scrollWidth,
                height: Number(rect.height.toFixed(2)),
                scrollHeight: element.scrollHeight,
              },
            ];
          });

        const smallTouchTargets = Array.from(
          document.querySelectorAll("button, input, textarea, select"),
        )
          .filter((element) => element instanceof HTMLElement && isVisible(element))
          .flatMap((element) => {
            const rect = element.getBoundingClientRect();
            if (rect.width >= 40 && rect.height >= 40) return [];
            return [
              {
                text:
                  element.innerText?.trim() ||
                  element.getAttribute("aria-label") ||
                  element.getAttribute("placeholder") ||
                  "",
                selector: selectorFor(element),
                testid: element.getAttribute("data-testid"),
                width: Number(rect.width.toFixed(2)),
                height: Number(rect.height.toFixed(2)),
              },
            ];
          });

        return {
          viewport: viewportSize,
          horizontalOverflow:
            document.documentElement.scrollWidth > window.innerWidth,
          rects,
          boardDelta,
          truncatedElements,
          smallTouchTargets,
        };
      },
      {
        viewportSize: viewport,
        boardBaseline: baselineBoard,
      },
    );

    if (state.stage === "cluegiver") {
      assert.ok(metrics.rects.board, "Cluegiver stage has no measurable board.");
      baselineBoard = metrics.rects.board;
      metrics.boardDelta = { dTop: 0, dHeight: 0 };
    }

    await page.screenshot({
      path: screenshotPath,
      fullPage: false,
      animations: "disabled",
    });

    capturedStates.push({
      stage: state.stage,
      substate: state.substate ?? null,
      screenshot: state.file,
      ...metrics,
    });
    console.log(`Captured ${state.file}`);
  } finally {
    await controls.evaluate((element, display) => {
      if (display) {
        element.style.display = display;
      } else {
        element.style.removeProperty("display");
      }
    }, previousDisplay);
  }
}

try {
  await mkdir(outputDirectory, { recursive: true });
  await vite.listen();
  const address = vite.httpServer?.address();
  if (!address || typeof address === "string") {
    throw new Error("Vite did not provide a local HTTP server address.");
  }

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: viewport.deviceScaleFactor,
    reducedMotion: "reduce",
  });
  page = await context.newPage();
  await page.goto(
    `http://127.0.0.1:${address.port}/?prototype=1`,
    { waitUntil: "domcontentloaded" },
  );

  const controls = page.locator('[aria-label="Prototype state controls"]');
  await controls.waitFor({ state: "visible" });
  await page.getByRole("button", { name: "Entry", exact: true }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  await waitForFrames(page);

  await captureState(controls, { stage: "entry", file: "01-entry.png" });

  await selectStage(controls, "Lobby", page);
  await captureState(controls, {
    stage: "lobby",
    substate: "owner",
    file: "02-lobby-owner.png",
  });
  await page.getByRole("button", { name: "View as player", exact: true }).click();
  await waitForFrames(page);
  await captureState(controls, {
    stage: "lobby",
    substate: "player",
    file: "11-lobby-player.png",
  });
  await page.getByRole("button", { name: "View as owner", exact: true }).click();
  await waitForFrames(page);

  await selectStage(controls, "Clue", page);
  await captureState(controls, {
    stage: "cluegiver",
    file: "03-cluegiver.png",
  });
  await selectStage(controls, "Wait", page);
  await captureState(controls, {
    stage: "operative-waiting",
    file: "04-operative-waiting.png",
  });
  await selectStage(controls, "Guess", page);
  await captureState(controls, {
    stage: "operative-guessing",
    file: "05-operative-guessing.png",
  });
  await selectStage(controls, "Select", page);
  await captureState(controls, {
    stage: "card-selected",
    file: "06-card-selected.png",
  });
  await selectStage(controls, "Switch", page);
  await captureState(controls, {
    stage: "turn-switched",
    file: "07-turn-switched.png",
  });

  await selectStage(controls, "Role", page);
  await controls.getByRole("button", { name: "Operative", exact: true }).click();
  await captureState(controls, {
    stage: "role",
    substate: "operative",
    file: "08-role-operative.png",
  });
  await controls.getByRole("button", { name: "Cluegiver", exact: true }).click();
  await captureState(controls, {
    stage: "role",
    substate: "cluegiver",
    file: "12-role-cluegiver.png",
  });

  await selectStage(controls, "Network", page);
  await controls.getByRole("button", { name: "reconnecting", exact: true }).click();
  await captureState(controls, {
    stage: "network",
    substate: "reconnecting",
    file: "09-network-reconnecting.png",
  });
  await controls.getByRole("button", { name: "resumed", exact: true }).click();
  await captureState(controls, {
    stage: "network",
    substate: "resumed",
    file: "13-network-resumed.png",
  });

  await selectStage(controls, "Finish", page);
  await captureState(controls, {
    stage: "finish",
    substate: "normal",
    file: "10-finish.png",
  });
  await page.getByRole("button", { name: "Show finished board" }).click();
  await waitForFrames(page);
  await captureState(controls, {
    stage: "finish",
    substate: "inspect-board",
    file: "14-finish-inspect-board.png",
  });

  const stageDefinitions = [
    { stage: "entry", primarySubstate: null },
    { stage: "lobby", primarySubstate: "owner" },
    { stage: "cluegiver", primarySubstate: null },
    { stage: "operative-waiting", primarySubstate: null },
    { stage: "operative-guessing", primarySubstate: null },
    { stage: "card-selected", primarySubstate: null },
    { stage: "turn-switched", primarySubstate: null },
    { stage: "role", primarySubstate: "operative" },
    { stage: "network", primarySubstate: "reconnecting" },
    { stage: "finish", primarySubstate: "normal" },
  ];
  const reportEntries = stageDefinitions.map(
    ({ stage, primarySubstate }) => {
      const primary = capturedStates.find(
        (state) =>
          state.stage === stage && state.substate === primarySubstate,
      );
      assert.ok(primary, `Missing primary capture for ${stage}.`);
      const substates = capturedStates
        .filter(
          (state) =>
            state.stage === stage && state.substate !== primarySubstate,
        )
        .map(({ stage: _stage, ...state }) => state);
      return { ...primary, substates };
    },
  );

  const reportPath = join(outputDirectory, "report.json");
  await writeFile(
    reportPath,
    `${JSON.stringify(reportEntries, null, 2)}\n`,
    "utf8",
  );

  assert.equal(capturedStates.length, 14);
  assert.equal(reportEntries.length, 10);
  console.log(
    `Wrote ${reportPath} (${reportEntries.length} stages, ${capturedStates.length} captures).`,
  );
} finally {
  await page?.context().close();
  await browser?.close();
  await vite.close();
}
