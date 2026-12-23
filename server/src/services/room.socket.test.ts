import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { registerRoomSocketHandlers } from "../sockets/room.socket.js";
import type { GameDocument } from "../models/game.model.js";
import { createRoomDocument } from "../test-utils/test-helpers.js";
import { gameRepository } from "../repositories/game.repository.js";
import { roomRepository } from "../repositories/room.repository.js";
import { RoomModel } from "../models/room.model.js";
import { GameModel } from "../models/game.model.js";
import { UserModel } from "../models/user.model.js";
import { WordPoolModel } from "../models/word.model.js";
import { shouldAllowDevSocketAuth } from "../sockets/socket.server.js";
import {
  chooseHostSuccessor,
  getActiveSocketCount,
  markSocketPresence,
  migrateHostOwnership,
  playerSocketRoom,
} from "../sockets/room.socket.helpers.js";

interface ConnectedSocketMock {
  data: { telegramId: number };
  emit: (event: string, payload: unknown) => void;
}

function createIoMock(
  emitted: Array<{ event: string; payload: unknown }>,
  connectedSockets: ConnectedSocketMock[],
) {
  return {
    to: () => ({
      emit: (event: string, payload: unknown) => {
        emitted.push({ event, payload });
      },
    }),
    in: () => ({
      fetchSockets: async () => connectedSockets,
      socketsJoin: () => undefined,
      socketsLeave: () => undefined,
    }),
  };
}

function createConnectedSocket(
  telegramId: number,
  emitted: Array<{ event: string; payload: unknown }>,
) {
  return {
    data: { telegramId },
    emit: (event: string, payload: unknown) => {
      emitted.push({ event, payload });
    },
  };
}

test("shouldAllowDevSocketAuth requires the server dev flag and a local origin", () => {
  assert.equal(
    shouldAllowDevSocketAuth(
      { dev: true, telegramId: 123456789 },
      false,
      "http://localhost:5174",
    ),
    false,
  );
  assert.equal(
    shouldAllowDevSocketAuth(
      { dev: true, telegramId: 123456789 },
      true,
      "http://localhost:5174",
    ),
    true,
  );
  assert.equal(
    shouldAllowDevSocketAuth(
      { dev: true, telegramId: null },
      false,
      "http://localhost:5174",
    ),
    false,
  );
  assert.equal(
    shouldAllowDevSocketAuth(
      { dev: false, telegramId: 123456789 },
      false,
      "http://localhost:5174",
    ),
    false,
  );
  assert.equal(
    shouldAllowDevSocketAuth(
      { dev: true, telegramId: 123456789 },
      true,
      "https://words.is-a.bot",
    ),
    false,
  );
});

function stubPresenceRoomModel(userId = "user-77", telegramId = 77) {
  const model = RoomModel as unknown as {
    updateOne: (
      filter: unknown,
      update: unknown,
    ) => { exec: () => Promise<{ matchedCount: number }> };
    findOne: (
      filter: unknown,
    ) => {
      select: (fields: string) => {
        exec: () => Promise<{
          players: Array<{
            userId: string;
            telegramId: number;
            connected: boolean;
          }>;
        }>;
      };
    };
  };
  const originalUpdateOne = model.updateOne;
  const originalFindOne = model.findOne;
  let connected = false;

  model.updateOne = (_filter, update) => ({
    exec: async () => {
      connected = Boolean(
        (update as { $set?: Record<string, unknown> }).$set?.[
          "players.$.connected"
        ],
      );
      return { matchedCount: 1 };
    },
  });
  model.findOne = () => ({
    select: () => ({
      exec: async () => ({
        players: [{ userId, telegramId, connected }],
      }),
    }),
  });

  return () => {
    model.updateOne = originalUpdateOne;
    model.findOne = originalFindOne;
  };
}

test("tracks multiple active sockets for one player without going offline early", async () => {
  const restoreRoomModel = stubPresenceRoomModel();
  const updates: Array<{
    players: Array<{ telegramId: number; presence: string; connected: boolean }>;
  }> = [];
  const io = {
    to: () => ({
      emit: (event: string, payload: { players: typeof updates[number]["players"] }) => {
        if (event === "room:presence") updates.push(payload);
      },
    }),
  } as unknown as Parameters<typeof markSocketPresence>[0];
  const roomCode = `MULTI${Date.now()}`;

  try {
    await markSocketPresence(io, roomCode, "user-77", 77, "online", "socket-a");
    await markSocketPresence(io, roomCode, "user-77", 77, "online", "socket-b");
    await markSocketPresence(
      io,
      roomCode,
      "user-77",
      77,
      "offline",
      "socket-a",
    );

    assert.equal(getActiveSocketCount(roomCode, "user-77"), 1);
    assert.equal(
      updates[updates.length - 1]?.players[0]?.presence,
      "online",
    );
  } finally {
    restoreRoomModel();
  }
});

test("debounces offline presence and restores it silently on a quick reconnect", async (context) => {
  const restoreRoomModel = stubPresenceRoomModel();
  const updates: Array<{
    players: Array<{ telegramId: number; presence: string; connected: boolean }>;
  }> = [];
  const io = {
    to: () => ({
      emit: (event: string, payload: { players: typeof updates[number]["players"] }) => {
        if (event === "room:presence") updates.push(payload);
      },
    }),
  } as unknown as Parameters<typeof markSocketPresence>[0];
  const roomCode = `GRACE${Date.now()}`;

  context.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    await markSocketPresence(io, roomCode, "user-77", 77, "online", "socket-a");
    const presenceUpdatesBeforeDisconnect = updates.length;
    await markSocketPresence(io, roomCode, "user-77", 77, "offline", "socket-a");
    context.mock.timers.tick(1500);
    await markSocketPresence(io, roomCode, "user-77", 77, "online", "socket-b");
    context.mock.timers.tick(1500);
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(updates.length, presenceUpdatesBeforeDisconnect);
    assert.equal(
      updates[updates.length - 1]?.players[0]?.connected,
      true,
    );

    await markSocketPresence(io, roomCode, "user-77", 77, "offline", "socket-b");
    context.mock.timers.tick(2500);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(
      updates[updates.length - 1]?.players[0]?.presence,
      "offline",
    );
    assert.equal(
      updates[updates.length - 1]?.players[0]?.connected,
      false,
    );
  } finally {
    context.mock.timers.reset();
    restoreRoomModel();
  }
});

