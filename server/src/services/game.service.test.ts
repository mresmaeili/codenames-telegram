import test from "node:test";
import assert from "node:assert/strict";

import { buildGameBoard, buildGameView } from "./game.service.js";
import { applyGameCompletion } from "./win-condition.service.js";
import type { Card } from "../../../shared/src/types/game.js";
import { createCardRevealEffect } from "../../../shared/src/utils/game-sound.js";
import { DEFAULT_FARSI_WORDS } from "./word.service.js";
import {
  PERSIAN_CHARACTER_POOL,
  characterForTeamSlot,
} from "../../../shared/src/constants/characters.js";

test("card reveal effects select one deterministic sound cue", () => {
  const effect = createCardRevealEffect({
    seq: 12,
    actingTeam: "blue",
    cardColor: "blue",
  });
  const opponentEffect = createCardRevealEffect({
    seq: 13,
    actingTeam: "blue",
    cardColor: "red",
  });
  const neutralEffect = createCardRevealEffect({
    seq: 14,
    actingTeam: "red",
    cardColor: "neutral",
  });

  assert.deepEqual(effect, {
    seq: 12,
    type: "card_revealed",
    team: "blue",
    cardColor: "blue",
    soundCue: { key: "correct_guess", team: "blue" },
  });
  assert.deepEqual(opponentEffect.soundCue, {
    key: "opponent_card",
    team: "blue",
  });
  assert.deepEqual(neutralEffect.soundCue, {
    key: "neutral_card",
    team: "red",
  });
});

test("terminal card reveals select only the winning cue, including assassin reveals", () => {
  const effect = createCardRevealEffect({
    seq: 15,
    actingTeam: "red",
    cardColor: "assassin",
    winningTeam: "blue",
    completionReason: "assassin-revealed",
  });

  assert.deepEqual(effect, {
    seq: 15,
    type: "game_finished",
    team: "blue",
    cardColor: "assassin",
    reason: "assassin-revealed",
    soundCue: { key: "blue_win" },
  });
});

test("Persian character pool contains 8 red, 8 blue, and one special definition", () => {
  assert.equal(PERSIAN_CHARACTER_POOL.length, 17);
  assert.equal(
    PERSIAN_CHARACTER_POOL.filter((character) => character.team === "red")
      .length,
    8,
  );
  assert.equal(
    PERSIAN_CHARACTER_POOL.filter((character) => character.team === "blue")
      .length,
    8,
  );
  assert.equal(
    PERSIAN_CHARACTER_POOL.find((character) => character.id === "double-agent")
      ?.team,
    "special",
  );
  assert.equal(characterForTeamSlot("classic", "red", 0), null);
  assert.equal(characterForTeamSlot("persian", "red", 0)?.id, "warrior");
});

test("buildGameView returns a public board for operatives and a colorized board for spymasters", () => {
  const board = [
    { word: "alpha", color: "red" as const, revealed: false },
    { word: "bravo", color: "blue" as const, revealed: false },
    { word: "charlie", color: "neutral" as const, revealed: false },
  ];

  const operativeView = buildGameView({
    roomId: "room-1",
    theme: "persian",
    stateVersion: 0,
    status: "active",
    board,
    startingTeam: "blue",
    currentTurn: "blue",
    remainingGuesses: 0,
    currentHintWord: null,
    currentHintNumber: null,
    hintSubmittedAt: null,
    hintHistory: [],
    rounds: [
      {
        id: "round-1",
        team: "blue",
        hint: {
          word: "forest",
          number: 2,
          team: "blue",
          submittedAt: new Date("2024-01-01T00:00:00.000Z"),
          playerId: "spymaster-1",
        },
        guesses: [
          {
            word: "alpha",
            cardIndex: 0,
            playerId: "operative-1",
            correct: false,
            revealedAt: new Date("2024-01-01T00:00:01.000Z"),
          },
        ],
      },
    ],
    selectedCardId: null,
    selectedByPlayerId: null,
    selectedAt: null,
    winningTeam: null,
    completionReason: null,
    completedAt: null,
    createdAt: new Date("2024-01-01T00:00:00.000Z"),
    updatedAt: new Date("2024-01-01T00:00:00.000Z"),
    role: "operative",
  });

  assert.equal(operativeView.role, "operative");
  assert.equal(operativeView.theme, "persian");
  assert.equal(operativeView.redCardsRemaining, 1);
  assert.equal(operativeView.blueCardsRemaining, 1);
  assert.equal(operativeView.phase, "spymaster");
  assert.equal(operativeView.rounds?.[0]?.guesses.length, 1);
  assert.equal(operativeView.rounds?.[0]?.hint.playerId, "spymaster-1");
  assert.deepEqual(operativeView.board, [
    { word: "alpha", revealed: false, color: null },
    { word: "bravo", revealed: false, color: null },
    { word: "charlie", revealed: false, color: null },
  ]);

  const spymasterView = buildGameView({
    roomId: "room-1",
    stateVersion: 0,
    status: "active",
    board,
    startingTeam: "blue",
    currentTurn: "blue",
    remainingGuesses: 0,
    currentHintWord: null,
    currentHintNumber: null,
    hintSubmittedAt: null,
    hintHistory: [],
    selectedCardId: null,
    selectedByPlayerId: null,
    selectedAt: null,
    winningTeam: null,
    completionReason: null,
    completedAt: null,
    createdAt: new Date("2024-01-01T00:00:00.000Z"),
    updatedAt: new Date("2024-01-01T00:00:00.000Z"),
    role: "spymaster",
  });

  assert.equal(spymasterView.role, "spymaster");
  assert.deepEqual(spymasterView.board, [
    { word: "alpha", color: "red", revealed: false },
    { word: "bravo", color: "blue", revealed: false },
    { word: "charlie", color: "neutral", revealed: false },
  ]);
});

