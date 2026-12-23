import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { Server as SocketIOServer } from "socket.io";
import { io as createSocketClient, type Socket as ClientSocket } from "socket.io-client";

import type { GameDocument } from "../models/game.model.js";
import { GameModel } from "../models/game.model.js";
import { RoomModel } from "../models/room.model.js";
import { UserModel } from "../models/user.model.js";
import { WordPoolModel } from "../models/word.model.js";
import { gameRepository } from "../repositories/game.repository.js";
import { roomRepository } from "../repositories/room.repository.js";
import { registerRoomSocketHandlers } from "../sockets/room.socket.js";
import { createRoomDocument } from "../test-utils/test-helpers.js";
import type { GameStateSnapshot } from "../../../shared/src/types/socket.js";
import type { Room } from "../../../shared/src/types/room.js";

type TestClient = {
  telegramId: number;
  socket: ClientSocket;
};

function waitForEvent<T>(
  socket: ClientSocket,
  event: string,
  predicate: (payload: T) => boolean = () => true,
): Promise<T> {
  return new Promise((resolve, reject) => {
    let lastPayload: T | undefined;
    const timer = setTimeout(() => {
      socket.off(event, listener);
      reject(
        new Error(
          `Timed out waiting for ${event}; last payload: ${JSON.stringify(lastPayload)}.`,
        ),
      );
    }, 8000);
    const listener = (payload: T) => {
      lastPayload = payload;
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, listener);
      resolve(payload);
    };
    socket.on(event, listener);
  });
}

function emitWithAck(
  socket: ClientSocket,
  event: string,
  payload: unknown,
): Promise<unknown> {
  return new Promise((resolve) => {
    const emitter = socket as unknown as {
      emit: (
        eventName: string,
        data: unknown,
        acknowledge: (response?: unknown) => void,
      ) => void;
    };
    emitter.emit(event, payload, resolve);
  });
}

