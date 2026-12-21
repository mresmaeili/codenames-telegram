import type { Socket } from "socket.io-client";
import type { GameView } from "@/../shared/src/types/game";
import type {
  GameHintPayload,
  GamePassPayload,
  GameSelectPayload,
} from "@/../shared/src/types/socket";
import { useRef } from "react";

interface UseGameActionsInput {
  socket: Socket | null;
  roomCode: string;
  telegramId?: number;
  game: GameView | null;
  canSubmitHint: boolean;
  canSelectCard: boolean;
  canPassTurn: boolean;
  canTakeTurn: boolean;
  secondsRemaining: number | null;
  hintSubmitting: boolean;
  setHintSubmitting: (value: boolean) => void;
  setHintMessage: (message: string | null) => void;
  setHintDraft: (draft: { word: string; number: string }) => void;
  setSelectedHintCardIds: (ids: Set<number>) => void;
  onGameUpdated?: () => void | Promise<void>;
}

export function useGameActions({
  socket,
  roomCode,
  telegramId,
  game,
  canSubmitHint,
  canSelectCard,
  canPassTurn,
  canTakeTurn,
  secondsRemaining,
  hintSubmitting,
  setHintSubmitting,
  setHintMessage,
  setHintDraft,
  setSelectedHintCardIds,
  onGameUpdated,
}: UseGameActionsInput) {
  const pendingRef = useRef(new Set<string>());

  function beginAction(actionId: string): (() => void) | null {
    if (pendingRef.current.size > 0) return null;
    pendingRef.current.add(actionId);
    const timeout = window.setTimeout(() => {
      pendingRef.current.delete(actionId);
    }, 10000);
    return () => {
      window.clearTimeout(timeout);
      pendingRef.current.delete(actionId);
    };
  }

  function mutationMetadata() {
    return {
      expectedVersion: game?.stateVersion ?? 0,
      actionId: crypto.randomUUID(),
      turnId: game?.turnId ?? "",
    };
  }

  function emitError(): void {
    setHintMessage("Socket connection is unavailable.");
  }

  function submitHint(word: string, numberText: string): void {
    if (!game || telegramId === undefined || hintSubmitting) return;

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
      gameId: game.id ?? game.roomId,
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
    if (!game || telegramId === undefined || !canSelectCard || hintSubmitting) {
      return;
    }
    if (!socket) {
      emitError();
      return;
    }

    const metadata = mutationMetadata();
    const payload: GameSelectPayload = {
      gameId: game.id ?? game.roomId,
      roomCode: roomCode.toUpperCase(),
      telegramId,
      ...metadata,
      cardId: String(cardIndex),
      confirm: false,
    };
    const finish = beginAction(metadata.actionId);
    if (!finish) return;
    socket.emit("game:select", payload, (error?: { message?: string }) => {
      finish();
      if (!error?.message) return;
      setHintMessage(error.message);
      void onGameUpdated?.();
    });
  }

  function confirmSelection(cardId?: string): void {
    const selectedCardId = cardId ?? game?.selectedCardId;
    if (!game || telegramId === undefined || selectedCardId === null) {
      return;
    }
    if (!socket) {
      emitError();
      return;
    }

    const metadata = mutationMetadata();
    const payload: GameSelectPayload = {
      gameId: game.id ?? game.roomId,
      roomCode: roomCode.toUpperCase(),
      telegramId,
      ...metadata,
      cardId: selectedCardId,
      confirm: true,
    };
    const finish = beginAction(metadata.actionId);
    if (!finish) return;
    socket.emit("game:select", payload, (error?: { message?: string }) => {
      finish();
      if (error?.message) {
        setHintMessage(error.message);
        return;
      }

      void onGameUpdated?.();
    });
  }

  function passTurn(): void {
    if (
      !game ||
      telegramId === undefined ||
      !canPassTurn ||
      hintSubmitting ||
      secondsRemaining === 0
    ) {
      return;
    }
    if (!socket) {
      emitError();
      return;
    }

    const metadata = mutationMetadata();
    const payload: GamePassPayload = {
      gameId: game.id ?? game.roomId,
      roomCode: roomCode.toUpperCase(),
      telegramId,
      ...metadata,
      timeout: secondsRemaining !== null && secondsRemaining <= 0,
    };
    const finish = beginAction(payload.actionId);
    if (!finish) return;
    socket.emit("game:pass", payload, (error?: { message?: string }) => {
      finish();
      if (error?.message) setHintMessage(error.message);
    });
  }

  function takeTurn(): void {
    if (
      !game ||
      telegramId === undefined ||
      !canTakeTurn ||
      secondsRemaining === 0
    ) {
      return;
    }
    if (!socket) {
      emitError();
      return;
    }

    const metadata = mutationMetadata();
    const payload: GamePassPayload = {
      gameId: game.id ?? game.roomId,
      roomCode: roomCode.toUpperCase(),
      telegramId,
      ...metadata,
      timeout: true,
    };
    const finish = beginAction(payload.actionId);
    if (!finish) return;
    socket.emit("game:pass", payload, (error?: { message?: string }) => {
      finish();
      if (error?.message) setHintMessage(error.message);
    });
  }

  return {
    submitHint,
    selectCard,
    confirmSelection,
    passTurn,
    takeTurn,
  };
}