test("buildGameView reveals the full board to operatives after game completion", () => {
  const board = [
    { word: "alpha", color: "red" as const, revealed: false },
    { word: "bravo", color: "blue" as const, revealed: true },
  ];

  const finishedView = buildGameView({
    roomId: "room-1",
    stateVersion: 0,
    status: "finished",
    board,
    startingTeam: "blue",
    currentTurn: "red",
    remainingGuesses: 0,
    currentHintWord: null,
    currentHintNumber: null,
    hintSubmittedAt: null,
    hintHistory: [],
    selectedCardId: null,
    selectedByPlayerId: null,
    selectedAt: null,
    winningTeam: "blue",
    completionReason: "all-blue-cards-revealed",
    completedAt: new Date("2024-01-01T00:00:00.000Z"),
    createdAt: new Date("2024-01-01T00:00:00.000Z"),
    updatedAt: new Date("2024-01-01T00:00:00.000Z"),
    role: "operative",
  });

  assert.deepEqual(finishedView.board, [
    { word: "alpha", revealed: false, color: "red" },
    { word: "bravo", revealed: true, color: "blue" },
  ]);
});

test("revealing the opponent's last card awards them the win and reveals all colors", () => {
  const board: Card[] = [
    { word: "red-last", color: "red", revealed: false },
    { word: "blue-last", color: "blue", revealed: true },
  ];
  const completion = applyGameCompletion({
    game: {
      status: "active",
      currentTurn: "red",
      startingTeam: "red",
      remainingGuesses: 1,
      currentHintWord: "clue",
      currentHintNumber: 1,
      hintSubmittedAt: new Date("2026-01-01T00:00:00.000Z"),
      board,
      selectedCardId: null,
      selectedByPlayerId: null,
      selectedAt: null,
      winningTeam: null,
      completionReason: null,
      completedAt: null,
    },
  });

  assert.equal(completion.completed, true);
  assert.equal(completion.game.winningTeam, "blue");
  assert.equal(completion.game.completionReason, "all-blue-cards-revealed");

  for (const role of ["operative", "spymaster"] as const) {
    const view = buildGameView({
      roomId: "room-1",
      stateVersion: 1,
      status: "finished",
      board: completion.game.board as Card[],
      startingTeam: "red",
      currentTurn: "red",
      remainingGuesses: 0,
      currentHintWord: null,
      currentHintNumber: null,
      hintSubmittedAt: null,
      hintHistory: [],
      selectedCardId: null,
      selectedByPlayerId: null,
      selectedAt: null,
      winningTeam: completion.game.winningTeam,
      completionReason: completion.game.completionReason,
      completedAt: completion.game.completedAt,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
      role,
    });
    assert.ok(view.board.every((card) => card.color !== null));
  }
});

test("buildGameBoard creates 25 unique cards with the expected color distribution when red starts", () => {
  const board = buildGameBoard(
    [
      "alpha",
      "bravo",
      "charlie",
      "delta",
      "echo",
      "foxtrot",
      "golf",
      "hotel",
      "india",
      "juliet",
      "kilo",
      "lima",
      "mike",
      "november",
      "oscar",
      "papa",
      "quebec",
      "romeo",
      "sierra",
      "tango",
      "uniform",
      "victor",
      "whiskey",
      "xray",
      "yankee",
    ],
    "red",
  );

  assert.equal(board.length, 25);
  assert.equal(new Set(board.map((card) => card.word)).size, 25);

  const colorCounts = board.reduce<Record<string, number>>((counts, card) => {
    if (card.color) {
      counts[card.color] = (counts[card.color] ?? 0) + 1;
    }
    return counts;
  }, {});

  assert.equal(colorCounts.red, 9);
  assert.equal(colorCounts.blue, 8);
  assert.equal(colorCounts.neutral, 7);
  assert.equal(colorCounts.assassin, 1);
});

test("buildGameBoard selects 25 unique Persian words from the default pool", () => {
  const board = buildGameBoard(DEFAULT_FARSI_WORDS, "blue");

  assert.equal(board.length, 25);
  assert.equal(new Set(board.map((card) => card.word)).size, 25);
  assert.ok(board.every((card) => DEFAULT_FARSI_WORDS.includes(card.word)));
});

test("buildGameBoard creates 25 unique cards with the expected color distribution when blue starts", () => {
  const board = buildGameBoard(
    [
      "alpha",
      "bravo",
      "charlie",
      "delta",
      "echo",
      "foxtrot",
      "golf",
      "hotel",
      "india",
      "juliet",
      "kilo",
      "lima",
      "mike",
      "november",
      "oscar",
      "papa",
      "quebec",
      "romeo",
      "sierra",
      "tango",
      "uniform",
      "victor",
      "whiskey",
      "xray",
      "yankee",
    ],
    "blue",
  );

  assert.equal(board.length, 25);
  assert.equal(new Set(board.map((card) => card.word)).size, 25);

  const colorCounts = board.reduce<Record<string, number>>((counts, card) => {
    if (card.color) {
      counts[card.color] = (counts[card.color] ?? 0) + 1;
    }
    return counts;
  }, {});

  assert.equal(colorCounts.red, 8);
  assert.equal(colorCounts.blue, 9);
  assert.equal(colorCounts.neutral, 7);
  assert.equal(colorCounts.assassin, 1);
});
