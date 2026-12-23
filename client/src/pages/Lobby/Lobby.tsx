import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { PageContainer } from "@/components/PageContainer";
import { LoadingSkeleton } from "@/components/LoadingSkeleton";
import { Icon } from "@/components/Icon";
import { LoadingIndicator } from "@/components/LoadingIndicator";
import { StatusPanel } from "@/components/StatusPanel";
import { useAuthContext } from "@/context/AuthContext";
import { useHeaderPopup } from "@/context/HeaderPopupContext";
import { useSession } from "@/context/SessionContext";
import { useLobby } from "@/hooks/useLobby";
import { getSocketClient } from "@/socket/client";
import { createRoomMutationMetadata } from "@/socket/mutationMetadata";
import { avatarUrlForPlayer } from "@/lib/avatar";
import { playActionSound } from "@/lib/sound";
import { PlayerAdminBadge } from "@/components/PlayerAdminBadge";
import {
  getPlayerPresenceStatus,
  PresenceDot,
} from "@/components/PresenceDot";
import { useLocalPresenceStatus } from "@/hooks/useLocalPresenceStatus";
import { isDevModeEnabled } from "@/lib/dev";
import { useToast } from "@/context/ToastContext";
import { useAppState } from "@/state/AppStateContext";
import {
  setLobbyHostActionPending,
  setLobbyPendingAssignment,
  setLobbySettingsPopup,
  setLobbyStarting,
} from "@/state/appActions";
import type { HostControlAction } from "@/state/appReducer";
import { LobbyAssignmentsPanel } from "./LobbyAssignmentsPanel";
import { LobbyHeaderBar } from "./LobbyHeaderBar";
import { LobbySettingsPanel } from "./LobbySettingsPanel";
import type {
  PlayerRole,
  Room,
  RoomSettings,
  Team,
} from "../../../../shared/src/types/room";
import type { GameTheme } from "../../../../shared/src/types/theme";

type AssignmentTeam = Team | null;

function getPlayerReadinessLabel(player: Room["players"][number]): string {
  if (!player.team) {
    return "Spectator";
  }

  if (player.role === "spymaster" || player.role === "operative") {
    return "Ready";
  }

  return "Waiting";
}

function isPlayerReady(player: Room["players"][number]): boolean {
  return Boolean(player.team && player.role);
}

interface LobbyPageProps {
  roomCode: string;
  onLeave: () => void;
  onGameStart: () => void;
}

export interface SettingsFormState {
  theme: GameTheme;
  maxPlayers: number;
  allowSpectators: boolean;
  privateRoom: boolean;
  gameMode: "standard" | "rush";
  timer: "none" | "30" | "60" | "90";
  spymasterTimer: number;
  operativeTimer: number;
  firstClueBonus: number;
  language: "fa" | "en" | "es" | "he";
  wordPack: "classic" | "party" | "custom";
  customWords: string[];
}

function createDefaultSettingsForm(): SettingsFormState {
  return {
    theme: "classic",
    maxPlayers: 16,
    allowSpectators: false,
    privateRoom: false,
    gameMode: "standard",
    timer: "60",
    spymasterTimer: 180,
    operativeTimer: 120,
    firstClueBonus: 120,
    language: "fa",
    wordPack: "classic",
    customWords: [],
  };
}

function settingsFormFromRoom(settings: RoomSettings): SettingsFormState {
  return {
    ...settings,
    theme: settings.theme ?? "classic",
    spymasterTimer: settings.spymasterTimer ?? 180,
    operativeTimer: settings.operativeTimer ?? 120,
    firstClueBonus: settings.firstClueBonus ?? 120,
    customWords: uniqueCustomWords(settings.customWords ?? []),
  };
}

function uniqueCustomWords(words: string[]): string[] {
  const uniqueWords = new Map<string, string>();
  for (const rawWord of words) {
    const word = rawWord.trim();
    const key = word.toLowerCase();
    if (word && !uniqueWords.has(key)) uniqueWords.set(key, word);
  }
  return [...uniqueWords.values()];
}

function areSettingsFormsEqual(
  left: SettingsFormState,
  right: SettingsFormState,
): boolean {
  return (
    left.theme === right.theme &&
    left.maxPlayers === right.maxPlayers &&
    left.allowSpectators === right.allowSpectators &&
    left.privateRoom === right.privateRoom &&
    left.gameMode === right.gameMode &&
    left.timer === right.timer &&
    left.spymasterTimer === right.spymasterTimer &&
    left.operativeTimer === right.operativeTimer &&
    left.firstClueBonus === right.firstClueBonus &&
    left.language === right.language &&
    left.wordPack === right.wordPack &&
    left.customWords.length === right.customWords.length &&
    left.customWords.every((word, index) => word === right.customWords[index])
  );
}

