import type { Server as SocketIOServer, Socket } from "socket.io";

import { env } from "../config/env.js";
import { RoomModel } from "../models/room.model.js";
import { serializeRoomMutation } from "../utils/room-mutation-queue.js";
import type { RoomPlayer } from "../../../shared/src/types/room.js";

export function roleSocketRoom(
  roomCode: string,
  role: "operative" | "spymaster",
): string {
  return `${roomCode}:${role}s`;
}

export function playerSocketRoom(roomCode: string, telegramId: number): string {
  return `${roomCode}:player:${telegramId}`;
}

const DISCONNECT_GRACE_MS = 2500;
const roomPresence = new Map<
  string,
  Map<string, { telegramId: number; presence: "online" | "offline" }>
>();
const activeSocketIds = new Map<string, Map<string, Set<string>>>();
const disconnectGraceTimers = new Map<string, ReturnType<typeof setTimeout>>();
const hostMigrationTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function getActiveSocketCount(
  roomCode: string,
  userId: string,
): number {
  return (
    activeSocketIds
      .get(roomCode.toUpperCase())
      ?.get(userId)?.size ?? 0
  );
}

export function chooseHostSuccessor(
  players: RoomPlayer[],
  activeTelegramIds: Set<number>,
): RoomPlayer | null {
  return (
    players
      .filter((player) => activeTelegramIds.has(player.telegramId))
      .sort(
        (left, right) =>
          left.joinedAt.getTime() - right.joinedAt.getTime() ||
          left.telegramId - right.telegramId,
      )[0] ?? null
  );
}

export function migrateHostOwnership(
  ownerIds: number[],
  successorTelegramId: number,
): { ownerId: number; ownerIds: number[] } {
  return {
    ownerId: successorTelegramId,
    ownerIds: ownerIds.includes(successorTelegramId)
      ? [...ownerIds]
      : [...ownerIds, successorTelegramId],
  };
}

export async function markSocketPresence(
  io: SocketIOServer,
  roomCode: string,
  userId: string,
  telegramId: number,
  presence: "online" | "offline",
  socketId?: string,
): Promise<void> {
  const normalizedRoomCode = roomCode.toUpperCase();
  const players = roomPresence.get(normalizedRoomCode) ?? new Map();
  const socketsByPlayer =
    activeSocketIds.get(normalizedRoomCode) ?? new Map<string, Set<string>>();
  const sockets = socketsByPlayer.get(userId) ?? new Set<string>();
  const timerKey = `${normalizedRoomCode}:${userId}`;
  if (presence === "online") {
    if (socketId) sockets.add(socketId);
    const hadPresence = players.has(userId);
    const wasOffline = players.get(userId)?.presence === "offline";
    players.set(userId, { telegramId, presence: "online" });
    socketsByPlayer.set(userId, sockets);
    activeSocketIds.set(normalizedRoomCode, socketsByPlayer);
    roomPresence.set(normalizedRoomCode, players);
    const graceTimer = disconnectGraceTimers.get(timerKey);
    if (graceTimer) clearTimeout(graceTimer);
    disconnectGraceTimers.delete(timerKey);
    const timer = hostMigrationTimers.get(timerKey);
    if (timer) clearTimeout(timer);
    hostMigrationTimers.delete(timerKey);
    const playerExists = await setPlayerConnected(
      normalizedRoomCode,
      userId,
      true,
    );
    if (playerExists && (wasOffline || !hadPresence)) {
      await emitPresenceSnapshot(io, normalizedRoomCode);
    }
  } else {
    if (socketId) sockets.delete(socketId);
    if (sockets.size === 0) {
      if (!disconnectGraceTimers.has(timerKey)) {
        const timer = setTimeout(() => {
          disconnectGraceTimers.delete(timerKey);
          void markPlayerOfflineAfterGrace(
            io,
            normalizedRoomCode,
            userId,
            telegramId,
          ).catch((error: unknown) => {
            console.error("Unable to update room player presence.", error);
          });
        }, DISCONNECT_GRACE_MS);
        disconnectGraceTimers.set(timerKey, timer);
        scheduleHostMigration(
          io,
          normalizedRoomCode,
          userId,
          telegramId,
          timerKey,
        );
      }
    } else {
      players.set(userId, { telegramId, presence: "online" });
    }
  }
  socketsByPlayer.set(userId, sockets);
  activeSocketIds.set(normalizedRoomCode, socketsByPlayer);
  roomPresence.set(normalizedRoomCode, players);
}

