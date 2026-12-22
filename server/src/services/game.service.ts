import type {
  Card,
  CardColor,
  Game,
  GameCompletionReason,
  GameStatus,
  GameView,
  HintEntry,
  PublicCard,
  SpymasterCard,
  Turn,
} from "../../../shared/src/types/game.js";
import { RoomModel } from "../models/room.model.js";
import type { RoomDocument } from "../models/room.model.js";
import type { RoomStatus } from "../../../shared/src/types/room.js";
import type { Room } from "../../../shared/src/types/room.js";
import type { GameStateSnapshot } from "../../../shared/src/types/socket.js";
import type { GameDocument } from "../models/game.model.js";
import { gameRepository } from "../repositories/game.repository.js";
import { getWordPoolForGame } from "./word.service.js";
import { calculateTurnEndsAt } from "../../../shared/src/utils/game-timer.js";

interface CreateGameInput {
  roomCode: string;
  stateVersion?: number;
}

interface CreateGameResult {
  game: GameDocument;
  room: RoomDocument;
}

const BOARD_SIZE = 25;
const STARTING_TEAM_CARD_COUNT = 9;
const OTHER_TEAM_CARD_COUNT = 8;
const OTHER_CARD_COUNT = 7;
const ASSASSIN_CARD_COUNT = 1;

function createStartingTeam(): Turn {
  return Math.random() < 0.5 ? "red" : "blue";
}

function buildCardColors(startingTeam: Turn): CardColor[] {
  const colors: CardColor[] = [];

  for (let index = 0; index < STARTING_TEAM_CARD_COUNT; index += 1) {
    colors.push(startingTeam);
  }

  for (let index = 0; index < OTHER_TEAM_CARD_COUNT; index += 1) {
    colors.push(startingTeam === "red" ? "blue" : "red");
  }

  for (let index = 0; index < OTHER_CARD_COUNT; index += 1) {
    colors.push("neutral");
  }

  for (let index = 0; index < ASSASSIN_CARD_COUNT; index += 1) {
    colors.push("assassin");
  }

  return colors;
}

function shuffleCards<T>(items: T[]): T[] {
  const shuffled = [...items];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[swapIndex]] = [
      shuffled[swapIndex],
      shuffled[index],
    ];
  }
  return shuffled;
}

export function buildGameBoard(words: string[], startingTeam: Turn): Card[] {
  const colors = buildCardColors(startingTeam);
  const shuffledColors = shuffleCards(colors);
  const shuffledWords = shuffleCards(words);

  return shuffledWords.slice(0, BOARD_SIZE).map((word, index) => ({
    word,
    color: shuffledColors[index] ?? null,
    revealed: false,
  }));
}

export function getRemainingCardCounts(
  board: Array<{ color: string | null; revealed: boolean }>,
): {
  redCardsRemaining: number;
  blueCardsRemaining: number;
} {
  return {
    redCardsRemaining: board.filter(
      (card) => card.color === "red" && !card.revealed,
    ).length,
    blueCardsRemaining: board.filter(
      (card) => card.color === "blue" && !card.revealed,
    ).length,
  };
}

