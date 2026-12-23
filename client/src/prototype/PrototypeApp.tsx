import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";

import { GameLog, type GameLogEntry } from "@/pages/Game/GameLog";
import { GameBoardSurface } from "@/pages/Game/GameBoardSurface";
import { GameHeaderBar } from "@/pages/Game/GameHeaderBar";
import { GameLoadingBar } from "@/components/GameLoadingBar";
import { useLocalPresenceStatus } from "@/hooks/useLocalPresenceStatus";
import { HintComposer } from "@/pages/Game/HintComposer";
import { GuestEntryPanel } from "@/pages/Home/Home";
import { SpymasterPanel } from "@/pages/Game/SpymasterPanel";
import { TeamCardStack } from "@/pages/Game/TeamCardStack";
import { TeamPanel } from "@/pages/Game/TeamPanel";
import { TurnActionBar } from "@/pages/Game/TurnActionBar";
import { TurnBanner } from "@/pages/Game/TurnBanner";
import { LobbyHeaderBar } from "@/pages/Lobby/LobbyHeaderBar";
import { LobbyAssignmentsPanel } from "@/pages/Lobby/LobbyAssignmentsPanel";
import { LobbySettingsPanel } from "@/pages/Lobby/LobbySettingsPanel";
import type { SettingsFormState } from "@/pages/Lobby/Lobby";
import type { SocketConnectionState } from "@/state/appReducer";
import type { GameView, Turn } from "../../../shared/src/types/game.js";
import type { Room } from "../../../shared/src/types/room.js";

import {
  createPrototypeGame,
  createPrototypeRoom,
  prototypePlayers,
} from "./prototypeFixtures";

const stages = [
  { label: "Entry", title: "Entry screen" },
  { label: "Lobby", title: "Lobby: owner and player views" },
  { label: "Clue", title: "Cluegiver giving a clue" },
  { label: "Wait", title: "Operative waiting for a clue" },
  { label: "Guess", title: "Operative guessing" },
  { label: "Select", title: "Card selected; confirm or cancel" },
  { label: "Switch", title: "Turn switched to the other team" },
  { label: "Role", title: "Live role changes" },
  { label: "Network", title: "Quiet presence and silent recovery" },
  { label: "Finish", title: "Finished game and replay" },
] as const;

type LayoutShiftEntry = PerformanceEntry & {
  hadRecentInput: boolean;
  value: number;
};

interface BoardMeasurement {
  top: number;
  height: number;
}

interface ShiftStats {
  count: number;
  recentInputCount: number;
  totalValue: number;
}

const emptyShiftStats: ShiftStats = {
  count: 0,
  recentInputCount: 0,
  totalValue: 0,
};

const settingsForm: SettingsFormState = {
  theme: "classic",
  maxPlayers: 16,
  allowSpectators: true,
  privateRoom: false,
  gameMode: "standard",
  timer: "60",
  spymasterTimer: 60,
  operativeTimer: 60,
  firstClueBonus: 0,
  language: "en",
  wordPack: "classic",
  customWords: [],
};

const gameLogEntries: GameLogEntry[] = [
  {
    id: "prototype-hint",
    kind: "hint",
    team: "red",
    word: "ORCHARD",
    number: 2,
    playerId: "prototype-red-spymaster",
  },
  {
    id: "prototype-guess",
    kind: "reveal",
    team: "red",
    word: "APPLE",
    playerId: "prototype-red-operative",
    color: "red",
    correct: true,
  },
];

function getDisplayRole(
  stage: number,
  roleStage: "operative" | "spymaster",
): "operative" | "spymaster" {
  if (stage === 2 || stage === 6) return "spymaster";
  if (stage === 7) return roleStage;
  return "operative";
}

function getGameForStage(
  stage: number,
  displayRole: "operative" | "spymaster",
  selectedIndex: number | null,
  gameNumber: number,
): GameView {
  const isFinished = stage === 9;
  const currentTurn: Turn = stage === 6 ? "blue" : "red";
  const hasHint = stage === 4 || stage === 5 || stage === 7 || stage === 8;
  const phase =
    stage === 2 || stage === 3 ? "spymaster" : "operatives";

  return createPrototypeGame({
    role: displayRole,
    currentTurn,
    phase,
    hasHint,
    selectedCardIndex: stage === 5 ? selectedIndex : null,
    finished: isFinished,
    gameNumber,
  });
}