test("migrates to the earliest connected player without dropping admins", () => {
  const players = [
    { ...createRoomDocument().players[1]!, telegramId: 2 },
    {
      ...createRoomDocument().players[1]!,
      telegramId: 3,
      joinedAt: new Date("2024-01-02T00:00:00.000Z"),
    },
  ];
  const successor = chooseHostSuccessor(players, new Set([2, 3]));
  assert.equal(successor?.telegramId, 2);

  assert.deepEqual(migrateHostOwnership([1, 3], 2), {
    ownerId: 2,
    ownerIds: [1, 3, 2],
  });
});

test("registerRoomSocketHandlers handles duplicate room joins without crashing", async () => {
  const restorePresenceRoomModel = stubPresenceRoomModel("player-id", 2);
  const originalFindByCode = roomRepository.findByCode;
  const originalFindOne = (
    UserModel as unknown as { findOne: (query: unknown) => Promise<unknown> }
  ).findOne;
  const originalFind = UserModel.find;
  const emitted: Array<{ event: string; payload: unknown }> = [];
  const handlers = new Map<string, (payload: unknown) => Promise<void>>();

  const socket = {
    data: { telegramId: 2 },
    join: async () => undefined,
    leave: async () => undefined,
    emit: (event: string, payload: unknown) => {
      emitted.push({ event, payload });
    },
    on: (event: string, handler: (payload: unknown) => Promise<void>) => {
      handlers.set(event, handler);
    },
  } as unknown as Parameters<typeof registerRoomSocketHandlers>[1];

  const io = {
    to: () => ({ emit: () => undefined }),
  } as unknown as Parameters<typeof registerRoomSocketHandlers>[0];

  roomRepository.findByCode = async () =>
    createRoomDocument({ roomCode: "ABC123" });
  (
    UserModel as unknown as { findOne: (query: unknown) => Promise<unknown> }
  ).findOne = async () => ({
    _id: { toString: () => "user-2" },
    telegramId: 2,
  });

  (UserModel as unknown as { find: typeof UserModel.find }).find = (() => ({
    select: () => ({ exec: async () => [] }),
  })) as unknown as typeof UserModel.find;

  registerRoomSocketHandlers(io, socket);

  const joinHandler = handlers.get("room:join");
  if (!joinHandler) {
    throw new Error("room:join handler was not registered.");
  }

  await joinHandler({
    roomCode: "abc123",
    telegramId: 2,
    displayName: "Guest",
  });

  assert.equal(
    emitted.some((event) => event.event === "room:joined"),
    false,
  );

  roomRepository.findByCode = originalFindByCode;
  (
    UserModel as unknown as { findOne: (query: unknown) => Promise<unknown> }
  ).findOne = originalFindOne;
  UserModel.find = originalFind;
  restorePresenceRoomModel();
});