export function buildGameView(input: {
  id?: string;
  gameId?: string;
  turnId?: string;
  roomId: string;
  theme?: Game["theme"];
  stateVersion: number;
  eventSeq?: number;
  lastEffect?: Game["lastEffect"];
  status: GameStatus;
  board: Card[];
  startingTeam: Turn;
  currentTurn: Turn;
  remainingGuesses: number;
  currentHintWord: string | null;
  currentHintNumber: number | null;
  hintSubmittedAt: Date | null;
  phase?: Game["phase"];
  phaseStartedAt?: Date | null;
  turnStartedAt?: Date | null;
  turnEndsAt?: Date | null;
  hintHistory: HintEntry[];
  rounds?: Game["rounds"];
  selectedCardId: string | null;
  selectedByPlayerId: string | null;
  selectedAt: Date | null;
  pendingSelections?: Game["pendingSelections"];
  winningTeam: Turn | null;
  completionReason: GameCompletionReason | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  role: "operative" | "spymaster";
}): GameView {
  const remainingCardCounts = getRemainingCardCounts(input.board);
  const base = {
    id: input.id,
    gameId: input.gameId ?? input.id,
    turnId: input.turnId ?? "",
    roomId: input.roomId,
    theme: input.theme ?? "classic",
    stateVersion: input.stateVersion,
    eventSeq: input.eventSeq ?? 0,
    lastEffect: input.lastEffect,
    status: input.status,
    startingTeam: input.startingTeam,
    currentTurn: input.currentTurn,
    remainingGuesses: input.remainingGuesses,
    ...remainingCardCounts,
    currentHintWord: input.currentHintWord,
    currentHintNumber: input.currentHintNumber,
    hintSubmittedAt: input.hintSubmittedAt,
    phase: input.phase ?? "spymaster",
    phaseStartedAt: input.phaseStartedAt ?? input.turnStartedAt ?? null,
    turnStartedAt: input.turnStartedAt,
    turnEndsAt: input.turnEndsAt ?? null,
    hintHistory: input.hintHistory,
    rounds: input.rounds ?? [],
    selectedCardId: input.selectedCardId,
    selectedByPlayerId: input.selectedByPlayerId,
    selectedAt: input.selectedAt,
    pendingSelections: input.pendingSelections ?? [],
    winningTeam: input.winningTeam,
    completionReason: input.completionReason,
    completedAt: input.completedAt,
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
  };

  if (input.role === "spymaster") {
    return {
      ...base,
      role: "spymaster",
      board: input.board.map(
        (card): SpymasterCard => ({
          word: card.word,
          color: card.color ?? "neutral",
          revealed: card.revealed,
        }),
      ),
    };
  }

  return {
    ...base,
    role: "operative",
    board: input.board.map(
      (card): PublicCard => ({
        word: card.word,
        revealed: card.revealed,
        color:
          input.status === "finished" || card.revealed
            ? (card.color ?? null)
            : null,
      }),
    ),
  };
}

export function projectGameSnapshot(
  game: GameDocument,
  room: Room,
  telegramId: number,
  roleOverride?: "operative" | "spymaster",
): GameStateSnapshot {
  const viewerRole =
    roleOverride ??
    room.players.find((player) => player.telegramId === telegramId)?.role ??
    "operative";
  const gameView = buildGameView({
    id: game._id.toString(),
    gameId: game.gameId ?? game._id.toString(),
    turnId: game.turnId,
    roomId: game.roomId,
    theme: game.theme ?? room.settings.theme ?? "classic",
    stateVersion: game.stateVersion ?? 0,
    eventSeq: game.eventSeq ?? 0,
    lastEffect: game.lastEffect,
    status: game.status,
    board: game.board,
    startingTeam: game.startingTeam,
    currentTurn: game.currentTurn,
    remainingGuesses: game.remainingGuesses,
    currentHintWord: game.currentHintWord ?? null,
    currentHintNumber: game.currentHintNumber ?? null,
    hintSubmittedAt: game.hintSubmittedAt ?? null,
    phase: game.phase ?? (game.currentHintWord ? "operatives" : "spymaster"),
    phaseStartedAt:
      game.phaseStartedAt ??
      game.hintSubmittedAt ??
      game.turnStartedAt ??
      game.createdAt,
    turnStartedAt: game.turnStartedAt ?? game.createdAt,
    turnEndsAt:
      game.status === "active"
        ? (game.turnEndsAt ??
          calculateTurnEndsAt(game, room.settings) ??
          null)
        : null,
    hintHistory: game.hintHistory ?? [],
    rounds: game.rounds ?? [],
    selectedCardId: game.selectedCardId ?? null,
    selectedByPlayerId: game.selectedByPlayerId ?? null,
    selectedAt: game.selectedAt ?? null,
    pendingSelections: game.pendingSelections ?? [],
    winningTeam: game.winningTeam ?? null,
    completionReason: game.completionReason ?? null,
    completedAt: game.completedAt ?? null,
    createdAt: game.createdAt,
    updatedAt: game.updatedAt,
    role: viewerRole,
  });

  return {
    room,
    game: gameView,
    eventSeq: game.eventSeq ?? 0,
    lastEffect: game.lastEffect,
    serverTime: new Date().toISOString(),
  };
}