test(
  "runs a four-client lobby, hidden-card game, finish, and replay flow",
  { timeout: 30_000 },
  async () => {
    const originalRoomFindByCode = roomRepository.findByCode;
    const originalGameFindById = gameRepository.findById;
    const originalGameFindByRoomId = gameRepository.findByRoomId;
    const originalGameCreate = gameRepository.create;
    const originalGameUpdate = gameRepository.update;
    const originalRoomFindOne = RoomModel.findOne;
    const originalRoomFindById = RoomModel.findById;
    const originalRoomUpdateOne = RoomModel.updateOne;
    const originalUserFindOne = UserModel.findOne;
    const originalWordPoolFindOne = WordPoolModel.findOne;
    const originalGameDeleteOne = GameModel.deleteOne;

    const room = createRoomDocument({
      roomCode: "E2E123",
      ownerId: 1,
      ownerIds: [1, 3],
      players: [
        {
          userId: "user-1",
          telegramId: 1,
          displayName: "Red cluegiver",
          team: "red",
          role: "spymaster",
          joinedAt: new Date("2026-01-01T00:00:00.000Z"),
        },
      ],
      status: "waiting",
      settings: {
        maxPlayers: 4,
        allowSpectators: false,
        privateRoom: false,
        gameMode: "standard",
        timer: "60",
        spymasterTimer: 30,
        operativeTimer: 20,
        firstClueBonus: 5,
        language: "en",
        wordPack: "classic",
      },
    });
    (room as unknown as { save: () => Promise<unknown> }).save = async () => {
      room.stateVersion += 1;
      room.updatedAt = new Date();
      return room;
    };

    let activeGame: GameDocument | null = null;
    let gameSequence = 0;
    roomRepository.findByCode = async (roomCode) =>
      roomCode.toUpperCase() === room.roomCode ? room : null;
    RoomModel.findOne = (() => ({
      select: () => ({ exec: async () => room }),
      exec: async () => room,
    })) as never;
    RoomModel.findById = (() => ({ exec: async () => room })) as never;
    RoomModel.updateOne = ((filter: unknown, update: unknown) => ({
      exec: async () => {
        const userId = (filter as { "players.userId"?: string })[
          "players.userId"
        ];
        const player = room.players.find(
          (roomPlayer) => roomPlayer.userId === userId,
        );
        if (!player) return { matchedCount: 0 };
        player.connected =
          (update as { $set?: Record<string, unknown> }).$set?.[
            "players.$.connected"
          ] === true;
        return { matchedCount: 1 };
      },
    })) as never;
    UserModel.findOne = (async ({ telegramId }: { telegramId: number }) => ({
      _id: { toString: () => `user-${telegramId}` },
    })) as never;
    WordPoolModel.findOne = (() => ({
      lean() {
        return this;
      },
      exec: async () => null,
    })) as never;
    gameRepository.findById = async (id) =>
      activeGame &&
      (activeGame._id.toString() === id || activeGame.gameId === id)
        ? activeGame
        : null;
    gameRepository.findByRoomId = async (roomId) =>
      activeGame?.roomId === roomId ? activeGame : null;
    gameRepository.create = async (game) => {
      const now = new Date();
      const id = `e2e-game-${++gameSequence}`;
      activeGame = {
        ...game,
        _id: { toString: () => id },
        gameId: randomUUID(),
        turnId: randomUUID(),
        stateVersion: game.stateVersion ?? 0,
        createdAt: now,
        updatedAt: now,
        board: game.board ?? [],
        hintHistory: game.hintHistory ?? [],
        rounds: game.rounds ?? [],
      } as unknown as GameDocument;
      return activeGame;
    };
    gameRepository.update = async (id, update) => {
      if (!activeGame || activeGame._id.toString() !== id) return null;
      const changes = update as Record<string, unknown>;
      Object.assign(activeGame, changes);
      if (
        changes.currentTurn !== undefined ||
        changes.phase !== undefined ||
        changes.status !== undefined
      ) {
        activeGame.turnId = randomUUID();
      }
      activeGame.stateVersion += 1;
      activeGame.updatedAt = new Date();
      return activeGame;
    };
    GameModel.deleteOne = (() => ({
      exec: async () => {
        activeGame = null;
        return { deletedCount: 1 };
      },
    })) as never;

    const httpServer = createServer();
    const io = new SocketIOServer(httpServer, {
      transports: ["websocket"],
    });
    io.on("connection", (socket) => {
      socket.data.telegramId = Number(socket.handshake.auth.telegramId);
      registerRoomSocketHandlers(io, socket);
    });

    const clients: TestClient[] = [];
    try {
      await new Promise<void>((resolve) => {
        httpServer.listen(0, "127.0.0.1", resolve);
      });
      const address = httpServer.address();
      assert.ok(address && typeof address !== "string");
      for (const telegramId of [1, 2, 3, 4]) {
        clients.push({
          telegramId,
          socket: createSocketClient(
            `http://127.0.0.1:${address.port}`,
            {
              transports: ["websocket"],
              auth: { telegramId },
            },
          ),
        });
      }
      await Promise.all(
        clients.map(
          ({ socket }) =>
            new Promise<void>((resolve, reject) => {
              socket.once("connect", resolve);
              socket.once("connect_error", reject);
            }),
        ),
      );

      for (const client of clients) {
        const joined = waitForEvent<Room>(
          client.socket,
          "room:updated",
          (updatedRoom) =>
            updatedRoom.players.some(
              (player) => player.telegramId === client.telegramId,
            ),
        );
        client.socket.emit("room:join", {
          roomCode: room.roomCode,
          telegramId: client.telegramId,
          displayName: `Player ${client.telegramId}`,
        });
        await joined;
      }

      const assignments = [
        { telegramId: 2, team: "red", role: "operative" },
        { telegramId: 3, team: "blue", role: "spymaster" },
        { telegramId: 4, team: "blue", role: "operative" },
      ] as const;
      for (const assignment of assignments) {
        const response = await emitWithAck(
          clients[assignment.telegramId - 1]!.socket,
          "room:updateTeam",
          {
            roomCode: room.roomCode,
            ...assignment,
            expectedVersion: room.stateVersion,
            actionId: randomUUID(),
            turnId: `room-${room.stateVersion}`,
          },
        );
        assert.deepEqual(response, {});
      }

      const startSnapshots = clients.map(({ socket }) =>
        waitForEvent<GameStateSnapshot>(
          socket,
          "game:state",
          (snapshot) => snapshot.game.status === "active",
        ),
      );
      clients[0]!.socket.emit("room:start", {
        roomCode: room.roomCode,
        ownerTelegramId: 1,
        expectedVersion: room.stateVersion,
        actionId: randomUUID(),
        turnId: `room-${room.stateVersion}`,
      });
      let snapshots = await Promise.all(startSnapshots);
      let game = snapshots[0]!.game;
      const originalGameId = game.gameId;
      assert.equal(game.board.length, 25);
      assert.ok(game.turnEndsAt);
      assert.ok(Date.parse(snapshots[0]!.serverTime) > 0);
      assert.equal(
        game.board.filter((card) => card.color === game.startingTeam).length,
        9,
      );
      assert.equal(
        game.board.filter(
          (card) => card.color === (game.startingTeam === "red" ? "blue" : "red"),
        ).length,
        8,
      );
      for (let index = 0; index < clients.length; index += 1) {
        const player = snapshots[index]!.room.players.find(
          ({ telegramId }) => telegramId === clients[index]!.telegramId,
        );
        assert.ok(player);
        assert.equal(
          snapshots[index]!.game.role,
          player.role === "spymaster" ? "spymaster" : "operative",
        );
        if (player.role === "operative") {
          assert.ok(
            snapshots[index]!.game.board.every(
              (card) => card.revealed || card.color === null,
            ),
          );
        }
      }

      const startingTeam = game.startingTeam;
      const otherTeam = startingTeam === "red" ? "blue" : "red";
      const otherSpymasterId = otherTeam === "red" ? 1 : 3;
      const otherOperativeId = otherTeam === "red" ? 2 : 4;
      const roleChangeVersion = snapshots[0]!.room.stateVersion;
      const switchedToOperative = clients.map(({ socket }) =>
        waitForEvent<GameStateSnapshot>(
          socket,
          "game:state",
          (snapshot) => snapshot.room.stateVersion > roleChangeVersion,
        ),
      );
      clients[0]!.socket.emit("room:assignPlayer", {
        roomCode: room.roomCode,
        actorTelegramId: 1,
        targetTelegramId: otherSpymasterId,
        team: otherTeam,
        role: "operative",
        expectedVersion: room.stateVersion,
        actionId: randomUUID(),
        turnId: `room-${room.stateVersion}`,
      });
      snapshots = await Promise.all(switchedToOperative);
      const formerSpymasterSnapshot = snapshots[otherSpymasterId - 1]!;
      assert.equal(formerSpymasterSnapshot.game.role, "operative");
      assert.ok(
        formerSpymasterSnapshot.game.board.every(
          (card) => card.revealed || card.color === null,
        ),
      );

      const unmaskVersion = snapshots[0]!.room.stateVersion;
      const switchedToSpymaster = clients.map(({ socket }) =>
        waitForEvent<GameStateSnapshot>(
          socket,
          "game:state",
          (snapshot) => snapshot.room.stateVersion > unmaskVersion,
        ),
      );
      clients[0]!.socket.emit("room:assignPlayer", {
        roomCode: room.roomCode,
        actorTelegramId: 1,
        targetTelegramId: otherOperativeId,
        team: otherTeam,
        role: "spymaster",
        expectedVersion: room.stateVersion,
        actionId: randomUUID(),
        turnId: `room-${room.stateVersion}`,
      });
      snapshots = await Promise.all(switchedToSpymaster);
      assert.equal(snapshots[otherOperativeId - 1]!.game.role, "spymaster");
      assert.ok(
        snapshots[otherOperativeId - 1]!.game.board.every(
          (card) => card.color !== null,
        ),
      );

      game = snapshots[0]!.game;
      assert.equal(game.stateVersion, activeGame!.stateVersion);
      assert.equal(game.turnId, activeGame!.turnId);
      assert.equal(game.id, activeGame!._id.toString());
      const activeSpymasterId =
        snapshots[0]!.room.players.find(
          (player) =>
            player.team === game.currentTurn && player.role === "spymaster",
        )!.telegramId;
      const activeOperativeId =
        snapshots[0]!.room.players.find(
          (player) =>
            player.team === game.currentTurn && player.role === "operative",
        )!.telegramId;
      const clue = "unlistedclue";
      const hintSnapshots = clients.map(({ socket }) =>
        waitForEvent<GameStateSnapshot>(
          socket,
          "game:state",
          (snapshot) =>
            snapshot.game.currentHintWord === clue &&
            snapshot.game.phase === "operatives",
        ),
      );
      const hintAck = await emitWithAck(
        clients[activeSpymasterId - 1]!.socket,
        "game:hint",
        {
          gameId: game.id,
          roomCode: room.roomCode,
          telegramId: activeSpymasterId,
          expectedVersion: game.stateVersion,
          actionId: randomUUID(),
          turnId: game.turnId,
          word: clue,
          number: 1,
        },
      );
      assert.equal(hintAck, undefined);
      snapshots = await Promise.all(hintSnapshots);
      game = snapshots[0]!.game;
      assert.ok(game.turnEndsAt);

      const assassinIndex = activeGame!.board.findIndex(
        (card) => card.color === "assassin",
      );
      assert.notEqual(assassinIndex, -1);
      const selectedSnapshots = clients.map(({ socket }) =>
        waitForEvent<GameStateSnapshot>(
          socket,
          "game:state",
          (snapshot) => snapshot.game.selectedCardId === String(assassinIndex),
        ),
      );
      const selectAck = await emitWithAck(
        clients[activeOperativeId - 1]!.socket,
        "game:select",
        {
          gameId: game.id,
          roomCode: room.roomCode,
          telegramId: activeOperativeId,
          expectedVersion: game.stateVersion,
          actionId: randomUUID(),
          turnId: game.turnId,
          cardId: String(assassinIndex),
          confirm: false,
        },
      );
      assert.equal(selectAck, undefined);
      snapshots = await Promise.all(selectedSnapshots);
      game = snapshots[0]!.game;

      const finishedSnapshots = clients.map(({ socket }) =>
        waitForEvent<GameStateSnapshot>(
          socket,
          "game:state",
          (snapshot) => snapshot.game.status === "finished",
        ),
      );
      const confirmAck = await emitWithAck(
        clients[activeOperativeId - 1]!.socket,
        "game:select",
        {
          gameId: game.id,
          roomCode: room.roomCode,
          telegramId: activeOperativeId,
          expectedVersion: game.stateVersion,
          actionId: randomUUID(),
          turnId: game.turnId,
          cardId: String(assassinIndex),
          confirm: true,
        },
      );
      assert.equal(confirmAck, undefined);
      snapshots = await Promise.all(finishedSnapshots);
      const finishedGame = snapshots[0]!.game;
      assert.equal(finishedGame.winningTeam, otherTeam);
      assert.equal(finishedGame.completionReason, "assassin-revealed");
      assert.equal(finishedGame.turnEndsAt, null);
      for (const snapshot of snapshots) {
        assert.ok(snapshot.game.board.every((card) => card.color !== null));
      }

      const replaySnapshots = clients.map(({ socket }) =>
        waitForEvent<GameStateSnapshot>(
          socket,
          "game:state",
          (snapshot) =>
            snapshot.game.status === "active" &&
            snapshot.game.gameId !== originalGameId,
        ),
      );
      clients[0]!.socket.emit("room:rematch", {
        roomCode: room.roomCode,
        ownerTelegramId: 1,
        expectedVersion: room.stateVersion,
        actionId: randomUUID(),
        turnId: `room-${room.stateVersion}`,
      });
      snapshots = await Promise.all(replaySnapshots);
      const replayGame = snapshots.find(
        (snapshot) => snapshot.game.role === "spymaster",
      )!.game;
      assert.notEqual(replayGame.gameId, originalGameId);
      assert.ok(replayGame.stateVersion > finishedGame.stateVersion);
      assert.equal(replayGame.board.length, 25);
      assert.ok(replayGame.turnEndsAt);
      assert.equal(
        replayGame.board.filter(
          (card) => card.color === replayGame.startingTeam,
        ).length,
        9,
      );
      assert.equal(
        replayGame.board.filter(
          (card) =>
            card.color ===
            (replayGame.startingTeam === "red" ? "blue" : "red"),
        ).length,
        8,
      );
      assert.equal(replayGame.currentHintWord, null);
      assert.equal(replayGame.selectedCardId, null);
      assert.equal(replayGame.winningTeam, null);
      assert.ok(snapshots[0]!.room.ownerIds.includes(3));
      assert.equal(
        snapshots[otherOperativeId - 1]!.game.role,
        "spymaster",
      );
      assert.ok(
        snapshots[otherSpymasterId - 1]!.game.board.every(
          (card) => card.revealed || card.color === null,
        ),
      );
      assert.ok(
        snapshots[otherOperativeId - 1]!.game.board.every(
          (card) => card.color !== null,
        ),
      );

      const resetEvents = clients.map(({ socket }) =>
        waitForEvent<{ roomCode: string }>(
          socket,
          "room:reset",
          (event) => event.roomCode === room.roomCode,
        ),
      );
      const lobbySnapshots = clients.map(({ socket }) =>
        waitForEvent<Room>(
          socket,
          "room:updated",
          (updatedRoom) => updatedRoom.status === "waiting",
        ),
      );
      clients[0]!.socket.emit("room:resetGame", {
        roomCode: room.roomCode,
        ownerTelegramId: 1,
        expectedVersion: room.stateVersion,
        actionId: randomUUID(),
        turnId: `room-${room.stateVersion}`,
      });
      await Promise.all([...resetEvents, ...lobbySnapshots]);
      assert.equal(activeGame, null);
      assert.equal(room.status, "waiting");
    } finally {
      for (const { socket } of clients) socket.disconnect();
      await new Promise<void>((resolve) => io.close(() => resolve()));
      roomRepository.findByCode = originalRoomFindByCode;
      gameRepository.findById = originalGameFindById;
      gameRepository.findByRoomId = originalGameFindByRoomId;
      gameRepository.create = originalGameCreate;
      gameRepository.update = originalGameUpdate;
      RoomModel.findOne = originalRoomFindOne;
      RoomModel.findById = originalRoomFindById;
      RoomModel.updateOne = originalRoomUpdateOne;
      UserModel.findOne = originalUserFindOne;
      WordPoolModel.findOne = originalWordPoolFindOne;
      GameModel.deleteOne = originalGameDeleteOne;
    }
  },
);
