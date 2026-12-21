import type { Room } from "../../../shared/src/types/room";
import type { GameView } from "../../../shared/src/types/game";

export function createRoomMutationMetadata(
  room: Room | null,
  game?: GameView | null,
) {
  const stateVersion = room?.stateVersion ?? 0;
  return {
    expectedVersion: stateVersion,
    actionId: crypto.randomUUID(),
    turnId: game?.turnId ?? `room-${stateVersion}`,
  };
}
