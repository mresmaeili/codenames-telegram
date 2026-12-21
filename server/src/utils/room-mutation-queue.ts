export class DuplicateActionError extends Error {
  constructor() {
    super("This action has already been processed.");
    this.name = "DuplicateActionError";
  }
}

const RECENT_ACTION_LIMIT = 256;
const roomTails = new Map<string, Promise<void>>();
const recentActions = new Map<string, string[]>();

export async function serializeRoomMutation<T>(
  roomCode: string,
  actionId: string | undefined,
  mutation: () => Promise<T>,
): Promise<T> {
  const key = roomCode.trim().toUpperCase();
  const previous = roomTails.get(key) ?? Promise.resolve();
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const current = previous.then(() => gate);
  roomTails.set(key, current);

  await previous;
  try {
    if (actionId && (recentActions.get(key) ?? []).includes(actionId)) {
      throw new DuplicateActionError();
    }

    const result = await mutation();
    if (actionId) {
      const actions = recentActions.get(key) ?? [];
      actions.push(actionId);
      recentActions.set(key, actions.slice(-RECENT_ACTION_LIMIT));
    }
    return result;
  } finally {
    release();
    if (roomTails.get(key) === current) {
      roomTails.delete(key);
    }
  }
}

export function clearRoomMutationState(roomCode: string): void {
  const key = roomCode.trim().toUpperCase();
  recentActions.delete(key);
  roomTails.delete(key);
}
