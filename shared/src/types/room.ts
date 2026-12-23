import type { GameTheme } from "./theme.js";
import type { GameEffect } from "./game.js";

export type Team = "red" | "blue";
export type PlayerRole = "operative" | "spymaster";
export type RoomStatus = "waiting" | "playing" | "finished";
export type PlayerPresence = "online" | "away" | "offline";

export interface RoomPlayer {
  userId: string;
  telegramId: number;
  displayName: string;
  avatarId?: string | null;
  photoUrl?: string | null;
  ghibliAvatarUrl?: string | null;
  team: Team | null;
  role: PlayerRole;
  joinedAt: Date;
  presence?: PlayerPresence;
  connected?: boolean;
}

export interface RoomSettings {
  theme?: GameTheme;
  maxPlayers: number;
  allowSpectators: boolean;
  privateRoom: boolean;
  gameMode: "standard" | "rush";
  timer: "none" | "30" | "60" | "90";
  spymasterTimer?: number;
  operativeTimer?: number;
  firstClueBonus?: number;
  language: "fa" | "en" | "es" | "he";
  wordPack: "classic" | "party" | "custom";
  customWords?: string[];
}

export interface Room {
  id?: string;
  stateVersion: number;
  roomCode: string;
  ownerId: number;
  ownerIds: number[];
  players: RoomPlayer[];
  status: RoomStatus;
  settings: RoomSettings;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProjectedRoomState {
  room: Room;
  eventSeq: number;
  lastEffect?: GameEffect;
}
