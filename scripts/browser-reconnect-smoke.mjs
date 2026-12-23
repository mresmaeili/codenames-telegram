import assert from "node:assert/strict";
import { chromium } from "playwright";

const baseUrl = process.env.E2E_BASE_URL ?? "http://localhost:5173";
const firstUser = (process.env.E2E_USER_A ?? "Reconnect-A").trim() || "Developer";
const secondUser = (process.env.E2E_USER_B ?? "Reconnect-B").trim() || "Developer";
const apiBaseUrl =
  process.env.E2E_API_BASE_URL ??
  process.env.VITE_API_BASE_URL ??
  `${new URL(baseUrl).protocol}//${new URL(baseUrl).hostname}:3001`;

if (firstUser === secondUser) {
  throw new Error("E2E_USER_A and E2E_USER_B must be different users.");
}

function devTelegramId(name) {
  const normalizedName = name.trim() || "Developer";
  let hash = 0;
  for (let index = 0; index < normalizedName.length; index += 1) {
    hash = (hash << 5) - hash + normalizedName.charCodeAt(index);
    hash |= 0;
  }
  return (Math.abs(hash) % 900_000_000) + 100_000_000;
}

async function requestJson(path, init, description) {
  let response;
  try {
    response = await fetch(`${apiBaseUrl.replace(/\/$/, "")}${path}`, {
      ...init,
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`${description} could not reach ${apiBaseUrl}: ${detail}`);
  }

  let payload;
  try {
    payload = await response.json();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`${description} returned invalid JSON: ${detail}`);
  }

  if (!response.ok) {
    throw new Error(
      `${description} failed (${response.status}): ${payload?.message ?? "Unknown API error."}`,
    );
  }

  return payload;
}

async function createActiveTestRoom() {
  const ownerTelegramId = devTelegramId(firstUser);
  const room = await requestJson(
    "/api/rooms",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ownerId: String(ownerTelegramId),
        ownerTelegramId,
        ownerDisplayName: firstUser,
      }),
    },
    "Creating the browser reconnect room",
  );

  if (
    typeof room.roomCode !== "string" ||
    !/^[A-Z0-9]{6}$/.test(room.roomCode)
  ) {
    throw new Error("Room creation returned an invalid room code.");
  }

  await requestJson(
    `/api/rooms/${encodeURIComponent(room.roomCode)}/start`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ownerTelegramId }),
    },
    "Starting the browser reconnect room",
  );

  console.log(`Created browser reconnect room ${room.roomCode}.`);
  return room.roomCode;
}

const roomCode = process.env.E2E_ROOM_CODE ?? (await createActiveTestRoom());
const browser = await chromium.launch({ headless: true });
let firstContext;
let secondContext;

function roomUrl(user) {
  const url = new URL(baseUrl);
  url.searchParams.set("dev", "1");
  url.searchParams.set("user", user);
  url.searchParams.set("room", roomCode);
  url.searchParams.set("telegramId", String(devTelegramId(user)));
  url.searchParams.delete("prototype");
  url.searchParams.set("v", String(Date.now()));
  return url.toString();
}

async function readGameSnapshot(page) {
  const cards = page.locator(
    'button[aria-label^="Locked "], button[aria-label^="Select "], button[aria-label^="Selected "], button[aria-label^="Show revealed "], button[aria-label^="Hide revealed "]',
  );
  await cards.first().waitFor({ state: "visible", timeout: 20_000 });
  return {
    cardCount: await cards.count(),
    firstCardLabel: await cards.first().getAttribute("aria-label"),
  };
}

try {
  firstContext = await browser.newContext();
  secondContext = await browser.newContext();
  const firstPage = await firstContext.newPage();
  const secondPage = await secondContext.newPage();

  await Promise.all([
    firstPage.goto(roomUrl(firstUser), { waitUntil: "domcontentloaded" }),
    secondPage.goto(roomUrl(secondUser), { waitUntil: "domcontentloaded" }),
  ]);

  const firstSnapshot = await readGameSnapshot(firstPage);
  const secondSnapshot = await readGameSnapshot(secondPage);
  assert.equal(secondSnapshot.cardCount, firstSnapshot.cardCount);
  assert.equal(secondSnapshot.firstCardLabel, firstSnapshot.firstCardLabel);

  await secondContext.setOffline(true);
  await secondPage
    .locator(".game-loading-bar")
    .waitFor({ state: "visible", timeout: 10_000 });
  await secondPage.getByLabel("Reconnecting").first().waitFor({
    state: "visible",
    timeout: 10_000,
  });
  await secondContext.setOffline(false);

  const resumedSnapshot = await readGameSnapshot(secondPage);
  assert.deepEqual(resumedSnapshot, secondSnapshot);
  await secondPage
    .locator(".game-loading-bar")
    .waitFor({ state: "hidden", timeout: 10_000 });
  assert.equal(await secondPage.locator(".app-toast.is-visible").count(), 0);
  assert.equal(
    await secondPage.getByText(/Connection resumed|Reconnected/i).count(),
    0,
  );
  console.log("Browser reconnect smoke test passed.");
} finally {
  try {
    await Promise.all([
      ...(firstContext ? [firstContext.close()] : []),
      ...(secondContext ? [secondContext.close()] : []),
    ]);
  } finally {
    await browser.close();
  }
}