test("game mutations reject stale versions with a masked current snapshot", async () => {
  const originalFindById = gameRepository.findById;
  const originalRoomFindOne = RoomModel.findOne;
  const originalRoomFindById = RoomModel.findById;
  const emitted: Array<{ event: string; payload: unknown }> = [];
  const handlers = new Map<string, (payload: unknown) => Promise<void>>();
  const socket = {
    data: { telegramId: 10 },
    emit: (event: string, payload: unknown) => emitted.push({ event, payload }),
    on: (event: string, handler: (payload: unknown) => Promise<void>) =>
      handlers.set(event, handler),
  } as unknown as Parameters<typeof registerRoomSocketHandlers>[1];
  const room = createRoomDocument({ roomCode: "STALE1" });
  const game = {
    _id: "game-id",
    gameId: "game-key",
    turnId: "turn-current",
    roomId: "room-id",
    stateVersion: 5,
    status: "active",
    currentTurn: "red",
    startingTeam: "red",
    remainingGuesses: 1,
    currentHintWord: "forest",
    currentHintNumber: 1,
    hintSubmittedAt: new Date(),
    board: [{ word: "tree", color: "red", revealed: false }],
    selectedCardId: null,
    selectedByPlayerId: null,
    selectedAt: null,
    winningTeam: null,
    completionReason: null,
    completedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  gameRepository.findById = async () => game as any;
  RoomModel.findOne = () => ({ exec: async () => room }) as any;
  RoomModel.findById = (() => ({ exec: async () => room })) as any;

  try {
    registerRoomSocketHandlers(
      {
        to: () => ({ emit: () => undefined }),
      } as unknown as Parameters<typeof registerRoomSocketHandlers>[0],
      socket,
    );
    const handler = handlers.get("game:select");
    if (!handler) throw new Error("game:select handler was not registered.");

    let response: { code?: string; snapshot?: unknown } | undefined;
    await (
      handler as (
        payload: unknown,
        acknowledge?: (error?: { code?: string; snapshot?: unknown }) => void,
      ) => Promise<void>
    )(
      {
        gameId: "game-id",
        roomCode: "STALE1",
        telegramId: 10,
        expectedVersion: 4,
        actionId: "stale-select",
        turnId: "turn-current",
        cardId: "0",
        confirm: true,
      },
      (error) => {
        response = error as typeof response;
      },
    );

    assert.equal(response?.code, "STALE_STATE");
    assert.equal(
      (response?.snapshot as { game: { board: Array<{ color: string | null }> } })
        .game.board[0]?.color,
      null,
    );
    assert.ok(
      emitted.some(
        ({ event, payload }) =>
          event === "game:error" &&
          (payload as { code?: string }).code === "STALE_STATE",
      ),
    );
  } finally {
    gameRepository.findById = originalFindById;
    RoomModel.findOne = originalRoomFindOne;
    RoomModel.findById = originalRoomFindById;
  }
});

test("registerRoomSocketHandlers persists a valid hint without a duplicate event", async () => {
  const originalFindById = gameRepository.findById;
  const originalUpdate = gameRepository.update;
  const originalRoomFindOne = RoomModel.findOne;
  const originalRoomFindById = RoomModel.findById;

  const emitted: Array<{ event: string; payload: unknown }> = [];
  const handlers = new Map<string, (payload: unknown) => Promise<void>>();

  const socket = {
    data: { telegramId: 10 },
    join: async () => undefined,
    leave: async () => undefined,
    emit: (event: string, payload: unknown) => {
      emitted.push({ event, payload });
    },
    on: (event: string, handler: (payload: unknown) => Promise<void>) => {
      handlers.set(event, handler);
    },
  } as unknown as Parameters<typeof registerRoomSocketHandlers>[1];

  const room = createRoomDocument({
    roomCode: "ABC123",
    players: [
      {
        userId: "user-1",
        telegramId: 10,
        displayName: "Agent One",
        team: "red",
        role: "spymaster",
        joinedAt: new Date("2024-01-01T00:00:00.000Z"),
      },
      {
        userId: "user-2",
        telegramId: 11,
        displayName: "Agent Two",
        team: "red",
        role: "operative",
        joinedAt: new Date("2024-01-01T00:00:00.000Z"),
      },
    ],
  });

  const game = {
    _id: "game-id",
    stateVersion: 0,
    turnId: "turn-1",
    roomId: "room-id",
    status: "active",
    currentTurn: "red",
    startingTeam: "red",
    remainingGuesses: 0,
    currentHintWord: null,
    currentHintNumber: null,
    hintSubmittedAt: null,
    board: [
      { word: "apple", color: "red", revealed: false },
      { word: "banana", color: "blue", revealed: false },
    ],
    selectedCardId: null,
    selectedByPlayerId: null,
    selectedAt: null,
    winningTeam: null,
    completionReason: null,
    completedAt: null,
  };

  const io = createIoMock(emitted, [
    createConnectedSocket(10, emitted),
    createConnectedSocket(11, emitted),
  ]) as unknown as Parameters<typeof registerRoomSocketHandlers>[0];

  try {
    gameRepository.findById = async () => game as any;
    RoomModel.findOne = () => ({ exec: async () => room }) as any;
    RoomModel.findById = (() => ({ exec: async () => room })) as any;
    gameRepository.update = async () =>
      ({
        ...game,
        currentHintWord: "forest",
        currentHintNumber: 2,
        remainingGuesses: 2,
        hintSubmittedAt: new Date(),
      }) as any;

    registerRoomSocketHandlers(io, socket);

    const hintHandler = handlers.get("game:hint");
    if (!hintHandler) {
      throw new Error("game:hint handler was not registered.");
    }

    await hintHandler({
      gameId: "game-id",
      roomCode: "abc123",
      telegramId: 10,
      expectedVersion: 0,
      turnId: "turn-1",
      actionId: "hint-1",
      word: "forest",
      number: 2,
    });

    assert.equal(
      emitted.some((event) => event.event === "game:hinted"),
      false,
    );
    const stateEvents = emitted.filter(
      (event) => event.event === "game:state",
    );
    assert.equal(stateEvents.length, 2);
    const spymasterState = stateEvents.find(
      (event) =>
        (event.payload as { game: { role: string } }).game.role ===
        "spymaster",
    );
    const operativeState = stateEvents.find(
      (event) =>
        (event.payload as { game: { role: string } }).game.role ===
        "operative",
    );
    assert.equal(
      (spymasterState?.payload as { game: { currentHintWord: string } }).game
        .currentHintWord,
      "forest",
    );
    assert.equal(
      (operativeState?.payload as { game: { currentHintWord: string } }).game
        .currentHintWord,
      "forest",
    );
    assert.equal(
      (
        operativeState?.payload as {
          game: { board: Array<{ color: string | null }> };
        }
      ).game.board[0]?.color,
      null,
    );
  } finally {
    gameRepository.findById = originalFindById;
    gameRepository.update = originalUpdate;
    RoomModel.findOne = originalRoomFindOne;
    RoomModel.findById = originalRoomFindById;
  }
});

test("registerRoomSocketHandlers persists a valid card reveal without a duplicate event", async () => {
  const originalFindById = gameRepository.findById;
  const originalUpdate = gameRepository.update;
  const originalRoomFindOne = RoomModel.findOne;

  const emitted: Array<{ event: string; payload: unknown }> = [];
  const handlers = new Map<string, (payload: unknown) => Promise<void>>();

  const socket = {
    data: { telegramId: 10 },
    join: async () => undefined,
    leave: async () => undefined,
    emit: (event: string, payload: unknown) => {
      emitted.push({ event, payload });
    },
    on: (event: string, handler: (payload: unknown) => Promise<void>) => {
      handlers.set(event, handler);
    },
  } as unknown as Parameters<typeof registerRoomSocketHandlers>[1];

  const io = createIoMock(emitted, [
    createConnectedSocket(10, emitted),
  ]) as unknown as Parameters<typeof registerRoomSocketHandlers>[0];

  const room = createRoomDocument({
    roomCode: "ABC123",
    players: [
      {
        userId: "user-1",
        telegramId: 10,
        displayName: "Agent One",
        team: "red",
        role: "operative",
        joinedAt: new Date("2024-01-01T00:00:00.000Z"),
      },
    ],
  });

  const game = {
    _id: "game-id",
    stateVersion: 0,
    turnId: "turn-1",
    roomId: "room-id",
    status: "active",
    currentTurn: "red",
    startingTeam: "red",
    remainingGuesses: 1,
    currentHintWord: "forest",
    currentHintNumber: 2,
    hintSubmittedAt: new Date("2024-01-01T00:00:00.000Z"),
    hintHistory: [],
    board: [
      { word: "apple", color: "red", revealed: false },
      { word: "banana", color: "blue", revealed: false },
    ],
    selectedCardId: null,
    selectedByPlayerId: null,
    selectedAt: null,
    winningTeam: null,
    completionReason: null,
    completedAt: null,
  };

  const updatedGame = {
    ...game,
    board: [
      { word: "apple", color: "red", revealed: true },
      { word: "banana", color: "blue", revealed: false },
    ],
    remainingGuesses: 0,
    selectedCardId: null,
    selectedByPlayerId: null,
    selectedAt: null,
  };

  gameRepository.findById = async () => game as any;
  RoomModel.findOne = () => ({ exec: async () => room }) as any;
  gameRepository.update = async () => updatedGame as any;

  registerRoomSocketHandlers(io, socket);

  const selectHandler = handlers.get("game:select");
  if (!selectHandler) {
    throw new Error("game:select handler was not registered.");
  }

  await selectHandler({
    gameId: "game-id",
    roomCode: "abc123",
    telegramId: 10,
    expectedVersion: 0,
    turnId: "turn-1",
    actionId: "select-reveal-1",
    cardId: "0",
  });

  assert.equal(
    emitted.some((event) => event.event === "game:revealed"),
    false,
  );

  gameRepository.findById = originalFindById;
  gameRepository.update = originalUpdate;
  RoomModel.findOne = originalRoomFindOne;
});

test("registerRoomSocketHandlers completes selection confirmation and reveal", async () => {
  const originalFindById = gameRepository.findById;
  const originalUpdate = gameRepository.update;
  const originalRoomFindOne = RoomModel.findOne;

  const emitted: Array<{ event: string; payload: unknown }> = [];
  const handlers = new Map<string, (payload: unknown) => Promise<void>>();

  const socket = {
    data: { telegramId: 10 },
    join: async () => undefined,
    leave: async () => undefined,
    emit: (event: string, payload: unknown) => {
      emitted.push({ event, payload });
    },
    on: (event: string, handler: (payload: unknown) => Promise<void>) => {
      handlers.set(event, handler);
    },
  } as unknown as Parameters<typeof registerRoomSocketHandlers>[1];

  const io = createIoMock(emitted, [
    createConnectedSocket(10, emitted),
  ]) as unknown as Parameters<typeof registerRoomSocketHandlers>[0];

  const room = createRoomDocument({
    roomCode: "ABC123",
    players: [
      {
        userId: "user-1",
        telegramId: 10,
        displayName: "Agent One",
        team: "blue",
        role: "operative",
        joinedAt: new Date("2024-01-01T00:00:00.000Z"),
      },
    ],
  });

  const game = {
    _id: "game-id",
    stateVersion: 0,
    turnId: "turn-1",
    roomId: "room-id",
    status: "active",
    currentTurn: "blue",
    startingTeam: "blue",
    remainingGuesses: 2,
    currentHintWord: "forest",
    currentHintNumber: 1,
    hintSubmittedAt: new Date(),
    hintHistory: [],
    board: [
      { word: "river", color: "blue", revealed: false },
      { word: "apple", color: "red", revealed: false },
      { word: "mountain", color: "blue", revealed: false },
    ],
    selectedCardId: null,
    selectedByPlayerId: null,
    selectedAt: null,
    winningTeam: null,
    completionReason: null,
    completedAt: null,
  };

  let persistedMutationCount = 0;
  gameRepository.findById = async () => game as any;
  RoomModel.findOne = () => ({ exec: async () => room }) as any;
  gameRepository.update = async (_gameId, updates) => {
    persistedMutationCount += 1;
    Object.assign(game, updates);
    return game as any;
  };

  registerRoomSocketHandlers(io, socket);

  const selectHandler = handlers.get("game:select");
  if (!selectHandler) {
    throw new Error("game:select handler was not registered.");
  }

  await selectHandler({
    gameId: "game-id",
    roomCode: "abc123",
    telegramId: 10,
    expectedVersion: 0,
    turnId: "turn-1",
    actionId: "select-toggle-1",
    cardId: "0",
    confirm: false,
  });

  assert.equal(game.selectedCardId, "0");

  await selectHandler({
    gameId: "game-id",
    roomCode: "abc123",
    telegramId: 10,
    expectedVersion: 0,
    turnId: "turn-1",
    actionId: "select-toggle-2",
    cardId: "0",
    confirm: false,
  });

  assert.equal(game.selectedCardId, null);

  await selectHandler({
    gameId: "game-id",
    roomCode: "abc123",
    telegramId: 10,
    expectedVersion: 0,
    turnId: "turn-1",
    actionId: "select-confirm-setup",
    cardId: "0",
    confirm: false,
  });

  const confirmPayload = {
    gameId: "game-id",
    roomCode: "abc123",
    telegramId: 10,
    expectedVersion: 0,
    turnId: "turn-1",
    actionId: "select-confirm-1",
    cardId: "0",
    confirm: true,
  };
  await selectHandler(confirmPayload);

  assert.equal(game.board[0]?.revealed, true);
  assert.equal(game.board[0]?.color, "blue");
  assert.equal(game.remainingGuesses, 1);
  assert.equal(game.currentTurn, "blue");
  assert.equal(game.selectedCardId, null);
  const completedMutations = persistedMutationCount;
  let duplicateCode: string | undefined;
  await (
    selectHandler as (
      payload: unknown,
      acknowledge?: (error?: { code?: string }) => void,
    ) => Promise<void>
  )(confirmPayload, (error) => {
    duplicateCode = error?.code;
  });
  assert.equal(duplicateCode, "DUPLICATE_ACTION");
  assert.equal(persistedMutationCount, completedMutations);

  const stateEvents = emitted.filter((event) => event.event === "game:state");
  assert.equal(stateEvents.length, 4);
  const selectionEvents = emitted.filter(
    (event) => event.event === "game:selection",
  );
  assert.equal(selectionEvents.length, 3);
  const latestState = stateEvents[stateEvents.length - 1]?.payload as {
    game: {
      blueCardsRemaining: number;
      redCardsRemaining: number;
      remainingGuesses: number;
      board: Array<{ word: string; revealed: boolean }>;
      rounds: Array<{
        guesses: Array<{ word: string; playerId: string | null }>;
      }>;
    };
  };
  assert.equal(latestState.game.blueCardsRemaining, 1);
  assert.equal(latestState.game.redCardsRemaining, 1);
  assert.equal(latestState.game.remainingGuesses, 1);
  assert.equal(latestState.game.board[0]?.revealed, true);
  assert.equal(latestState.game.rounds.length, 1);
  assert.equal(latestState.game.rounds[0]?.guesses.length, 1);
  assert.equal(latestState.game.rounds[0]?.guesses[0]?.word, "river");
  assert.equal(latestState.game.rounds[0]?.guesses[0]?.playerId, "user-1");

  assert.equal(
    emitted.some((event) => event.event === "game:revealed"),
    false,
  );

  gameRepository.findById = originalFindById;
  gameRepository.update = originalUpdate;
  RoomModel.findOne = originalRoomFindOne;
});

test("rapid confirmation rebases after selection and active role changes update each viewer projection", async () => {
  const originalFindByCode = roomRepository.findByCode;
  const originalFindById = gameRepository.findById;
  const originalFindByRoomId = gameRepository.findByRoomId;
  const originalUpdate = gameRepository.update;
  const originalRoomFindOne = RoomModel.findOne;
  const originalRoomFindById = RoomModel.findById;
  const originalUserFind = UserModel.find;

  const roomCode = `FAST${Date.now().toString().slice(-2)}`;
  const emitted: Array<{ event: string; payload: unknown }> = [];
  const targetedEmitted: Array<{
    event: string;
    payload: unknown;
    target: string;
  }> = [];
  const handlers = new Map<string, (payload: unknown) => Promise<void>>();
  const socket = {
    data: { telegramId: 10 },
    join: async () => undefined,
    leave: async () => undefined,
    emit: (event: string, payload: unknown) => emitted.push({ event, payload }),
    on: (event: string, handler: (payload: unknown) => Promise<void>) =>
      handlers.set(event, handler),
  } as unknown as Parameters<typeof registerRoomSocketHandlers>[1];
  const room = createRoomDocument({
    roomCode,
    status: "playing",
    ownerId: 10,
    ownerIds: [10],
    players: [
      {
        userId: "blue-operative",
        telegramId: 10,
        displayName: "Blue operative",
        team: "blue",
        role: "operative",
        joinedAt: new Date(),
      },
      {
        userId: "blue-operative-2",
        telegramId: 12,
        displayName: "Blue operative 2",
        team: "blue",
        role: "operative",
        joinedAt: new Date(),
      },
      {
        userId: "red-spymaster",
        telegramId: 11,
        displayName: "Red spymaster",
        team: "red",
        role: "spymaster",
        joinedAt: new Date(),
      },
    ],
  });
  room.save = async () => {
    room.stateVersion += 1;
    room.updatedAt = new Date();
    return room;
  };
  const game = {
    _id: { toString: () => "fast-game-id" },
    id: "fast-game",
    gameId: "fast-game",
    eventSeq: 4,
    lastEffect: {
      seq: 4,
      type: "turn_switched",
      team: "blue",
      soundCue: undefined,
    },
    roomId: room._id.toString(),
    turnId: "fast-turn",
    stateVersion: 5,
    status: "active",
    phase: "operatives",
    phaseStartedAt: new Date(),
    turnStartedAt: new Date(),
    turnEndsAt: new Date(Date.now() + 60_000),
    currentTurn: "blue",
    startingTeam: "blue",
    remainingGuesses: 2,
    currentHintWord: "forest",
    currentHintNumber: 1,
    hintSubmittedAt: new Date(),
    hintHistory: [],
    rounds: [],
    board: Array.from({ length: 25 }, (_, index) => ({
      word: `word-${index}`,
      color:
        index === 0
          ? "blue"
          : index < 9
            ? "red"
            : index < 17
              ? "blue"
              : index < 24
                ? "neutral"
                : "assassin",
      revealed: false,
    })),
    selectedCardId: null,
    selectedByPlayerId: null,
    selectedAt: null,
    pendingSelections: [],
    winningTeam: null,
    completionReason: null,
    completedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  let gameWriteCount = 0;
  const io = {
    to: (target: string) => ({
      emit: (event: string, payload: unknown) => {
        emitted.push({ event, payload });
        targetedEmitted.push({ event, payload, target });
      },
    }),
    in: () => ({
      fetchSockets: async () => [],
      socketsJoin: () => undefined,
      socketsLeave: () => undefined,
    }),
  } as unknown as Parameters<typeof registerRoomSocketHandlers>[0];

  try {
    roomRepository.findByCode = async () => room;
    gameRepository.findById = async () => game as unknown as GameDocument;
    gameRepository.findByRoomId = async () =>
      game as unknown as GameDocument;
    gameRepository.update = async (_id, update) => {
      gameWriteCount += 1;
      Object.assign(game, update);
      game.stateVersion += 1;
      game.updatedAt = new Date();
      return game as unknown as GameDocument;
    };
    RoomModel.findOne = (() => ({ exec: async () => room })) as never;
    RoomModel.findById = (() => ({ exec: async () => room })) as never;
    UserModel.find = (() =>
      ({
        select: () => ({ exec: async () => [] }),
      })) as unknown as typeof UserModel.find;

    registerRoomSocketHandlers(io, socket);
    const selectHandler = handlers.get("game:select");
    const updateTeamHandler = handlers.get("room:updateTeam");
    if (!selectHandler || !updateTeamHandler) {
      throw new Error("Required game and room handlers were not registered.");
    }

    await selectHandler({
      gameId: "fast-game",
      roomCode,
      telegramId: 10,
      expectedVersion: 5,
      turnId: "fast-turn",
      actionId: "fast-select",
      cardId: "0",
      confirm: false,
    });
    assert.equal(game.stateVersion, 6);
    assert.equal(game.eventSeq, 4);
    assert.equal(game.lastEffect.type, "turn_switched");

    await selectHandler({
      gameId: "fast-game",
      roomCode,
      telegramId: 10,
      expectedVersion: 6,
      turnId: "fast-turn",
      actionId: "fast-confirm",
      cardId: "0",
      confirm: true,
    });
    assert.equal(game.board[0]?.revealed, true);
    assert.equal(game.stateVersion, 7);
    assert.equal(game.eventSeq, 5);
    assert.equal(game.lastEffect?.type, "card_revealed");
    assert.equal(game.lastEffect?.seq, 5);
    assert.deepEqual(game.lastEffect?.soundCue, {
      key: "correct_guess",
      team: "blue",
    });
    assert.equal(gameWriteCount, 2);

    type ProjectedSnapshot = {
      eventSeq: number;
      lastEffect?: {
        seq: number;
        type: string;
        soundCue?: { key: string; team?: string };
      };
      game: {
        role: string;
        eventSeq: number;
        lastEffect?: {
          seq: number;
          type: string;
          soundCue?: { key: string; team?: string };
        };
        board: Array<{ color: string | null }>;
      };
      room: {
        stateVersion: number;
        players: Array<{ telegramId: number; role: string }>;
      };
    };

    const assignRole = async (role: "operative" | "spymaster") => {
      await (
        updateTeamHandler as (
          payload: unknown,
          callback?: (response?: { error?: string }) => void,
        ) => Promise<void>
      )(
        {
          roomCode,
          telegramId: 10,
          team: "blue",
          role,
          expectedVersion: room.stateVersion,
          turnId: `room-${room.stateVersion}`,
          actionId: `role-${role}-${room.stateVersion}`,
        },
        (response) => {
          if (response?.error) throw new Error(response.error);
        },
      );
    };

    const effectSequenceBeforeRoleChanges = game.eventSeq;
    const latestSnapshotFor = (telegramId: number, role: string) =>
      targetedEmitted
        .filter(
          (event) =>
            event.event === "game:state" &&
            event.target === playerSocketRoom(roomCode, telegramId),
        )
        .map((event) => event.payload as ProjectedSnapshot)
        .filter(
          (snapshot) =>
            snapshot.room.players.find(
              (player) => player.telegramId === 10,
            )?.role === role &&
            snapshot.room.stateVersion === room.stateVersion,
        )
        .slice(-1)[0];

    await assignRole("spymaster");
    const promotedSnapshot = targetedEmitted
      .filter(
        (event) =>
          event.event === "game:state" &&
          event.target === playerSocketRoom(roomCode, 10),
      )
      .map((event) => event.payload as ProjectedSnapshot)
      .filter(
        (snapshot) =>
          snapshot.game.role === "spymaster" &&
          snapshot.room.players.find((player) => player.telegramId === 10)
            ?.role === "spymaster",
      )
      .slice(-1)[0];
    assert.equal(promotedSnapshot?.game.board[1]?.color, "red");

    for (const playerTelegramId of [10, 12, 11]) {
      const snapshot = latestSnapshotFor(
        playerTelegramId,
        "spymaster",
      );
      assert.ok(snapshot, `missing role update snapshot for ${playerTelegramId}`);
      assert.equal(
        snapshot.game.role,
        playerTelegramId === 12 ? "operative" : "spymaster",
      );
      assert.equal(
        snapshot.eventSeq,
        effectSequenceBeforeRoleChanges,
        `snapshot=${snapshot.eventSeq}, game=${snapshot.game.eventSeq}, effect=${snapshot.game.lastEffect?.seq}`,
      );
      assert.equal(snapshot.game.eventSeq, effectSequenceBeforeRoleChanges);
      assert.equal(snapshot.game.lastEffect?.type, "card_revealed");
      assert.equal(
        snapshot.game.lastEffect?.seq,
        effectSequenceBeforeRoleChanges,
        "role updates must not create another sound-bearing event",
      );
    }

    const operativeSnapshot = targetedEmitted
      .filter(
        (event) =>
          event.event === "game:state" &&
          event.target === playerSocketRoom(roomCode, 12),
      )
      .map((event) => event.payload as ProjectedSnapshot)
      .filter(
        (snapshot) =>
          snapshot.game.role === "operative" &&
          snapshot.room.players.find((player) => player.telegramId === 12)
            ?.role === "operative",
      )
      .slice(-1)[0];
    assert.equal(operativeSnapshot?.game.board[1]?.color, null);

    await assignRole("operative");
    const demotedSnapshot = targetedEmitted
      .filter(
        (event) =>
          event.event === "game:state" &&
          event.target === playerSocketRoom(roomCode, 10),
      )
      .map((event) => event.payload as ProjectedSnapshot)
      .filter(
        (snapshot) =>
          snapshot.game.role === "operative" &&
          snapshot.room.players.find((player) => player.telegramId === 10)
            ?.role === "operative" &&
          snapshot.room.stateVersion === room.stateVersion,
      )
      .slice(-1)[0];
    assert.equal(demotedSnapshot?.game.board[1]?.color, null);
    assert.equal(game.eventSeq, effectSequenceBeforeRoleChanges);
    assert.equal(game.lastEffect?.type, "card_revealed");
    assert.equal(gameWriteCount, 2);
  } finally {
    roomRepository.findByCode = originalFindByCode;
    gameRepository.findById = originalFindById;
    gameRepository.findByRoomId = originalFindByRoomId;
    gameRepository.update = originalUpdate;
    RoomModel.findOne = originalRoomFindOne;
    RoomModel.findById = originalRoomFindById;
    UserModel.find = originalUserFind;
  }
});

test("registerRoomSocketHandlers accepts an owner rematch request and initializes a new game", async () => {
  const originalFindByCode = roomRepository.findByCode;
  const originalFindByRoomId = gameRepository.findByRoomId;
  const originalCreate = gameRepository.create;
  const originalDeleteOne = GameModel.deleteOne;
  const originalRoomFindOne = RoomModel.findOne;
  const originalWordPoolFindOne = WordPoolModel.findOne;

  const emitted: Array<{ event: string; payload: unknown }> = [];
  const handlers = new Map<string, (payload: unknown) => Promise<void>>();

  const socket = {
    data: { telegramId: 10 },
    join: async () => undefined,
    leave: async () => undefined,
    emit: (event: string, payload: unknown) => {
      emitted.push({ event, payload });
    },
    on: (event: string, handler: (payload: unknown) => Promise<void>) => {
      handlers.set(event, handler);
    },
  } as unknown as Parameters<typeof registerRoomSocketHandlers>[1];

  const io = {
    to: () => ({
      emit: (event: string, payload: unknown) => {
        emitted.push({ event, payload });
      },
    }),
  } as unknown as Parameters<typeof registerRoomSocketHandlers>[0];

  const room = createRoomDocument({
    roomCode: "ABC123",
    ownerId: 10,
    ownerIds: [10],
    players: [
      {
        userId: "owner-id",
        telegramId: 10,
        displayName: "Owner",
        team: "red",
        role: "operative",
        joinedAt: new Date("2024-01-01T00:00:00.000Z"),
      },
    ],
  });

  const game = {
    _id: "game-id",
    roomId: "room-id",
    status: "finished",
    currentTurn: "red",
    startingTeam: "red",
    remainingGuesses: 0,
    currentHintWord: null,
    currentHintNumber: null,
    hintSubmittedAt: null,
    board: [
      { word: "apple", color: "red", revealed: true },
      { word: "banana", color: "blue", revealed: false },
    ],
    selectedCardId: null,
    selectedByPlayerId: null,
    selectedAt: null,
    winningTeam: "red",
    completionReason: "all-red-cards-revealed",
    completedAt: new Date("2024-01-01T00:00:00.000Z"),
  } as any;

  const newGame = {
    ...game,
    _id: "new-game-id",
    status: "active",
    currentTurn: "blue",
    startingTeam: "blue",
    remainingGuesses: 0,
    currentHintWord: null,
    currentHintNumber: null,
    hintSubmittedAt: null,
    board: [
      { word: "cloud", color: "blue", revealed: false },
      { word: "stone", color: "red", revealed: false },
    ],
    winningTeam: null,
    completionReason: null,
    completedAt: null,
  } as any;

  let findByRoomIdCallCount = 0;
  roomRepository.findByCode = async () => room as any;
  gameRepository.findByRoomId = async () => {
    findByRoomIdCallCount += 1;
    return findByRoomIdCallCount === 1 ? (game as any) : undefined;
  };
  RoomModel.findOne = () => ({ exec: async () => room }) as any;
  WordPoolModel.findOne = () =>
    ({ lean: () => ({ exec: async () => null }) }) as any;
  GameModel.deleteOne = () => ({ exec: async () => ({}) }) as any;
  gameRepository.create = async () => newGame as any;

  registerRoomSocketHandlers(io, socket);

  const rematchHandler = handlers.get("room:rematch");
  if (!rematchHandler) {
    throw new Error("room:rematch handler was not registered.");
  }

  await rematchHandler({
    roomCode: "abc123",
    ownerTelegramId: 10,
    expectedVersion: 0,
    actionId: "room-rematch-1",
    turnId: "room-0",
  });

  assert.ok(emitted.some((event) => event.event === "game:initialized"));
  const initializedEvent = emitted.find(
    (event) => event.event === "game:initialized",
  );
  assert.ok(initializedEvent);
  assert.deepEqual(
    (initializedEvent?.payload as { status: string }).status,
    "active",
  );
  assert.equal(
    (initializedEvent?.payload as { gameId: string }).gameId,
    "new-game-id",
  );

  roomRepository.findByCode = originalFindByCode;
  gameRepository.findByRoomId = originalFindByRoomId;
  RoomModel.findOne = originalRoomFindOne;
  WordPoolModel.findOne = originalWordPoolFindOne;
  gameRepository.create = originalCreate;
  GameModel.deleteOne = originalDeleteOne;
});

test("turn commands pass during overtime and only opposing spymasters can take", async () => {
  const originalFindById = gameRepository.findById;
  const originalUpdate = gameRepository.update;
  const originalRoomFindOne = RoomModel.findOne;
  const originalRoomFindById = RoomModel.findById;
  const roomCode = `TURN${randomUUID().slice(0, 6).toUpperCase()}`;
  const room = createRoomDocument({
    roomCode,
    players: [
      {
        userId: "red-spymaster",
        telegramId: 10,
        displayName: "Red Spymaster",
        team: "red",
        role: "spymaster",
        joinedAt: new Date(),
      },
      {
        userId: "red-operative",
        telegramId: 11,
        displayName: "Red Operative",
        team: "red",
        role: "operative",
        joinedAt: new Date(),
      },
      {
        userId: "blue-spymaster",
        telegramId: 12,
        displayName: "Blue Spymaster",
        team: "blue",
        role: "spymaster",
        joinedAt: new Date(),
      },
      {
        userId: "blue-operative",
        telegramId: 13,
        displayName: "Blue Operative",
        team: "blue",
        role: "operative",
        joinedAt: new Date(),
      },
    ],
  });
  const game = {
    _id: { toString: () => "turn-game-record" },
    gameId: "turn-game",
    turnId: "turn-1",
    roomId: "room-id",
    theme: "classic",
    stateVersion: 0,
    status: "active",
    phase: "spymaster",
    phaseStartedAt: new Date(),
    turnStartedAt: new Date(),
    turnEndsAt: new Date(Date.now() + 60_000),
    createdAt: new Date(),
    updatedAt: new Date(),
    board: [{ word: "tree", color: "red", revealed: false }],
    startingTeam: "red",
    currentTurn: "red",
    remainingGuesses: 0,
    redCardsRemaining: 1,
    blueCardsRemaining: 0,
    currentHintWord: null,
    currentHintNumber: null,
    hintSubmittedAt: null,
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
  const emitted: Array<{ event: string; payload: unknown }> = [];
  const handlers = new Map<
    string,
    (
      payload: unknown,
      acknowledge?: (error?: { code?: string; message: string }) => void,
    ) => Promise<void>
  >();
  const socketData = { telegramId: 10 };
  const socket = {
    data: socketData,
    join: async () => undefined,
    leave: async () => undefined,
    emit: (event: string, payload: unknown) => {
      emitted.push({ event, payload });
    },
    on: (
      event: string,
      handler: (...args: unknown[]) => unknown,
    ) => {
      handlers.set(event, async (payload, acknowledge) => {
        await handler(payload, acknowledge);
      });
    },
  } as unknown as Parameters<typeof registerRoomSocketHandlers>[1];
  const io = createIoMock(
    emitted,
    [10, 11, 12, 13].map((telegramId) =>
      createConnectedSocket(telegramId, emitted),
    ),
  ) as unknown as Parameters<typeof registerRoomSocketHandlers>[0];

  gameRepository.findById = async () => game;
  gameRepository.update = async (_id, update) => {
    Object.assign(game, update);
    game.stateVersion += 1;
    game.turnId = randomUUID();
    game.updatedAt = new Date();
    return game;
  };
  RoomModel.findOne = (() => ({ exec: async () => room })) as never;
  RoomModel.findById = (() => ({ exec: async () => room })) as never;

  try {
    registerRoomSocketHandlers(io, socket);
    const send = async (event: "game:pass" | "game:take", telegramId: number) => {
      const handler = handlers.get(event);
      if (!handler) throw new Error(`${event} handler was not registered.`);

      socketData.telegramId = telegramId;
      let response: { code?: string; message: string } | undefined;
      await handler(
        {
          gameId: "turn-game",
          roomCode,
          telegramId,
          expectedVersion: game.stateVersion,
          turnId: game.turnId,
          actionId: randomUUID(),
        },
        (error) => {
          response = error;
        },
      );
      return response;
    };

    assert.equal(await send("game:pass", 10), undefined);
    assert.equal(game.currentTurn, "blue");
    assert.equal(game.phase, "spymaster");
    assert.equal(game.stateVersion, 1);
    assert.ok(game.turnEndsAt && game.turnEndsAt.getTime() > Date.now());

    game.turnEndsAt = new Date(Date.now() - 1);
    assert.equal(await send("game:pass", 12), undefined);
    assert.equal(game.currentTurn, "red");
    assert.equal(game.stateVersion, 2);

    game.turnEndsAt = new Date(Date.now() + 60_000);
    assert.equal((await send("game:take", 12))?.code, "TURN_NOT_EXPIRED");
    assert.equal(game.stateVersion, 2);

    game.turnEndsAt = new Date(Date.now() - 1);
    assert.equal(
      (await send("game:take", 13))?.code,
      "NOT_OPPOSING_SPYMASTER",
    );
    assert.equal(game.stateVersion, 2);

    assert.equal(await send("game:take", 12), undefined);
    assert.equal(game.currentTurn, "blue");
    assert.equal(game.phase, "spymaster");
    assert.equal(game.stateVersion, 3);
    assert.notEqual(game.turnId, "turn-1");
    assert.equal(game.remainingGuesses, 0);
    assert.equal(game.currentHintWord, null);
    assert.equal(game.currentHintNumber, null);
    assert.equal(game.selectedCardId, null);
    assert.equal(game.selectedByPlayerId, null);
    assert.equal(game.selectedAt, null);
    assert.deepEqual(game.pendingSelections, []);
    assert.ok(game.turnEndsAt && game.turnEndsAt.getTime() > Date.now());

    game.phase = "operatives";
    game.currentHintWord = "tree";
    game.currentHintNumber = 1;
    game.hintSubmittedAt = new Date();
    game.turnEndsAt = new Date(Date.now() - 1);
    assert.equal(await send("game:pass", 13), undefined);
    assert.equal(game.currentTurn, "red");
    assert.equal(game.stateVersion, 4);

    const stateEvents = emitted.filter(
      ({ event }) => event === "game:state",
    );
    assert.equal(stateEvents.length, 16);
  } finally {
    gameRepository.findById = originalFindById;
    gameRepository.update = originalUpdate;
    RoomModel.findOne = originalRoomFindOne;
    RoomModel.findById = originalRoomFindById;
  }
});