function GamePreview({
  stage,
  room,
  ownerView,
  displayRole,
  roleStage,
  game,
  connectionState,
  selectedIndex,
  setSelectedIndex,
  setStage,
  nextGame,
  boardAnchorRef,
}: {
  stage: number;
  room: Room;
  ownerView: boolean;
  displayRole: "operative" | "spymaster";
  roleStage: "operative" | "spymaster";
  game: GameView;
  connectionState: SocketConnectionState;
  selectedIndex: number | null;
  setSelectedIndex: (index: number | null) => void;
  setStage: (stage: number) => void;
  nextGame: () => void;
  boardAnchorRef: RefObject<HTMLDivElement | null>;
}) {
  const [hintWord, setHintWord] = useState("ORCHARD");
  const [hintNumber, setHintNumber] = useState("2");
  const [inspectBoard, setInspectBoard] = useState(false);
  const viewerId = stage === 2 ? "prototype-red-spymaster" : "prototype-red-operative";
  const isOwner = stage === 2 || (stage === 1 && ownerView);
  const isReconnecting = stage === 8 && connectionState === "reconnecting";
  const localPresenceStatus = useLocalPresenceStatus(connectionState);
  const isFinished = stage === 9;
  const isSelected = stage === 5 && selectedIndex !== null;
  const canSelect = (stage === 4 || stage === 5) && displayRole === "operative";
  const selectedPlayersByCard = useMemo(
    () =>
      isSelected && selectedIndex !== null
        ? {
            [selectedIndex]: [
              prototypePlayers.find(
                (player) => player.userId === "prototype-red-operative",
              )!,
            ],
          }
        : {},
    [isSelected, selectedIndex],
  );
  const redPlayers = room.players.filter((player) => player.team === "red");
  const bluePlayers = room.players.filter((player) => player.team === "blue");
  const redOperatives = redPlayers.filter(
    (player) => player.role === "operative",
  );
  const blueOperatives = bluePlayers.filter(
    (player) => player.role === "operative",
  );
  const redSpymaster = redPlayers.find((player) => player.role === "spymaster");
  const blueSpymaster = bluePlayers.find(
    (player) => player.role === "spymaster",
  );
  const hasHint = game.currentHintWord !== null;
  const isActiveCluegiver =
    displayRole === "spymaster" &&
    game.phase === "spymaster" &&
    game.currentTurn === "red";
  const isActiveOperative =
    displayRole === "operative" &&
    game.phase === "operatives" &&
    game.currentTurn === "red" &&
    hasHint;
  const instruction = isFinished
    ? "RED TEAM WINS"
    : isActiveCluegiver
      ? "GIVE YOUR OPERATIVES A CLUE"
      : isActiveOperative
        ? "FIND YOUR TEAM'S CARDS"
        : displayRole === "spymaster" || game.currentTurn !== "red"
          ? "WAIT FOR YOUR TURN"
          : "WAIT FOR YOUR CLUEGIVER";

  function renderTeamPanel(team: Turn, compact = false) {
    const operatives = team === "red" ? redOperatives : blueOperatives;
    const spymaster = team === "red" ? redSpymaster : blueSpymaster;
    const remainingCards =
      team === "red" ? game.redCardsRemaining : game.blueCardsRemaining;
    const active = game.currentTurn === team;

    return (
      <>
        <TeamPanel
          team={team}
          theme={game.theme}
          ownerIds={room.ownerIds}
          remainingCards={remainingCards}
          operatives={operatives}
          active={active}
          canManagePlayers={isOwner}
          onPlayerClick={() => undefined}
          className={compact ? "min-w-0 flex-1" : "h-24 shrink-0"}
          compact={compact}
          localTelegramId={
            room.players.find((player) => player.userId === viewerId)?.telegramId
          }
          localPresenceStatus={localPresenceStatus}
        />
        <div className="flex self-center items-center justify-center gap-4 px-1 py-1">
          {team === "red" ? (
            <TeamCardStack
              team={team}
              remainingCards={remainingCards}
              theme={game.theme}
              compact={compact}
            />
          ) : null}
          <div
            className={`game-score game-score-${team} tabular-nums flex items-center justify-center font-black leading-none text-white ${compact ? "px-1 text-4xl" : "text-[2.8rem] tracking-[-0.08em]"}`}
          >
            {remainingCards}
          </div>
          {team === "blue" ? (
            <TeamCardStack
              team={team}
              remainingCards={remainingCards}
              theme={game.theme}
              compact={compact}
            />
          ) : null}
        </div>
        <SpymasterPanel
          team={team}
          theme={game.theme}
          ownerIds={room.ownerIds}
          player={spymaster}
          active={active}
          canManagePlayers={isOwner}
          onPlayerClick={() => undefined}
          className={compact ? "min-w-0" : ""}
          compact={compact}
          localTelegramId={
            room.players.find((player) => player.userId === viewerId)?.telegramId
          }
          localPresenceStatus={localPresenceStatus}
        />
      </>
    );
  }

  return (
    <div
      className="gameplay-shell bg-[#d66055] text-white gameplay-theme-classic"
      data-turn={game.currentTurn}
      data-prototype-stage={stage}
    >
      <GameLoadingBar
        visible={isReconnecting && localPresenceStatus === "reconnecting"}
      />
      <div
        aria-hidden="true"
        className={`gameplay-team-tint ${game.currentTurn === "blue" ? "is-blue" : ""}`}
      />
      <div
        key={`${game.gameId}:${stage}:${roleStage}:${connectionState}`}
        className="gameplay-screen-crossfade"
        aria-hidden="true"
      />
      <div className="gameplay-stage-content">
        <GameHeaderBar
          playerCount={room.players.length}
          roomCode={room.roomCode}
          refreshingGame={false}
          localPresenceStatus={localPresenceStatus}
          onShowPlayers={() => undefined}
          onCopyRoomCode={() => undefined}
          onLeave={() => setStage(1)}
          isRoomOwner={isOwner}
          onResetGame={() => setStage(1)}
          onRefresh={() => undefined}
        />
        <main className="gameplay-main">
      <div className="grid h-full min-h-0 grid-cols-[minmax(0,1fr)_minmax(7.5rem,1.4fr)_minmax(0,1fr)] items-stretch gap-1 overflow-hidden sm:hidden">
        <div className="flex min-w-0 items-center justify-center gap-1 rounded-xl border border-white/20 bg-[#07558f]/70 px-1">
          <div className="game-score game-score-blue flex h-10 min-w-8 items-center justify-center px-1 text-4xl font-black leading-none tabular-nums text-white">
            {game.blueCardsRemaining}
          </div>
          <button
            type="button"
            onClick={() => undefined}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/60 bg-[#07558f] text-lg"
            aria-label="Show blue team roster"
            title="Blue team roster"
          >
            <span aria-hidden="true">👥</span>
          </button>
        </div>
        <GameLog
          entries={gameLogEntries}
          players={room.players}
          ownerIds={room.ownerIds}
          timerDuration={60}
          secondsRemaining={isFinished ? 0 : 46}
          theme={game.theme}
          className="!h-full !max-h-full min-h-0 border-2 border-white/20 bg-[#292929]"
        />
        <div className="flex min-w-0 items-center justify-center gap-1 rounded-xl border border-white/20 bg-[#7c281f]/70 px-1">
          <div className="game-score game-score-red flex h-10 min-w-8 items-center justify-center px-1 text-4xl font-black leading-none tabular-nums text-white">
            {game.redCardsRemaining}
          </div>
          <button
            type="button"
            onClick={() => undefined}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/60 bg-[#7c281f] text-lg"
            aria-label="Show red team roster"
            title="Red team roster"
          >
            <span aria-hidden="true">👥</span>
          </button>
        </div>
      </div>

      <div className="gameplay-grid gap-1">
        <aside className="hidden min-h-0 flex-col gap-1 overflow-hidden sm:flex">
          {renderTeamPanel("blue")}
          <GameLog
            entries={gameLogEntries}
            players={room.players}
            ownerIds={room.ownerIds}
            timerDuration={60}
            secondsRemaining={isFinished ? 0 : 46}
            theme={game.theme}
            className="h-28 max-h-28 shrink-0 border-2 border-white/20 bg-[#20252c]/95"
          />
        </aside>

        <section className="game-board-column">
          <div className="game-board-stage">
            <div className="game-turn-overlay">
              <TurnBanner
                instruction={instruction}
                resultReason={isFinished ? "All red cards revealed" : undefined}
                waitingTeam={stage === 3 ? "red" : undefined}
                waitingForPlayer={
                  stage === 3
                    ? room.players.find(
                        (player) =>
                          player.team === "red" && player.role === "spymaster",
                      )
                    : undefined
                }
                showConfirmHint={isSelected}
              />
            </div>
          <div
            ref={boardAnchorRef}
            data-prototype-board-anchor
            data-game-board-anchor
            className="game-board-anchor"
            inert={isReconnecting}
          >
            <GameBoardSurface
              game={game}
              viewerPlayerId={viewerId}
              canSelectCard={canSelect}
              onSelectCard={(index) =>
                setSelectedIndex(selectedIndex === index ? null : index)
              }
              onConfirmCard={() => setSelectedIndex(null)}
              selectedHintCardIds={new Set()}
              onToggleHintCard={() => undefined}
              hideWords={false}
              revealAllWords={isFinished}
              selectedPlayersByCard={selectedPlayersByCard}
              ownerIds={room.ownerIds}
              wrongCardIndex={null}
              cardFeedback={null}
            />
          </div>
          </div>

        </section>

        <aside className="hidden min-h-0 flex-col gap-1 overflow-hidden sm:flex">
          {renderTeamPanel("red")}
        </aside>
      </div>

      <div className="sr-only" aria-live="polite">
        {roleStage === "spymaster" && stage === 7
          ? "Board colors are visible to the cluegiver."
          : ""}
      </div>
      </main>
      <footer className="gameplay-action-dock">
        <div className="gameplay-action-content">
          {isFinished ? (
            <section className="game-finish-sheet">
              <div className="game-finish-title">
                <div className="text-sm font-black uppercase leading-tight">
                  RED WINS
                </div>
                <div className="text-[10px] font-semibold leading-tight text-white/70">
                  All red cards revealed
                </div>
              </div>
              <button
                type="button"
                aria-label={
                  inspectBoard ? "Hide finished board" : "Show finished board"
                }
                aria-pressed={inspectBoard}
                onClick={() => setInspectBoard((current) => !current)}
                className="rounded-lg border border-white/30 bg-white/10 px-2 text-[10px] font-bold text-white"
              >
                <span className="game-finish-toggle-label">
                  <span
                    aria-hidden={inspectBoard}
                    className={inspectBoard ? "opacity-0" : "opacity-100"}
                  >
                    Board
                  </span>
                  <span
                    aria-hidden={!inspectBoard}
                    className={inspectBoard ? "opacity-100" : "opacity-0"}
                  >
                    Hide
                  </span>
                </span>
              </button>
              <button
                type="button"
                onClick={nextGame}
                className="rounded-lg border border-[#9be783] bg-[#35b94b] px-2 text-[10px] font-black uppercase text-white"
              >
                Replay
              </button>
              <button
                type="button"
                onClick={() => setStage(1)}
                className="rounded-lg border border-white/70 bg-white px-2 text-[10px] font-black uppercase text-[#28618d]"
              >
                Lobby
              </button>
              {inspectBoard ? (
                <div className="game-finish-summary" role="status">
                  25 cards | all colors revealed
                </div>
              ) : null}
            </section>
          ) : stage === 2 || (stage === 7 && displayRole === "spymaster") ? (
            <HintComposer
              word={hintWord}
              number={hintNumber}
              submitting={false}
              onWordChange={setHintWord}
              onNumberChange={setHintNumber}
              onSubmit={() => setStage(4)}
              canPass={isActiveCluegiver}
              onPass={() => setStage(6)}
            />
          ) : (stage === 4 || stage === 5) && displayRole === "operative" ? (
            <TurnActionBar
              hintWord={game.currentHintWord}
              hintNumber={game.currentHintNumber}
              canPass
              canTake={false}
              onPass={() => setStage(6)}
              onTake={() => setStage(6)}
            />
          ) : (
            <div
              className="flex h-12 w-full items-center justify-center rounded-2xl border border-white/20 bg-black/20 px-3 text-center text-sm font-bold text-white/80"
              role="status"
            >
              {stage === 3 ? "Waiting for clue" : "Waiting for your turn"}
            </div>
          )}
        </div>
      </footer>
      </div>
    </div>
  );
}

function LobbyPreview({
  room,
  ownerView,
  setOwnerView,
  onStart,
}: {
  room: Room;
  ownerView: boolean;
  setOwnerView: (owner: boolean) => void;
  onStart: () => void;
}) {
  const bluePlayers = room.players.filter((player) => player.team === "blue");
  const redPlayers = room.players.filter((player) => player.team === "red");

  return (
    <div className="mx-auto flex h-dvh max-h-dvh w-full max-w-150 flex-col overflow-hidden bg-[#070b12] px-3 text-white">
      <LobbyHeaderBar
        playerCount={room.players.length}
        roomCode={room.roomCode}
        refreshingLobby={false}
        onCopyRoomCode={() => undefined}
        onLeave={() => undefined}
        onRefresh={() => undefined}
      />
      <div className="lobby-content min-h-0 flex-1 overflow-hidden">
        <div className="lobby-body min-h-0 flex-1 overflow-y-auto overscroll-y-contain">
          <div className="mt-2 flex shrink-0 justify-center gap-2">
            {(["Owner", "Player"] as const).map((label) => {
              const isSelected = ownerView === (label === "Owner");
              return (
                <button
                  key={label}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setOwnerView(label === "Owner")}
                  className={`min-h-10 rounded-full border px-3 py-1 text-xs font-bold ${isSelected ? "border-lime-300 bg-lime-400/20 text-lime-100" : "border-white/30 text-white/70"}`}
                >
                  View as {label.toLowerCase()}
                </button>
              );
            })}
          </div>
          <div className="lobby-room-meta mt-2 w-full shrink-0 px-2">
            <div className="lobby-spectators lobby-spectators-empty rounded-xl border border-white/15 bg-white/5 px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-black uppercase tracking-[0.18em] text-white/60">
                  Spectators
                </div>
                <div className="text-xs text-white/40 italic">
                No spectators
                </div>
              </div>
            </div>
          </div>
          <LobbySettingsPanel
            settingsForm={settingsForm}
            isOwner={ownerView}
            onResetTeams={() => undefined}
            onRandomizeTeams={() => undefined}
            onOpenTimerSettings={() => undefined}
            onOpenWordPackSettings={() => undefined}
            onOpenThemeSettings={() => undefined}
          />
          <div className="lobby-team-cards-scroll shrink-0">
            <LobbyAssignmentsPanel
              bluePlayers={bluePlayers}
              redPlayers={redPlayers}
              ownerIds={room.ownerIds}
              onAssignmentChange={() => undefined}
              canManagePlayers={ownerView}
              activeTeam="red"
              activeRole="operative"
              theme={room.settings.theme}
            />
          </div>
        </div>
        <footer className="lobby-sticky-action sticky bottom-0 z-10 shrink-0">
          {ownerView ? (
            <button
              type="button"
              onClick={onStart}
              className="lobby-start-button min-h-12 w-full rounded-full border-2 border-[#a5ff55] bg-linear-to-b from-[#54e313] to-[#25b900] px-4 py-2 text-2xl font-black uppercase tracking-tight text-white shadow-[inset_0_2px_0_rgba(255,255,255,0.42),0_5px_0_#168900,0_12px_18px_rgba(40,200,100,0.35)]"
            >
              Start game
            </button>
          ) : (
            <div
              className="lobby-ready-status flex min-h-12 items-center justify-between gap-2 rounded-xl border border-white/15 bg-[#111820] px-3 py-2"
              role="status"
            >
              <span className="text-xs font-bold text-white">Ready to play</span>
              <span className="text-[10px] text-white/60">Waiting for host</span>
            </div>
          )}
        </footer>
      </div>
    </div>
  );
}

export function PrototypeApp() {
  const [stage, setStage] = useState(0);
  const [guestName, setGuestName] = useState("Prototype Player");
  const [ownerView, setOwnerView] = useState(true);
  const [roleStage, setRoleStage] = useState<"operative" | "spymaster">(
    "operative",
  );
  const [connectionState, setConnectionState] =
    useState<SocketConnectionState>("reconnecting");
  const [selectedIndex, setSelectedIndex] = useState<number | null>(1);
  const [gameNumber, setGameNumber] = useState(1);
  const [baseline, setBaseline] = useState<BoardMeasurement | null>(null);
  const [boardMeasurement, setBoardMeasurement] =
    useState<BoardMeasurement | null>(null);
  const [shiftStats, setShiftStats] = useState<ShiftStats>(emptyShiftStats);
  const [observerSupported, setObserverSupported] = useState(true);
  const boardAnchorRef = useRef<HTMLDivElement>(null);
  const baselineRef = useRef<BoardMeasurement | null>(null);
  const metricsStartRef = useRef(0);
  const room = useMemo(() => createPrototypeRoom(), []);
  const displayRole = getDisplayRole(stage, roleStage);
  const gameRoom = useMemo<Room>(
    () =>
      stage === 7
        ? {
            ...room,
            players: room.players.map((player) =>
              player.userId === "prototype-red-operative"
                ? { ...player, role: displayRole }
                : player,
            ),
          }
        : room,
    [displayRole, room, stage],
  );
  const game = getGameForStage(
    stage,
    displayRole,
    selectedIndex,
    gameNumber,
  );

  useEffect(() => {
    if (typeof PerformanceObserver === "undefined") {
      setObserverSupported(false);
      return;
    }

    let observer: PerformanceObserver;
    try {
      observer = new PerformanceObserver((list) => {
        const newEntries = list
          .getEntries()
          .filter((entry) => entry.startTime >= metricsStartRef.current)
          .map((entry) => entry as LayoutShiftEntry);
        if (newEntries.length === 0) return;
        setShiftStats((current) => ({
          count: current.count + newEntries.length,
          recentInputCount:
            current.recentInputCount +
            newEntries.filter((entry) => entry.hadRecentInput).length,
          totalValue:
            current.totalValue +
            newEntries.reduce((total, entry) => total + entry.value, 0),
        }));
      });
      observer.observe({
        type: "layout-shift",
        buffered: true,
      } as PerformanceObserverInit);
    } catch {
      setObserverSupported(false);
      return;
    }

    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const anchor = boardAnchorRef.current;
    if (!anchor) {
      setBoardMeasurement(null);
      return;
    }

    const measure = () => {
      const rect = anchor.getBoundingClientRect();
      const next = { top: rect.top, height: rect.height };
      setBoardMeasurement(next);
      if (stage === 2) {
        baselineRef.current = next;
        setBaseline(next);
      }
    };

    const resizeObserver = new ResizeObserver(measure);
    resizeObserver.observe(anchor);
    window.addEventListener("resize", measure);
    measure();
    return () => {
      resizeObserver.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [displayRole, game.stateVersion, stage]);

  function resetMetrics() {
    metricsStartRef.current = performance.now();
    setShiftStats(emptyShiftStats);
  }

  function replay() {
    setGameNumber((current) => current + 1);
    setSelectedIndex(null);
    setStage(2);
  }

  const deltaTop =
    baseline && boardMeasurement
      ? boardMeasurement.top - baseline.top
      : null;
  const deltaHeight =
    baseline && boardMeasurement
      ? boardMeasurement.height - baseline.height
      : null;

  return (
    <div className="min-h-dvh bg-[#273238] text-white">
      {stage === 0 ? (
        <GuestEntryPanel
          guestName={guestName}
          loading={false}
          onGuestNameChange={setGuestName}
          onSubmit={(event) => {
            event.preventDefault();
            setStage(1);
          }}
        />
      ) : stage === 1 ? (
        <LobbyPreview
          room={room}
          ownerView={ownerView}
          setOwnerView={setOwnerView}
          onStart={() => setStage(2)}
        />
      ) : (
        <GamePreview
          stage={stage}
          room={gameRoom}
          ownerView={ownerView}
          displayRole={displayRole}
          roleStage={roleStage}
          game={game}
          connectionState={
            stage === 8 ? connectionState : "connected"
          }
          selectedIndex={selectedIndex}
          setSelectedIndex={setSelectedIndex}
          setStage={setStage}
          nextGame={replay}
          boardAnchorRef={boardAnchorRef}
        />
      )}

      <aside
        aria-label="Prototype state controls"
        className="fixed inset-x-2 bottom-2 z-[100] rounded-xl border border-white/20 bg-[#111820]/95 p-2 text-white shadow-[0_8px_28px_rgba(0,0,0,0.5)] backdrop-blur-md"
        style={
          stage >= 2
            ? {
                top: "max(0.5rem, var(--tg-safe-area-inset-top, 0px))",
                bottom: "auto",
              }
            : undefined
        }
      >
        <div className="flex items-center justify-between gap-2 text-[10px] font-semibold">
          <span className="shrink-0 uppercase tabular-nums tracking-[0.12em] text-lime-200">
            UI prototype · {String(stage + 1).padStart(2, "0")}/10
          </span>
          <div className="min-w-0 truncate text-right font-mono tabular-nums">
            Board Δtop {deltaTop === null ? "—" : `${deltaTop.toFixed(1)}px`} ·
            Δheight {deltaHeight === null ? "—" : `${deltaHeight.toFixed(1)}px`}
          </div>
        </div>
        <div className="mt-1 flex items-center gap-1 overflow-x-auto pb-0.5">
          {stages.map((item, index) => (
            <button
              key={item.label}
              type="button"
              title={item.title}
              aria-pressed={stage === index}
              onClick={() => setStage(index)}
              className={`shrink-0 rounded-lg border px-2 py-1 text-[10px] font-bold ${stage === index ? "border-lime-300 bg-lime-400/25 text-lime-100" : "border-white/15 bg-white/5 text-white/75"}`}
            >
              {item.label}
            </button>
          ))}
          <span
            className="ml-auto w-60 max-w-60 shrink-0 overflow-hidden text-ellipsis whitespace-nowrap text-[10px] font-mono tabular-nums text-white/75"
            data-prototype-layout-shifts={shiftStats.count}
            data-total-layout-shift={shiftStats.totalValue}
            title={`Layout shifts ${observerSupported ? shiftStats.count : "n/a"} (recent ${shiftStats.recentInputCount}); sum ${shiftStats.totalValue.toFixed(3)}`}
          >
            Layout shift telemetry
          </span>
          <button
            type="button"
            onClick={resetMetrics}
            className="shrink-0 rounded-lg border border-white/20 px-2 py-1 text-[10px] font-semibold text-white/75"
          >
            Reset
          </button>
        </div>
        {stage === 7 ? (
          <div className="mt-1 flex items-center gap-1">
            <span className="mr-1 text-[10px] text-white/60">Role:</span>
            {(["operative", "spymaster"] as const).map((role) => (
              <button
                key={role}
                type="button"
                aria-pressed={roleStage === role}
                onClick={() => setRoleStage(role)}
                className={`rounded-lg border px-2 py-1 text-[10px] font-semibold ${roleStage === role ? "border-cyan-300 bg-cyan-400/20 text-cyan-100" : "border-white/15 text-white/70"}`}
              >
                {role === "spymaster" ? "Cluegiver" : "Operative"}
              </button>
            ))}
          </div>
        ) : null}
        {stage === 8 ? (
          <div className="mt-1 flex items-center gap-1">
            <span className="mr-1 text-[10px] text-white/60">Connection:</span>
            {(
              ["reconnecting", "resumed", "connected"] as const
            ).map((status) => (
              <button
                key={status}
                type="button"
                aria-pressed={connectionState === status}
                onClick={() => setConnectionState(status)}
                className={`rounded-lg border px-2 py-1 text-[10px] font-semibold ${connectionState === status ? "border-amber-300 bg-amber-400/20 text-amber-100" : "border-white/15 text-white/70"}`}
              >
                {status}
              </button>
            ))}
          </div>
        ) : null}
        {stage === 1 ? (
          <p className="mt-1 text-[10px] text-white/55">
            Toggle Owner / Player in the lobby to compare role-gated controls.
          </p>
        ) : null}
      </aside>
    </div>
  );
}
