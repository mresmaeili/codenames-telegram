import type { Server as SocketIOServer, Socket } from "socket.io";

import { RoomModel } from "../models/room.model.js";
import { gameRepository } from "../repositories/game.repository.js";
import { submitHint } from "../services/game-command.service.js";
import { applyTurnPass } from "../services/turn.service.js";
import { validateGameplayAction } from "../services/win-condition.service.js";
import {
  getActorTelegramId,
  gameBelongsToRoom,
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
import type {
  GameHintInputPayload,
  GamePassInputPayload,
} from "../../../shared/src/types/socket.js";
import { calculateTurnEndsAt } from "../../../shared/src/utils/game-timer.js";

type GameActionAcknowledgement = (
  error?: { code?: string; message: string; snapshot?: unknown },
) => void;
type EmitGameState = (
  io: SocketIOServer,
  roomCode: string,
  room: Room,
  game: Awaited<ReturnType<typeof gameRepository.findById>>,
) => Promise<void>;

export function registerGameActionSocketHandlers(
  io: SocketIOServer,
  socket: Socket,
  emitGameState: EmitGameState,
): void {
  socket.on(
    "game:hint",
    async (
      payload: GameHintInputPayload,
      acknowledge?: GameActionAcknowledgement,
    ) => {
      try {
        if (
          typeof payload.gameId !== "string" ||
          typeof payload.roomCode !== "string" ||
          typeof payload.telegramId !== "number" ||
          !hasMutationMetadata(payload) ||
          typeof payload.word !== "string" ||
          typeof payload.number !== "number"
        ) {
          socket.emit("game:error", { message: "Invalid hint payload." });
          acknowledge?.({ message: "Invalid hint payload." });
          return;
        }

        await serializeRoomMutation(payload.roomCode, payload.actionId as string, async () => {
          const currentGame = await gameRepository.findById(payload.gameId as string);
          if (
            !currentGame ||
            currentGame.stateVersion !== payload.expectedVersion ||
            currentGame.turnId !== payload.turnId
          ) {
            throw new StaleStateError();
          }
          const currentRoom = await RoomModel.findOne({
            roomCode: (payload.roomCode as string).toUpperCase(),
          }).exec();
          if (
            currentRoom &&
            hasTurnTimerExpired(currentGame, currentRoom)
          ) {
            throw new Error("The turn timer has expired.");
          }
          const actorTelegramId = getActorTelegramId(socket, payload.telegramId);
          const result = await submitHint({
            gameId: payload.gameId as string,
            roomCode: payload.roomCode as string,
            telegramId: actorTelegramId,
            word: payload.word as string,
            number: payload.number as number,
          });

          await emitGameState(
            io,
            (payload.roomCode as string).toUpperCase(),
            result.room as unknown as Room,
            result.game,
          );
          acknowledge?.();
        });
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Unable to submit hint.";
        const code = getMutationErrorCode(error);
        const snapshot = await getCurrentMaskedSnapshot(
          socket,
          payload.gameId,
          payload.telegramId,
        );
        socket.emit("game:error", { code, message, snapshot });
        acknowledge?.({ code, message, snapshot });
      }
    },
  );

  socket.on(
    "game:pass",
    async (
      payload: GamePassInputPayload,
      acknowledge?: GameActionAcknowledgement,
    ) => {
      try {
        if (
          typeof payload.gameId !== "string" ||
          typeof payload.roomCode !== "string" ||
          typeof payload.telegramId !== "number" ||
          !hasMutationMetadata(payload)
        ) {
          socket.emit("game:error", { message: "Invalid pass payload." });
          acknowledge?.({ message: "Invalid pass payload." });
          return;
        }

        await serializeRoomMutation(payload.roomCode, payload.actionId as string, async () => {
        const actorTelegramId = getActorTelegramId(socket, payload.telegramId);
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

        const timeoutRequested = payload.timeout === true;
        const timerExpired = hasTurnTimerExpired(game, room);
        const timeoutAllowed =
          timeoutRequested && timerExpired;
        if (timerExpired && !timeoutRequested) {
          throw new Error("The turn timer has expired.");
        }
        if (timeoutRequested && !timeoutAllowed) {
          throw new Error("The turn timer has not expired.");
        }

        const validation = validateGameplayAction({
          game: {
            status: game.status,
            currentTurn: game.currentTurn,
            startingTeam: game.startingTeam,
            remainingGuesses: game.remainingGuesses,
            currentHintWord: game.currentHintWord ?? null,
            currentHintNumber: game.currentHintNumber ?? null,
            hintSubmittedAt: game.hintSubmittedAt ?? null,
            board: game.board,
            selectedCardId: game.selectedCardId ?? null,
            selectedByPlayerId: game.selectedByPlayerId ?? null,
            selectedAt: game.selectedAt ?? null,
            winningTeam: game.winningTeam ?? null,
            completionReason: game.completionReason ?? null,
            completedAt: game.completedAt ?? null,
          },
        });
        if (!validation.ok) {
          throw new Error(validation.error ?? "Invalid game phase.");
        }

        const result = applyTurnPass({
          game: {
            status: game.status,
            currentTurn: game.currentTurn,
            remainingGuesses: game.remainingGuesses,
            currentHintWord: game.currentHintWord ?? null,
            currentHintNumber: game.currentHintNumber ?? null,
            hintSubmittedAt: game.hintSubmittedAt ?? null,
            board: game.board,
            selectedCardId: game.selectedCardId ?? null,
            selectedByPlayerId: game.selectedByPlayerId ?? null,
            selectedAt: game.selectedAt ?? null,
          },
          room: { players: room.players },
          senderTelegramId: actorTelegramId,
          allowTimeout: timeoutAllowed,
        });

        const existingRounds = game.rounds ?? [];
        const currentRound = existingRounds[existingRounds.length - 1];
        const rounds =
          !timeoutAllowed && currentRound?.team === game.currentTurn
            ? existingRounds.map((round, index) =>
                index === existingRounds.length - 1
                  ? {
                      ...round,
                      passes: [
                        ...(round.passes ?? []),
                        {
                          playerId:
                            room.players.find(
                              (player) => player.telegramId === actorTelegramId,
                            )?.userId ?? null,
                          passedAt: new Date(),
                        },
                      ],
                    }
                  : round,
              )
            : existingRounds;
        const phaseStartedAt = new Date();

        const updatedGame = await gameRepository.update(
          payload.gameId as string,
          {
            currentTurn: result.game.currentTurn,
            remainingGuesses: result.game.remainingGuesses,
            currentHintWord: result.game.currentHintWord,
            currentHintNumber: result.game.currentHintNumber,
            hintSubmittedAt: result.game.hintSubmittedAt,
            selectedCardId: result.game.selectedCardId,
            selectedByPlayerId: result.game.selectedByPlayerId,
            selectedAt: result.game.selectedAt,
            pendingSelections: [],
            rounds,
            phase: "spymaster",
            phaseStartedAt,
            turnStartedAt: phaseStartedAt,
            turnEndsAt: calculateTurnEndsAt(
              {
                ...game,
                phase: "spymaster",
                phaseStartedAt,
                turnStartedAt: phaseStartedAt,
                hintSubmittedAt: null,
              },
              room.settings,
            ),
          },
          game.updatedAt,
        );
        if (!updatedGame) {
          throw new Error("Unable to pass turn.");
        }

        await emitGameState(
          io,
          (payload.roomCode as string).toUpperCase(),
          room as unknown as Room,
          updatedGame,
        );
        acknowledge?.();
        });
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Unable to pass turn.";
        const code = getMutationErrorCode(error);
        const snapshot = await getCurrentMaskedSnapshot(
          socket,
          payload.gameId,
          payload.telegramId,
        );
        socket.emit("game:error", { code, message, snapshot });
        acknowledge?.({ code, message, snapshot });
      }
    },
  );
}
