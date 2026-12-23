import { PlayerAdminBadge } from "@/components/PlayerAdminBadge";
import {
  getPlayerPresenceStatus,
  PresenceDot,
} from "@/components/PresenceDot";
import { GameLoadingBar } from "@/components/GameLoadingBar";
import { useEffect, useMemo, useRef, useState } from "react";

import { GameLog, type GameLogEntry } from "./GameLog";
import { TeamPanel } from "./TeamPanel";
import { TeamCardStack } from "./TeamCardStack";
import { SpymasterPanel } from "./SpymasterPanel";
import { TurnBanner } from "./TurnBanner";
import { useGameActions } from "./useGameActions";
import { HintComposer } from "./HintComposer";
import { useGameStateSync } from "./useGameStateSync";
import { useRoomSocketSync } from "./useRoomSocketSync";
import { GameBoardSurface } from "./GameBoardSurface";
import { TurnActionBar } from "./TurnActionBar";
import { GameHeaderBar } from "./GameHeaderBar";
import { PageContainer } from "@/components/PageContainer";
import { StatusPanel } from "@/components/StatusPanel";
import { LoadingSkeleton } from "@/components/LoadingSkeleton";
import { useAuthContext } from "@/context/AuthContext";
import { useLocalPresenceStatus } from "@/hooks/useLocalPresenceStatus";
import { apiUrl } from "@/config/env";
import { useHeaderPopup } from "@/context/HeaderPopupContext";
import { useToast } from "@/context/ToastContext";
import { useAppState } from "@/state/AppStateContext";
import {
  setGameHintMessage,
  setGameHintSubmitting,
  setGameJoinedRoom,
  setGameReconnecting,
  setGameRefreshing,
  setRoomData,
} from "@/state/appActions";
import { getSocketClient } from "@/socket/client";
import { createRoomMutationMetadata } from "@/socket/mutationMetadata";
import { playActionSound, playRevealSoundCue } from "@/lib/sound";
import { hintSpeakerAsset } from "@/lib/hintSpeakerAssets";
import {
  avatarUrlForPlayer,
  avatarUrlForName,
  avatarEmojiForPlayer,
} from "@/lib/avatar";
import type { GameView, HintEntry } from "@/../shared/src/types/game";
import { getRemainingSeconds } from "../../../../shared/src/utils/game-timer.js";
import type { Room } from "@/../shared/src/types/room";
import {
  canPassTurn as canPassTurnForViewer,
  canTakeTurn as canTakeTurnForViewer,
  canSelectCard as canSelectCardForViewer,
  canSubmitHint as canSubmitHintForViewer,
  hasActiveHint as hasActiveHintForGame,
  isActiveRole,
} from "./gameSelectors";

interface GamePageProps {
  roomCode: string;
  onLeave: () => void;
  onReturnToLobby: () => void;
}

interface GamePageState {
  room: Room | null;
  game: GameView | null;
  loading: boolean;
  error: string | null;
}

function GameLoadingState() {
  return (
    <div className="min-h-dvh w-full bg-[#0b69ad]">
      <LoadingSkeleton variant="game" />
    </div>
  );
}

function GameErrorState({
  error,
  onLeave,
}: {
  error: string | null;
  onLeave: () => void;
}) {
  return (
    <PageContainer>
      <div className="space-y-4 rounded-3xl border border-(--app-border) bg-(--app-surface) p-4">
        <StatusPanel
          title="Board unavailable"
          description={
            error ??
            "We could not restore the game state. Please try again in a moment."
          }
          tone="error"
        />
        <button
          type="button"
          onClick={onLeave}
          className="rounded-full border border-(--app-border) px-4 py-2 text-sm font-medium text-(--app-text)"
        >
          Return to lobby
        </button>
      </div>
    </PageContainer>
  );
}

function GameMetaSummary({
  roomSettings,
  spymasterSecondsRemaining,
  operativeSecondsRemaining,
}: {
  roomSettings: Room["settings"] | undefined;
  spymasterSecondsRemaining: number | null;
  operativeSecondsRemaining: number | null;
}) {
  if (!roomSettings) {
    return null;
  }

  return (
    <div className="mb-3 grid grid-cols-2 gap-2 text-xs font-semibold uppercase tracking-[0.12em]">
      <div className="rounded-2xl bg-white/10 px-3 py-2">
        Timer:{" "}
        {roomSettings.timer === "none" ? "Off" : `${roomSettings.timer}s`}
      </div>
      {spymasterSecondsRemaining !== null ? (
        <div className="rounded-2xl bg-white/10 px-3 py-2">
          Cluegiver: {spymasterSecondsRemaining}s
        </div>
      ) : null}
      {operativeSecondsRemaining !== null ? (
        <div className="rounded-2xl bg-white/10 px-3 py-2">
          Operatives: {operativeSecondsRemaining}s
        </div>
      ) : null}
      <div className="rounded-2xl bg-white/10 px-3 py-2">
        Language: {roomSettings.language}
      </div>
      <div className="rounded-2xl bg-white/10 px-3 py-2">
        Pack: {roomSettings.wordPack}
      </div>
    </div>
  );
}

