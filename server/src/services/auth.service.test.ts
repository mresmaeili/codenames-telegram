import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import {
  authenticateTelegramUser,
  authenticateTelegramWidgetUser,
  authenticateGuestToken,
  createGuestUser,
} from "./auth.service.js";
import { UserModel } from "../models/user.model.js";
import { env } from "../config/env.js";

function buildInitData(userId: number, firstName: string): string {
  const params = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify({ id: userId, first_name: firstName }),
  });

  const checkString = Array.from(params.entries())
    .filter(([key]) => key !== "hash")
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");

  const hash = crypto
    .createHmac("sha256", "test-token")
    .update(checkString)
    .digest("hex");

  params.set("hash", hash);
  return params.toString();
}

function buildWidgetData(userId: number, firstName: string) {
  const data = {
    auth_date: Math.floor(Date.now() / 1000),
    first_name: firstName,
    id: userId,
  };
  const checkString = Object.entries(data)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secretKey = crypto.createHash("sha256").update("test-token").digest();
  const hash = crypto
    .createHmac("sha256", secretKey)
    .update(checkString)
    .digest("hex");
  return { ...data, hash };
}

test("authenticateTelegramUser creates a new user for valid init data", async () => {
  const originalCreate = UserModel.create;
  const originalFindOne = UserModel.findOne;
  const originalToken = process.env.TELEGRAM_BOT_TOKEN;
  process.env.TELEGRAM_BOT_TOKEN = "test-token";

  (
    UserModel as unknown as { findOne: (query: unknown) => Promise<unknown> }
  ).findOne = async () => null;
  (
    UserModel as unknown as { create: (input: unknown) => Promise<unknown> }
  ).create = async (input) => ({
    telegramId: (input as { telegramId: number }).telegramId,
    username: null,
    firstName: (input as { firstName: string }).firstName,
    lastName: null,
    photoUrl: null,
    languageCode: null,
    lastLoginAt: new Date("2024-01-01T00:00:00.000Z"),
    createdAt: new Date("2024-01-01T00:00:00.000Z"),
    updatedAt: new Date("2024-01-01T00:00:00.000Z"),
  });

  try {
    const user = await authenticateTelegramUser(buildInitData(1, "Agent"));

    assert.equal(user.telegramId, 1);
    assert.equal(user.firstName, "Agent");
  } finally {
    UserModel.create = originalCreate;
    UserModel.findOne = originalFindOne;
    if (originalToken === undefined) {
      delete process.env.TELEGRAM_BOT_TOKEN;
    } else {
      process.env.TELEGRAM_BOT_TOKEN = originalToken;
    }
  }
});

test("authenticateTelegramUser rejects invalid init data", async () => {
  const originalToken = process.env.TELEGRAM_BOT_TOKEN;
  process.env.TELEGRAM_BOT_TOKEN = "test-token";

  try {
    await assert.rejects(
      () => authenticateTelegramUser("auth_date=1&hash=abc"),
      /expired|invalid|signature/i,
    );
  } finally {
    if (originalToken === undefined) {
      delete process.env.TELEGRAM_BOT_TOKEN;
    } else {
      process.env.TELEGRAM_BOT_TOKEN = originalToken;
    }
  }
});

test("authenticateTelegramWidgetUser creates a user for valid browser login data", async () => {
  const originalCreate = UserModel.create;
  const originalFindOne = UserModel.findOne;
  const originalToken = process.env.TELEGRAM_BOT_TOKEN;
  process.env.TELEGRAM_BOT_TOKEN = "test-token";

  (UserModel as unknown as { findOne: () => Promise<null> }).findOne =
    async () => null;
  (
    UserModel as unknown as { create: (input: unknown) => Promise<unknown> }
  ).create = async (input) => ({
    telegramId: (input as { telegramId: number }).telegramId,
    username: null,
    firstName: (input as { firstName: string }).firstName,
    lastName: null,
    photoUrl: null,
    languageCode: null,
    lastLoginAt: new Date("2024-01-01T00:00:00.000Z"),
    createdAt: new Date("2024-01-01T00:00:00.000Z"),
    updatedAt: new Date("2024-01-01T00:00:00.000Z"),
  });

  try {
    const user = await authenticateTelegramWidgetUser(
      buildWidgetData(2, "Web"),
    );
    assert.equal(user.telegramId, 2);
    assert.equal(user.firstName, "Web");
  } finally {
    UserModel.create = originalCreate;
    UserModel.findOne = originalFindOne;
    if (originalToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = originalToken;
  }
});

test("guest sessions persist, authenticate without Telegram, and reject tampering", async () => {
  const originalSecret = process.env.GUEST_AUTH_SECRET;
  const originalCreate = UserModel.create;
  const originalFindOne = UserModel.findOne;
  process.env.GUEST_AUTH_SECRET = "guest-test-secret";

  (UserModel as unknown as { findOne: () => Promise<null> }).findOne =
    async () => null;
  (
    UserModel as unknown as { create: (input: unknown) => Promise<unknown> }
  ).create = async (input) => ({
    ...(input as Record<string, unknown>),
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  try {
    const guest = await createGuestUser("Browser Player", "guest-player-1");
    const authenticated = authenticateGuestToken(guest.guestToken);

    assert.equal(authenticated.telegramId, guest.telegramId);
    assert.equal(authenticated.firstName, "Browser Player");
    assert.throws(
      () => authenticateGuestToken(`${guest.guestToken}tampered`),
      /invalid guest session/i,
    );
  } finally {
    UserModel.create = originalCreate;
    UserModel.findOne = originalFindOne;
    if (originalSecret === undefined) delete process.env.GUEST_AUTH_SECRET;
    else process.env.GUEST_AUTH_SECRET = originalSecret;
  }
});

test("guest token authentication has no production secret fallback", () => {
  const originalNodeEnvironment = env.NODE_ENV;
  const originalSecret = process.env.GUEST_AUTH_SECRET;
  const originalBotToken = process.env.TELEGRAM_BOT_TOKEN;
  env.NODE_ENV = "production";
  delete process.env.GUEST_AUTH_SECRET;
  delete process.env.TELEGRAM_BOT_TOKEN;

  try {
    assert.throws(
      () => authenticateGuestToken("unsigned-token"),
      /requires GUEST_AUTH_SECRET/i,
    );
  } finally {
    env.NODE_ENV = originalNodeEnvironment;
    if (originalSecret === undefined) delete process.env.GUEST_AUTH_SECRET;
    else process.env.GUEST_AUTH_SECRET = originalSecret;
    if (originalBotToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = originalBotToken;
  }
});
