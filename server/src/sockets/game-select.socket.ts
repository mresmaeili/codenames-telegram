import type { Server as SocketIOServer, Socket } from "socket.io";

import { RoomModel } from "../models/room.model.js";
import { gameRepository } from "../repositories/game.repository.js";
import { revealCard, selectCard } from "../services/game-command.service.js";
import {
  gameBelongsToRoom,
  getActorTelegramId,
  hasTurnTimerExpired,
} from "./room.socket.helpers.js";
import {
  getCurrentMaskedSnapshot,
  getMutationErrorCode,
  hasMutationMetadata,
  StaleStateError,
} from "./mutation-errors.js";
import { serializeRoomMutation } from "../utils/room-mutation-queue.js";
import type { Room } from "../../../shared/src/types/room.js";
import type { GameSelectInputPayload } from "../../../shared/src/types/socket.js";

type GameActionAcknowledgement = (
  error?: { code?: string; message: string; snapshot?: unknown },
) => void;
type EmitGameState = (
  io: SocketIOServer,
  roomCode: string,
  room: Room,
  game: Awaited<ReturnType<typeof gameRepository.findById>>,
) => Promise<void>;

export function registerGameSelectSocketHandler(
  io: SocketIOServer,
  socket: Socket,
  emitGameState: EmitGameState,
): void {
  socket.on(
    "game:select",
    async (
      payload: GameSelectInputPayload,
      acknowledge?: GameActionAcknowledgement,
    ) => {
      try {
        if (
          typeof payload.gameId !== "string" ||
          typeof payload.roomCode !== "string" ||
          typeof payload.telegramId !== "number" ||
          typeof payload.cardId !== "string" ||
          !hasMutationMetadata(payload)
        ) {
          socket.emit("game:error", { message: "Invalid selection payload." });
          return;
        }

        await serializeRoomMutation(payload.roomCode, payload.actionId as string, async () => {
        const game = await gameRepository.findById(payload.gameId as string);
        if (!game) {
          throw new Error("Game not found.");
        }
        if (
          game.stateVersion !== payload.expectedVersion ||
          game.turnId !== payload.turnId
        ) {
          throw new StaleStateError();
        }

        const room = await RoomModel.findOne({
          roomCode: (payload.roomCode as string).toUpperCase(),
        }).exec();
        if (!room) {
          throw new Error("Room not found.");
        }
        if (!gameBelongsToRoom(game, room)) {
          throw new Error("Game does not belong to this room.");
        }
        if (hasTurnTimerExpired(game, room)) {
          throw new Error("The turn timer has expired.");
        }

        const actorTelegramId = getActorTelegramId(socket, payload.telegramId);
        if (payload.confirm === true) {
          const result = await revealCard({
            gameId: payload.gameId as string,
            roomCode: payload.roomCode as string,
            telegramId: actorTelegramId,
            cardId: payload.cardId as string,
          });
          await emitGameState(
            io,
            (payload.roomCode as string).toUpperCase(),
            result.room as unknown as Room,
            result.game,
          );
          acknowledge?.();
          return;
        }

        if (payload.confirm === false) {
          const selectedResult = await selectCard({
            gameId: payload.gameId as string,
            roomCode: payload.roomCode as string,
            telegramId: actorTelegramId,
            cardId: payload.cardId as string,
          });
          const selectedPlayerId = room.players.find(
            (player) => player.telegramId === actorTelegramId,
          )?.userId;
          await emitGameState(
            io,
            (payload.roomCode as string).toUpperCase(),
            selectedResult.room as unknown as Room,
            selectedResult.game,
          );
          if (selectedPlayerId) {
            io.to((payload.roomCode as string).toUpperCase()).emit("game:selection", {
              gameId: payload.gameId as string,
              stateVersion: selectedResult.game.stateVersion ?? 0,
              cardId: payload.cardId,
              playerId: selectedPlayerId,
              selected: (selectedResult.game.pendingSelections ?? []).some(
                (selection) =>
                  selection.cardId === payload.cardId &&
                  selection.playerId === selectedPlayerId,
              ),
            });
          }
          acknowledge?.();
          return;
        }
        });
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Unable to select card.";
        const code = getMutationErrorCode(error);
        const snapshot = await getCurrentMaskedSnapshot(
          socket,
          payload.gameId,
          payload.telegramId,
        );
        acknowledge?.({ code, message, snapshot });
        socket.emit("game:error", { code, message, snapshot });
      }
    },
  );
}