function RoomSettingsPopupContent({
  room,
  isRoomOwner,
  onClose,
  onResetTeams,
  onShuffleTeams,
}: {
  room: Room;
  isRoomOwner: boolean;
  onClose: () => void;
  onResetTeams: () => void;
  onShuffleTeams: () => void;
}) {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="text-xs uppercase tracking-[0.24em] text-(--app-muted)">
          Room settings
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-full border border-(--app-border) px-3 py-1 text-sm"
        >
          Close
        </button>
      </div>
      <div className="rounded-[22px] bg-black px-4 py-4">
        <p className="text-center text-base font-black text-white">
          Players in the room
        </p>
        <div className="mt-3 flex flex-wrap justify-center gap-3">
          {room.players.map((roomPlayer) => {
            const presenceStatus = getPlayerPresenceStatus(roomPlayer);
            return (
              <div
                key={roomPlayer.userId}
                className="flex w-16 flex-col items-center gap-1"
              >
                <span className="relative">
                  <img
                    src={avatarUrlForPlayer(roomPlayer)}
                    alt={roomPlayer.displayName}
                    className={`h-11 w-11 rounded-full border-2 border-white object-cover ${presenceStatus === "offline" ? "opacity-60" : ""}`}
                  />
                  <PresenceDot
                    status={presenceStatus}
                    className="border-white"
                  />
                  <PlayerAdminBadge
                    isAdmin={room.ownerIds.includes(roomPlayer.telegramId)}
                    className="text-sm"
                  />
                </span>
                <span className="max-w-16 truncate rounded-sm bg-white/15 px-1 text-[10px] font-bold text-white">
                  {roomPlayer.displayName}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {isRoomOwner ? (
        <div className="space-y-3">
          <div className="flex gap-3">
            <button
              type="button"
              onClick={onResetTeams}
              className="flex-1 rounded-full border border-(--app-border) px-4 py-2 text-sm font-semibold"
            >
              Reset teams
            </button>
            <button
              type="button"
              onClick={onShuffleTeams}
              className="flex-1 rounded-full border border-(--app-border) px-4 py-2 text-sm font-semibold"
            >
              Randomize teams
            </button>
          </div>
        </div>
      ) : (
        <div className="rounded-3xl border border-(--app-border) bg-(--app-surface) p-3 text-sm text-(--app-muted)">
          Only the room owner can change settings.
        </div>
      )}
    </div>
  );
}

function PlayerAssignmentPopupContent({
  player,
  isRoomCreator,
  isCreator,
  isAdmin,
  onAssign,
  onToggleAdmin,
}: {
  player: Room["players"][number];
  isRoomCreator: boolean;
  isCreator: boolean;
  isAdmin: boolean;
  onAssign: (
    team: "blue" | "red" | null,
    role: "operative" | "spymaster",
  ) => void;
  onToggleAdmin: () => void;
}) {
  return (
    <div className="space-y-3">
      <p className="text-center text-lg font-black text-white">
        {player.displayName}
      </p>
      <div className="grid grid-cols-2 gap-2">
        {[
          ["blue", "operative", "Blue operatives"],
          ["red", "operative", "Red operatives"],
          ["blue", "spymaster", "Blue cluegivers"],
          ["red", "spymaster", "Red cluegivers"],
        ].map(([team, role, label]) => (
          <button
            key={`${team}-${role}`}
            type="button"
            onClick={() =>
              onAssign(
                team as "blue" | "red",
                role as "operative" | "spymaster",
              )
            }
            className={`rounded-full px-3 py-3 text-sm font-black text-white ${team === "blue" ? "bg-[#149dde]" : "bg-[#ff554b]"}`}
          >
            {label}
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={() => onAssign(null, "operative")}
        className="w-full rounded-full border-2 border-white px-3 py-3 text-sm font-black text-white"
      >
        Spectators
      </button>
      {isRoomCreator && !isCreator ? (
        <button
          type="button"
          onClick={onToggleAdmin}
          className="w-full rounded-full bg-[#2fd000] px-3 py-3 text-sm font-black text-white"
        >
          {isAdmin ? "Remove admin" : "Promote"}
        </button>
      ) : null}
    </div>
  );
}

function PlayerRosterPopupContent({
  room,
  ownerIds,
  canManagePlayers,
  onPlayerClick,
  localTelegramId,
  localPresenceStatus,
}: {
  room: Room;
  ownerIds: number[];
  canManagePlayers: boolean;
  onPlayerClick: (player: Room["players"][number]) => void;
  localTelegramId?: number;
  localPresenceStatus: ReturnType<typeof useLocalPresenceStatus>;
}) {
  const groups = [
    {
      key: "blue",
      label: "Blue team",
      players: room.players.filter((player) => player.team === "blue"),
      labelClass: "text-[#75e5ff]",
    },
    {
      key: "red",
      label: "Red team",
      players: room.players.filter((player) => player.team === "red"),
      labelClass: "text-[#ffaaa0]",
    },
    {
      key: "spectators",
      label: "Spectators",
      players: room.players.filter((player) => player.team === null),
      labelClass: "text-white/65",
    },
  ];

  return (
    <div className="space-y-4">
      <p className="text-center text-xs font-black uppercase tracking-[0.2em] text-white/70">
        Room players
      </p>
      {groups.map((group) => (
        <div key={group.key} className="space-y-2">
          <p
            className={`text-[10px] font-black uppercase tracking-[0.16em] ${group.labelClass}`}
          >
            {group.label}
          </p>
          {group.players.length > 0 ? (
            <div className="flex flex-wrap gap-x-3 gap-y-2">
              {group.players.map((player) => {
                const borderClass =
                  player.team === "blue"
                    ? "border-[#37c8ff]"
                    : player.team === "red"
                      ? "border-[#ff7666]"
                      : "border-white/50";
                const presenceStatus =
                  player.telegramId === localTelegramId
                    ? localPresenceStatus
                    : getPlayerPresenceStatus(player);

                return (
                  <button
                    key={player.userId}
                    type="button"
                    onClick={() => onPlayerClick(player)}
                    disabled={!canManagePlayers}
                    className="flex w-16 flex-col items-center gap-1 text-white disabled:cursor-default"
                    aria-label={`${canManagePlayers ? "Manage" : "View"} ${player.displayName}`}
                  >
                    <span className="relative">
                      <img
                        src={avatarUrlForPlayer(player)}
                        alt={player.displayName}
                        className={`h-11 w-11 rounded-full border-3 object-cover shadow-[0_3px_8px_rgba(0,0,0,0.3)] ${borderClass} ${presenceStatus === "offline" ? "opacity-60" : ""}`}
                      />
                      <PresenceDot
                        status={presenceStatus}
                        className="border-white"
                      />
                      <PlayerAdminBadge
                        isAdmin={ownerIds.includes(player.telegramId)}
                      />
                    </span>
                    <span className="w-full truncate text-center text-[10px] font-bold">
                      {player.displayName}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-white/45">None</p>
          )}
        </div>
      ))}
      {!canManagePlayers ? (
        <p className="text-center text-xs text-white/60">
          Only room admins can assign roles.
        </p>
      ) : null}
    </div>
  );
}

function logEntriesFromRounds(game: GameView): GameLogEntry[] {
  return (game.rounds ?? []).flatMap((round) => [
    {
      id: `hint-${round.id}`,
      kind: "hint" as const,
      team: round.team,
      word: round.hint.word,
      number: round.hint.number,
      playerId: round.hint.playerId ?? null,
    },
    ...round.guesses.map((guess) => ({
      id: `${round.id}-${guess.cardIndex}-${guess.revealedAt}`,
      kind: "reveal" as const,
      team: round.team,
      word: guess.word,
      playerId: guess.playerId,
      correct: guess.correct,
      color: game.board[guess.cardIndex]?.color ?? null,
    })),
    ...(round.passes ?? []).map((pass, index) => ({
      id: `${round.id}-pass-${index}-${pass.passedAt}`,
      kind: "pass" as const,
      team: round.team,
      word: "Pass",
      playerId: pass.playerId,
    })),
  ]);
}

function normalizeGameCounts(game: GameView): GameView {
  if (
    typeof game.redCardsRemaining === "number" &&
    typeof game.blueCardsRemaining === "number"
  ) {
    return game;
  }

  const boardIsUnrevealed = game.board.every((card) => !card.revealed);
  if (!boardIsUnrevealed) {
    return game;
  }

  return {
    ...game,
    redCardsRemaining: game.startingTeam === "red" ? 9 : 8,
    blueCardsRemaining: game.startingTeam === "blue" ? 9 : 8,
  };
}

function getPlayerCount(room: Room | null): number {
  return room?.players.length ?? 0;
}

function preserveRoomPresence(room: Room, previousRoom: Room | null): Room {
  if (!previousRoom) return room;

  const previousPresence = new Map(
    previousRoom.players.map((player) => [
      player.telegramId,
      { presence: player.presence, connected: player.connected },
    ]),
  );
  return {
    ...room,
    players: room.players.map((player) => {
      const previous = previousPresence.get(player.telegramId);
      return {
        ...player,
        presence: player.presence ?? previous?.presence,
        connected: player.connected ?? previous?.connected,
      };
    }),
  };
}

export function GamePage({
  roomCode,
  onLeave,
  onReturnToLobby,
}: GamePageProps) {
  const { user } = useAuthContext();
  const { state: appState, dispatch } = useAppState();
  const [state, setState] = useState<GamePageState>({
    room: null,
    game: null,
    loading: true,
    error: null,
  });
  const [hintDraft, setHintDraft] = useState({ word: "", number: "" });
  const [selectedHintCardIds, setSelectedHintCardIds] = useState<Set<number>>(
    new Set(),
  );
  const {
    hintSubmitting,
    hintMessage,
    reconnecting: isReconnecting,
    refreshing: refreshingGame,
    hasJoinedRoom,
  } = appState.ui.game;
  const socket = useMemo(() => getSocketClient(), []);
  const localPresenceStatus = useLocalPresenceStatus(
    appState.socket.connectionState,
  );
  const [reconnectProgressVisible, setReconnectProgressVisible] =
    useState(false);

  useEffect(() => {
    const connected =
      appState.socket.connectionState === "connected" ||
      appState.socket.connectionState === "resumed";
    if (connected) {
      if (!isReconnecting) setReconnectProgressVisible(false);
      return;
    }

    const timeout = window.setTimeout(
      () => setReconnectProgressVisible(true),
      1000,
    );
    return () => window.clearTimeout(timeout);
  }, [appState.socket.connectionState, isReconnecting]);

  function applyGameSnapshot(
    room: Room,
    game: GameView,
    force = false,
  ): boolean {
    const gameId = game.gameId ?? game.id ?? game.roomId;
    const roomStateVersion = room.stateVersion ?? 0;
    const latest = latestSnapshotRef.current;
    if (
      !force &&
      latest?.gameId === gameId &&
      (game.stateVersion < latest.stateVersion ||
        (game.stateVersion === latest.stateVersion &&
          roomStateVersion < latest.roomStateVersion))
    ) {
      return false;
    }

    latestSnapshotRef.current = {
      gameId,
      stateVersion: game.stateVersion,
      roomStateVersion,
    };
    setState((current) => ({
      room: preserveRoomPresence(room, current.room),
      game,
      loading: false,
      error: null,
    }));
    return true;
  }

  const handledConnectionIdRef = useRef<string | null>(null);
  const draftTurnRef = useRef<string | null>(null);
  const latestSnapshotRef = useRef<{
    gameId: string;
    stateVersion: number;
    roomStateVersion: number;
  } | null>(null);
  const lastHandledEventSeqRef = useRef<{
    gameId: string | null;
    seq: number | null;
    seedNextSnapshot: boolean;
  }>({ gameId: null, seq: null, seedNextSnapshot: true });
  const wrongGuessTimeoutRef = useRef<number | null>(null);
  const [cardFeedback, setCardFeedback] = useState<
    "opponent" | "gray" | "assassin" | null
  >(null);
  const [wrongCardIndex, setWrongCardIndex] = useState<number | null>(null);
  const [endGameConfirmation, setEndGameConfirmation] = useState<
    "rematch" | "lobby" | null
  >(null);
  const [inspectFinishedBoard, setInspectFinishedBoard] = useState(false);
  const hintOverlayTimeoutRef = useRef<number | null>(null);
  const toast = useToast();
  const { registerPopup, openPopup, closePopup } = useHeaderPopup();
  const [spymasterSecondsRemaining, setSpymasterSecondsRemaining] = useState<
    number | null
  >(null);
  const [operativeSecondsRemaining, setOperativeSecondsRemaining] = useState<
    number | null
  >(null);
  const [serverClockOffsetMs, setServerClockOffsetMs] = useState(0);
  const gameLog = state.game ? logEntriesFromRounds(state.game) : [];
  const [selectedPlayersByCard, setSelectedPlayersByCard] = useState<
    Record<number, Room["players"]>
  >({});
  const viewerPlayer = state.room?.players.find(
    (player) => player.telegramId === user?.telegramId,
  );

  function seedGameplayEvents(game: GameView, reconnecting = false): void {
    const gameId = game.gameId ?? game.id ?? game.roomId;
    const cursor = lastHandledEventSeqRef.current;
    if (cursor.gameId !== gameId) {
      lastHandledEventSeqRef.current = {
        gameId,
        seq: game.eventSeq ?? 0,
        seedNextSnapshot: false,
      };
    } else if (reconnecting) {
      cursor.seq = game.eventSeq ?? 0;
      cursor.seedNextSnapshot = false;
    }
  }

  function handleGameplayEffect(room: Room, game: GameView): void {
    const gameId = game.gameId ?? game.id ?? game.roomId;
    const seq = game.eventSeq ?? 0;
    const roomViewer = room.players.find(
      (player) => player.telegramId === user?.telegramId,
    );
    const cursor = lastHandledEventSeqRef.current;
    if (cursor.gameId !== gameId || cursor.seq === null) {
      seedGameplayEvents(game);
      return;
    }
    if (cursor.seedNextSnapshot) {
      cursor.seq = seq;
      cursor.seedNextSnapshot = false;
      return;
    }
    if (seq <= cursor.seq) return;
    cursor.seq = seq;

    const effect = game.lastEffect;
    if (!effect || effect.seq !== seq) return;

    if (
      (effect.type === "card_revealed" || effect.type === "game_finished") &&
      effect.soundCue
    ) {
      playRevealSoundCue(effect.soundCue, game.theme);
    }

    if (effect.type === "clue_given") {
      const hint = game.hintHistory[game.hintHistory.length - 1];
      if (hint) {
        setHintOverlay(hint);
        playActionSound("hint", game.theme);
      }
      return;
    }

    if (effect.type === "card_revealed") {
      const round = game.rounds?.[game.rounds.length - 1];
      const guess = round?.guesses[round.guesses.length - 1];
      if (!round || !guess) return;
      if (guess.correct) return;
      if (guess.playerId !== roomViewer?.userId) return;

      const cardColor =
        effect.cardColor ?? game.board[guess.cardIndex]?.color ?? null;
      const isOpponentCard =
        (cardColor === "red" || cardColor === "blue") &&
        cardColor !== round.team;
      setCardFeedback(
        cardColor === "assassin"
          ? "assassin"
          : isOpponentCard
            ? "opponent"
            : "gray",
      );
      setWrongCardIndex(guess.cardIndex);
      if (wrongGuessTimeoutRef.current !== null) {
        window.clearTimeout(wrongGuessTimeoutRef.current);
      }
      wrongGuessTimeoutRef.current = window.setTimeout(() => {
        setCardFeedback(null);
        setWrongCardIndex(null);
        wrongGuessTimeoutRef.current = null;
      }, 2000);
      return;
    }

    if (effect.type === "turn_switched") {
      playActionSound("pass", game.theme);
      return;
    }

    if (effect.type === "game_finished") {
      return;
    }
  }

  useEffect(() => {
    setInspectFinishedBoard(false);
  }, [state.game?.gameId, state.game?.status]);

  useEffect(() => {
    const gameIdentity = state.game
      ? `${state.game.gameId ?? state.game.id ?? state.game.roomId}:${state.game.turnId ?? ""}`
      : null;
    if (draftTurnRef.current !== null && draftTurnRef.current !== gameIdentity) {
      setHintDraft({ word: "", number: "" });
      setSelectedHintCardIds(new Set());
    }
    draftTurnRef.current = gameIdentity;
  }, [
    state.game?.gameId,
    state.game?.id,
    state.game?.roomId,
    state.game?.turnId,
  ]);

  useGameStateSync(
    socket,
    ({ room, game, serverTime }) => {
      const receivedAt = Date.now();
      const serverTimeMs = Date.parse(serverTime);
      if (Number.isFinite(serverTimeMs)) {
        setServerClockOffsetMs(serverTimeMs - receivedAt);
      }
      if (!applyGameSnapshot(room, game)) return;
      handleGameplayEffect(room, game);
      dispatch(setRoomData(room));
      setSelectedPlayersByCard(() => {
        const next: Record<number, Room["players"]> = {};
        for (const selection of game.pendingSelections ?? []) {
          const player = room.players.find(
            (roomPlayer) => roomPlayer.userId === selection.playerId,
          );
          if (!player) continue;
          next[Number(selection.cardId)] = [
            ...(next[Number(selection.cardId)] ?? []).filter(
              (existingPlayer) => existingPlayer.userId !== player.userId,
            ),
            player,
          ];
        }
        return next;
      });
      dispatch(setGameReconnecting(false));
    },
    ({ cardId, playerId, selected }) => {
      const cardIndex = Number.parseInt(cardId, 10);
      if (!Number.isInteger(cardIndex)) return;
      setState((current) => ({
        ...current,
        game: current.game
          ? {
              ...current.game,
              pendingSelections: (() => {
                const pendingSelections = current.game.pendingSelections ?? [];
                const existingSelection = pendingSelections.find(
                  (selection) =>
                    selection.cardId === cardId &&
                    selection.playerId === playerId,
                );
                if (selected && !existingSelection) {
                  return [
                    ...pendingSelections,
                    { cardId, playerId, selectedAt: new Date() },
                  ];
                }
                if (!selected) {
                  return pendingSelections.filter(
                    (selection) =>
                      !(
                        selection.cardId === cardId &&
                        selection.playerId === playerId
                      ),
                  );
                }
                return pendingSelections;
              })(),
              selectedCardId: selected ? cardId : null,
              selectedByPlayerId: selected ? playerId : null,
              selectedAt: selected ? new Date() : null,
            }
          : null,
      }));
      setSelectedPlayersByCard((current) => {
        const next = { ...current };
        const players = (next[cardIndex] ?? []).filter(
          (player) => player.userId !== playerId,
        );
        const player = state.room?.players.find(
          (roomPlayer) => roomPlayer.userId === playerId,
        );
        if (selected && player) {
          next[cardIndex] = [...players, player];
        } else if (players.length > 0) {
          next[cardIndex] = players;
        } else {
          delete next[cardIndex];
        }
        return next;
      });
    },
  );

  useRoomSocketSync({
    socket,
    roomCode,
    onRoomUpdated: (room) => {
      if (room.roomCode.toUpperCase() !== roomCode.toUpperCase()) return;
      dispatch(setRoomData(room));
      setState((current) => {
        if (
          current.room?.roomCode === room.roomCode &&
          room.stateVersion < current.room.stateVersion
        ) {
          return current;
        }
        return {
          ...current,
          room: preserveRoomPresence(room, current.room),
          error: null,
        };
      });
    },
    onPresence: (payload) => {
      if (!Array.isArray(payload.players)) return;
      const presenceByPlayer = new Map(
        payload.players.map((player) => [player.telegramId, player]),
      );
      setState((current) =>
        current.room
          ? {
              ...current,
              room: {
                ...current.room,
                players: current.room.players.map((player) => {
                  const currentPresence = presenceByPlayer.get(
                    player.telegramId,
                  );
                  return currentPresence
                    ? {
                        ...player,
                        presence: currentPresence.presence,
                        connected: currentPresence.connected,
                      }
                    : player;
                }),
              },
            }
          : current,
      );
    },
    onRoomReset: onReturnToLobby,
  });

  useEffect(() => {
    setSelectedPlayersByCard({});
    setCardFeedback(null);
    setWrongCardIndex(null);
  }, [state.game?.id, state.game?.roomId]);

  useEffect(() => {
    if (state.game?.status === "finished") {
      setSelectedPlayersByCard({});
      setSelectedHintCardIds(new Set());
    }
  }, [state.game?.status]);

  useEffect(() => {
    return () => {
      if (wrongGuessTimeoutRef.current !== null) {
        window.clearTimeout(wrongGuessTimeoutRef.current);
      }
    };
  }, []);

  const previousTurnRef = useRef<string | null>(null);
  useEffect(() => {
    const currentTurn = state.game?.currentTurn ?? null;
    if (
      previousTurnRef.current !== null &&
      currentTurn !== previousTurnRef.current
    ) {
      setSelectedPlayersByCard({});
    }
    previousTurnRef.current = currentTurn;
  }, [state.game?.currentTurn]);

  useEffect(() => {
    if (!state.game || state.game.status !== "active") {
      setSpymasterSecondsRemaining(null);
      setOperativeSecondsRemaining(null);
      return;
    }

    const updateTimers = () => {
      const remaining = getRemainingSeconds(
        state.game?.turnEndsAt,
        Date.now() + serverClockOffsetMs,
      );
      if (remaining === null) {
        setSpymasterSecondsRemaining(null);
        setOperativeSecondsRemaining(null);
      } else if (state.game?.phase === "operatives") {
        setSpymasterSecondsRemaining(null);
        setOperativeSecondsRemaining(remaining);
      } else {
        setSpymasterSecondsRemaining(remaining);
        setOperativeSecondsRemaining(null);
      }
    };

    updateTimers();
    const interval = window.setInterval(() => {
      updateTimers();
    }, 1000);

    return () => window.clearInterval(interval);
  }, [
    roomCode,
    serverClockOffsetMs,
    state.game?.turnEndsAt,
    state.game?.status,
    state.game?.phase,
  ]);

  const blueCardsRemaining = state.game?.blueCardsRemaining ?? 0;
  const redCardsRemaining = state.game?.redCardsRemaining ?? 0;
  const isBlueTurn = state.game?.currentTurn === "blue";
  const isRedTurn = state.game?.currentTurn === "red";
  const blueSpymaster = state.room?.players.find(
    (player) => player.team === "blue" && player.role === "spymaster",
  );
  const redSpymaster = state.room?.players.find(
    (player) => player.team === "red" && player.role === "spymaster",
  );
  const blueOperatives =
    state.room?.players.filter(
      (p) => p.team === "blue" && p.role !== "spymaster",
    ) ?? [];
  const redOperatives =
    state.room?.players.filter(
      (p) => p.team === "red" && p.role !== "spymaster",
    ) ?? [];

  async function loadGameData(forceRoomUpdate = false) {
    try {
      const roomResponse = await fetch(apiUrl(`/api/rooms/${roomCode}`));
      if (!roomResponse.ok) {
        throw new Error("Unable to load the game board.");
      }

      const room = (await roomResponse.json()) as Room;
      const viewerTelegramId = user?.telegramId;
      const viewerRole =
        viewerTelegramId !== undefined
          ? (room.players.find(
              (player) => player.telegramId === viewerTelegramId,
            )?.role ?? "operative")
          : "operative";
      const gameUrl = `/api/games/${roomCode}${viewerTelegramId === undefined ? "" : `?telegramId=${viewerTelegramId}`}`;
      const gameResponse = await fetch(apiUrl(gameUrl));

      if (!gameResponse.ok) {
        throw new Error("Unable to load the game board.");
      }

      const game = normalizeGameCounts((await gameResponse.json()) as GameView);
      seedGameplayEvents(game);
      applyGameSnapshot(room, game, forceRoomUpdate);
      dispatch(setRoomData(room, forceRoomUpdate));
      dispatch(setGameReconnecting(false));
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Unable to load the game board.";
      setState({ room: null, game: null, loading: false, error: message });
    }
  }

  useEffect(() => {
    let isMounted = true;

    async function initialize() {
      if (!isMounted) {
        return;
      }
      await loadGameData();
    }

    void initialize();

    function joinRoomSocket() {
      if (!socket || !user?.telegramId || hasJoinedRoom) {
        return;
      }

      socket.emit("room:join", {
        roomCode: roomCode.toUpperCase(),
        telegramId: user.telegramId,
        displayName: user.firstName,
        avatarId: user.avatarId ?? undefined,
      });
      dispatch(setGameJoinedRoom(true));
    }

    if (socket && socket.connected) {
      joinRoomSocket();
    }

    function handleDisconnect() {
      dispatch(setGameJoinedRoom(false));
      if (isMounted) {
        dispatch(setGameReconnecting(true));
      }
    }

    if (socket) {
      const handleGameInitialized = (payload: {
        redCardsRemaining?: number;
        blueCardsRemaining?: number;
      }) => {
        if (isMounted) {
          if (
            typeof payload?.redCardsRemaining === "number" &&
            typeof payload?.blueCardsRemaining === "number"
          ) {
            setState((current) => ({
              ...current,
              game: current.game
                ? {
                    ...current.game,
                    redCardsRemaining: payload.redCardsRemaining,
                    blueCardsRemaining: payload.blueCardsRemaining,
                  }
                : current.game,
            }));
          }
          dispatch(setGameReconnecting(true));
          playActionSound("start", state.game?.theme ?? "classic");
          void loadGameData();
        }
      };

      const handleKeycardReveal = (payload: {
        gameId: string;
        board: GameView["board"];
      }) => {
        if (isMounted) {
          setState((current) => ({
            ...current,
            game: current.game
              ? {
                  ...current.game,
                  board: payload.board,
                }
              : current.game,
            error: null,
          }));
        }
      };

      const handleReconnect = (payload?: { socketId?: string }) => {
        if (isMounted) {
          const connectionId = payload?.socketId ?? socket.id;
          if (connectionId && handledConnectionIdRef.current === connectionId) {
            return;
          }
          handledConnectionIdRef.current = connectionId ?? null;
          lastHandledEventSeqRef.current.seedNextSnapshot = true;
          dispatch(setGameReconnecting(true));
          if (user?.telegramId) {
            socket.emit("room:join", {
              roomCode: roomCode.toUpperCase(),
              telegramId: user.telegramId,
              displayName: user.firstName,
              avatarId: user.avatarId ?? undefined,
            });
            dispatch(setGameJoinedRoom(true));
            socket.emit("game:sync", {
              roomCode: roomCode.toUpperCase(),
              telegramId: user.telegramId,
            });
          }
          void loadGameData();
        }
      };

      const handleGameError = (payload: { message?: string }) => {
        if (isMounted) {
          const message =
            typeof payload?.message === "string"
              ? payload.message
              : "Unable to submit the hint.";
          dispatch(setGameHintMessage(message));
          playActionSound("error", state.game?.theme ?? "classic");
          toast.error(message);
        }
      };

      const handleDisconnect = () => {
        if (isMounted) {
          dispatch(setGameReconnecting(true));
        }
      };

      socket.on("connect", handleReconnect);
      socket.on("connected", handleReconnect);
      socket.on("disconnect", handleDisconnect);
      socket.on("game:initialized", handleGameInitialized);
      socket.on("game:keycard", handleKeycardReveal);
      socket.on("game:error", handleGameError);

      return () => {
        isMounted = false;
        socket.off("connect", handleReconnect);
        socket.off("connected", handleReconnect);
        socket.off("disconnect", handleDisconnect);
        socket.off("game:initialized", handleGameInitialized);
        socket.off("game:keycard", handleKeycardReveal);
        socket.off("game:error", handleGameError);
      };
    }

    return () => {
      isMounted = false;
    };
  }, [onReturnToLobby, roomCode, socket, user?.telegramId]);

  const [hintOverlay, setHintOverlay] = useState<HintEntry | null>(null);
  const [hintOverlayReady, setHintOverlayReady] = useState(false);

  const hintOverlayAsset = hintOverlay
    ? hintSpeakerAsset(
        state.game?.theme,
        hintOverlay.team,
        `${hintOverlay.submittedAt}-${hintOverlay.word}-${hintOverlay.number}`,
      )
    : null;

  useEffect(() => {
    if (!hintOverlay || !hintOverlayAsset) {
      setHintOverlayReady(false);
      return;
    }

    let active = true;
    setHintOverlayReady(false);
    const image = new Image();
    image.onload = () => {
      if (active) setHintOverlayReady(true);
    };
    image.onerror = () => {
      if (active) setHintOverlayReady(true);
    };
    image.src = hintOverlayAsset;

    return () => {
      active = false;
    };
  }, [hintOverlay, hintOverlayAsset]);

  useEffect(() => {
    if (!hintOverlay || !hintOverlayReady) return;

    hintOverlayTimeoutRef.current = window.setTimeout(() => {
      setHintOverlay(null);
      setHintOverlayReady(false);
      hintOverlayTimeoutRef.current = null;
    }, 2500);

    return () => {
      if (hintOverlayTimeoutRef.current !== null) {
        window.clearTimeout(hintOverlayTimeoutRef.current);
        hintOverlayTimeoutRef.current = null;
      }
    };
  }, [hintOverlay, hintOverlayReady]);

  useEffect(
    () => () => {
      if (hintOverlayTimeoutRef.current !== null) {
        window.clearTimeout(hintOverlayTimeoutRef.current);
      }
    },
    [],
  );
  const isActiveSpymaster = isActiveRole(state.game, viewerPlayer, "spymaster");
  const isActiveOperative = isActiveRole(state.game, viewerPlayer, "operative");
  const hasActiveHint = hasActiveHintForGame(state.game);
  const canSubmitHintForState = canSubmitHintForViewer(state.game, viewerPlayer);
  const canSelectCardForState = canSelectCardForViewer(state.game, viewerPlayer);
  const isGameInteractionLocked = isReconnecting || state.loading;
  const gameLogSecondsRemaining =
    state.game?.phase === "operatives"
      ? operativeSecondsRemaining
      : spymasterSecondsRemaining;
  const timerExpired =
    gameLogSecondsRemaining !== null && gameLogSecondsRemaining <= 0;
  const canSubmitHint = canSubmitHintForState && !isGameInteractionLocked;
  const canSelectCard = canSelectCardForState && !isGameInteractionLocked;
  const canPassTurn =
    canPassTurnForViewer(state.game, viewerPlayer) && !isGameInteractionLocked;
  const canTakeTurn =
    canTakeTurnForViewer(state.game, viewerPlayer, timerExpired) &&
    !isGameInteractionLocked;
  const isRoomOwner = Boolean(
    state.room &&
    state.room.players.some(
      (player) =>
        player.telegramId === user?.telegramId &&
        state.room?.ownerIds?.includes(player.telegramId),
    ),
  );
  const {
    submitHint,
    selectCard,
    confirmSelection,
    passTurn,
    takeTurn,
    assignPlayer,
  } =
    useGameActions({
      socket,
      roomCode,
      telegramId: user?.telegramId,
      room: state.room,
      game: state.game,
      canManagePlayers: isRoomOwner,
      canSubmitHint,
      canSelectCard,
      canPassTurn,
      canTakeTurn,
      hintSubmitting,
      setHintSubmitting: (value) => dispatch(setGameHintSubmitting(value)),
      setHintMessage: (message) => dispatch(setGameHintMessage(message)),
      setHintDraft,
      setSelectedHintCardIds,
      onOptimisticRoomUpdate: (optimisticRoom, targetTelegramId) => {
        dispatch(setRoomData(optimisticRoom));
        setState((current) => ({
          ...current,
          room: optimisticRoom,
          game:
            targetTelegramId === user?.telegramId && current.game
              ? {
                  ...current.game,
                  role:
                    optimisticRoom.players.find(
                      (player) => player.telegramId === targetTelegramId,
                    )?.role ?? current.game.role,
                  board:
                    optimisticRoom.players.find(
                      (player) => player.telegramId === targetTelegramId,
                    )?.role === "operative"
                      ? current.game.board.map((card) =>
                          card.revealed ? card : { ...card, color: null },
                        )
                      : current.game.board,
                }
              : current.game,
        }));
        const currentGame = state.game;
        if (currentGame) {
          latestSnapshotRef.current = {
            gameId:
              currentGame.gameId ?? currentGame.id ?? currentGame.roomId,
            stateVersion: currentGame.stateVersion,
            roomStateVersion: optimisticRoom.stateVersion,
          };
        }
      },
      onRoleAssignmentError: (message) => {
        void refreshGameState(true);
        toast.error(message);
      },
      onGameUpdated: refreshGameState,
    });
  const gameFinished = state.game?.status === "finished";
  const visibleSelectedPlayersByCard = gameFinished
    ? {}
    : selectedPlayersByCard;
  const roomSettings = state.room?.settings;
  const timerDuration = state.game?.turnEndsAt
    ? Math.max(
        0,
        Math.ceil(
          (new Date(state.game.turnEndsAt).getTime() -
            new Date(
              state.game.phaseStartedAt ??
                state.game.turnStartedAt ??
                state.game.createdAt,
            ).getTime()) /
            1000,
        ),
      )
    : 0;
  const isRoomCreator = Boolean(
    state.room &&
    user?.telegramId !== undefined &&
    state.room.ownerId === user.telegramId,
  );

  const isViewerSpymaster = Boolean(
    state.room &&
    user?.telegramId !== undefined &&
    state.room.players.find((p) => p.telegramId === user?.telegramId)?.role ===
      "spymaster",
  );

  const isViewerOperative = Boolean(
    state.room &&
    user?.telegramId !== undefined &&
    state.room.players.find((p) => p.telegramId === user?.telegramId)?.role ===
      "operative",
  );
  const selectedCardActive = Object.values(selectedPlayersByCard).some(
    (players) =>
      players.some((player) => player.userId === viewerPlayer?.userId),
  );
  const waitingForSpymaster =
    !gameFinished && isViewerOperative && !hasActiveHint
      ? state.room?.players.find(
          (player) =>
            player.team === state.game?.currentTurn &&
            player.role === "spymaster",
        )
      : undefined;
  const turnInstruction = gameFinished
    ? `${state.game?.winningTeam ?? "Winning"} team wins`
    : isActiveSpymaster
      ? "Give your operatives a clue"
      : isViewerSpymaster
        ? "Wait for your turn"
        : isActiveOperative
          ? hasActiveHint
            ? selectedCardActive
              ? "Tap the hand button to confirm, or tap the word again to remove it"
              : "Tap to choose a word"
            : "Wait for your cluegiver"
          : isViewerOperative
            ? "Wait for your turn"
            : "Watch the turn";
  const gameCompletionLabel =
    state.game?.completionReason === "assassin-revealed"
      ? "Assassin revealed"
      : state.game?.completionReason === "all-red-cards-revealed"
        ? "All red cards found"
        : state.game?.completionReason === "all-blue-cards-revealed"
          ? "All blue cards found"
          : null;
  function handleResetTeams() {
    if (!socket || !state.room || !user) return;
    socket.emit("room:resetTeams", {
      roomCode: state.room.roomCode,
      ownerTelegramId: user.telegramId,
      ...createRoomMutationMetadata(state.room, state.game),
    });
  }

  function handleShuffleTeams() {
    if (!socket || !state.room || !user) return;
    socket.emit("room:shuffleTeams", {
      roomCode: state.room.roomCode,
      ownerTelegramId: user.telegramId,
      ...createRoomMutationMetadata(state.room, state.game),
    });
  }

  function handleReturnToLobby() {
    onReturnToLobby();
  }

  async function handleCopyRoomCode() {
    try {
      await navigator.clipboard.writeText(roomCode);
    } catch {
      toast.error("Unable to copy the room code.");
    }
  }

  function handleToggleHintCard(cardIndex: number) {
    if (!canSubmitHint || hintSubmitting) return;
    const selectedCard = state.game?.board[cardIndex];
    if (
      !selectedCard ||
      state.game?.role !== "spymaster" ||
      selectedCard.color !== state.game.currentTurn
    ) {
      return;
    }

    setSelectedHintCardIds((current) => {
      const next = new Set(current);
      if (next.has(cardIndex)) next.delete(cardIndex);
      else next.add(cardIndex);
      setHintDraft((draft) => ({ ...draft, number: String(next.size) }));
      return next;
    });
  }

  function handleHintNumberChange(value: string) {
    setSelectedHintCardIds(new Set());
    setHintDraft((current) => ({ ...current, number: value }));
  }

  function handleResetGame() {
    const activeSocket = getSocketClient();
    if (!state.room || !user?.telegramId || !activeSocket) {
      dispatch(setGameHintMessage("Unable to return the room to the lobby."));
      return;
    }

    activeSocket.emit("room:resetGame", {
      roomCode: state.room.roomCode,
      ownerTelegramId: user.telegramId,
      ...createRoomMutationMetadata(state.room, state.game),
    });
    dispatch(setGameHintMessage("Returning everyone to the lobby..."));
  }

  function handleQuickRematch() {
    const activeSocket = getSocketClient();
    if (!state.room || !user?.telegramId || !activeSocket) {
      dispatch(setGameHintMessage("Unable to start a quick rematch."));
      return;
    }

    activeSocket.emit("room:rematch", {
      roomCode: state.room.roomCode,
      ownerTelegramId: user.telegramId,
      ...createRoomMutationMetadata(state.room, state.game),
    });
    dispatch(setGameHintMessage("Starting a quick rematch..."));
  }

  async function refreshGameState(forceRoomUpdate = false) {
    dispatch(setGameRefreshing(true));
    await loadGameData(forceRoomUpdate);
    dispatch(setGameRefreshing(false));
  }

  function handleSelectCard(cardIndex: number) {
    if (!viewerPlayer || !canSelectCard) {
      return;
    }

    setSelectedPlayersByCard((current) => {
      const isOwnSelection =
        (current[cardIndex] ?? []).some(
          (player) => player.userId === viewerPlayer.userId,
        ) ||
        (state.game?.selectedCardId === String(cardIndex) &&
          state.game.selectedByPlayerId === viewerPlayer.userId);
      if (isOwnSelection) {
        const next = { ...current };
        const remainingPlayers = (next[cardIndex] ?? []).filter(
          (player) => player.userId !== viewerPlayer.userId,
        );
        if (remainingPlayers.length > 0) {
          next[cardIndex] = remainingPlayers;
        } else {
          delete next[cardIndex];
        }
        return next;
      }
      return {
        ...current,
        [cardIndex]: [
          ...(current[cardIndex] ?? []).filter(
            (player) => player.userId !== viewerPlayer.userId,
          ),
          viewerPlayer,
        ],
      };
    });
    selectCard(cardIndex);
  }

  function handleConfirmCard(cardIndex: number) {
    if (
      !state.game ||
      !user?.telegramId ||
      !viewerPlayer ||
      (!(selectedPlayersByCard[cardIndex] ?? []).some(
        (player) => player.userId === viewerPlayer.userId,
      ) &&
        (state.game.selectedCardId !== String(cardIndex) ||
          state.game.selectedByPlayerId !== viewerPlayer.userId))
    ) {
      return;
    }

    confirmSelection(String(cardIndex));
  }

  function handleAssignPlayerFromGame(
    targetTelegramId: number,
    team: "blue" | "red" | null,
    role: "operative" | "spymaster",
  ) {
    if (!socket || !state.room || !user || !isRoomOwner) {
      toast.error("Only room admins can assign players.");
      return;
    }

    assignPlayer(targetTelegramId, team, role);
    closePopup();
  }

  function handleGamePlayerClick(player: Room["players"][number]) {
    if (!isRoomOwner || !state.room || !user) {
      return;
    }

    closePopup();
    const isAdmin = state.room.ownerIds.includes(player.telegramId);
    const isCreator = player.telegramId === state.room.ownerId;
    registerPopup(
      <PlayerAssignmentPopupContent
        player={player}
        isRoomCreator={isRoomCreator}
        isCreator={isCreator}
        isAdmin={isAdmin}
        onAssign={(team, role) =>
          handleAssignPlayerFromGame(player.telegramId, team, role)
        }
        onToggleAdmin={() => {
          closePopup();
          socket?.emit("room:setAdmin", {
            roomCode: state.room?.roomCode,
            creatorTelegramId: user.telegramId,
            targetTelegramId: player.telegramId,
            isAdmin: !isAdmin,
            ...createRoomMutationMetadata(state.room ?? null, state.game),
          });
        }}
      />,
      "Assign role",
    );
    openPopup();
  }

  function handleShowPlayers() {
    if (!state.room) return;

    registerPopup(
      <PlayerRosterPopupContent
        room={state.room}
        ownerIds={state.room.ownerIds}
        canManagePlayers={isRoomOwner}
        onPlayerClick={handleGamePlayerClick}
        localTelegramId={user?.telegramId}
        localPresenceStatus={localPresenceStatus}
      />,
      "Players",
    );
    openPopup();
  }

  if (state.loading) {
    return (
      <>
        <GameLoadingBar visible />
        <GameLoadingState />
      </>
    );
  }

  if (state.error || !state.room || !state.game) {
    return <GameErrorState error={state.error} onLeave={onLeave} />;
  }

  const backgroundTeam =
    state.game.status === "finished" && state.game.winningTeam
      ? state.game.winningTeam
      : state.game.currentTurn;

  const finishReason = gameCompletionLabel ?? "Game complete";
  const dockStatus = timerExpired
    ? "Overtime — play continues"
    : isActiveSpymaster
      ? hintSubmitting
        ? "Sending clue…"
        : "Waiting for your turn"
      : isViewerOperative && !hasActiveHint
        ? "Waiting for clue"
        : "Waiting for the other team";
  const themeClass =
    state.game.theme === "persian"
      ? "gameplay-theme-persian"
      : state.game.theme === "meme"
        ? "gameplay-theme-meme"
        : "gameplay-theme-classic";

  return (
    <div
      className={`gameplay-shell bg-[#d66055] text-white ${themeClass}`}
      data-turn={backgroundTeam}
    >
      <GameLoadingBar
        visible={isReconnecting && reconnectProgressVisible}
      />
      <div
        aria-hidden="true"
        className={`gameplay-team-tint ${backgroundTeam === "blue" ? "is-blue" : ""}`}
      />
      <div
        key={`${state.game.gameId ?? state.game.id}:${state.game.turnId}:${state.game.phase}:${state.game.status}`}
        className="gameplay-screen-crossfade"
        aria-hidden="true"
      />
      <div className="gameplay-stage-content">
        <GameHeaderBar
          playerCount={getPlayerCount(state.room)}
          roomCode={roomCode}
          refreshingGame={refreshingGame}
          localPresenceStatus={localPresenceStatus}
          onShowPlayers={handleShowPlayers}
          onCopyRoomCode={() => void handleCopyRoomCode()}
          onLeave={onLeave}
          isRoomOwner={isRoomOwner}
          onResetGame={handleResetGame}
          onRefresh={refreshGameState}
        />

        <main className="gameplay-main">
          <div className="grid h-full min-h-0 grid-cols-[minmax(0,1fr)_minmax(7.5rem,1.4fr)_minmax(0,1fr)] items-stretch gap-1 overflow-hidden sm:hidden">
            <div className="flex min-w-0 items-center justify-center gap-1 rounded-xl border border-white/20 bg-[#07558f]/70 px-1">
              <div className="game-score game-score-blue flex h-10 min-w-8 items-center justify-center px-1 text-4xl font-black leading-none tabular-nums text-white drop-shadow-[0_2px_2px_rgba(0,0,0,0.45)]">
                {blueCardsRemaining}
              </div>
              <button
                type="button"
                onClick={handleShowPlayers}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/60 bg-[#07558f] text-lg"
                aria-label="Show blue team roster"
                title="Blue team roster"
              >
                <span aria-hidden="true">👥</span>
              </button>
            </div>
            <GameLog
              entries={gameLog}
              players={state.room.players}
              timerDuration={timerDuration}
              secondsRemaining={gameLogSecondsRemaining}
              theme={state.game.theme}
              className="!h-full !max-h-full min-h-0 border-2 border-white/20 bg-[#292929]"
            />
            <div className="flex min-w-0 items-center justify-center gap-1 rounded-xl border border-white/20 bg-[#7c281f]/70 px-1">
              <div className="game-score game-score-red flex h-10 min-w-8 items-center justify-center px-1 text-4xl font-black leading-none tabular-nums text-white drop-shadow-[0_2px_2px_rgba(0,0,0,0.45)]">
                {redCardsRemaining}
              </div>
              <button
                type="button"
                onClick={handleShowPlayers}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/60 bg-[#7c281f] text-lg"
                aria-label="Show red team roster"
                title="Red team roster"
              >
                <span aria-hidden="true">👥</span>
              </button>
            </div>
          </div>

          <div className="gameplay-grid gap-1 sm:overflow-hidden">
            <aside className="hidden min-h-0 flex-col gap-1 overflow-hidden sm:flex">
              <TeamPanel
                team="blue"
                theme={state.game.theme}
                ownerIds={state.room.ownerIds}
                remainingCards={blueCardsRemaining}
                operatives={blueOperatives}
                active={isBlueTurn}
                canManagePlayers={isRoomOwner}
                onPlayerClick={handleGamePlayerClick}
                localTelegramId={user?.telegramId}
                localPresenceStatus={localPresenceStatus}
                className="h-24 shrink-0"
              />
              <div className="flex self-center items-center justify-center gap-5 px-2 py-1">
                <div className="game-score game-score-blue min-w-10 text-center text-[2.8rem] font-black leading-none tracking-[-0.08em] tabular-nums text-white">
                  {blueCardsRemaining}
                </div>
                <TeamCardStack
                  team="blue"
                  remainingCards={blueCardsRemaining}
                  theme={state.game.theme}
                />
              </div>
              <SpymasterPanel
                team="blue"
                theme={state.game.theme}
                ownerIds={state.room.ownerIds}
                player={blueSpymaster}
                active={isBlueTurn}
                canManagePlayers={isRoomOwner}
                onPlayerClick={handleGamePlayerClick}
                localTelegramId={user?.telegramId}
                localPresenceStatus={localPresenceStatus}
              />
              <GameLog
                entries={gameLog}
                players={state.room.players}
                timerDuration={timerDuration}
                secondsRemaining={gameLogSecondsRemaining}
                theme={state.game.theme}
                className="h-28 max-h-28 shrink-0 border-2 border-white/20 bg-[#20252c]/95 shadow-[0_12px_30px_rgba(0,0,0,0.38)]"
              />
            </aside>

            <section className="game-board-column">
              <div className="game-board-stage">
                <div className="game-turn-overlay">
                  <TurnBanner
                    instruction={turnInstruction}
                    resultReason={
                      gameFinished ? (gameCompletionLabel ?? undefined) : undefined
                    }
                    waitingForPlayer={waitingForSpymaster}
                    waitingTeam={
                      isViewerOperative && !hasActiveHint
                        ? state.game.currentTurn
                        : undefined
                    }
                    showConfirmHint={
                      isViewerOperative && hasActiveHint && selectedCardActive
                    }
                  />
                </div>
                <div
                  className="game-board-anchor"
                  data-game-board-anchor
                  inert={isGameInteractionLocked}
                  aria-disabled={isGameInteractionLocked}
                >
                  <GameBoardSurface
                    game={state.game}
                    viewerPlayerId={viewerPlayer?.userId}
                    canSelectCard={canSelectCard}
                    onSelectCard={handleSelectCard}
                    onConfirmCard={handleConfirmCard}
                    selectedHintCardIds={selectedHintCardIds}
                    onToggleHintCard={
                      state.game.role === "spymaster"
                        ? handleToggleHintCard
                        : undefined
                    }
                    hideWords={false}
                    revealAllWords={gameFinished}
                    selectedPlayersByCard={visibleSelectedPlayersByCard}
                    ownerIds={state.room.ownerIds}
                    wrongCardIndex={wrongCardIndex}
                    cardFeedback={cardFeedback}
                  />
                  {hintOverlay && hintOverlayReady ? (
                    <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center">
                      <div className="pointer-events-none relative z-20 h-56 w-[min(86%,26rem)] min-w-56 overflow-hidden sm:h-72">
                        <div className="absolute inset-x-0 top-0 h-full overflow-hidden">
                          <img
                            src={hintOverlayAsset ?? undefined}
                            alt=""
                            aria-hidden="true"
                            className="pointer-events-none absolute left-[7%] top-0 h-auto w-[86%] max-w-none object-top"
                          />
                        </div>
                        <div className="absolute bottom-0 left-0 right-0 z-20 animate-event-in rounded-3xl border-[7px] border-[#15191c] bg-white px-5 py-2 text-center text-[#15191c] shadow-[0_10px_30px_rgba(0,0,0,0.45)] sm:px-10 sm:py-3">
                          <div className="font-persian relative z-40 flex items-center justify-center gap-2 text-2xl font-black uppercase leading-none sm:gap-3 sm:text-5xl">
                            <span>{hintOverlay.word}</span>
                            <span
                              className={
                                hintOverlay.team === "blue"
                                  ? "text-[#159dce]"
                                  : "text-[#d66055]"
                              }
                            >
                              {hintOverlay.number}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            </section>

            <aside className="hidden min-h-0 flex-col gap-1 overflow-hidden sm:flex">
              <TeamPanel
                team="red"
                theme={state.game.theme}
                ownerIds={state.room.ownerIds}
                remainingCards={redCardsRemaining}
                operatives={redOperatives}
                active={isRedTurn}
                canManagePlayers={isRoomOwner}
                onPlayerClick={handleGamePlayerClick}
                localTelegramId={user?.telegramId}
                localPresenceStatus={localPresenceStatus}
                className="h-24 shrink-0"
              />
              <div className="flex self-center items-center justify-center gap-5 px-2 py-1">
                <TeamCardStack
                  team="red"
                  remainingCards={redCardsRemaining}
                  theme={state.game.theme}
                />
                <div className="game-score game-score-red min-w-10 text-center text-[2.8rem] font-black leading-none tracking-[-0.08em] tabular-nums text-white">
                  {redCardsRemaining}
                </div>
              </div>
              <SpymasterPanel
                team="red"
                theme={state.game.theme}
                ownerIds={state.room.ownerIds}
                player={redSpymaster}
                active={isRedTurn}
                canManagePlayers={isRoomOwner}
                onPlayerClick={handleGamePlayerClick}
                localTelegramId={user?.telegramId}
                localPresenceStatus={localPresenceStatus}
              />
            </aside>
          </div>
        </main>

        <footer className="gameplay-action-dock">
          <div className="gameplay-action-content">
            {gameFinished ? (
              <section className="game-finish-sheet">
                <div className="game-finish-title">
                  <div className="text-sm font-black uppercase leading-tight">
                    {state.game.winningTeam
                      ? `${state.game.winningTeam} wins`
                      : "No winner"}
                  </div>
                  <div className="text-[10px] font-semibold leading-tight text-white/70">
                    {finishReason}
                  </div>
                </div>
                <button
                  type="button"
                  aria-label={
                    inspectFinishedBoard
                      ? "Hide finished board"
                      : "Show finished board"
                  }
                  aria-pressed={inspectFinishedBoard}
                  onClick={() =>
                    setInspectFinishedBoard((current) => !current)
                  }
                  className="rounded-lg border border-white/30 bg-white/10 px-2 text-[10px] font-bold text-white"
                >
                  <span className="game-finish-toggle-label">
                    <span
                      aria-hidden={inspectFinishedBoard}
                      className={inspectFinishedBoard ? "opacity-0" : "opacity-100"}
                    >
                      Board
                    </span>
                    <span
                      aria-hidden={!inspectFinishedBoard}
                      className={inspectFinishedBoard ? "opacity-100" : "opacity-0"}
                    >
                      Hide
                    </span>
                  </span>
                </button>
                {isRoomOwner ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setEndGameConfirmation("rematch")}
                      className="rounded-lg border border-[#9be783] bg-[#35b94b] px-2 text-[10px] font-black uppercase text-white"
                    >
                      Replay
                    </button>
                    <button
                      type="button"
                      onClick={() => setEndGameConfirmation("lobby")}
                      className="rounded-lg border border-white/70 bg-white px-2 text-[10px] font-black uppercase text-[#28618d]"
                    >
                      Lobby
                    </button>
                  </>
                ) : null}
                {endGameConfirmation && isRoomOwner ? (
                  <div
                    role="dialog"
                    aria-modal="true"
                    className="game-finish-confirmation rounded-2xl border-2 border-white/25 bg-[#292929] p-4 text-white shadow-[0_12px_30px_rgba(0,0,0,0.55)]"
                  >
                    <h2 className="text-base font-black">
                      {endGameConfirmation === "rematch"
                        ? "Start a quick replay?"
                        : "Return to lobby?"}
                    </h2>
                    <p className="mt-2 text-sm text-white/75">
                      {endGameConfirmation === "rematch"
                        ? "A new board will be created for the next game."
                        : "Every player will return to the lobby."}
                    </p>
                    <div className="mt-4 flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEndGameConfirmation(null)}
                        className="rounded-lg border border-white/25 px-3 py-2 text-sm font-bold text-white/80"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const action = endGameConfirmation;
                          setEndGameConfirmation(null);
                          if (action === "rematch") handleQuickRematch();
                          else handleResetGame();
                        }}
                        className="rounded-lg bg-[#d84c3e] px-3 py-2 text-sm font-bold text-white"
                      >
                        Confirm
                      </button>
                    </div>
                  </div>
                ) : null}
                {inspectFinishedBoard ? (
                  <div className="game-finish-summary" role="status">
                    25 cards | all colors revealed
                  </div>
                ) : null}
              </section>
            ) : canTakeTurn ? (
              <TurnActionBar
                hintWord={null}
                hintNumber={null}
                canPass={false}
                canTake
                onPass={() => undefined}
                onTake={() => {
                  takeTurn();
                }}
              />
            ) : canSubmitHint ? (
              <HintComposer
                word={hintDraft.word}
                number={hintDraft.number}
                submitting={hintSubmitting}
                onWordChange={(word) =>
                  setHintDraft((current) => ({ ...current, word }))
                }
                onNumberChange={handleHintNumberChange}
                onSubmit={() => {
                  submitHint(hintDraft.word, hintDraft.number);
                }}
                canPass={canPassTurn}
                onPass={() => {
                  passTurn();
                }}
              />
            ) : canPassTurn ? (
              <TurnActionBar
                hintWord={state.game.currentHintWord}
                hintNumber={state.game.currentHintNumber}
                canPass={canPassTurn}
                canTake={canTakeTurn}
                onPass={() => {
                  passTurn();
                }}
                onTake={() => {
                  takeTurn();
                }}
              />
            ) : (
              <div
                className="flex h-12 w-full items-center justify-center rounded-2xl border border-white/20 bg-black/20 px-3 text-center text-sm font-bold text-white/80"
                role="status"
                aria-live="polite"
              >
                {dockStatus}
              </div>
            )}
          </div>
        </footer>
      </div>

    </div>
  );
}
