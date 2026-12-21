type ImportMetaEnvShape = ImportMetaEnv & {
  readonly VITE_APP_NAME?: string;
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_SOCKET_URL?: string;
  readonly VITE_DEBUG_AUTH_HASH?: string;
  readonly VITE_DEV_MODE?: string;
  readonly VITE_TELEGRAM_BOT_USERNAME?: string;
};

const importMetaEnv = import.meta.env as ImportMetaEnvShape;
const isProduction = importMetaEnv.PROD;

export const env = {
  APP_NAME: importMetaEnv.VITE_APP_NAME ?? "Words Telegram Mini App",
  API_BASE_URL:
    importMetaEnv.VITE_API_BASE_URL ??
    (isProduction ? window.location.origin : "http://localhost:3001"),
  SOCKET_URL:
    importMetaEnv.VITE_SOCKET_URL ??
    (isProduction ? window.location.origin : "http://localhost:3001"),
  // Opt-in debug flag to compute and log a SHA256 of the Telegram initData
  // on the client for safe comparison with server-side hashes.
  DEBUG_AUTH_HASH:
    !isProduction && (importMetaEnv as any).VITE_DEBUG_AUTH_HASH === "true",
  DEV_MODE: !isProduction && (importMetaEnv as any).VITE_DEV_MODE === "true",
  IS_PRODUCTION: isProduction,
  TELEGRAM_BOT_USERNAME: importMetaEnv.VITE_TELEGRAM_BOT_USERNAME ?? "",
};

export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const baseUrl = env.API_BASE_URL.replace(/\/$/, "");

  return `${baseUrl}${normalizedPath}`;
}
