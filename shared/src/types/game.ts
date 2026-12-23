import type { GameTheme } from "./theme.js";

export type CardColor = "red" | "blue" | "neutral" | "assassin";
export type GameStatus = "active" | "finished";
export type Turn = "red" | "blue";
export type GamePhase = "spymaster" | "operatives";
export type GameCompletionReason =
  | "all-red-cards-revealed"
  | "all-blue-cards-revealed"
  | "assassin-revealed";

export type GameSoundCue =
  | { key: "red_win" | "blue_win" }
  | { key: "assassin"; team: Turn }
  | {
      key: "correct_guess" | "opponent_card" | "neutral_card";
      team: Turn;
    };

export interface GameEffect {
  seq: number;
  type: "clue_given" | "card_revealed" | "turn_switched" | "game_finished";
  team?: Turn;
  cardColor?: CardColor;
  reason?: string;
  soundCue?: GameSoundCue;
}

export interface Card {
  word: string;
  color: CardColor | null;
  revealed: boolean;
}

export interface HintEntry {
  word: string;
  number: number;
  team: Turn;
  submittedAt: Date;
  playerId?: string | null;
}

export interface GameGuess {
  word: string;
  cardIndex: number;
  playerId: string | null;
  correct: boolean;
  revealedAt: Date;
}

export interface GamePass {
  playerId: string | null;
  passedAt: Date;
}

export interface PendingSelection {
  cardId: string;
  playerId: string;
  selectedAt: Date;
}

export interface GameRound {
  id: string;
  team: Turn;
  hint: HintEntry;
  guesses: GameGuess[];
  passes?: GamePass[];
}

export interface PublicCard {
  word: string;
  revealed: boolean;
  color: CardColor | null;
}

export interface SpymasterCard extends PublicCard {
  color: CardColor;
}

export interface Game {
  theme?: GameTheme;
  id?: string;
  gameId?: string;
  turnId?: string;
  roomId: string;
  stateVersion: number;
  eventSeq?: number;
  lastEffect?: GameEffect;
  status: GameStatus;
  board: Card[];
  startingTeam: Turn;
  currentTurn: Turn;
  remainingGuesses: number;
  redCardsRemaining: number;
  blueCardsRemaining: number;
  currentHintWord: string | null;
  currentHintNumber: number | null;
  hintSubmittedAt: Date | null;
  phase?: GamePhase;
  phaseStartedAt?: Date | null;
  turnStartedAt?: Date | null;
  turnEndsAt?: Date | null;
  hintHistory: HintEntry[];
  rounds?: GameRound[];
  selectedCardId: string | null;
  selectedByPlayerId: string | null;
  selectedAt: Date | null;
  pendingSelections?: PendingSelection[];
  winningTeam?: Turn | null;
  completionReason?: GameCompletionReason | null;
  completedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface GameViewBase {
  theme: GameTheme;
  id?: string;
  gameId?: string;
  turnId?: string;
  roomId: string;
  stateVersion: number;
  eventSeq: number;
  lastEffect?: GameEffect;
  status: GameStatus;
  board: PublicCard[] | SpymasterCard[];
  startingTeam: Turn;
  currentTurn: Turn;
  remainingGuesses: number;
  redCardsRemaining: number;
  blueCardsRemaining: number;
  currentHintWord: string | null;
  currentHintNumber: number | null;
  hintSubmittedAt: Date | null;
  phase?: GamePhase;
  phaseStartedAt?: Date | null;
  turnStartedAt?: Date | null;
  turnEndsAt?: Date | null;
  hintHistory: HintEntry[];
  rounds?: GameRound[];
  selectedCardId: string | null;
  selectedByPlayerId: string | null;
  selectedAt: Date | null;
  pendingSelections?: PendingSelection[];
  winningTeam?: Turn | null;
  completionReason?: GameCompletionReason | null;
  completedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
  role: "operative" | "spymaster";
}

export interface OperativeGameView extends GameViewBase {
  board: PublicCard[];
  role: "operative";
}

export interface SpymasterGameView extends GameViewBase {
  board: SpymasterCard[];
  role: "spymaster";
}

export type GameView = OperativeGameView | SpymasterGameView;