export async function getGameByRoomCode(
  roomCode: string,
  viewerTelegramId?: number,
): Promise<GameView | null> {
  const room = await RoomModel.findOne({
    roomCode: roomCode.toUpperCase(),
  }).exec();

  if (!room) {
    return null;
  }

  const viewerRole =
    viewerTelegramId !== undefined
      ? (room.players.find((player) => player.telegramId === viewerTelegramId)
          ?.role ?? "operative")
      : "operative";

  const game = await gameRepository.findByRoomId(room._id.toString());
  if (!game) {
    return null;
  }

  return buildGameView({
    id: game._id?.toString(),
    gameId: game.gameId ?? game._id?.toString(),
    turnId: game.turnId,
    roomId: game.roomId,
    theme: game.theme ?? room.settings.theme ?? "classic",
    stateVersion: game.stateVersion ?? 0,
    eventSeq: game.eventSeq ?? 0,
    lastEffect: game.lastEffect,
    status: game.status,
    board: game.board,
    startingTeam: game.startingTeam,
    currentTurn: game.currentTurn,
    remainingGuesses: game.remainingGuesses,
    currentHintWord: game.currentHintWord ?? null,
    currentHintNumber: game.currentHintNumber ?? null,
    hintSubmittedAt: game.hintSubmittedAt ?? null,
    phase: game.phase ?? "spymaster",
    phaseStartedAt: game.phaseStartedAt ?? game.turnStartedAt ?? game.createdAt,
    turnStartedAt: game.turnStartedAt ?? game.createdAt,
    turnEndsAt:
      game.status === "active"
        ? (game.turnEndsAt ??
          calculateTurnEndsAt(game, room.settings) ??
          null)
        : null,
    hintHistory: game.hintHistory ?? [],
    rounds: game.rounds ?? [],
    selectedCardId: game.selectedCardId ?? null,
    selectedByPlayerId: game.selectedByPlayerId ?? null,
    selectedAt: game.selectedAt ?? null,
    pendingSelections: game.pendingSelections ?? [],
    winningTeam: game.winningTeam ?? null,
    completionReason: game.completionReason ?? null,
    completedAt: game.completedAt ?? null,
    createdAt: game.createdAt,
    updatedAt: game.updatedAt,
    role: viewerRole,
  });
}

export async function createGame(
  input: CreateGameInput,
): Promise<CreateGameResult> {
  const room = await RoomModel.findOne({
    roomCode: input.roomCode.toUpperCase(),
  }).exec();
  if (!room) {
    throw new Error("Room not found.");
  }

  const startingTeam = createStartingTeam();
  const words = await getWordPoolForGame(
    room.settings.language ?? "fa",
    room.settings.wordPack === "custom"
      ? (room.settings.customWords ?? [])
      : [],
  );
  if (words.length < BOARD_SIZE) {
    throw new Error("Not enough words available for the requested game board.");
  }

  const selectedWords = shuffleCards(words).slice(0, BOARD_SIZE);
  const board = buildGameBoard(selectedWords, startingTeam);

  const existingGame = await gameRepository.findByRoomId(room._id.toString());
  if (existingGame) {
    return { game: existingGame, room };
  }

  const phaseStartedAt = new Date();
  const initialGameState = {
    status: "active" as const,
    phase: "spymaster" as const,
    phaseStartedAt,
    turnStartedAt: phaseStartedAt,
    hintSubmittedAt: null,
    hintHistory: [],
  };
  const gamePayload: Partial<Game> = {
    roomId: room._id.toString(),
    stateVersion: input.stateVersion ?? 0,
    eventSeq: 0,
    status: initialGameState.status as GameStatus,
    board,
    startingTeam,
    currentTurn: startingTeam,
    remainingGuesses: 0,
    ...getRemainingCardCounts(board),
    currentHintWord: null,
    currentHintNumber: null,
    hintSubmittedAt: null,
    phase: initialGameState.phase,
    phaseStartedAt,
    turnStartedAt: phaseStartedAt,
    turnEndsAt: calculateTurnEndsAt(initialGameState, room.settings),
    theme: room.settings.theme ?? "classic",
    hintHistory: [],
    selectedCardId: null,
    selectedByPlayerId: null,
    selectedAt: null,
    winningTeam: null,
    completionReason: null,
    completedAt: null,
  };

  const game = await gameRepository.create(gamePayload);
  room.status = "playing" as RoomStatus;
  await room.save();

  return { game, room };
}