async function setPlayerConnected(
  roomCode: string,
  userId: string,
  connected: boolean,
): Promise<boolean> {
  const result = await RoomModel.updateOne(
    { roomCode, "players.userId": userId },
    { $set: { "players.$.connected": connected } },
  ).exec();
  return result.matchedCount > 0;
}

async function emitPresenceSnapshot(
  io: SocketIOServer,
  roomCode: string,
): Promise<void> {
  const room = await RoomModel.findOne({ roomCode }).select("players").exec();
  if (!room) return;

  const players = roomPresence.get(roomCode) ?? new Map();
  const snapshot = room.players.map((player) => {
    const cached = players.get(player.userId);
    const connected = cached
      ? cached.presence === "online"
      : player.connected === true;
    return {
      telegramId: player.telegramId,
      presence: connected ? "online" : "offline",
      connected,
    };
  });
  io.to(roomCode).emit("room:presence", { roomCode, players: snapshot });
}

async function markPlayerOfflineAfterGrace(
  io: SocketIOServer,
  roomCode: string,
  userId: string,
  telegramId: number,
): Promise<void> {
  if (getActiveSocketCount(roomCode, userId) > 0) return;

  const players = roomPresence.get(roomCode) ?? new Map();
  players.set(userId, { telegramId, presence: "offline" });
  roomPresence.set(roomCode, players);

  const playerExists = await setPlayerConnected(roomCode, userId, false);
  if (!playerExists) {
    players.delete(userId);
    return;
  }
  if (getActiveSocketCount(roomCode, userId) > 0) {
    players.set(userId, { telegramId, presence: "online" });
    await setPlayerConnected(roomCode, userId, true);
    return;
  }

  await emitPresenceSnapshot(io, roomCode);
}

function scheduleHostMigration(
  io: SocketIOServer,
  roomCode: string,
  disconnectedUserId: string,
  disconnectedTelegramId: number,
  timerKey: string,
): void {
  const timer = setTimeout(() => {
    hostMigrationTimers.delete(timerKey);
    void serializeRoomMutation(
      roomCode,
      `host-migration:${timerKey}:${Date.now()}`,
      async () => {
      const room = await RoomModel.findOne({ roomCode }).exec();
      const onlineSockets = activeSocketIds.get(roomCode);
      if (
        !room ||
        room.ownerId !== disconnectedTelegramId ||
        (onlineSockets?.get(disconnectedUserId)?.size ?? 0) > 0
      ) {
        return;
      }

      const activeTelegramIds = new Set(
        room.players
          .filter((player) => (onlineSockets?.get(player.userId)?.size ?? 0) > 0)
          .map((player) => player.telegramId),
      );
      const successor = chooseHostSuccessor(room.players, activeTelegramIds);
      if (!successor) return;

      const ownership = migrateHostOwnership(
        room.ownerIds,
        successor.telegramId,
      );
      room.ownerId = ownership.ownerId;
      room.ownerIds = ownership.ownerIds;
      const updatedRoom = await room.save();
      io.to(roomCode).emit("room:updated", updatedRoom);
      },
    ).catch((error: unknown) => {
      console.error("Host migration failed.", error);
    });
  }, 5000);
  timer.unref();
  hostMigrationTimers.set(timerKey, timer);
}

export async function joinSocketRoleRooms(
  socket: Socket,
  roomCode: string,
  telegramId: number,
  role: "operative" | "spymaster",
): Promise<void> {
  await socket.join(roomCode);
  await socket.join(playerSocketRoom(roomCode, telegramId));
  await socket.join(roleSocketRoom(roomCode, role));
}

