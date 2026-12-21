import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import type { GameDocument } from "../models/game.model.js";
import { RoomModel } from "../models/room.model.js";
import { gameRepository } from "../repositories/game.repository.js";
import { createRoomDocument } from "../test-utils/test-helpers.js";
import { serializeRoomMutation } from "../utils/room-mutation-queue.js";
import {
  clearGameTimer,
  expireGameTurn,
  scheduleGameTimer,
} from "./room.socket.js";

test("serializes an expired turn ahead of a guess and resets turn state", async () => {
  const roomCode = `RACE${randomUUID().slice(0, 6).toUpperCase()}`;
  const room = createRoomDocument({
    roomCode,
    players: [
      {
        userId: "red-spymaster",
        telegramId: 1,
        displayName: "Red cluegiver",
        team: "red",
        role: "spymaster",
        joinedAt: new Date(),
      },
      {
        userId: "red-operative",
        telegramId: 2,
        displayName: "Red operative",
        team: "red",
        role: "operative",
        joinedAt: new Date(),
      },
      {
        userId: "blue-spymaster",
        telegramId: 3,
        displayName: "Blue cluegiver",
        team: "blue",
        role: "spymaster",
        joinedAt: new Date(),
      },
      {
        userId: "blue-operative",
        telegramId: 4,
        displayName: "Blue operative",
        team: "blue",
        role: "operative",
        joinedAt: new Date(),
      },
    ],
  });
  const game = {
    _id: { toString: () => "timer-game-record" },
    gameId: "timer-game",
    turnId: "expired-turn",
    roomId: "room-id",
    stateVersion: 3,
    status: "active",
    phase: "operatives",
    phaseStartedAt: new Date(Date.now() - 70_000),
    turnStartedAt: new Date(Date.now() - 70_000),
    turnEndsAt: new Date(Date.now() - 1_000),
    createdAt: new Date(Date.now() - 70_000),
    updatedAt: new Date(),
    board: [{ word: "tree", color: "red", revealed: false }],
    startingTeam: "red",
    currentTurn: "red",
    remainingGuesses: 1,
    currentHintWord: "forest",
    currentHintNumber: 1,
    hintSubmittedAt: new Date(Date.now() - 70_000),
    hintHistory: [],
    rounds: [],
    selectedCardId: "0",
    selectedByPlayerId: "red-operative",
    selectedAt: new Date(),
    pendingSelections: [
      {
        cardId: "0",
        playerId: "red-operative",
        selectedAt: new Date(),
      },
    ],
    winningTeam: null,
    completionReason: null,
    completedAt: null,
  } as unknown as GameDocument;

  const originalGameFindById = gameRepository.findById;
  const originalGameUpdate = gameRepository.update;
  const originalRoomFindById = RoomModel.findById;
  const emitted: Array<{ event: string; payload: unknown }> = [];
  let onNextGameState: (() => void) | null = null;
  gameRepository.findById = async () => game;
  gameRepository.update = async (_id, update) => {
    Object.assign(game, update);
    game.stateVersion += 1;
    game.turnId = randomUUID();
    game.updatedAt = new Date();
    return game;
  };
  RoomModel.findById = (() => ({ exec: async () => room })) as never;

  try {
    const io = {
      to: () => ({
        emit: (event: string, payload: unknown) =>
          {
            emitted.push({ event, payload });
            if (event === "game:state" && onNextGameState) {
              const callback = onNextGameState;
              onNextGameState = null;
              callback();
            }
          },
      }),
    } as never;
    const expiration = expireGameTurn(
      io,
      roomCode,
      game._id.toString(),
      game.roomId,
      game.gameId!,
      game.turnId!,
    );
    const guess = serializeRoomMutation(roomCode, "guess-after-expiry", async () => {
      if (game.stateVersion !== 3 || game.turnId !== "expired-turn") {
        throw new Error("STALE_STATE");
      }
      game.board[0]!.revealed = true;
    });

    const [timerResult, guessResult] = await Promise.allSettled([
      expiration,
      guess,
    ]);

    assert.equal(timerResult.status, "fulfilled");
    assert.equal(guessResult.status, "rejected");
    assert.equal(game.currentTurn, "blue");
    assert.equal(game.stateVersion, 4);
    assert.notEqual(game.turnId, "expired-turn");
    assert.equal(game.remainingGuesses, 0);
    assert.equal(game.currentHintWord, null);
    assert.equal(game.selectedCardId, null);
    assert.deepEqual(game.pendingSelections, []);
    assert.ok(game.turnEndsAt && game.turnEndsAt.getTime() > Date.now());
    assert.ok(emitted.some(({ event }) => event === "game:state"));

    game.turnEndsAt = new Date(Date.now() + 25);
    const scheduledExpiration = new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error("Scheduled turn timer did not expire.")),
        2_000,
      );
      onNextGameState = () => {
        clearTimeout(timeout);
        resolve();
      };
    });
    scheduleGameTimer(io, room, game);
    await scheduledExpiration;

    assert.equal(game.currentTurn, "red");
    assert.equal(game.stateVersion, 5);
    assert.equal(game.remainingGuesses, 0);
    assert.equal(game.currentHintWord, null);
  } finally {
    clearGameTimer(roomCode);
    gameRepository.findById = originalGameFindById;
    gameRepository.update = originalGameUpdate;
    RoomModel.findById = originalRoomFindById;
  }
});
