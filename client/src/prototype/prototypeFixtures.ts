import type {
  Card,
  CardColor,
  GamePhase,
  GameView,
  Turn,
} from "../../../shared/src/types/game.js";
import type { Room, RoomPlayer } from "../../../shared/src/types/room.js";

const colors: CardColor[] = [
  ...Array<CardColor>(9).fill("red"),
  ...Array<CardColor>(8).fill("blue"),
  ...Array<CardColor>(7).fill("neutral"),
  "assassin",
];

export const prototypePlayers: RoomPlayer[] = [
  {
    userId: "prototype-red-spymaster",
    telegramId: 101,
    displayName: "Red cluegiver",
    team: "red",
    role: "spymaster",
    joinedAt: new Date("2026-01-01T00:00:00.000Z"),
    presence: "online",
  },
  {
    userId: "prototype-red-operative",
    telegramId: 102,
    displayName: "Red operative",
    team: "red",
    role: "operative",
    joinedAt: new Date("2026-01-01T00:01:00.000Z"),
    presence: "online",
  },
  {
    userId: "prototype-blue-spymaster",
    telegramId: 201,
    displayName: "Blue cluegiver",
    team: "blue",
    role: "spymaster",
    joinedAt: new Date("2026-01-01T00:02:00.000Z"),
    presence: "online",
  },
  {
    userId: "prototype-blue-operative",
    telegramId: 202,
    displayName: "Blue operative",
    team: "blue",
    role: "operative",
    joinedAt: new Date("2026-01-01T00:03:00.000Z"),
    presence: "online",
  },
];

export function createPrototypeRoom(): Room {
  const ownerId = 101;
  return {
    id: "prototype-room",
    stateVersion: 12,
    roomCode: "DEMO42",
    ownerId,
    ownerIds: [ownerId],
    players: prototypePlayers,
    status: "waiting",
    settings: {
      theme: "classic",
      maxPlayers: 16,
      allowSpectators: true,
      privateRoom: false,
      gameMode: "standard",
      timer: "60",
      spymasterTimer: 60,
      operativeTimer: 60,
      firstClueBonus: 0,
      language: "en",
      wordPack: "classic",
    },
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  };
}

interface PrototypeGameOptions {
  role: "operative" | "spymaster";
  currentTurn: Turn;
  phase: GamePhase;
  hasHint: boolean;
  selectedCardIndex?: number | null;
  finished?: boolean;
  gameNumber?: number;
}

export function createPrototypeGame({
  role,
  currentTurn,
  phase,
  hasHint,
  selectedCardIndex = null,
  finished = false,
  gameNumber = 1,
}: PrototypeGameOptions): GameView {
  const revealedIndexes = finished
    ? new Set(colors.map((_, index) => index))
    : new Set([0, 24]);
  const board: Card[] = colors.map((_, index) => {
    const colorIndex = (index * 7) % colors.length;
    return {
      word: `CARD ${String(index + 1).padStart(2, "0")}`,
      color: colors[colorIndex] ?? "neutral",
      revealed: revealedIndexes.has(index),
    };
  });
  const remainingGuesses = hasHint ? (selectedCardIndex === null ? 3 : 2) : 0;
  const common = {
    id: `prototype-game-${gameNumber}`,
    gameId: `prototype-game-${gameNumber}`,
    turnId: `prototype-turn-${currentTurn}-${phase}`,
    roomId: "prototype-room",
    theme: "classic" as const,
    stateVersion: gameNumber * 10 + (selectedCardIndex === null ? 1 : 2),
    eventSeq: 0,
    status: finished ? ("finished" as const) : ("active" as const),
    startingTeam: "red" as const,
    currentTurn,
    remainingGuesses: finished ? 0 : remainingGuesses,
    redCardsRemaining: board.filter(
      (card) => card.color === "red" && !card.revealed,
    ).length,
    blueCardsRemaining: board.filter(
      (card) => card.color === "blue" && !card.revealed,
    ).length,
    currentHintWord: hasHint ? "ORCHARD" : null,
    currentHintNumber: hasHint ? 2 : null,
    hintSubmittedAt: hasHint ? new Date("2026-01-01T00:04:00.000Z") : null,
    phase,
    phaseStartedAt: new Date("2026-01-01T00:04:00.000Z"),
    turnStartedAt: new Date("2026-01-01T00:03:00.000Z"),
    turnEndsAt: finished ? null : new Date(Date.now() + 60_000),
    hintHistory: hasHint
      ? [
          {
            word: "ORCHARD",
            number: 2,
            team: currentTurn,
            submittedAt: new Date("2026-01-01T00:04:00.000Z"),
            playerId:
              currentTurn === "red"
                ? "prototype-red-spymaster"
                : "prototype-blue-spymaster",
          },
        ]
      : [],
    rounds: [],
    selectedCardId:
      selectedCardIndex === null ? null : String(selectedCardIndex),
    selectedByPlayerId:
      selectedCardIndex === null ? null : "prototype-red-operative",
    selectedAt:
      selectedCardIndex === null
        ? null
        : new Date("2026-01-01T00:05:00.000Z"),
    pendingSelections:
      selectedCardIndex === null
        ? []
        : [
            {
              cardId: String(selectedCardIndex),
              playerId: "prototype-red-operative",
              selectedAt: new Date("2026-01-01T00:05:00.000Z"),
            },
          ],
    winningTeam: finished ? ("red" as const) : null,
    completionReason: finished
      ? ("all-red-cards-revealed" as const)
      : null,
    completedAt: finished ? new Date("2026-01-01T00:06:00.000Z") : null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:06:00.000Z"),
  };

  if (role === "spymaster") {
    return {
      ...common,
      role,
      board: board.map((card) => ({
        word: card.word,
        color: card.color ?? "neutral",
        revealed: card.revealed,
      })),
    };
  }

  return {
    ...common,
    role,
    board: board.map((card) => ({
      word: card.word,
      color: finished || card.revealed ? card.color : null,
      revealed: card.revealed,
    })),
  };
}
