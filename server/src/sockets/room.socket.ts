import type { Server as SocketIOServer, Socket } from "socket.io";

import { leaveRoom } from "../services/lobby.service.js";
import {
  createRoom,
  kickRoomPlayer,
  joinRoom,
  resetRoomTeams,
  assignRoomPlayer,
  setRoomAdmin,
  shuffleRoomTeams,
  startRoom,
  transferRoomOwnership,
  updateRoomPlayerAssignment,
  updateRoomSettings,
} from "../services/room.service.js";
import {
  createGame,
  getRemainingCardCounts,
  projectGameSnapshot,
} from "../services/game.service.js";
import { gameRepository } from "../repositories/game.repository.js";
import { roomRepository } from "../repositories/room.repository.js";
import { GameModel, type GameDocument } from "../models/game.model.js";
import { RoomModel } from "../models/room.model.js";
import { env } from "../config/env.js";
import { recordGameBroadcast } from "../utils/realtime-metrics.js";
import {
  getActorTelegramId,
  joinSocketRoleRooms,
  markSocketPresence,
  playerSocketRoom,
  roleSocketRoom,
  updatePlayerRoleRooms,
  getActiveSocketCount,
} from "./room.socket.helpers.js";
import { registerDevelopmentSocketHandlers } from "./development.socket.js";
import { registerGameReadSocketHandlers } from "./game-read.socket.js";
import { registerGameActionSocketHandlers } from "./game-actions.socket.js";
import { registerGameSelectSocketHandler } from "./game-select.socket.js";
import { applyTurnPass } from "../services/turn.service.js";
import { hasTurnTimerExpired } from "./room.socket.helpers.js";
import {
  DuplicateActionError,
  serializeRoomMutation,
} from "../utils/room-mutation-queue.js";
import { calculateTurnEndsAt } from "../../../shared/src/utils/game-timer.js";

export { markSocketPresence } from "./room.socket.helpers.js";
import type { Room } from "../../../shared/src/types/room.js";
import type {
  RoomAssignPlayerPayload,
  RoomAdminPayload,
  RoomCreatePayload,
  RoomJoinPayload,
  RoomKickPlayerPayload,
  RoomOwnerPayload,
  RoomSettingsPayload,
  RoomTransferOwnerPayload,
  RoomUpdateTeamPayload,
} from "../../../shared/src/types/socket.js";
type CreateRoomSocketPayload = RoomCreatePayload;

type JoinRoomSocketPayload = RoomJoinPayload;

type UpdateTeamSocketPayload = RoomUpdateTeamPayload;

type UpdateRoomSettingsSocketPayload = RoomSettingsPayload;

type StartRoomSocketPayload = RoomOwnerPayload;

type TransferHostSocketPayload = RoomTransferOwnerPayload;

type SetRoomAdminSocketPayload = RoomAdminPayload;

type AssignRoomPlayerSocketPayload = RoomAssignPlayerPayload;

type KickRoomPlayerSocketPayload = RoomKickPlayerPayload;

type ShuffleRoomTeamsSocketPayload = RoomOwnerPayload;

type ResetRoomTeamsSocketPayload = RoomOwnerPayload;

type ResetGameSocketPayload = RoomOwnerPayload;

interface LeaveRoomSocketPayload {
  roomCode?: unknown;
  userId?: unknown;
}

function buildGameSnapshotView(
  game: Awaited<ReturnType<typeof gameRepository.findById>>,
  room: Room,
  viewerTelegramId: number,
  roleOverride?: "operative" | "spymaster",
) {
  if (!game || !room) return null;
  const projection = projectGameSnapshot(
    game,
    room,
    viewerTelegramId,
    roleOverride,
  );
  return projection.game;
}

async function emitGameState(
  io: SocketIOServer,
  roomCode: string,
  room: Room,
  game: Awaited<ReturnType<typeof gameRepository.findById>>,
): Promise<void> {
  if (!room || !game) return;
  const startedAt = performance.now();

  for (const player of room.players) {
    io.to(playerSocketRoom(roomCode, player.telegramId)).emit(
      "game:state",
      projectGameSnapshot(game, room, player.telegramId),
    );
  }
  scheduleGameTimer(io, room, game);
  recordGameBroadcast(performance.now() - startedAt, game.stateVersion ?? 0);
}