export async function updatePlayerRoleRooms(
  io: SocketIOServer,
  roomCode: string,
  telegramId: number,
  role: "operative" | "spymaster",
): Promise<void> {
  const playerRoom = playerSocketRoom(roomCode, telegramId);
  const nextRoleRoom = roleSocketRoom(roomCode, role);
  const previousRole = role === "spymaster" ? "operative" : "spymaster";
  io.in(playerRoom).socketsLeave(roleSocketRoom(roomCode, previousRole));
  await io.in(playerRoom).socketsJoin(nextRoleRoom);
}

export function getActorTelegramId(
  socket: Socket,
  claimedTelegramId: unknown,
): number {
  const socketData = socket.data ?? {};
  if (
    env.DEV_MODE &&
    (socketData.devMode === true || typeof socketData.telegramId !== "number")
  ) {
    if (typeof claimedTelegramId === "number") return claimedTelegramId;
    throw new Error("Invalid actor identity.");
  }

  const authenticatedTelegramId = socket.data.telegramId;
  if (
    typeof authenticatedTelegramId !== "number" ||
    authenticatedTelegramId !== claimedTelegramId
  ) {
    throw new Error("Authenticated identity does not match the actor.");
  }

  return authenticatedTelegramId;
}

export function hasTurnTimerExpired(
  game: {
    hintSubmittedAt?: Date | null;
    phaseStartedAt?: Date | null;
    turnStartedAt?: Date | null;
    turnEndsAt?: Date | null;
    createdAt?: Date;
  },
  room: {
    settings: {
      timer?: string;
      spymasterTimer?: number;
      operativeTimer?: number;
      firstClueBonus?: number;
    };
  },
): boolean {
  if (room.settings.timer === "none") return false;
  if (game.turnEndsAt) {
    const turnEndsAtMs = new Date(game.turnEndsAt).getTime();
    return Number.isFinite(turnEndsAtMs) && Date.now() >= turnEndsAtMs;
  }
  const phase = (game as { phase?: string }).phase;
  const isOperativePhase = phase === "operatives";
  const baseTimer = isOperativePhase
    ? (room.settings.operativeTimer ?? Number(room.settings.timer))
    : (room.settings.spymasterTimer ?? Number(room.settings.timer));
  const timerSeconds =
    !isOperativePhase &&
    !(game as { hintSubmittedAt?: Date | null }).hintSubmittedAt &&
    (game as { hintHistory?: unknown[] }).hintHistory?.length === 0
      ? baseTimer + (room.settings.firstClueBonus ?? 0)
      : baseTimer;
  if (
    !Number.isFinite(timerSeconds) ||
    timerSeconds <= 0 ||
    !(
      game.phaseStartedAt ??
      game.turnStartedAt ??
      game.hintSubmittedAt ??
      game.createdAt
    )
  ) {
    return false;
  }

  return (
    Date.now() -
      new Date(
        game.phaseStartedAt ??
          game.turnStartedAt ??
          game.hintSubmittedAt ??
          game.createdAt ??
          0,
      ).getTime() >=
    timerSeconds * 1000
  );
}

export function gameBelongsToRoom(
  game: { roomId: string },
  room: { _id: { toString(): string } },
): boolean {
  return game.roomId === room._id.toString();
}

export function generateBotTelegramId(botName: string): number {
  let hash = 0;
  for (let index = 0; index < botName.length; index += 1) {
    hash = (hash << 5) - hash + botName.charCodeAt(index);
    hash |= 0;
  }

  const normalized = Math.abs(hash) % 900000000;
  return normalized + 100000000;
}

export function chooseBotTeam(room: {
  players: Array<{ team: string | null }>;
}): "red" | "blue" {
  const redPlayers = room.players.filter((player) => player.team === "red");
  const bluePlayers = room.players.filter((player) => player.team === "blue");

  if (redPlayers.length === bluePlayers.length) {
    return Math.random() < 0.5 ? "red" : "blue";
  }

  return redPlayers.length < bluePlayers.length ? "red" : "blue";
}

export function chooseBotRole(
  room: { players: Array<{ team: string | null; role: string }> },
  team: string,
): "operative" | "spymaster" {
  const hasTeamSpymaster = room.players.some(
    (player) => player.team === team && player.role === "spymaster",
  );

  return hasTeamSpymaster ? "operative" : "spymaster";
}
