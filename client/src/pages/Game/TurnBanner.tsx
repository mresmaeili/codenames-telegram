import type { Room } from "@/../shared/src/types/room";
import type { Turn } from "@/../shared/src/types/game";

interface TurnBannerProps {
  instruction: string;
  resultReason?: string;
  showConfirmHint?: boolean;
  waitingForPlayer?: Room["players"][number];
  waitingTeam?: Turn;
}

export function TurnBanner({
  instruction,
  resultReason,
  showConfirmHint = false,
  waitingForPlayer,
  waitingTeam,
}: TurnBannerProps) {
  const message = waitingTeam
    ? waitingForPlayer
      ? `WAIT FOR ${waitingForPlayer.displayName.toUpperCase()} TO GIVE YOU A CLUE`
      : `${waitingTeam.toUpperCase()} TEAM NEEDS A CLUEGIVER`
    : showConfirmHint
      ? "TAP THE HAND TO CONFIRM YOUR CHOICE"
      : resultReason
        ? `${instruction} · ${resultReason}`
        : instruction;

  return (
    <div
      className="game-turn-banner flex h-full min-w-0 items-center justify-center px-1 text-[clamp(0.58rem,2.4vw,0.875rem)] font-black uppercase leading-none tracking-tight text-center text-white sm:px-2"
      role="status"
      aria-live="polite"
    >
      <span
        aria-hidden="true"
        className="game-turn-banner-copy"
        data-message={message}
      />
      <span className="sr-only">{message}</span>
    </div>
  );
}