export function LobbyPage({ roomCode, onLeave, onGameStart }: LobbyPageProps) {
  const { user } = useAuthContext();
  const { session, updateSession } = useSession();
  const { room, loading, error, refreshLobby, applyOptimisticRoom } =
    useLobby({ roomCode });
  const socket = useMemo(() => getSocketClient(), []);
  const { registerPopup, openPopup, closePopup, open: popupOpen } =
    useHeaderPopup();
  const toast = useToast();
  const { state: appState, dispatch } = useAppState();
  const localPresenceStatus = useLocalPresenceStatus(
    appState.socket.connectionState,
  );
  const {
    starting,
    hostActionPending,
    pendingAssignment,
    settingsPopupAction,
  } = appState.ui.lobby;
  const popupOwnerRef = useRef<"settings" | "assignment" | null>(null);
  const [settingsForm, setSettingsForm] =
    useState<SettingsFormState>(createDefaultSettingsForm);
  const [settingsDraft, setSettingsDraft] =
    useState<SettingsFormState>(createDefaultSettingsForm);
  const previousPlayerCountRef = useRef<number | null>(null);

  useEffect(() => {
    if (!room) {
      previousPlayerCountRef.current = null;
      return;
    }

    setSettingsForm(settingsFormFromRoom(room.settings));
  }, [room]);

  useEffect(() => {
    if (popupOpen || !settingsPopupAction) return;
    popupOwnerRef.current = null;
    dispatch(setLobbySettingsPopup(null));
    if (room) setSettingsDraft(settingsFormFromRoom(room.settings));
  }, [dispatch, popupOpen, room, settingsPopupAction]);

  useEffect(() => {
    if (!room) return;
    const playerCount = room.players.length;
    const previousPlayerCount = previousPlayerCountRef.current;
    if (previousPlayerCount !== null && playerCount !== previousPlayerCount) {
      playActionSound(
        playerCount > previousPlayerCount ? "join" : "leave",
        room.settings.theme ?? "classic",
      );
    }
    previousPlayerCountRef.current = playerCount;
  }, [room]);

  // If the room transitions to playing, notify parent to switch to game view.
  useEffect(() => {
    if (room && room.status === "playing") {
      try {
        onGameStart();
      } catch {
        // ignore
      }
    }
  }, [room, onGameStart]);

  // Clear starting state when server confirms game initialization
  useEffect(() => {
    if (starting && room && room.status === "playing") {
      dispatch(setLobbyStarting(false));
    }
  }, [dispatch, starting, room]);

  // Fallback: clear starting state if server doesn't respond within 12s
  useEffect(() => {
    if (!starting) return;
    const timer = window.setTimeout(() => {
      dispatch(setLobbyStarting(false));
      toast.error("Starting timed out. Server did not respond.");
    }, 12000);
    return () => window.clearTimeout(timer);
  }, [dispatch, starting, toast]);

  useEffect(() => {
    const handleRoomError = (payload: { message?: unknown }) => {
      dispatch(setLobbyStarting(false));
      toast.error(
        typeof payload.message === "string"
          ? payload.message
          : "The room action could not be completed.",
      );
    };

    socket.on("room:error", handleRoomError);
    return () => {
      socket.off("room:error", handleRoomError);
    };
  }, [dispatch, socket, toast]);

  const currentPlayer = room?.players.find(
    (player) => player.telegramId === user?.telegramId,
  );

  // Check if room has valid ownership info
  const hasValidOwnershipInfo = Boolean(
    room &&
    Number.isInteger(room.ownerId) &&
    room.ownerId > 0 &&
    Array.isArray(room.ownerIds) &&
    room.ownerIds.length > 0,
  );

  const isOwner = Boolean(
    currentPlayer &&
    room &&
    (room.ownerId === currentPlayer.telegramId ||
      room.ownerIds.includes(currentPlayer.telegramId)),
  );
  const isRoomCreator = Boolean(
    room && user?.telegramId !== undefined && room.ownerId === user.telegramId,
  );

  function handleStartGame() {
    const activeSocket = getSocketClient();
    if (!activeSocket || !room || !user) {
      toast.error("Socket connection is unavailable.");
      return;
    }
    if (!isOwner) {
      toast.error("Only the room owner can start the game.");
      return;
    }

    // show transient starting UI until server initializes the game
    dispatch(setLobbyStarting(true));
    activeSocket.emit("room:start", {
      roomCode: room.roomCode,
      ownerTelegramId: user.telegramId,
      ...createRoomMutationMetadata(room),
    });
  }

  function handleResetTeams() {
    const activeSocket = getSocketClient();
    if (!activeSocket || !room || !user) {
      toast.error("Socket connection is unavailable.");
      return;
    }

    if (!isOwner) {
      toast.error("Only the room owner can reset teams.");
      return;
    }

    activeSocket.emit("room:resetTeams", {
      roomCode: room.roomCode,
      ownerTelegramId: user.telegramId,
      ...createRoomMutationMetadata(room),
    });
  }

  function handleRandomizeTeams() {
    const activeSocket = getSocketClient();
    if (!activeSocket || !room || !user) {
      toast.error("Socket connection is unavailable.");
      return;
    }

    if (!isOwner) {
      toast.error("Only the room owner can randomize teams.");
      return;
    }

    activeSocket.emit("room:shuffleTeams", {
      roomCode: room.roomCode,
      ownerTelegramId: user.telegramId,
      ...createRoomMutationMetadata(room),
    });
  }

  function handleToggleAdmin(targetTelegramId: number, isAdmin: boolean) {
    const activeSocket = getSocketClient();
    if (!activeSocket || !room || !user || !isRoomCreator) {
      toast.error("Only the room creator can manage admins.");
      return;
    }

    activeSocket.emit("room:setAdmin", {
      roomCode: room.roomCode,
      creatorTelegramId: user.telegramId,
      targetTelegramId,
      isAdmin,
      ...createRoomMutationMetadata(room),
    });
    closePopup();
  }

  function handleAssignPlayer(
    targetTelegramId: number,
    team: "blue" | "red" | null,
    role: "operative" | "spymaster",
  ) {
    if (!socket || !room || !user || !isOwner) {
      toast.error("Only room admins can assign players.");
      return;
    }

    socket.emit("room:assignPlayer", {
      roomCode: room.roomCode,
      actorTelegramId: user.telegramId,
      targetTelegramId,
      team,
      role,
      ...createRoomMutationMetadata(room),
    });
    closePopup();
  }

  function handleKickPlayer(targetTelegramId: number) {
    const activeSocket = getSocketClient();
    if (!activeSocket || !room || !user || !isOwner) {
      toast.error("Only room admins can remove spectators.");
      return;
    }

    activeSocket.emit("room:kickPlayer", {
      roomCode: room.roomCode,
      actorTelegramId: user.telegramId,
      targetTelegramId,
      ...createRoomMutationMetadata(room),
    });
    closePopup();
  }

  function handlePlayerClick(player: Room["players"][number]) {
    if (!isOwner || !room || !user) {
      return;
    }

    popupOwnerRef.current = "assignment";
    dispatch(setLobbySettingsPopup(null));
    const isAdmin = room.ownerIds.includes(player.telegramId);
    const isCreator = player.telegramId === room.ownerId;
    registerPopup(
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
                handleAssignPlayer(
                  player.telegramId,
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
          onClick={() =>
            handleAssignPlayer(player.telegramId, null, "operative")
          }
          className="w-full rounded-full border-2 border-white px-3 py-3 text-sm font-black text-white"
        >
          Spectators
        </button>
        {!isCreator && player.team === null ? (
          <button
            type="button"
            onClick={() => handleKickPlayer(player.telegramId)}
            className="flex w-full items-center justify-center gap-2 rounded-full border-2 border-[#ff554b] px-3 py-3 text-sm font-black text-[#ff8b84]"
          >
            <Icon name="close" size={16} />
            Remove spectator
          </button>
        ) : null}
        {isRoomCreator && !isCreator ? (
          <button
            type="button"
            onClick={() => handleToggleAdmin(player.telegramId, !isAdmin)}
            className="w-full rounded-full bg-[#2fd000] px-3 py-3 text-sm font-black text-white"
          >
            {isAdmin ? "Remove admin" : "Promote"}
          </button>
        ) : null}
      </div>,
      "Assign role",
    );
    openPopup();
  }

  function handleAddBot() {
    const activeSocket = getSocketClient();
    if (!activeSocket || !room) {
      toast.error("Socket connection is unavailable.");
      return;
    }

    activeSocket.emit("room:addBot", {
      roomCode: room.roomCode,
      ...createRoomMutationMetadata(room),
    });
  }

  function handleOpenSettingsPopup(action: HostControlAction) {
    if (!room || !isOwner) return;
    setSettingsDraft(settingsFormFromRoom(room.settings));
    popupOwnerRef.current = "settings";
    dispatch(setLobbySettingsPopup(action));
    openPopup();
  }

  const handleCloseSettingsPopup = useCallback(
    (resetDraft?: SettingsFormState) => {
      popupOwnerRef.current = null;
      setSettingsDraft(
        resetDraft ??
          (room ? settingsFormFromRoom(room.settings) : settingsForm),
      );
      dispatch(setLobbySettingsPopup(null));
      closePopup();
    },
    [closePopup, dispatch, room, settingsForm],
  );

  const isSettingsDirty = !areSettingsFormsEqual(settingsForm, settingsDraft);
  const hasInvalidCustomWordPack =
    settingsDraft.wordPack === "custom" &&
    uniqueCustomWords(settingsDraft.customWords).length < 25;

  const handleSettingsSave = useCallback(() => {
    const activeSocket = getSocketClient();
    if (!activeSocket || !room || !user) {
      toast.error("Socket connection is unavailable.");
      return;
    }

    if (!isOwner) {
      toast.error("Only the room owner can save settings.");
      return;
    }

    if (!settingsPopupAction || !isSettingsDirty) return;
    if (hasInvalidCustomWordPack) {
      toast.error("Minimum 25 unique words are required for a custom pack.");
      return;
    }

    dispatch(setLobbyHostActionPending(true));
    activeSocket.timeout(8000).emit(
      "room:updateSettings",
      {
        roomCode: room.roomCode,
        ownerTelegramId: user.telegramId,
        settings: {
          ...settingsDraft,
          customWords: uniqueCustomWords(settingsDraft.customWords),
        },
        ...createRoomMutationMetadata(room),
      },
      (timeoutError, response?: { error?: string; message?: string }) => {
        dispatch(setLobbyHostActionPending(false));
        if (timeoutError) {
          toast.error("Saving game settings timed out. Please try again.");
          return;
        }
        if (response?.error) {
          toast.error(response.message ?? response.error);
          return;
        }
        if (settingsPopupAction === "theme") {
          playActionSound("theme", settingsDraft.theme);
        }
        setSettingsForm(settingsDraft);
        handleCloseSettingsPopup(settingsDraft);
      },
    );
  }, [
    handleCloseSettingsPopup,
    dispatch,
    hasInvalidCustomWordPack,
    isOwner,
    isSettingsDirty,
    room,
    setSettingsForm,
    settingsDraft,
    settingsPopupAction,
    toast,
    user,
  ]);

  // Compact custom word editor used inside the word-pack popup.
  function WordPackEditor() {
    const customWordsText = settingsDraft.customWords.join("\n");
    const uniqueWordCount = uniqueCustomWords(settingsDraft.customWords).length;
    const isBelowMinimum = uniqueWordCount < 25;

    return (
      <div className="space-y-4">
        {[
          { value: "classic", label: "Classic Pack" },
          { value: "party", label: "Party Pack" },
          { value: "custom", label: "Custom Word Pack" },
        ].map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() =>
              setSettingsDraft((current) => ({
                ...current,
                wordPack: option.value as SettingsFormState["wordPack"],
              }))
            }
            className={`min-h-11 w-full rounded-3xl border px-4 py-3 text-left font-semibold ${
              settingsDraft.wordPack === option.value
                ? "border-[#2cc86c] bg-white/10 text-white"
                : "border-white/10 bg-(--app-background) text-(--app-text)"
            }`}
          >
            {option.label}
          </button>
        ))}
        {settingsDraft.wordPack === "custom" ? (
          <div className="rounded-[22px] bg-black p-2">
            <textarea
              value={customWordsText}
              onChange={(event) =>
                setSettingsDraft((current) => ({
                  ...current,
                  customWords: event.target.value
                    .split(/\r?\n/)
                    .map((word) => word.trim())
                    .filter(Boolean),
                }))
              }
              placeholder="Enter a custom word"
              rows={9}
              className="w-full resize-y rounded-xl border border-white/30 bg-[#020817] px-3 py-3 font-mono text-base text-white outline-none placeholder:text-white/45 focus:border-white"
              aria-label="Custom words"
            />
            <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-white/65">
              <span>One word per line | Keep it short and simple</span>
              <strong className="shrink-0 text-sm text-white">
                Unique words: {uniqueWordCount}
              </strong>
            </div>
            <p
              aria-live="polite"
              className={`min-h-4 text-xs ${
                isBelowMinimum ? "text-red-300" : "invisible"
              }`}
            >
              Minimum 25 unique words required
            </p>
          </div>
        ) : null}
      </div>
    );
  }

  useEffect(() => {
    if (popupOwnerRef.current !== "settings" || !settingsPopupAction || !room) {
      return;
    }

    const titleMap: Record<HostControlAction, string> = {
      timer: "Timer",
      "word-pack": "Word packs & language",
      theme: "Theme",
    };

    const title = titleMap[settingsPopupAction] ?? "Setting";

    registerPopup(
      <div className="space-y-4">
        {settingsPopupAction === "theme" ? (
          <div className="grid grid-cols-1 gap-2">
            {[
              {
                value: "classic" as const,
                label: "Classic",
                detail: "Bright teams and classic emoji avatars",
              },
              {
                value: "persian" as const,
                label: "Persian",
                detail: "Persian portraits and patterned teams",
              },
              {
                value: "meme" as const,
                label: "Meme",
                detail: "Meme characters and bold team colors",
              },
            ].map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => {
                  setSettingsDraft((current) => ({
                    ...current,
                    theme: option.value,
                  }));
                  playActionSound("theme", option.value);
                }}
                className={`min-h-16 rounded-2xl border-2 px-4 py-3 text-left transition ${
                  settingsDraft.theme === option.value
                    ? "border-[#2cc86c] bg-[#2cc86c]/15 text-white shadow-[inset_0_0_0_1px_rgba(44,200,108,0.3)]"
                    : "border-white/10 bg-(--app-background) text-(--app-text)"
                }`}
              >
                <span className="block text-base font-black">
                  {option.label}
                </span>
                <span className="mt-1 block text-xs text-white/60">
                  {option.detail}
                </span>
              </button>
            ))}
          </div>
        ) : settingsPopupAction === "timer" ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              {[
                ["Cluegiver timer", settingsDraft.spymasterTimer, "spymasterTimer"],
                ["Operative timer", settingsDraft.operativeTimer, "operativeTimer"],
              ].map(([label, value, field]) => (
                <div
                  key={label}
                  className={`rounded-[22px] bg-black px-3 py-3 text-white ${
                    settingsDraft.timer === "none" ? "opacity-50" : ""
                  }`}
                >
                  <p className="text-sm font-semibold">{label}</p>
                  <div className="relative mt-2">
                    <input
                      type="number"
                      min="0"
                      step="30"
                      value={value}
                      disabled={settingsDraft.timer === "none"}
                      onChange={(event) => {
                        const nextValue = Math.max(
                          0,
                          Number(event.target.value) || 0,
                        );
                        setSettingsDraft((current) => ({
                          ...current,
                          timer: "90",
                          ...(field === "spymasterTimer"
                            ? { spymasterTimer: nextValue }
                            : { operativeTimer: nextValue }),
                        }));
                      }}
                      className="min-h-11 w-full rounded-xl bg-[#d7d7d7] px-3 pr-8 text-center text-lg font-bold tabular-nums text-[#191919] disabled:cursor-not-allowed"
                      aria-label={String(label)}
                    />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm font-bold text-[#191919]">
                      s
                    </span>
                  </div>
                </div>
              ))}
              <div
                className={`col-span-2 rounded-[22px] bg-black px-3 py-3 text-white ${
                  settingsDraft.timer === "none" ? "opacity-50" : ""
                }`}
              >
                <p className="text-sm font-semibold">
                  Extra time for first clue
                </p>
                <div className="relative mt-2">
                  <input
                    type="number"
                    min="0"
                    step="30"
                    value={settingsDraft.firstClueBonus}
                    disabled={settingsDraft.timer === "none"}
                    onChange={(event) =>
                      setSettingsDraft((current) => ({
                        ...current,
                        timer: "90",
                        firstClueBonus: Math.max(
                          0,
                          Number(event.target.value) || 0,
                        ),
                      }))
                    }
                    className="min-h-11 w-full rounded-xl bg-[#d7d7d7] px-3 pr-8 text-center text-lg font-bold tabular-nums text-[#191919] disabled:cursor-not-allowed"
                    aria-label="Extra time for first clue"
                  />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm font-bold text-[#191919]">
                    s
                  </span>
                </div>
              </div>
            </div>
            <div className="px-1">
              <input
                type="range"
                min="0"
                max="3"
                step="1"
                className="h-10 min-h-10 w-full accent-[#2cc86c]"
                value={
                  settingsDraft.timer === "none"
                    ? 0
                    : settingsDraft.timer === "30"
                      ? 1
                      : settingsDraft.timer === "60"
                        ? 2
                        : 3
                }
                onChange={(event) => {
                  const index = Number(event.target.value);
                  setSettingsDraft((current) => {
                    if (index === 0) {
                      return {
                        ...current,
                        timer: "none",
                        spymasterTimer: 0,
                        operativeTimer: 0,
                        firstClueBonus: 0,
                      };
                    }
                    if (index === 1) {
                      return {
                        ...current,
                        timer: "30",
                        spymasterTimer: 90,
                        operativeTimer: 60,
                        firstClueBonus: 60,
                      };
                    }
                    if (index === 2) {
                      return {
                        ...current,
                        timer: "60",
                        spymasterTimer: 180,
                        operativeTimer: 120,
                        firstClueBonus: 120,
                      };
                    }
                    return {
                      ...current,
                      timer: "90",
                      ...(current.timer === "none"
                        ? {
                            spymasterTimer: 180,
                            operativeTimer: 120,
                            firstClueBonus: 120,
                          }
                        : {}),
                    };
                  });
                }}
                aria-label="Timer preset"
              />
              <div className="mt-2 grid grid-cols-4 text-center text-xs font-black uppercase tracking-wide text-white/75">
                <span
                  className={
                    settingsDraft.timer === "none" ? "text-[#2cc86c]" : ""
                  }
                >
                  Off
                </span>
                <span
                  className={
                    settingsDraft.timer === "30" ? "text-[#2cc86c]" : ""
                  }
                >
                  Quick
                </span>
                <span
                  className={
                    settingsDraft.timer === "60" ? "text-[#2cc86c]" : ""
                  }
                >
                  Relaxed
                </span>
                <span
                  className={
                    settingsDraft.timer === "90" ? "text-[#2cc86c]" : ""
                  }
                >
                  Custom
                </span>
              </div>
            </div>
          </div>
        ) : settingsPopupAction === "word-pack" ? (
          <div className="space-y-5">
            <div>
              <p className="mb-2 text-xs uppercase tracking-[0.2em] text-(--app-muted)">
                Language
              </p>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { value: "en", label: "English" },
                  { value: "fa", label: "Farsi" },
                  { value: "es", label: "Spanish" },
                  { value: "he", label: "Hebrew" },
                ].map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() =>
                      setSettingsDraft((current) => ({
                        ...current,
                        language: option.value as SettingsFormState["language"],
                      }))
                    }
                    className={`min-h-11 rounded-2xl border px-4 py-3 text-left font-semibold ${
                      settingsDraft.language === option.value
                        ? "border-[#2cc86c] bg-white/10 text-white"
                        : "border-white/10 bg-(--app-background) text-(--app-text)"
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <p className="mb-2 text-xs uppercase tracking-[0.2em] text-(--app-muted)">
                Word packs
              </p>
              <WordPackEditor />
            </div>
          </div>
        ) : null}

        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={handleSettingsSave}
            disabled={
              hostActionPending ||
              !isOwner ||
              !isSettingsDirty ||
              hasInvalidCustomWordPack
            }
            className="min-h-11 flex-1 rounded-full bg-[#2cc86c] px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:bg-white/15 disabled:text-white/45"
          >
            {hostActionPending ? "Saving..." : "Save Settings"}
          </button>
        </div>
      </div>,
      title,
    );
  }, [
    registerPopup,
    settingsPopupAction,
    settingsDraft,
    isOwner,
    isSettingsDirty,
    hasInvalidCustomWordPack,
    room,
    hostActionPending,
    handleSettingsSave,
    handleCloseSettingsPopup,
    socket,
  ]);

  function handleAssignmentChange(
    nextTeam: "blue" | "red",
    nextRole: "operative" | "spymaster",
  ) {
    const activeSocket = getSocketClient();
    if (!activeSocket || !room || !user) {
      toast.error("Socket connection is unavailable.");
      return;
    }

    const nextAssignment = { team: nextTeam, role: nextRole };
    if (pendingAssignment) {
      return;
    }

    const currentAssignment = currentPlayer
      ? { team: currentPlayer.team, role: currentPlayer.role }
      : null;

    if (
      currentAssignment &&
      currentAssignment.team === nextAssignment.team &&
      currentAssignment.role === nextAssignment.role
    ) {
      return;
    }

    applyOptimisticRoom(user.telegramId, nextTeam, nextRole);
    dispatch(setLobbyPendingAssignment(nextAssignment));

    updateSession({
      roomCode: room.roomCode,
      lastTeam: nextTeam,
      lastRole: nextRole,
      lastJoinedAt: new Date().toISOString(),
    });

    activeSocket.emit(
      "room:updateTeam",
      {
        roomCode: room.roomCode,
        telegramId: user.telegramId,
        team: nextTeam,
        role: nextRole,
        ...createRoomMutationMetadata(room),
      },
      async (ack?: { error?: string }) => {
        if (ack?.error) {
          toast.error(ack.error);
          dispatch(setLobbyPendingAssignment(null));
          return;
        }

        try {
          await refreshLobby(false);
        } finally {
          dispatch(setLobbyPendingAssignment(null));
        }
      },
    );
  }

  function handleJoinSpectators() {
    const activeSocket = getSocketClient();
    if (!activeSocket || !room || !user) {
      toast.error("Socket connection is unavailable.");
      return;
    }

    if (!room.settings.allowSpectators) {
      toast.error("Spectators are disabled for this room.");
      return;
    }

    if (!currentPlayer || currentPlayer.team === null) {
      return;
    }

    dispatch(setLobbyPendingAssignment(null));
    activeSocket.emit(
      "room:updateTeam",
      {
        roomCode: room.roomCode,
        telegramId: user.telegramId,
        team: null,
        role: "operative",
        ...createRoomMutationMetadata(room),
      },
      async (ack?: { error?: string }) => {
        if (ack?.error) {
          toast.error(ack.error);
          return;
        }
        await refreshLobby(false);
      },
    );
  }

  const devMode = isDevModeEnabled();
  const redPlayers =
    room?.players.filter((player) => player.team === "red") ?? [];
  const bluePlayers =
    room?.players.filter((player) => player.team === "blue") ?? [];
  const spectatorPlayers = room?.players.filter((player) => !player.team) ?? [];

  const displayBluePlayers = bluePlayers;
  const displayRedPlayers = redPlayers;
  const displaySpectatorPlayers = spectatorPlayers;

  const inviteUrl =
    typeof window !== "undefined" && room
      ? `${window.location.origin}${window.location.pathname}?room=${room.roomCode}`
      : "";

  const qrCells = useMemo(() => {
    if (!inviteUrl) {
      return Array.from({ length: 49 }, () => false);
    }

    const seed = [...inviteUrl].reduce(
      (accumulator, character) => accumulator + character.charCodeAt(0),
      0,
    );

    return Array.from({ length: 49 }, (_, index) => {
      const parity = (seed + index * 17 + (index % 7) * 3) % 10;
      return parity % 3 !== 0;
    });
  }, [inviteUrl]);

  const handleCopyRoomCode = async () => {
    if (!room?.roomCode) {
      return;
    }

    try {
      await navigator.clipboard.writeText(room.roomCode);
    } catch {
      toast.error("Unable to copy the room code.");
    }
  };

  const handleCopyInvite = async () => {
    if (!inviteUrl) {
      return;
    }

    try {
      await navigator.clipboard.writeText(inviteUrl);
    } catch {
      toast.error("Unable to copy the invite URL.");
    }
  };

  const handleShareInvite = async () => {
    if (!inviteUrl || !navigator.share) {
      toast.error("Share is not available in this browser.");
      return;
    }

    try {
      await navigator.share({
        title: `Join Words room ${room?.roomCode}`,
        text: "Join my Words room.",
        url: inviteUrl,
      });
    } catch {
      toast.error("Invite share canceled or unavailable.");
    }
  };

  return (
    <PageContainer>
      <div className="lobby-page mx-auto flex h-dvh max-h-dvh min-h-0 w-full max-w-150 flex-col overflow-hidden bg-[#070b12] px-3 pb-0 pt-0 text-white">
        {room ? (
          <LobbyHeaderBar
            playerCount={room.players.length}
            roomCode={room.roomCode}
            refreshingLobby={loading}
            onCopyRoomCode={handleCopyRoomCode}
            onLeave={onLeave}
            onRefresh={() => void refreshLobby()}
          />
        ) : null}

        <div className="flex h-8 shrink-0 items-center justify-center">
          {starting ? <LoadingIndicator /> : null}
        </div>

        <div className="lobby-content min-h-0 flex-1 overflow-hidden">
          {loading ? (
            <LoadingSkeleton variant="lobby" />
          ) : error ? (
            <div className="mb-4">
              <StatusPanel
                title="Lobby unavailable"
                description={error}
                tone="error"
              />
            </div>
          ) : room ? (
            <>
              <div className="lobby-body min-h-0 flex-1 overflow-y-auto overscroll-y-contain">
                <div className="lobby-room-meta mt-2 w-full shrink-0 px-2">
                  <div
                    className={`lobby-spectators rounded-xl border border-white/15 bg-white/5 px-3 py-2 ${
                      displaySpectatorPlayers.length === 0
                        ? "lobby-spectators-empty"
                        : ""
                    }`}
                  >
                    {displaySpectatorPlayers.length === 0 ? (
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-xs font-black uppercase tracking-[0.18em] text-white/60">
                          Spectators
                        </div>
                        <div className="text-xs text-white/40 italic">
                          No spectators
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-xs font-black uppercase tracking-[0.18em] text-white/60">
                            Spectators
                          </div>
                        </div>
                        <div className="lobby-spectator-list flex min-h-10 items-center justify-center gap-2 overflow-x-auto py-1">
                          {displaySpectatorPlayers.map((p) => {
                            const presenceStatus =
                              p.telegramId === user?.telegramId
                                ? localPresenceStatus
                                : getPlayerPresenceStatus(p);
                            return (
                              <div
                                key={p.userId}
                                className="relative flex flex-col items-center gap-0.5 rounded-full bg-white/5 px-1.5 py-0.5"
                              >
                                <button
                                  type="button"
                                  onClick={() => handlePlayerClick(p)}
                                  disabled={!isOwner}
                                  className="flex min-h-0 flex-col items-center gap-0.5 py-0"
                                >
                                  <span className="relative">
                                    <img
                                      src={avatarUrlForPlayer(p)}
                                      alt={p.displayName}
                                      className={`h-7 w-7 rounded-full object-cover ${presenceStatus === "offline" ? "opacity-60" : ""}`}
                                    />
                                    <PresenceDot
                                      status={presenceStatus}
                                      className="border-white"
                                    />
                                    <PlayerAdminBadge
                                      isAdmin={room.ownerIds.includes(
                                        p.telegramId,
                                      )}
                                    />
                                  </span>
                                  <span className="whitespace-nowrap text-xs font-semibold text-white">
                                    {p.displayName}
                                  </span>
                                </button>
                                {isOwner &&
                                presenceStatus === "offline" &&
                                p.telegramId !== room.ownerId ? (
                                  <button
                                    type="button"
                                    aria-label={`Remove ${p.displayName}`}
                                    title="Remove offline spectator"
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      handleKickPlayer(p.telegramId);
                                    }}
                                    className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-[#ff554b] text-white"
                                  >
                                    <Icon name="close" size={12} />
                                  </button>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                      </>
                    )}
                  </div>
                </div>

                <LobbySettingsPanel
                  settingsForm={settingsForm}
                  isOwner={isOwner}
                  onResetTeams={handleResetTeams}
                  onRandomizeTeams={handleRandomizeTeams}
                  onOpenTimerSettings={() => handleOpenSettingsPopup("timer")}
                  onOpenWordPackSettings={() =>
                    handleOpenSettingsPopup("word-pack")
                  }
                  onOpenThemeSettings={() => handleOpenSettingsPopup("theme")}
                />

                <div className="lobby-team-cards-scroll shrink-0">
                  <LobbyAssignmentsPanel
                    bluePlayers={displayBluePlayers}
                    redPlayers={displayRedPlayers}
                    ownerIds={room.ownerIds}
                    onAssignmentChange={handleAssignmentChange}
                    pendingAssignment={pendingAssignment}
                    canManagePlayers={isOwner}
                    onPlayerClick={handlePlayerClick}
                    activeTeam={currentPlayer?.team}
                    activeRole={currentPlayer?.role}
                    theme={room.settings.theme}
                    localTelegramId={user?.telegramId}
                    localPresenceStatus={localPresenceStatus}
                  />
                </div>
              </div>
              <footer className="lobby-sticky-action sticky bottom-0 z-10 shrink-0">
                {isOwner ? (
                  <button
                    type="button"
                    onClick={handleStartGame}
                    className="lobby-start-button min-h-12 w-full rounded-full border-2 border-[#a5ff55] bg-linear-to-b from-[#54e313] to-[#25b900] px-4 py-2 text-2xl font-black uppercase tracking-tight text-white shadow-[inset_0_2px_0_rgba(255,255,255,0.42),0_5px_0_#168900,0_12px_18px_rgba(40,200,100,0.35)]"
                  >
                    Start game
                  </button>
                ) : (
                  <div
                    className="lobby-ready-status flex min-h-12 items-center justify-between gap-2 rounded-xl border border-white/15 bg-[#111820] px-3 py-2"
                    role="status"
                  >
                    <span className="text-xs font-bold text-white">
                      {currentPlayer && isPlayerReady(currentPlayer)
                        ? "Ready to play"
                        : "Choose a team to be ready"}
                    </span>
                    <span className="text-[10px] text-white/60">
                      Waiting for host
                    </span>
                  </div>
                )}
              </footer>
            </>
          ) : null}
        </div>
      </div>
    </PageContainer>
  );
}
