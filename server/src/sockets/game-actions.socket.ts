import type { Server as SocketIOServer, Socket } from "socket.io";

import { RoomModel } from "../models/room.model.js";
import { gameRepository } from "../repositories/game.repository.js";
import { submitHint } from "../services/game-command.service.js";
import { applyTurnPass, applyTurnTake } from "../services/turn.service.js";
import {
  getActorTelegramId,
  gameBelongsToRoom,
  hasTurnTimerExpired,
} from "./room.socket.helpers.js";
import {
  getCurrentMaskedSnapshot,
  getMutationErrorCode,
  hasMutationMetadata,
  NotOpposingSpymasterError,
  StaleStateError,
  TurnNotExpiredError,
} from "./mutation-errors.js";
import { serializeRoomMutation } from "../utils/room-mutation-queue.js";
import type { Room } from "../../../shared/src/types/room.js";
import type {
  GameHintInputPayload,
  GamePassInputPayload,
  GameTakeInputPayload,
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
  async function handleTurnCommand(
    payload: GamePassInputPayload | GameTakeInputPayload,
    action: "pass" | "take",
    acknowledge?: GameActionAcknowledgement,
  ): Promise<void> {
    const invalidMessage = `Invalid ${action} payload.`;
    if (
      typeof payload.gameId !== "string" ||
      typeof payload.roomCode !== "string" ||
      typeof payload.telegramId !== "number" ||
      !hasMutationMetadata(payload)
    ) {
      socket.emit("game:error", { message: invalidMessage });
      acknowledge?.({ message: invalidMessage });
      return;
    }

    try {
      await serializeRoomMutation(
        payload.roomCode,
        payload.actionId as string,
        async () => {
          const actorTelegramId = getActorTelegramId(
            socket,
            payload.telegramId,
          );
          const game = await gameRepository.findById(payload.gameId as string);
          if (!game) throw new Error("Game not found.");
          if (
            game.stateVersion !== payload.expectedVersion ||
            game.turnId !== payload.turnId
          ) {
            throw new StaleStateError();
          }

          const room = await RoomModel.findOne({
            roomCode: (payload.roomCode as string).toUpperCase(),
          }).exec();
          if (!room) throw new Error("Room not found.");
          if (!gameBelongsToRoom(game, room)) {
            throw new Error("Game does not belong to this room.");
          }

          if (action === "take") {
            const opposingTeam =
              game.currentTurn === "red" ? "blue" : "red";
            const sender = room.players.find(
              (player) => player.telegramId === actorTelegramId,
            );
            if (
              !sender ||
              sender.team !== opposingTeam ||
              sender.role !== "spymaster"
            ) {
              throw new NotOpposingSpymasterError();
            }
            if (!hasTurnTimerExpired(game, room)) {
              throw new TurnNotExpiredError();
            }
          }

          const turnContext = {
            game: {
              status: game.status,
              currentTurn: game.currentTurn,
              phase: game.phase,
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
          };
          const result =
            action === "pass"
              ? applyTurnPass(turnContext)
              : applyTurnTake({ ...turnContext, timerExpired: true });

          const existingRounds = game.rounds ?? [];
          const currentRound = existingRounds[existingRounds.length - 1];
          const rounds =
            action === "pass" &&
            game.phase === "operatives" &&
            currentRound?.team === game.currentTurn
              ? existingRounds.map((round, index) =>
                  index === existingRounds.length - 1
                    ? {
                        ...round,
                        passes: [
                          ...(round.passes ?? []),
                          {
                            playerId:
                              room.players.find(
                                (player) =>
                                  player.telegramId === actorTelegramId,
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
              eventSeq: (game.eventSeq ?? 0) + 1,
              lastEffect: {
                seq: (game.eventSeq ?? 0) + 1,
                type: "turn_switched",
                team: result.game.currentTurn,
              },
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
            throw new Error(`Unable to ${action} turn.`);
          }

          await emitGameState(
            io,
            (payload.roomCode as string).toUpperCase(),
            room as unknown as Room,
            updatedGame,
          );
          acknowledge?.();
        },
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : `Unable to ${action} turn.`;
      const code = getMutationErrorCode(error);
      const snapshot = await getCurrentMaskedSnapshot(
        socket,
        payload.gameId,
        payload.telegramId,
      );
      socket.emit("game:error", { code, message, snapshot });
      acknowledge?.({ code, message, snapshot });
    }
  }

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

  socket.on("game:pass", (payload: GamePassInputPayload, acknowledge) =>
    handleTurnCommand(payload, "pass", acknowledge),
  );
  socket.on("game:take", (payload: GameTakeInputPayload, acknowledge) =>
    handleTurnCommand(payload, "take", acknowledge),
  );
}
