import assert from "node:assert/strict";
import test from "node:test";

import type { GameDocument } from "../models/game.model.js";
import { GameModel } from "../models/game.model.js";
import { RoomModel } from "../models/room.model.js";
import { gameRepository } from "../repositories/game.repository.js";
import { createRoomDocument } from "../test-utils/test-helpers.js";
import { startGameTimer } from "./room.socket.js";

test("an expired turn remains active and is not automatically passed", async () => {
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
    turnEndsAt: new Date(Date.now() + 30),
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
  const room = createRoomDocument();
  const originalGameFind = GameModel.find;
  const originalRoomFindById = RoomModel.findById;
  const originalGameUpdate = gameRepository.update;
  const updates: unknown[] = [];

  GameModel.find = (() => ({
    exec: async () => [game],
  })) as unknown as typeof GameModel.find;
  RoomModel.findById = (() => ({
    exec: async () => room,
  })) as unknown as typeof RoomModel.findById;
  gameRepository.update = async (_id, update) => {
    updates.push(update);
    Object.assign(game, update);
    return game;
  };

  const stop = startGameTimer();
  try {
    await new Promise((resolve) => setTimeout(resolve, 80));
    stop();

    assert.ok(game.turnEndsAt && game.turnEndsAt.getTime() <= Date.now());
    assert.equal(game.currentTurn, "red");
    assert.equal(game.phase, "operatives");
    assert.equal(game.stateVersion, 3);
    assert.equal(game.currentHintWord, "forest");
    assert.equal(game.pendingSelections?.length, 1);
    assert.equal(game.pendingSelections?.[0]?.cardId, "0");
    assert.deepEqual(updates, []);
  } finally {
    stop();
    GameModel.find = originalGameFind;
    RoomModel.findById = originalRoomFindById;
    gameRepository.update = originalGameUpdate;
  }
});