async function emitRoomGameState(io: SocketIOServer, room: Room): Promise<void> {
  if (!room.id) return;
  const game = await gameRepository.findByRoomId(room.id);
  if (!game) return;

  const updatedGame = await gameRepository.update(
    game._id.toString(),
    {},
    game.updatedAt,
  );
  if (!updatedGame) {
    throw new Error("Unable to version game after room role assignment.");
  }
  await emitGameState(io, room.roomCode, room, updatedGame);
}

function emitGameStateToSocket(
  socket: Socket,
  room: Room,
  game: Awaited<ReturnType<typeof gameRepository.findById>>,
  telegramId: number,
): void {
  if (!game) return;
  const viewerRole =
    room.players.find((player) => player.telegramId === telegramId)?.role ??
    "operative";
  const gameView = buildGameSnapshotView(game, room, telegramId, viewerRole);
  if (!gameView) return;
  socket.emit("game:state", projectGameSnapshot(game, room, telegramId));
}

const gameTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function clearGameTimer(roomCode: string): void {
  const timer = gameTimers.get(roomCode.toUpperCase());
  if (timer) clearTimeout(timer);
  gameTimers.delete(roomCode.toUpperCase());
}

export function scheduleGameTimer(
  io: SocketIOServer,
  room: Room,
  game: GameDocument,
): void {
  const roomCode = room.roomCode.toUpperCase();
  clearGameTimer(roomCode);
  if (
    game.status !== "active" ||
    !game.turnId ||
    !(game.updatedAt instanceof Date)
  ) {
    return;
  }

  const turnEndsAt =
    game.turnEndsAt ?? calculateTurnEndsAt(game, room.settings);
  if (!turnEndsAt) return;
  const remainingMs = Math.max(0, turnEndsAt.getTime() - Date.now());
  const gameId = game.gameId ?? game._id.toString();
  const turnId = game.turnId;
  const timer = setTimeout(() => {
    if (gameTimers.get(roomCode) === timer) gameTimers.delete(roomCode);
    void expireGameTurn(
      io,
      roomCode,
      game._id.toString(),
      game.roomId,
      gameId,
      turnId,
    ).catch((error: unknown) => {
      console.error("Turn timer mutation failed.", error);
    });
  }, remainingMs);
  gameTimers.set(roomCode, timer);
}

export async function expireGameTurn(
  io: SocketIOServer,
  roomCode: string,
  gameRecordId: string,
  roomId: string,
  expectedGameId: string,
  expectedTurnId: string,
): Promise<void> {
  await serializeRoomMutation(
    roomCode,
    `timer:${expectedGameId}:${expectedTurnId}`,
    async () => {
      const currentGame = await gameRepository.findById(gameRecordId);
      const currentRoom = await RoomModel.findById(roomId).exec();
      if (
        !currentGame ||
        !currentRoom ||
        (currentGame.gameId ?? currentGame._id.toString()) !== expectedGameId ||
        currentGame.turnId !== expectedTurnId ||
        !hasTurnTimerExpired(currentGame, currentRoom)
      ) {
        return;
      }

      const activeOperative = currentRoom.players.find(
        (player) =>
          player.team === currentGame.currentTurn &&
          player.role === "operative",
      );
      if (!activeOperative) return;

      const result = applyTurnPass({
        game: {
          status: currentGame.status,
          currentTurn: currentGame.currentTurn,
          remainingGuesses: currentGame.remainingGuesses,
          currentHintWord: currentGame.currentHintWord ?? null,
          currentHintNumber: currentGame.currentHintNumber ?? null,
          hintSubmittedAt: currentGame.hintSubmittedAt ?? null,
          board: currentGame.board,
          selectedCardId: currentGame.selectedCardId ?? null,
          selectedByPlayerId: currentGame.selectedByPlayerId ?? null,
          selectedAt: currentGame.selectedAt ?? null,
        },
        room: { players: currentRoom.players },
        senderTelegramId: activeOperative.telegramId,
        allowTimeout: true,
      });
      const phaseStartedAt = new Date();
      const updatedGame = await gameRepository.update(
        currentGame._id.toString(),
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
          phase: "spymaster",
          phaseStartedAt,
          turnStartedAt: phaseStartedAt,
          turnEndsAt: calculateTurnEndsAt(
            {
              ...currentGame,
              phase: "spymaster",
              phaseStartedAt,
              turnStartedAt: phaseStartedAt,
              hintSubmittedAt: null,
            },
            currentRoom.settings,
          ),
        },
        currentGame.updatedAt,
      );
      if (updatedGame) {
        await emitGameState(
          io,
          roomCode,
          currentRoom as unknown as Room,
          updatedGame,
        );
      }
    },
  );
}

