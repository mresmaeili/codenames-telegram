import type { GameStateSnapshot, MutationErrorCode } from "../../../shared/src/types/socket.js";
import type { Socket } from "socket.io";

import { RoomModel } from "../models/room.model.js";
import { gameRepository } from "../repositories/game.repository.js";
import { projectGameSnapshot } from "../services/game.service.js";
import { DuplicateActionError } from "../utils/room-mutation-queue.js";

export class StaleStateError extends Error {
  constructor() {
    super("The game state changed. Please sync and try again.");
    this.name = "StaleStateError";
  }
}

export function getMutationErrorCode(error: unknown): MutationErrorCode {
  if (error instanceof DuplicateActionError) return "DUPLICATE_ACTION";
  if (error instanceof StaleStateError) return "STALE_STATE";

  const message = error instanceof Error ? error.message.toLowerCase() : "";
  if (
    message.includes("phase") ||
    message.includes("hint is required") ||
    message.includes("game is not active") ||
    message.includes("expired")
  ) {
    return "INVALID_PHASE";
  }
  return "FORBIDDEN";
}

export async function getCurrentMaskedSnapshot(
  socket: Socket,
  gameId: unknown,
  claimedTelegramId: unknown,
): Promise<GameStateSnapshot | undefined> {
  if (typeof gameId !== "string" || typeof claimedTelegramId !== "number") {
    return undefined;
  }
  const game = await gameRepository.findById(gameId);
  if (!game) return undefined;
  const room = await RoomModel.findById(game.roomId).exec();
  if (!room) return undefined;
  const telegramId =
    typeof socket.data?.telegramId === "number"
      ? socket.data.telegramId
      : claimedTelegramId;
  return projectGameSnapshot(game, room as unknown as import("../../../shared/src/types/room.js").Room, telegramId);
}

export function hasMutationMetadata(payload: {
  expectedVersion?: unknown;
  actionId?: unknown;
  turnId?: unknown;
}): boolean {
  return (
    Number.isInteger(payload.expectedVersion) &&
    (payload.expectedVersion as number) >= 0 &&
    typeof payload.actionId === "string" &&
    payload.actionId.length > 0 &&
    typeof payload.turnId === "string" &&
    payload.turnId.length > 0
  );
}
