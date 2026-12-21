import { config as loadDotenv } from "dotenv";
import { randomBytes } from "node:crypto";

loadDotenv({ path: [".env", "../.env"] });

const nodeEnvironment = process.env.NODE_ENV ?? "development";
const isProduction = nodeEnvironment === "production";

function parsePort(value: string | undefined) {
  const fallbackPort = 3001;

  if (!value) {
    return fallbackPort;
  }

  const parsedPort = Number(value);

  return Number.isInteger(parsedPort) && parsedPort > 0
    ? parsedPort
    : fallbackPort;
}

export const env = {
  NODE_ENV: nodeEnvironment,
  DEV_MODE: !isProduction && process.env.DEV_MODE === "true",
  PORT: parsePort(process.env.PORT),
  MONGODB_URI: process.env.MONGODB_URI ?? "",
  TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN ?? "",
  GUEST_AUTH_SECRET:
    process.env.GUEST_AUTH_SECRET?.trim() ||
    (isProduction
      ? ""
      : process.env.TELEGRAM_BOT_TOKEN ||
        randomBytes(32).toString("hex")),
  ADMIN_KEY: process.env.ADMIN_KEY ?? "",
  CORS_ORIGIN:
    process.env.CORS_ORIGIN ??
    (isProduction ? "https://words.is-a.bot" : "http://localhost:5173"),
  // Avatar generation provider configuration (optional)
  AVATAR_PROVIDER: process.env.AVATAR_PROVIDER ?? "",
  REPLICATE_API_TOKEN: process.env.REPLICATE_API_TOKEN ?? "",
  REPLICATE_MODEL_VERSION: process.env.REPLICATE_MODEL_VERSION ?? "",
  // Queue tuning for avatar generation
  AVATAR_CONCURRENCY: process.env.AVATAR_CONCURRENCY ?? "3",
  AVATAR_MAX_RETRIES: process.env.AVATAR_MAX_RETRIES ?? "3",
  AVATAR_BASE_DELAY_MS: process.env.AVATAR_BASE_DELAY_MS ?? "1000",
};
