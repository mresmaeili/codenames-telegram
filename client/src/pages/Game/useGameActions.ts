import type { Socket } from "socket.io-client";
import type { GameView } from "@/../shared/src/types/game";
import type { Room } from "@/../shared/src/types/room";
import { createRoomMutationMetadata } from "@/socket/mutationMetadata";
import type {
  GameHintPayload,
  GamePassPayload,
  GameTakePayload,
  GameSelectPayload,
  GameStateSnapshot,
} from "@/../shared/src/types/socket";
import { useEffect, useRef } from "react";

interface PendingSelection {
  gameId: string;
  cardId: string;
  expectedVersion: number;
  turnId: string;
  actionId: string;
}

interface GameActionError {
  code?: string;
  message?: string;
  snapshot?: unknown;
}

interface UseGameActionsInput {
  socket: Socket | null;
  roomCode: string;
  telegramId?: number;
  room: Room | null;
  game: GameView | null;
  canManagePlayers: boolean;
  canSubmitHint: boolean;
  canSelectCard: boolean;
  canPassTurn: boolean;
  canTakeTurn: boolean;
  hintSubmitting: boolean;
  setHintSubmitting: (value: boolean) => void;
  setHintMessage: (message: string | null) => void;
  setHintDraft: (draft: { word: string; number: string }) => void;
  setSelectedHintCardIds: (ids: Set<number>) => void;
  onOptimisticRoomUpdate: (room: Room, targetTelegramId: number) => void;
  onRoleAssignmentError: (message: string) => void;
  onGameUpdated?: () => void | Promise<void>;
}

