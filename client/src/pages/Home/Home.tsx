import { useEffect, useMemo, useState, type FormEvent } from "react";

import { PageContainer } from "@/components/PageContainer";
import { StatusPanel } from "@/components/StatusPanel";
import { LoadingSkeleton } from "@/components/LoadingSkeleton";
import { useAuthContext } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { apiUrl } from "@/config/env";
import { GamePage } from "@/pages/Game";
import { LobbyPage } from "@/pages/Lobby";
import { getSocketClient } from "@/socket/client";
import { avatarUrlForProfile } from "@/lib/avatar";

interface RoomResponse {
  id?: string;
  roomCode: string;
  ownerId: number;
  ownerIds: number[];
  players: Array<{
    userId: string;
    telegramId: number;
    displayName: string;
    team: "red" | "blue" | null;
    role: "operative" | "spymaster";
    joinedAt: string;
  }>;
  status: string;
  settings: {
    maxPlayers: number;
  };
  createdAt: string;
  updatedAt: string;
}

interface GuestEntryPanelProps {
  guestName: string;
  loading: boolean;
  onGuestNameChange: (name: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}

export function GuestEntryPanel({
  guestName,
  loading,
  onGuestNameChange,
  onSubmit,
}: GuestEntryPanelProps) {
  return (
    <PageContainer>
      <div className="flex min-h-[100dvh] w-full items-center justify-center bg-[#273238] px-3 py-4 sm:px-6">
        <main className="w-full max-w-md rounded-[28px] border border-[#d8c9b5] bg-[#f4ecdf] px-4 py-5 text-[#263238] shadow-[0_16px_40px_rgba(25,29,32,0.3)] sm:px-6 sm:py-6">
          <header className="text-center">
            <p className="text-[10px] font-black uppercase tracking-[0.24em] text-[#a84b36]">
              REAL-TIME WORD GAME
            </p>
            <h1 className="mt-1 py-0.5 text-4xl leading-tight font-black tracking-[-0.05em] text-[#263238]">
              Words
            </h1>
          </header>

          <section className="mt-4 rounded-2xl border border-[#d8c9b5] bg-[#e9dfd0] p-4 text-left shadow-[inset_0_1px_0_rgba(255,255,255,0.7)]">
            <h2 className="text-lg font-black text-[#263238]">How to play</h2>
            <ol className="mt-2 space-y-1 text-sm font-medium leading-5 text-[#5f6868]">
              <li>Create a room or join your friends.</li>
              <li>Share clues and find your team&apos;s words.</li>
            </ol>
          </section>

          <form onSubmit={onSubmit} className="mt-4 space-y-3">
            <label
              htmlFor="guestName"
              className="block text-sm font-bold text-[#6f6256]"
            >
              Enter your nickname
            </label>
            <input
              id="guestName"
              value={guestName}
              onChange={(event) => onGuestNameChange(event.target.value)}
              placeholder="Nickname"
              maxLength={24}
              autoComplete="nickname"
              className="w-full rounded-xl border border-[#bda98f] bg-[#fffaf2] px-3 py-2.5 text-base text-[#263238] placeholder:text-[#8b8177] outline-none focus:border-[#b86b52] focus:ring-2 focus:ring-[#b86b52]/20"
            />
            <button
              type="submit"
              disabled={loading || guestName.trim().length < 2}
              className="w-full rounded-xl border border-[#a92d1d] bg-[#c7432c] px-3 py-2.5 text-base font-bold text-white shadow-[0_3px_0_#8f2417] transition hover:bg-[#b93421] active:translate-y-0.5 active:shadow-[0_2px_0_#8f2417] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? "Entering..." : "Enter Lobby"}
            </button>
          </form>
        </main>
      </div>
    </PageContainer>
  );
}

export function HomePage() {
  const { user, loading, error, loginWithGuest, logoutGuest } =
    useAuthContext();
  const [roomCode, setRoomCode] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem("codenames.lastRoomCode");
    } catch {
      return null;
    }
  });
  const [formValue, setFormValue] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [guestName, setGuestName] = useState("");
  const [isGuestSession, setIsGuestSession] = useState(false);
  const [activeView, setActiveView] = useState<"home" | "lobby" | "game">(
    "home",
  );
  const [autoJoinAttempted, setAutoJoinAttempted] = useState(false);
  const socket = useMemo(() => getSocketClient(), []);
  const toast = useToast();

  useEffect(() => {
    try {
      setIsGuestSession(
        Boolean(window.localStorage.getItem("codenames.guestSession")),
      );
    } catch {
      setIsGuestSession(false);
    }
  }, [user]);

  useEffect(() => {
    const hasPrivateRoom = Boolean(
      new URLSearchParams(window.location.search).get("room") || roomCode,
    );
    const robots = document.querySelector('meta[name="robots"]');
    if (robots) {
      robots.setAttribute(
        "content",
        hasPrivateRoom ? "noindex, nofollow" : "index, follow",
      );
    }
    document.title = hasPrivateRoom
      ? "Private Room | Words Telegram Mini App"
      : "Words | بازی کلمات گروهی با دوستان";
  }, [roomCode]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get("room");

    if (roomParam) {
      setRoomCode(roomParam.toUpperCase());
      setFormValue(roomParam.toUpperCase());
      setActiveView("lobby");
    }
  }, []);

  useEffect(() => {
    if (!user) {
      return;
    }

    const hasExplicitRoom = Boolean(
      new URLSearchParams(window.location.search).get("room"),
    );

    try {
      const storedUserId = window.localStorage.getItem(
        "codenames.lastRoomUserId",
      );

      if (!hasExplicitRoom && storedUserId !== String(user.telegramId)) {
        window.localStorage.removeItem("codenames.lastRoomCode");
        setRoomCode(null);
        setActiveView("home");
      }
    } catch {
      // ignored in restricted browser contexts
    }
  }, [user]);

  useEffect(() => {
    if (!roomCode) {
      try {
        window.localStorage.removeItem("codenames.lastRoomCode");
      } catch {
        // ignored in restricted browser contexts
      }

      const params = new URLSearchParams(window.location.search);
      params.delete("room");
      const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}`;
      window.history.replaceState(null, "", nextUrl);
      return;
    }

    try {
      window.localStorage.setItem("codenames.lastRoomCode", roomCode);
      if (user) {
        window.localStorage.setItem(
          "codenames.lastRoomUserId",
          String(user.telegramId),
        );
      }
    } catch {
      // ignored in restricted browser contexts
    }

    const params = new URLSearchParams(window.location.search);
    params.set("room", roomCode);
    const nextUrl = `${window.location.pathname}?${params.toString()}`;
    window.history.replaceState(null, "", nextUrl);
  }, [roomCode]);

  useEffect(() => {
    if (!socket) {
      return;
    }

    function handleConnect() {
      toast.info("Reconnected.");
      if (roomCode && user) {
        socket.emit("room:join", {
          roomCode,
          telegramId: user.telegramId,
          displayName: user.firstName,
          avatarId: user.avatarId ?? undefined,
        });
      }
    }

    function handleDisconnect(reason: string) {
      toast.error(
        `Disconnected from the server. Attempting to reconnect... (${reason})`,
      );
    }

    function handleRoomUpdated(room: RoomResponse) {
      if (room.roomCode.toUpperCase() !== roomCode?.toUpperCase()) {
        return;
      }

      if (room.status === "playing") {
        setActiveView("game");
      }
    }

    socket.on("connect", handleConnect);
    socket.on("disconnect", handleDisconnect);
    socket.on("room:updated", handleRoomUpdated);

    // If socket is already connected, ensure we join the room immediately
    if (socket.connected && roomCode && user) {
      socket.emit("room:join", {
        roomCode,
        telegramId: user.telegramId,
        displayName: user.firstName,
        avatarId: user.avatarId ?? undefined,
      });
    }

    return () => {
      socket.off("connect", handleConnect);
      socket.off("disconnect", handleDisconnect);
      socket.off("room:updated", handleRoomUpdated);
    };
  }, [socket, roomCode, user, toast]);

  useEffect(() => {
    async function tryAutoJoinRoom() {
      if (autoJoinAttempted || !roomCode || !user || submitting) {
        return;
      }

      setAutoJoinAttempted(true);
      await joinRoomByCode(roomCode);
    }

    void tryAutoJoinRoom();
  }, [autoJoinAttempted, roomCode, user, submitting]);

  async function createRoom() {
    if (!user || submitting) {
      return;
    }

    setSubmitting(true);

    try {
      const response = await fetch(apiUrl("/api/rooms"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ownerId: user.telegramId.toString(),
          ownerTelegramId: user.telegramId,
          ownerDisplayName: user.firstName,
          ownerAvatarId: user.avatarId ?? undefined,
        }),
      });

      const payload = (await response.json()) as RoomResponse & {
        message?: string;
      };
      if (!response.ok) {
        throw new Error(payload.message ?? "Could not create room.");
      }

      setRoomCode(payload.roomCode);
      setFormValue(payload.roomCode);
      setActiveView(payload.status === "playing" ? "game" : "lobby");
    } catch (createError) {
      const message =
        createError instanceof Error
          ? createError.message
          : "Could not create room.";
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  }

  async function joinRoomByCode(roomCodeToJoin: string) {
    if (!user || submitting) {
      return null;
    }

    setSubmitting(true);

    try {
      const response = await fetch(apiUrl("/api/rooms/join"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roomCode: roomCodeToJoin,
          telegramId: user.telegramId,
          displayName: user.firstName,
          avatarId: user.avatarId ?? undefined,
        }),
      });

      const payload = (await response.json()) as RoomResponse & {
        message?: string;
      };
      if (!response.ok) {
        throw new Error(payload.message ?? "Could not join room.");
      }

      setRoomCode(payload.roomCode);
      setFormValue(payload.roomCode);
      setActiveView(payload.status === "playing" ? "game" : "lobby");
      if (socket) {
        socket.emit("room:join", {
          roomCode: payload.roomCode,
          telegramId: user.telegramId,
          displayName: user.firstName,
          avatarId: user.avatarId ?? undefined,
        });
      }

      return payload;
    } catch (joinError) {
      const message =
        joinError instanceof Error ? joinError.message : "Could not join room.";
      toast.error(message);
      return null;
    } finally {
      setSubmitting(false);
    }
  }

  async function joinRoom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || submitting) {
      return;
    }

    await joinRoomByCode(formValue.trim().toUpperCase());
  }

  async function submitGuestLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading || guestName.trim().length < 2) return;
    await loginWithGuest(guestName);
  }

  if (roomCode && !loading && !error && !user) {
    return (
      <PageContainer>
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#102d49]/70 px-4 backdrop-blur-sm">
          <form
            onSubmit={submitGuestLogin}
            role="dialog"
            aria-modal="true"
            aria-labelledby="guest-name-title"
            className="w-full max-w-sm rounded-[26px] border border-white/20 bg-[#0c70b4] p-5 text-white shadow-[0_24px_60px_rgba(3,25,52,0.45)] sm:p-6"
          >
            <p className="text-[11px] font-black uppercase tracking-[0.24em] text-white/70">
              Joining room {roomCode}
            </p>
            <h1 id="guest-name-title" className="mt-2 text-2xl font-black">
              Choose your name
            </h1>
            <p className="mt-2 text-sm leading-6 text-white/80">
              Enter a name your friends will see in the game.
            </p>
            <label htmlFor="guestName" className="sr-only">
              Your name
            </label>
            <input
              id="guestName"
              value={guestName}
              onChange={(event) => setGuestName(event.target.value)}
              placeholder="Your name"
              maxLength={24}
              autoComplete="nickname"
              autoFocus
              className="mt-5 w-full rounded-2xl border-2 border-white/70 bg-white px-4 py-3 text-lg text-[#18324d] outline-none placeholder:text-[#8190a1] focus:border-[#ffcf55]"
            />
            <button
              type="submit"
              disabled={loading || guestName.trim().length < 2}
              className="mt-3 w-full rounded-2xl border-2 border-[#a7ef62] bg-[#29c500] px-4 py-3 text-lg font-black uppercase tracking-[0.04em] text-white shadow-[0_5px_0_#159500] transition hover:bg-[#35d20a] active:translate-y-1 active:shadow-[0_2px_0_#159500] disabled:cursor-not-allowed disabled:opacity-55"
            >
              {loading ? "Joining..." : "Join game"}
            </button>
          </form>
        </div>
      </PageContainer>
    );
  }

  if (roomCode && activeView === "game") {
    return (
      <GamePage
        roomCode={roomCode}
        onLeave={() => {
          setRoomCode(null);
          setActiveView("home");
        }}
        onReturnToLobby={() => setActiveView("lobby")}
      />
    );
  }

  if (roomCode) {
    return (
      <LobbyPage
        roomCode={roomCode}
        onLeave={() => {
          setRoomCode(null);
          setActiveView("home");
        }}
        onGameStart={() => setActiveView("game")}
      />
    );
  }

  if (!loading && !error && !user) {
    return (
      <GuestEntryPanel
        guestName={guestName}
        loading={loading}
        onGuestNameChange={setGuestName}
        onSubmit={submitGuestLogin}
      />
    );
  }

  return (
    <PageContainer>
      <div className="home-page min-h-[100dvh] w-full bg-[#273238] px-3 py-3 sm:px-6 sm:py-6">
        <div className="home-shell mx-auto w-full max-w-3xl rounded-[28px] border border-[#d8c9b5] bg-[#f4ecdf] px-4 py-5 text-[#263238] shadow-[0_16px_40px_rgba(25,29,32,0.3)] sm:px-8 sm:py-7">
          <div className="relative space-y-2 text-center">
            {user && isGuestSession ? (
              <button
                type="button"
                onClick={logoutGuest}
                className="absolute right-0 top-0 rounded-full border border-[#cbbba5] bg-[#e9dfd0] px-3 py-1.5 text-xs font-semibold text-[#6f6256] transition hover:bg-[#ded1c0]"
              >
                Log out
              </button>
            ) : null}
            <p className="text-[10px] font-black uppercase tracking-[0.24em] text-[#a84b36]">
              A social word game
            </p>
            <h1 className="text-3xl font-black tracking-[-0.05em] text-[#263238] sm:text-5xl">
              Words
            </h1>
            <p className="mx-auto max-w-md text-sm leading-6 text-[#5f6868] sm:text-base">
              One clue. One number. Outsmart the other team.
            </p>
          </div>

          {!roomCode ? (
            <section className="sr-only" lang="fa" aria-label="معرفی بازی">
              <h2>Words | بازی کلمات گروهی با دوستان</h2>
              <p>
                Words یک بازی کلمات گروهی آنلاین برای بازی با دوستان است.
                بازیکنان در دو تیم رقابت می‌کنند، سرنخ‌های خلاقانه می‌دهند و با
                همکاری یکدیگر کلمات درست را حدس می‌زنند. یک اتاق بسازید و دوستان
                خود را برای یک بازی دوستانه دعوت کنید.
              </p>
            </section>
          ) : null}

          {loading ? (
            <LoadingSkeleton variant="home" />
          ) : error ? (
            <div className="mt-5">
              <StatusPanel
                title="Authentication issue"
                description={error}
                tone="error"
              />
            </div>
          ) : user ? (
            <div className="mt-5 space-y-4">
              <div className="flex items-center justify-between rounded-2xl border border-[#d8c9b5] bg-[#e9dfd0] p-3 text-left shadow-[inset_0_1px_0_rgba(255,255,255,0.7)]">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="relative shrink-0">
                    <img
                      src={avatarUrlForProfile({
                        displayName: user.firstName,
                        avatarId: user.avatarId,
                        photoUrl: user.photoUrl,
                      })}
                      alt={user.firstName}
                      className="h-11 w-11 rounded-full border-2 border-[#fffaf2] object-cover object-top shadow-[0_2px_5px_rgba(63,48,35,0.22)]"
                    />
                    <span
                      aria-label="Online"
                      className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-[#e9dfd0] bg-[#35c77f]"
                    />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#7a6b5d]">
                      Ready to play
                    </p>
                    <p className="mt-1 text-base font-bold text-[#263238]">
                      {user.firstName}
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                <button
                  type="button"
                  onClick={createRoom}
                  disabled={submitting}
                  className="rounded-2xl border border-[#b86b52] bg-[#fffaf2] px-4 py-5 text-left text-[#a13f2c] shadow-[0_5px_0_#d8c9b5,0_10px_18px_rgba(83,53,39,0.14)] transition-transform hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <p className="text-base font-black uppercase tracking-[0.08em]">
                    Create room
                  </p>
                  <p className="mt-1 text-sm text-[#6d645c]">
                    Start a new lobby for your friends.
                  </p>
                </button>

                <form
                  onSubmit={joinRoom}
                  className="space-y-3 rounded-2xl border border-[#cbbba5] bg-[#ded1c0] p-3"
                >
                  <label
                    className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#6f6256]"
                    htmlFor="roomCode"
                  >
                    Join room
                  </label>
                  <input
                    id="roomCode"
                    value={formValue}
                    onChange={(event) =>
                      setFormValue(event.target.value.toUpperCase())
                    }
                    placeholder="Enter room code"
                    className="w-full rounded-xl border border-[#bda98f] bg-[#fffaf2] px-3 py-2.5 text-sm text-[#263238] placeholder:text-[#8b8177] outline-none ring-0"
                  />
                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full rounded-xl border border-[#a92d1d] bg-[#c7432c] px-3 py-2.5 text-sm font-semibold text-white shadow-[0_3px_0_#8f2417] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {submitting ? "Working…" : "Join room"}
                  </button>
                </form>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </PageContainer>
  );
}
