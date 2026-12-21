export interface GameStateVersion {
  gameId: string;
  stateVersion: number;
  roomStateVersion?: number;
}

export function shouldApplyGameState(
  latest: GameStateVersion,
  incoming: GameStateVersion,
): boolean {
  if (latest.gameId !== incoming.gameId) return true;
  if (incoming.stateVersion !== latest.stateVersion) {
    return incoming.stateVersion > latest.stateVersion;
  }
  return (
    (incoming.roomStateVersion ?? latest.roomStateVersion ?? 0) >=
    (latest.roomStateVersion ?? 0)
  );
}
