import type { UpdateQuery } from "mongoose";

import { GameModel, type GameDocument } from "../models/game.model.js";
import type { Game } from "../../../shared/src/types/game.js";
import { randomUUID } from "node:crypto";

export interface GameRepository {
  create(game: Partial<Game>): Promise<GameDocument>;
  findById(id: string): Promise<GameDocument | null>;
  findByRoomId(roomId: string): Promise<GameDocument | null>;
  update(
    id: string,
    update: UpdateQuery<GameDocument>,
    expectedUpdatedAt?: Date,
  ): Promise<GameDocument | null>;
}

export const gameRepository: GameRepository = {
  async create(game) {
    return GameModel.create(game);
  },

  async findById(id) {
    return GameModel.findById(id).exec();
  },

  async findByRoomId(roomId) {
    return GameModel.findOne({ roomId }).exec();
  },

  async update(id, update, expectedUpdatedAt) {
    const filter = expectedUpdatedAt
      ? { _id: id, updatedAt: expectedUpdatedAt }
      : { _id: id };
    return GameModel.findOneAndUpdate(
      filter,
      {
        ...update,
        ...(update.currentTurn !== undefined ||
        update.phase !== undefined ||
        update.status !== undefined
          ? { turnId: randomUUID() }
          : {}),
        $inc: {
          ...(update.$inc ?? {}),
          stateVersion: 1,
        },
        updatedAt: new Date(),
      },
      { returnDocument: "after", timestamps: false },
    ).exec();
  },
};