export function startGameTimer(io: SocketIOServer): () => void {
  let stopped = false;
  void GameModel.find({ status: "active" })
    .exec()
    .then(async (games) => {
      for (const game of games) {
        if (stopped) return;
        const room = await RoomModel.findById(game.roomId).exec();
        if (!room) continue;

        const turnEndsAt =
          game.turnEndsAt ??
          calculateTurnEndsAt(game, (room as unknown as Room).settings);
        if (turnEndsAt && !game.turnEndsAt) {
          const updatedGame = await gameRepository.update(
            game._id.toString(),
            { turnEndsAt },
            game.updatedAt,
          );
          const currentGame =
            updatedGame ??
            (await gameRepository.findById(game._id.toString()));
          if (currentGame) {
            scheduleGameTimer(io, room as unknown as Room, currentGame);
          }
          continue;
        }
        scheduleGameTimer(io, room as unknown as Room, game);
      }
    })
    .catch((error: unknown) => {
      console.error("Unable to restore active game timers.", error);
    });

  return () => {
    stopped = true;
    for (const roomCode of gameTimers.keys()) clearGameTimer(roomCode);
  };
}

export function registerRoomSocketHandlers(
  io: SocketIOServer,
  socket: Socket,
): void {
  installRoomMutationQueue(socket);
  registerDevelopmentSocketHandlers(io, socket);
  registerGameReadSocketHandlers(io, socket, emitGameStateToSocket);
  registerGameActionSocketHandlers(io, socket, emitGameState);
  registerGameSelectSocketHandler(io, socket, emitGameState);

  socket.on("room:create", async (payload: CreateRoomSocketPayload) => {
    try {
      if (
        typeof payload.ownerId !== "string" ||
        typeof payload.ownerTelegramId !== "number" ||
        typeof payload.ownerDisplayName !== "string"
      ) {
        socket.emit("error", { message: "Invalid room creation payload." });
        return;
      }

      const room = await createRoom({
        ownerId: payload.ownerId,
        ownerTelegramId: getActorTelegramId(socket, payload.ownerTelegramId),
        ownerDisplayName: payload.ownerDisplayName,
        ownerAvatarId:
          typeof payload.ownerAvatarId === "string"
            ? payload.ownerAvatarId
            : undefined,
      });

      await joinSocketRoleRooms(
        socket,
        room.roomCode,
        payload.ownerTelegramId,
        "operative",
      );
      socket.data = {
        ...socket.data,
        telegramId: payload.ownerTelegramId,
        roomCode: room.roomCode,
      };
      markSocketPresence(
        io,
        room.roomCode,
        payload.ownerTelegramId,
        "online",
        socket.id,
      );
      socket.emit("room:created", room);
      io.to(room.roomCode).emit("room:updated", room);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Room creation failed.";
      socket.emit("error", { message });
    }
  });

  socket.on("room:join", async (payload: JoinRoomSocketPayload) => {
    try {
      if (
        typeof payload.roomCode !== "string" ||
        typeof payload.telegramId !== "number" ||
        typeof payload.displayName !== "string"
      ) {
        socket.emit("room:error", { message: "Invalid room join payload." });
        return;
      }

      if (
        !(
          env.DEV_MODE &&
          (socket.data?.devMode === true ||
            typeof socket.data?.telegramId !== "number")
        ) &&
        socket.data.telegramId !== payload.telegramId
      ) {
        socket.emit("room:error", { message: "Invalid socket identity." });
        return;
      }

      const room = await joinRoom({
        roomCode: payload.roomCode,
        telegramId: payload.telegramId,
        displayName: payload.displayName,
        avatarId:
          typeof payload.avatarId === "string" ? payload.avatarId : undefined,
      });

      const joinedPlayer = room.players.find(
        (player) => player.telegramId === payload.telegramId,
      );
      await joinSocketRoleRooms(
        socket,
        room.roomCode,
        payload.telegramId,
        joinedPlayer?.role === "spymaster" ? "spymaster" : "operative",
      );
      socket.data = {
        ...socket.data,
        telegramId: payload.telegramId,
        roomCode: room.roomCode,
      };
      markSocketPresence(
        io,
        room.roomCode,
        payload.telegramId,
        "online",
        socket.id,
      );
      io.to(room.roomCode).emit("room:updated", room);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Room join failed.";
      socket.emit("room:error", { message });
    }
  });

  socket.on(
    "room:updateTeam",
    async (
      payload: UpdateTeamSocketPayload,
      callback?: (response?: { error?: string }) => void,
    ) => {
      try {
        if (
          typeof payload.roomCode !== "string" ||
          typeof payload.telegramId !== "number" ||
          !(typeof payload.team === "string" || payload.team === null) ||
          typeof payload.role !== "string"
        ) {
          const message = "Invalid room assignment payload.";
          socket.emit("room:error", { message });
          callback?.({ error: message });
          return;
        }

        const room = await updateRoomPlayerAssignment({
          roomCode: payload.roomCode,
          telegramId: getActorTelegramId(socket, payload.telegramId),
          team: payload.team,
          role: payload.role,
        });

        await updatePlayerRoleRooms(
          io,
          room.roomCode,
          payload.telegramId,
          payload.role as "operative" | "spymaster",
        );
        io.to(room.roomCode).emit("room:updated", room);
        await emitRoomGameState(io, room);
        callback?.({});
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Team assignment failed.";
        socket.emit("room:error", { message });
        callback?.({ error: message });
      }
    },
  );

  socket.on(
    "room:transferOwner",
    async (payload: TransferHostSocketPayload) => {
      try {
        if (
          typeof payload.roomCode !== "string" ||
          typeof payload.ownerTelegramId !== "number" ||
          typeof payload.targetTelegramId !== "number"
        ) {
          socket.emit("room:error", {
            message: "Invalid host transfer payload.",
          });
          return;
        }

        const room = await transferRoomOwnership({
          roomCode: payload.roomCode,
          ownerTelegramId: getActorTelegramId(socket, payload.ownerTelegramId),
          targetTelegramId: payload.targetTelegramId,
        });

        io.to(room.roomCode).emit("room:updated", room);
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Host transfer failed.";
        socket.emit("room:error", { message });
      }
    },
  );

  socket.on("room:setAdmin", async (payload: SetRoomAdminSocketPayload) => {
    try {
      if (
        typeof payload.roomCode !== "string" ||
        typeof payload.creatorTelegramId !== "number" ||
        typeof payload.targetTelegramId !== "number" ||
        typeof payload.isAdmin !== "boolean"
      ) {
        socket.emit("room:error", {
          message: "Invalid admin assignment payload.",
        });
        return;
      }

      const room = await setRoomAdmin({
        roomCode: payload.roomCode,
        creatorTelegramId: getActorTelegramId(
          socket,
          payload.creatorTelegramId,
        ),
        targetTelegramId: payload.targetTelegramId,
        isAdmin: payload.isAdmin,
      });

      io.to(room.roomCode).emit("room:updated", room);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Admin assignment failed.";
      socket.emit("room:error", { message });
    }
  });

  socket.on(
    "room:assignPlayer",
    async (payload: AssignRoomPlayerSocketPayload) => {
      try {
        if (
          typeof payload.roomCode !== "string" ||
          typeof payload.actorTelegramId !== "number" ||
          typeof payload.targetTelegramId !== "number" ||
          !(typeof payload.team === "string" || payload.team === null) ||
          typeof payload.role !== "string"
        ) {
          socket.emit("room:error", {
            message: "Invalid player assignment payload.",
          });
          return;
        }

        const room = await assignRoomPlayer({
          roomCode: payload.roomCode,
          actorTelegramId: getActorTelegramId(socket, payload.actorTelegramId),
          targetTelegramId: payload.targetTelegramId,
          team: payload.team,
          role: payload.role,
        });

        await updatePlayerRoleRooms(
          io,
          room.roomCode,
          payload.targetTelegramId,
          payload.role as "operative" | "spymaster",
        );
        io.to(room.roomCode).emit("room:updated", room);
        await emitRoomGameState(io, room);
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Player assignment failed.";
        socket.emit("room:error", { message });
      }
    },
  );

  socket.on("room:kickPlayer", async (payload: KickRoomPlayerSocketPayload) => {
    try {
      if (
        typeof payload.roomCode !== "string" ||
        typeof payload.actorTelegramId !== "number" ||
        typeof payload.targetTelegramId !== "number"
      ) {
        socket.emit("room:error", {
          message: "Invalid kick player payload.",
        });
        return;
      }

      const actorTelegramId = getActorTelegramId(
        socket,
        payload.actorTelegramId,
      );
      const updatedRoom = await kickRoomPlayer({
        roomCode: payload.roomCode,
        actorTelegramId,
        targetTelegramId: payload.targetTelegramId,
      });

      io.to(updatedRoom.roomCode).emit("room:updated", updatedRoom);
      io.in(
        playerSocketRoom(updatedRoom.roomCode, payload.targetTelegramId),
      ).socketsLeave(updatedRoom.roomCode);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Player kick failed.";
      socket.emit("room:error", { message });
    }
  });

  socket.on(
    "room:shuffleTeams",
    async (payload: ShuffleRoomTeamsSocketPayload) => {
      try {
        if (
          typeof payload.roomCode !== "string" ||
          typeof payload.ownerTelegramId !== "number"
        ) {
          socket.emit("room:error", {
            message: "Invalid room team shuffle payload.",
          });
          return;
        }

        const room = await shuffleRoomTeams({
          roomCode: payload.roomCode,
          ownerTelegramId: getActorTelegramId(socket, payload.ownerTelegramId),
        });

        io.to(room.roomCode).emit("room:updated", room);
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Team shuffle failed.";
        socket.emit("room:error", { message });
      }
    },
  );

  socket.on("room:resetTeams", async (payload: ResetRoomTeamsSocketPayload) => {
    try {
      if (
        typeof payload.roomCode !== "string" ||
        typeof payload.ownerTelegramId !== "number"
      ) {
        socket.emit("room:error", {
          message: "Invalid room team reset payload.",
        });
        return;
      }

      const room = await resetRoomTeams({
        roomCode: payload.roomCode,
        ownerTelegramId: getActorTelegramId(socket, payload.ownerTelegramId),
      });

      io.to(room.roomCode).emit("room:updated", room);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Team reset failed.";
      socket.emit("room:error", { message });
    }
  });

  socket.on(
    "room:updateSettings",
    async (payload: UpdateRoomSettingsSocketPayload) => {
      try {
        if (
          typeof payload.roomCode !== "string" ||
          typeof payload.ownerTelegramId !== "number" ||
          typeof payload.settings !== "object" ||
          payload.settings === null
        ) {
          socket.emit("room:error", {
            message: "Invalid room settings payload.",
          });
          return;
        }

        const settingsPayload = payload.settings as {
          maxPlayers?: unknown;
          allowSpectators?: unknown;
          privateRoom?: unknown;
          gameMode?: unknown;
          timer?: unknown;
          theme?: unknown;
          spymasterTimer?: unknown;
          operativeTimer?: unknown;
          firstClueBonus?: unknown;
          language?: unknown;
          wordPack?: unknown;
          customWords?: unknown;
        };

        if (
          typeof settingsPayload.maxPlayers !== "number" ||
          typeof settingsPayload.allowSpectators !== "boolean" ||
          typeof settingsPayload.privateRoom !== "boolean" ||
          typeof settingsPayload.gameMode !== "string" ||
          typeof settingsPayload.timer !== "string" ||
          typeof settingsPayload.spymasterTimer !== "number" ||
          typeof settingsPayload.operativeTimer !== "number" ||
          typeof settingsPayload.firstClueBonus !== "number" ||
          typeof settingsPayload.language !== "string" ||
          typeof settingsPayload.wordPack !== "string" ||
          (settingsPayload.theme !== undefined &&
            typeof settingsPayload.theme !== "string") ||
          (settingsPayload.customWords !== undefined &&
            (!Array.isArray(settingsPayload.customWords) ||
              !settingsPayload.customWords.every(
                (word): word is string => typeof word === "string",
              )))
        ) {
          socket.emit("room:error", {
            message: "Invalid room settings payload.",
          });
          return;
        }

        const room = await updateRoomSettings({
          roomCode: payload.roomCode,
          ownerTelegramId: getActorTelegramId(socket, payload.ownerTelegramId),
          settings: {
            maxPlayers: settingsPayload.maxPlayers,
            allowSpectators: settingsPayload.allowSpectators,
            privateRoom: settingsPayload.privateRoom,
            gameMode: settingsPayload.gameMode as "standard" | "rush",
            timer: settingsPayload.timer as "none" | "30" | "60" | "90",
            theme:
              settingsPayload.theme === undefined
                ? undefined
                : (settingsPayload.theme as "classic" | "persian"),
            spymasterTimer: settingsPayload.spymasterTimer,
            operativeTimer: settingsPayload.operativeTimer,
            firstClueBonus: settingsPayload.firstClueBonus,
            language: settingsPayload.language as "fa" | "en" | "es" | "he",
            wordPack: settingsPayload.wordPack as
              | "classic"
              | "party"
              | "custom",
            customWords: settingsPayload.customWords as string[] | undefined,
          },
        });

        await Promise.all(
          room.players.map((player) =>
            updatePlayerRoleRooms(
              io,
              room.roomCode,
              player.telegramId,
              "operative",
            ),
          ),
        );
        io.to(room.roomCode).emit("room:updated", room);
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "Room settings update failed.";
        socket.emit("room:error", { message });
      }
    },
  );

  socket.on("room:start", async (payload: StartRoomSocketPayload) => {
    try {
      if (
        typeof payload.roomCode !== "string" ||
        typeof payload.ownerTelegramId !== "number"
      ) {
        socket.emit("room:error", { message: "Invalid room start payload." });
        return;
      }

      const room = await startRoom({
        roomCode: payload.roomCode,
        ownerTelegramId: getActorTelegramId(socket, payload.ownerTelegramId),
      });

      const game = room.id ? await gameRepository.findByRoomId(room.id) : null;
      if (!game) {
        throw new Error("Game was not created for the room.");
      }
      io.to(room.roomCode).emit("room:updated", room);
      socket.emit("game:initialized", {
        gameId: game._id.toString(),
        roomCode: room.roomCode,
        status: game.status,
        startingTeam: game.startingTeam,
        currentTurn: game.currentTurn,
        remainingGuesses: game.remainingGuesses,
        ...getRemainingCardCounts(game.board),
      });
      await emitGameState(io, room.roomCode, room, game);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Room start failed.";
      socket.emit("room:error", { message });
    }
  });

  socket.on("room:rematch", async (payload: StartRoomSocketPayload) => {
    try {
      if (
        typeof payload.roomCode !== "string" ||
        typeof payload.ownerTelegramId !== "number"
      ) {
        socket.emit("room:error", { message: "Invalid room rematch payload." });
        return;
      }

      const normalizedRoomCode = payload.roomCode.toUpperCase();
      const room = await roomRepository.findByCode(normalizedRoomCode);
      if (!room) {
        socket.emit("room:error", { message: "Room not found." });
        return;
      }

      const owner = room.players.find(
        (player) =>
          player.telegramId ===
            getActorTelegramId(socket, payload.ownerTelegramId) &&
          room.ownerIds.includes(player.telegramId),
      );
      if (!owner) {
        socket.emit("room:error", {
          message: "Only the room owner can request a rematch.",
        });
        return;
      }

      const existingGame = await gameRepository.findByRoomId(
        room._id.toString(),
      );
      let nextStateVersion = 0;
      if (existingGame) {
        clearGameTimer(normalizedRoomCode);
        nextStateVersion = existingGame.stateVersion + 1;
        await GameModel.deleteOne({ _id: existingGame._id }).exec();
      }

      const { game: newGame, room: updatedRoom } = await createGame({
        roomCode: payload.roomCode,
        stateVersion: nextStateVersion,
      });
      io.to(updatedRoom.roomCode).emit("room:updated", updatedRoom);
      socket.emit("game:initialized", {
        gameId: newGame._id.toString(),
        roomCode: room.roomCode,
        status: newGame.status,
        startingTeam: newGame.startingTeam,
        currentTurn: newGame.currentTurn,
        remainingGuesses: newGame.remainingGuesses,
        ...getRemainingCardCounts(newGame.board),
      });
      await emitGameState(io, room.roomCode, room, newGame);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Room rematch failed.";
      socket.emit("room:error", { message });
    }
  });

  socket.on("room:resetGame", async (payload: ResetGameSocketPayload) => {
    try {
      if (
        typeof payload.roomCode !== "string" ||
        typeof payload.ownerTelegramId !== "number"
      ) {
        socket.emit("room:error", { message: "Invalid game reset payload." });
        return;
      }

      const normalizedRoomCode = payload.roomCode.toUpperCase();
      const room = await roomRepository.findByCode(normalizedRoomCode);
      if (!room) {
        socket.emit("room:error", { message: "Room not found." });
        return;
      }

      const isOwner = room.ownerIds.includes(
        getActorTelegramId(socket, payload.ownerTelegramId),
      );
      if (!isOwner) {
        socket.emit("room:error", {
          message: "Only the room owner can reset the game.",
        });
        return;
      }

      const existingGame = await gameRepository.findByRoomId(
        room._id.toString(),
      );
      if (existingGame) {
        clearGameTimer(normalizedRoomCode);
        await GameModel.deleteOne({ _id: existingGame._id }).exec();
      }

      room.status = "waiting";
      const updatedRoom = await room.save();

      io.to(normalizedRoomCode).emit("room:reset", {
        roomCode: normalizedRoomCode,
      });
      io.to(normalizedRoomCode).emit("room:updated", updatedRoom);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Game reset failed.";
      socket.emit("room:error", { message });
    }
  });

  socket.on("room:leave", async (payload: LeaveRoomSocketPayload) => {
    try {
      if (
        typeof payload.roomCode !== "string" ||
        typeof payload.userId !== "string"
      ) {
        socket.emit("room:error", { message: "Invalid room leave payload." });
        return;
      }

      const normalizedRoomCode = payload.roomCode.toUpperCase();
      const roomDocument = await roomRepository.findByCode(normalizedRoomCode);
      const leavingPlayer = roomDocument?.players.find(
        (player) => player.userId === payload.userId,
      );
      if (!roomDocument || !leavingPlayer) {
        throw new Error("Player not found in room.");
      }

      const otherTabCount =
        getActiveSocketCount(normalizedRoomCode, leavingPlayer.telegramId) -
        (socket.data?.roomCode === normalizedRoomCode ? 1 : 0);
      if (otherTabCount <= 0) {
        const room = await leaveRoom({
          roomCode: normalizedRoomCode,
          userId: payload.userId,
        });
        if (room) {
          io.to(normalizedRoomCode).emit("room:updated", room);
          if (room.players.length === 0) clearGameTimer(normalizedRoomCode);
        }
      }
      markSocketPresence(
        io,
        normalizedRoomCode,
        leavingPlayer.telegramId,
        "offline",
        socket.id,
      );
      await socket.leave(normalizedRoomCode);
      await socket.leave(
        playerSocketRoom(normalizedRoomCode, leavingPlayer.telegramId),
      );
      await socket.leave(
        roleSocketRoom(normalizedRoomCode, leavingPlayer.role),
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Room leave failed.";
      socket.emit("room:error", { message });
    }
  });
}

const serializedRoomEvents = new Set([
  "room:join",
  "room:updateTeam",
  "room:transferOwner",
  "room:setAdmin",
  "room:assignPlayer",
  "room:kickPlayer",
  "room:shuffleTeams",
  "room:resetTeams",
  "room:updateSettings",
  "room:start",
  "room:rematch",
  "room:resetGame",
  "room:leave",
  "room:addBot",
  "room:populateBots",
  "room:reset",
]);

function installRoomMutationQueue(socket: Socket): void {
  const originalOn = socket.on.bind(socket);
  socket.on = ((event: string, handler: (...args: unknown[]) => unknown) => {
    if (!serializedRoomEvents.has(event)) {
      return originalOn(event as never, handler as never);
    }

    return originalOn(
      event as never,
      ((...args: unknown[]) => {
        const payload =
          args[0] && typeof args[0] === "object"
            ? (args[0] as Record<string, unknown>)
            : {};
        const roomCode = payload.roomCode;
        if (typeof roomCode !== "string") {
          return handler(...args);
        }

        const acknowledge =
          typeof args[1] === "function"
            ? (args[1] as (error: unknown) => void)
            : undefined;
        return serializeRoomMutation(
          roomCode,
          typeof payload.actionId === "string" ? payload.actionId : undefined,
          async () => {
            const room = await roomRepository.findByCode(roomCode.toUpperCase());
            if (
              event !== "room:join" &&
              (!Number.isInteger(payload.expectedVersion) ||
                typeof payload.actionId !== "string" ||
                typeof payload.turnId !== "string")
            ) {
              throw Object.assign(new Error("Mutation metadata is required."), {
                code: "FORBIDDEN",
              });
            }

            if (
              room &&
              typeof payload.expectedVersion === "number" &&
              payload.expectedVersion !== room.stateVersion
            ) {
              const game = await gameRepository.findByRoomId(
                room._id.toString(),
              );
              throw Object.assign(
                new Error("The room state changed. Please sync and try again."),
                {
                  code: "STALE_STATE",
                  snapshot:
                    game && typeof socket.data?.telegramId === "number"
                      ? projectGameSnapshot(
                          game,
                          room as unknown as Room,
                          socket.data.telegramId,
                        )
                      : { room, game: null, serverTime: new Date().toISOString() },
                },
              );
            }

            if (
              room &&
              typeof payload.turnId === "string" &&
              !payload.turnId.startsWith("room-")
            ) {
              const game = await gameRepository.findByRoomId(
                room._id.toString(),
              );
              if (game && payload.turnId !== game.turnId) {
                throw Object.assign(
                  new Error("The game turn changed. Please sync and try again."),
                  {
                    code: "STALE_STATE",
                    snapshot:
                      typeof socket.data?.telegramId === "number"
                        ? projectGameSnapshot(
                            game,
                            room as unknown as Room,
                            socket.data.telegramId,
                          )
                        : undefined,
                  },
                );
              }
            }

            await Promise.resolve(handler(...args));
          },
        ).catch((error: unknown) => {
          const mutationError =
            error instanceof Error ? error : new Error("Room update failed.");
          const code =
            error instanceof DuplicateActionError
              ? "DUPLICATE_ACTION"
              : ((error as { code?: string }).code ?? "FORBIDDEN");
          const response = {
            code,
            message: mutationError.message,
            error: mutationError.message,
            snapshot: (error as { snapshot?: unknown }).snapshot,
          };
          acknowledge?.(response);
          socket.emit("room:error", response);
        });
      }) as never,
    );
  }) as typeof socket.on;
}
