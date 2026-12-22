import type { GameView } from "./game.js";
import type { ProjectedRoomState } from "./room.js";

export interface GameStateSnapshot extends ProjectedRoomState {
  game: GameView;
  serverTime: string;
}

export interface RoomJoinPayload {
  roomCode: string;
  telegramId: number;
  displayName: string;
  avatarId?: string;
}

export interface GameKeycardPayload {
  roomCode?: unknown;
  requesterTelegramId?: unknown;
}

export interface RoomResetPayload {
  roomCode?: unknown;
}

export interface GameDebugRevealPayload {
  roomCode?: unknown;
}

export interface GameHintInputPayload {
  gameId?: unknown;
  roomCode?: unknown;
  telegramId?: unknown;
  expectedVersion?: unknown;
  actionId?: unknown;
  turnId?: unknown;
  word?: unknown;
  number?: unknown;
}

export interface GameSelectInputPayload {
  gameId?: unknown;
  roomCode?: unknown;
  telegramId?: unknown;
  expectedVersion?: unknown;
  actionId?: unknown;
  turnId?: unknown;
  cardId?: unknown;
  confirm?: unknown;
}

export interface GamePassInputPayload {
  gameId?: unknown;
  roomCode?: unknown;
  telegramId?: unknown;
  expectedVersion?: unknown;
  actionId?: unknown;
  turnId?: unknown;
}

export interface GameTakeInputPayload {
  gameId?: unknown;
  roomCode?: unknown;
  telegramId?: unknown;
  expectedVersion?: unknown;
  actionId?: unknown;
  turnId?: unknown;
}

export interface MutationMetadata {
  expectedVersion: number;
  actionId: string;
  turnId: string;
}

export type MutationErrorCode =
  | "STALE_STATE"
  | "DUPLICATE_ACTION"
  | "INVALID_PHASE"
  | "FORBIDDEN"
  | "TURN_NOT_EXPIRED"
  | "NOT_OPPOSING_SPYMASTER";

export interface MutationErrorPayload {
  code: MutationErrorCode;
  message: string;
  snapshot?: GameStateSnapshot;
}

export interface GameHintPayload {
  gameId: string;
  roomCode: string;
  telegramId: number;
  expectedVersion: number;
  actionId: string;
  turnId: string;
  word: string;
  number: number;
}

export interface GameSelectPayload {
  gameId: string;
  roomCode: string;
  telegramId: number;
  expectedVersion: number;
  actionId: string;
  turnId: string;
  cardId: string;
  confirm: boolean;
}

export interface GamePassPayload {
  gameId: string;
  roomCode: string;
  telegramId: number;
  expectedVersion: number;
  actionId: string;
  turnId: string;
}

export interface GameTakePayload {
  gameId: string;
  roomCode: string;
  telegramId: number;
  expectedVersion: number;
  actionId: string;
  turnId: string;
}

export interface RoomCreatePayload {
  ownerId?: unknown;
  ownerTelegramId?: unknown;
  ownerDisplayName?: unknown;
  ownerAvatarId?: unknown;
}

export interface RoomUpdateTeamPayload {
  roomCode?: unknown;
  telegramId?: unknown;
  expectedVersion?: unknown;
  actionId?: unknown;
  turnId?: unknown;
  team?: unknown;
  role?: unknown;
}

export interface RoomSettingsPayload {
  roomCode?: unknown;
  ownerTelegramId?: unknown;
  expectedVersion?: unknown;
  actionId?: unknown;
  turnId?: unknown;
  settings?: unknown;
}

export interface RoomOwnerPayload {
  roomCode?: unknown;
  ownerTelegramId?: unknown;
  expectedVersion?: unknown;
  actionId?: unknown;
  turnId?: unknown;
}

export interface RoomAssignPlayerPayload {
  roomCode?: unknown;
  actorTelegramId?: unknown;
  expectedVersion?: unknown;
  actionId?: unknown;
  turnId?: unknown;
  targetTelegramId?: unknown;
  team?: unknown;
  role?: unknown;
}

export interface RoomKickPlayerPayload {
  roomCode?: unknown;
  actorTelegramId?: unknown;
  expectedVersion?: unknown;
  actionId?: unknown;
  turnId?: unknown;
  targetTelegramId?: unknown;
}

export interface RoomTransferOwnerPayload {
  roomCode?: unknown;
  ownerTelegramId?: unknown;
  expectedVersion?: unknown;
  actionId?: unknown;
  turnId?: unknown;
  targetTelegramId?: unknown;
}

export interface RoomAdminPayload {
  roomCode?: unknown;
  creatorTelegramId?: unknown;
  expectedVersion?: unknown;
  actionId?: unknown;
  turnId?: unknown;
  targetTelegramId?: unknown;
  isAdmin?: unknown;
}