export function useGameActions({
  socket,
  roomCode,
  telegramId,
  room,
  game,
  canManagePlayers,
  canSubmitHint,
  canSelectCard,
  canPassTurn,
  canTakeTurn,
  hintSubmitting,
  setHintSubmitting,
  setHintMessage,
  setHintDraft,
  setSelectedHintCardIds,
  onOptimisticRoomUpdate,
  onRoleAssignmentError,
  onGameUpdated,
}: UseGameActionsInput) {
  const pendingRef = useRef(new Set<string>());
  const gameRef = useRef(game);
  const pendingSelectionRef = useRef<PendingSelection | null>(null);
  gameRef.current = game;

  useEffect(() => {
    const pending = pendingSelectionRef.current;
    if (
      pending &&
      game &&
      (game.gameId ?? game.id ?? game.roomId) === pending.gameId &&
      game.stateVersion > pending.expectedVersion
    ) {
      pendingSelectionRef.current = null;
    }
  }, [game]);

  function beginAction(actionId: string): (() => void) | null {
    if (pendingRef.current.has(actionId)) return null;
    pendingRef.current.add(actionId);
    const timeout = window.setTimeout(() => {
      pendingRef.current.delete(actionId);
    }, 10000);
    return () => {
      window.clearTimeout(timeout);
      pendingRef.current.delete(actionId);
    };
  }

  function mutationMetadata(expectedVersion?: number) {
    const currentGame = gameRef.current;
    return {
      expectedVersion: expectedVersion ?? currentGame?.stateVersion ?? 0,
      actionId: crypto.randomUUID(),
      turnId: currentGame?.turnId ?? "",
    };
  }

  function expectedVersionAfterPendingSelection(
    currentGame: NonNullable<typeof game>,
  ): number {
    const pending = pendingSelectionRef.current;
    const currentGameId =
      currentGame.gameId ?? currentGame.id ?? currentGame.roomId;
    if (
      pending?.gameId === currentGameId &&
      pending.turnId === currentGame.turnId &&
      currentGame.stateVersion <= pending.expectedVersion
    ) {
      return pending.expectedVersion + 1;
    }
    return currentGame.stateVersion;
  }

  function emitError(): void {
    setHintMessage("Socket connection is unavailable.");
  }

  function submitHint(word: string, numberText: string): void {
    const currentGame = gameRef.current;
    if (!currentGame || telegramId === undefined || hintSubmitting) return;

    const number = Number(numberText);
    if (!canSubmitHint || !Number.isInteger(number) || number <= 0) {
      setHintMessage("Hint number must be a positive integer.");
      return;
    }
    if (!socket) {
      emitError();
      return;
    }

    const metadata = mutationMetadata();
    const finish = beginAction(metadata.actionId);
    if (!finish) return;
    setHintSubmitting(true);
    setHintMessage(null);
    const payload: GameHintPayload = {
      gameId: currentGame.id ?? currentGame.roomId,
      roomCode: roomCode.toUpperCase(),
      telegramId,
      ...metadata,
      word: word.trim(),
      number,
    };
    socket.emit("game:hint", payload, (error?: { message?: string }) => {
      finish();
      setHintSubmitting(false);
      if (error?.message) {
        setHintMessage(error.message);
        return;
      }
      setHintMessage("Hint submitted.");
    });
    setHintDraft({ word: "", number: "" });
    setSelectedHintCardIds(new Set());
  }

  function selectCard(cardIndex: number): void {
    const currentGame = gameRef.current;
    if (!currentGame || telegramId === undefined || !canSelectCard) {
      return;
    }
    if (!socket) {
      emitError();
      return;
    }

    const expectedVersion = expectedVersionAfterPendingSelection(currentGame);
    const metadata = mutationMetadata(expectedVersion);
    const payload: GameSelectPayload = {
      gameId: currentGame.id ?? currentGame.roomId,
      roomCode: roomCode.toUpperCase(),
      telegramId,
      ...metadata,
      cardId: String(cardIndex),
      confirm: false,
    };
    const gameId = currentGame.gameId ?? currentGame.id ?? currentGame.roomId;
    pendingSelectionRef.current = {
      gameId,
      cardId: payload.cardId,
      expectedVersion,
      turnId: payload.turnId,
      actionId: payload.actionId,
    };
    const finish = beginAction(metadata.actionId);
    if (!finish) return;
    socket.emit("game:select", payload, (error?: GameActionError) => {
      finish();
      if (!error?.message) return;
      if (pendingSelectionRef.current?.actionId === payload.actionId) {
        pendingSelectionRef.current = null;
      }
      setHintMessage(error.message);
      void onGameUpdated?.();
    });
  }

  function confirmSelection(cardId?: string): void {
    const currentGame = gameRef.current;
    const selectedCardId = cardId ?? currentGame?.selectedCardId;
    if (!currentGame || telegramId === undefined || selectedCardId == null) {
      return;
    }
    if (!socket) {
      emitError();
      return;
    }

    const metadata = mutationMetadata(
      expectedVersionAfterPendingSelection(currentGame),
    );
    const payload: GameSelectPayload = {
      gameId: currentGame.id ?? currentGame.roomId,
      roomCode: roomCode.toUpperCase(),
      telegramId,
      ...metadata,
      cardId: selectedCardId,
      confirm: true,
    };
    const sendConfirm = (
      confirmPayload: GameSelectPayload,
      retried = false,
    ): void => {
      const finish = beginAction(confirmPayload.actionId);
      if (!finish) return;
      socket.emit("game:select", confirmPayload, (error?: GameActionError) => {
        finish();
        if (error?.message) {
          const retryVersion =
            error.code === "STALE_STATE" && !retried
              ? getConfirmRetryVersion(
                  error.snapshot,
                  confirmPayload,
                  telegramId,
                  selectedCardId,
                )
              : null;
          if (retryVersion) {
            sendConfirm(
              {
                ...confirmPayload,
                ...retryVersion,
                actionId: crypto.randomUUID(),
              },
              true,
            );
            return;
          }
          setHintMessage(error.message);
          if (error.code === "STALE_STATE") void onGameUpdated?.();
        }
      });
    };
    sendConfirm(payload);
  }

  function passTurn(): void {
    const currentGame = gameRef.current;
    if (!currentGame || telegramId === undefined || !canPassTurn) {
      return;
    }
    if (!socket) {
      emitError();
      return;
    }

    const metadata = mutationMetadata();
    const payload: GamePassPayload = {
      gameId: currentGame.id ?? currentGame.roomId,
      roomCode: roomCode.toUpperCase(),
      telegramId,
      ...metadata,
    };
    const finish = beginAction(payload.actionId);
    if (!finish) return;
    socket.emit("game:pass", payload, (error?: { message?: string }) => {
      finish();
      if (error?.message) setHintMessage(error.message);
    });
  }

  function takeTurn(): void {
    const currentGame = gameRef.current;
    if (!currentGame || telegramId === undefined || !canTakeTurn) {
      return;
    }
    if (!socket) {
      emitError();
      return;
    }

    const metadata = mutationMetadata();
    const payload: GameTakePayload = {
      gameId: currentGame.id ?? currentGame.roomId,
      roomCode: roomCode.toUpperCase(),
      telegramId,
      ...metadata,
    };
    const finish = beginAction(payload.actionId);
    if (!finish) return;
    socket.emit("game:take", payload, (error?: { message?: string }) => {
      finish();
      if (error?.message) setHintMessage(error.message);
    });
  }

  function assignPlayer(
    targetTelegramId: number,
    team: "blue" | "red" | null,
    role: "operative" | "spymaster",
  ): void {
    const currentGame = gameRef.current;
    if (
      !socket ||
      !room ||
      telegramId === undefined ||
      !canManagePlayers
    ) {
      return;
    }

    const optimisticRoom: Room = {
      ...room,
      stateVersion: room.stateVersion + 1,
      players: room.players.map((player) =>
        player.telegramId === targetTelegramId
          ? { ...player, team, role }
          : player,
      ),
    };
    onOptimisticRoomUpdate(optimisticRoom, targetTelegramId);

    socket.emit(
      "room:assignPlayer",
      {
        roomCode: room.roomCode,
        actorTelegramId: telegramId,
        targetTelegramId,
        team,
        role,
        ...createRoomMutationMetadata(room, currentGame),
      },
      (response?: { error?: string }) => {
        if (response?.error) onRoleAssignmentError(response.error);
      },
    );
  }

  return {
    submitHint,
    selectCard,
    confirmSelection,
    passTurn,
    takeTurn,
    assignPlayer,
  };
}

function getConfirmRetryVersion(
  value: unknown,
  payload: GameSelectPayload,
  telegramId: number,
  cardId: string,
): Pick<GameSelectPayload, "expectedVersion" | "turnId"> | null {
  if (!value || typeof value !== "object") return null;
  const snapshot = value as GameStateSnapshot;
  const game = snapshot.game;
  const room = snapshot.room;
  if (!game || !room || !Array.isArray(room.players)) return null;

  const snapshotGameId = game.gameId ?? game.id ?? game.roomId;
  const playerId = room.players.find(
    (player) => player.telegramId === telegramId,
  )?.userId;
  if (
    snapshotGameId !== payload.gameId ||
    game.turnId !== payload.turnId ||
    game.selectedCardId !== cardId ||
    game.selectedByPlayerId !== playerId ||
    typeof game.turnId !== "string"
  ) {
    return null;
  }

  return {
    expectedVersion: game.stateVersion,
    turnId: game.turnId,
  };
}
