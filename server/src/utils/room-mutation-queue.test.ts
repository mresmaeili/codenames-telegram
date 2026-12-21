import assert from "node:assert/strict";
import test from "node:test";

import {
  DuplicateActionError,
  serializeRoomMutation,
} from "./room-mutation-queue.js";

test("serializes concurrent room mutations in request order", async () => {
  const order: string[] = [];
  let releaseFirst: () => void = () => undefined;
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });

  const first = serializeRoomMutation("queue-order", undefined, async () => {
    order.push("first-start");
    await firstGate;
    order.push("first-end");
  });
  const second = serializeRoomMutation("QUEUE-ORDER", undefined, async () => {
    order.push("second");
  });

  await Promise.resolve();
  releaseFirst();
  await Promise.all([first, second]);

  assert.deepEqual(order, ["first-start", "first-end", "second"]);
});

test("rejects duplicate action IDs after the first mutation completes", async () => {
  let mutationCount = 0;
  await serializeRoomMutation("duplicate-action", "action-1", async () => {
    mutationCount += 1;
  });

  await assert.rejects(
    serializeRoomMutation("DUPLICATE-ACTION", "action-1", async () => {
      mutationCount += 1;
    }),
    DuplicateActionError,
  );
  assert.equal(mutationCount, 1);
});

test("serializes a timer expiration ahead of a stale guess", async () => {
  const game = {
    gameId: "game-1",
    turnId: "turn-1",
    stateVersion: 4,
    currentTurn: "red",
    revealed: false,
  };
  let timerApplied = false;

  const timer = serializeRoomMutation(
    "timer-guess-race",
    "timer:game-1:turn-1",
    async () => {
      if (game.gameId !== "game-1" || game.turnId !== "turn-1") return;
      game.currentTurn = "blue";
      game.turnId = "turn-2";
      game.stateVersion += 1;
      timerApplied = true;
    },
  );
  const guess = serializeRoomMutation(
    "timer-guess-race",
    "guess-1",
    async () => {
      if (game.stateVersion !== 4 || game.turnId !== "turn-1") {
        throw new Error("The guess is stale.");
      }
      game.revealed = true;
    },
  );

  const [timerResult, guessResult] = await Promise.allSettled([timer, guess]);

  assert.equal(timerResult.status, "fulfilled");
  assert.equal(guessResult.status, "rejected");
  assert.equal(timerApplied, true);
  assert.equal(game.currentTurn, "blue");
  assert.equal(game.revealed, false);
  assert.equal(game.stateVersion, 5);
});
