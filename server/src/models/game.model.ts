import { Schema, model, type Document, type Model } from "mongoose";
import { randomUUID } from "node:crypto";

import type {
  Game,
  Card,
  CardColor,
  GameEffect,
  GameStatus,
  Turn,
} from "../../../shared/src/types/game.js";

export interface GameDocument extends Omit<Game, "id">, Document {}

const cardSchema = new Schema<Card>(
  {
    word: {
      type: String,
      required: true,
      trim: true,
    },
    color: {
      type: String,
      enum: ["red", "blue", "neutral", "assassin"],
      default: null,
    },
    revealed: {
      type: Boolean,
      required: true,
      default: false,
    },
  },
  { _id: false },
);

const gameEffectSchema = new Schema<GameEffect>(
  {
    seq: { type: Number, required: true },
    type: {
      type: String,
      enum: ["clue_given", "card_revealed", "turn_switched", "game_finished"],
      required: true,
    },
    team: { type: String, enum: ["red", "blue"] },
    cardColor: {
      type: String,
      enum: ["red", "blue", "neutral", "assassin"],
    },
    reason: { type: String },
    soundCue: {
      key: {
        type: String,
        enum: [
          "red_win",
          "blue_win",
          "assassin",
          "correct_guess",
          "opponent_card",
          "neutral_card",
        ],
        required: true,
      },
      team: { type: String, enum: ["red", "blue"] },
    },
  },
  { _id: false },
);

const gameSchema = new Schema<GameDocument>(
  {
    roomId: {
      type: String,
      required: true,
      index: true,
    },
    gameId: {
      type: String,
      required: true,
      default: randomUUID,
      index: true,
    },
    turnId: {
      type: String,
      required: true,
      default: randomUUID,
    },
    theme: {
      type: String,
      enum: ["classic", "persian", "meme"],
      default: "classic",
    },
    stateVersion: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    eventSeq: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    lastEffect: { type: gameEffectSchema, default: undefined },
    status: {
      type: String,
      enum: ["active", "finished"],
      required: true,
      default: "active",
    },
    board: {
      type: [cardSchema],
      required: true,
      default: [],
    },
    startingTeam: {
      type: String,
      enum: ["red", "blue"],
      required: true,
    },
    currentTurn: {
      type: String,
      enum: ["red", "blue"],
      required: true,
    },
    remainingGuesses: {
      type: Number,
      required: true,
      default: 0,
    },
    redCardsRemaining: {
      type: Number,
      required: true,
      default: 0,
    },
    blueCardsRemaining: {
      type: Number,
      required: true,
      default: 0,
    },
    currentHintWord: {
      type: String,
      default: null,
      trim: true,
    },
    currentHintNumber: {
      type: Number,
      default: null,
    },
    hintSubmittedAt: {
      type: Date,
      default: null,
    },
    phase: {
      type: String,
      enum: ["spymaster", "operatives"],
      default: "spymaster",
    },
    phaseStartedAt: {
      type: Date,
      default: Date.now,
    },
    turnStartedAt: {
      type: Date,
      default: Date.now,
    },
    turnEndsAt: {
      type: Date,
      default: null,
    },
    hintHistory: {
      type: [
        {
          word: { type: String, required: true, trim: true },
          number: { type: Number, required: true },
          team: { type: String, enum: ["red", "blue"], required: true },
          submittedAt: { type: Date, required: true },
        },
      ],
      default: [],
    },
    rounds: {
      type: [
        {
          id: { type: String, required: true },
          team: { type: String, enum: ["red", "blue"], required: true },
          hint: {
            word: { type: String, required: true, trim: true },
            number: { type: Number, required: true },
            team: { type: String, enum: ["red", "blue"], required: true },
            submittedAt: { type: Date, required: true },
            playerId: { type: String, default: null },
          },
          guesses: {
            type: [
              {
                word: { type: String, required: true, trim: true },
                cardIndex: { type: Number, required: true },
                playerId: { type: String, default: null },
                correct: { type: Boolean, required: true },
                revealedAt: { type: Date, required: true },
              },
            ],
            default: [],
          },
          passes: {
            type: [
              {
                playerId: { type: String, default: null },
                passedAt: { type: Date, required: true },
              },
            ],
            default: [],
          },
        },
      ],
      default: [],
    },
    selectedCardId: {
      type: String,
      default: null,
    },
    selectedByPlayerId: {
      type: String,
      default: null,
    },
    selectedAt: {
      type: Date,
      default: null,
    },
    pendingSelections: {
      type: [
        {
          cardId: { type: String, required: true },
          playerId: { type: String, required: true },
          selectedAt: { type: Date, required: true },
        },
      ],
      default: [],
    },
    winningTeam: {
      type: String,
      enum: ["red", "blue"],
      default: null,
    },
    completionReason: {
      type: String,
      enum: [
        "all-red-cards-revealed",
        "all-blue-cards-revealed",
        "assassin-revealed",
      ],
      default: null,
    },
    completedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

export const GameModel: Model<GameDocument> = model<GameDocument>(
  "Game",
  gameSchema,
);
