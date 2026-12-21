import type { GamePhase, GameStatus } from "../types/game.js";

interface GameTimerState {
  status: GameStatus;
  phase?: GamePhase;
  phaseStartedAt?: Date | null;
  turnStartedAt?: Date | null;
  hintSubmittedAt?: Date | null;
  hintHistory?: unknown[];
  createdAt?: Date;
}

interface RoomTimerSettings {
  timer: "none" | string;
  spymasterTimer?: number;
  operativeTimer?: number;
  firstClueBonus?: number;
}

export function getPhaseTimerSeconds(
  game: GameTimerState,
  settings: RoomTimerSettings,
): number | null {
  if (game.status !== "active" || settings.timer === "none") return null;

  const isOperativePhase = game.phase === "operatives";
  const phaseTimer = isOperativePhase
    ? (settings.operativeTimer ?? Number(settings.timer))
    : (settings.spymasterTimer ?? Number(settings.timer));
  const firstClueBonus =
    !isOperativePhase &&
    !game.hintSubmittedAt &&
    (game.hintHistory?.length ?? 0) === 0
      ? (settings.firstClueBonus ?? 0)
      : 0;
  const duration = phaseTimer + firstClueBonus;

  return Number.isFinite(duration) && duration > 0 ? duration : null;
}

export function calculateTurnEndsAt(
  game: GameTimerState,
  settings: RoomTimerSettings,
): Date | null {
  const duration = getPhaseTimerSeconds(game, settings);
  const phaseStartedAt =
    game.phaseStartedAt ??
    game.turnStartedAt ??
    game.hintSubmittedAt ??
    game.createdAt;

  if (duration === null || !phaseStartedAt) return null;
  const startedAtMs = new Date(phaseStartedAt).getTime();
  if (!Number.isFinite(startedAtMs)) return null;

  return new Date(startedAtMs + duration * 1000);
}

export function getRemainingSeconds(
  turnEndsAt: Date | string | null | undefined,
  serverNowMs: number,
): number | null {
  if (!turnEndsAt || !Number.isFinite(serverNowMs)) return null;
  const endTimeMs = new Date(turnEndsAt).getTime();
  if (!Number.isFinite(endTimeMs)) return null;
  const differenceMs = endTimeMs - serverNowMs;
  return differenceMs >= 0
    ? Math.ceil(differenceMs / 1000)
    : -Math.ceil(-differenceMs / 1000);
}
