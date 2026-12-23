import type { RoomPlayer } from "@/../shared/src/types/room";

export type PresenceDotStatus = "online" | "reconnecting" | "offline";

interface PresenceDotProps {
  status: PresenceDotStatus;
  className?: string;
}

export function getPlayerPresenceStatus(
  player: Pick<RoomPlayer, "connected" | "presence">,
): PresenceDotStatus {
  if (player.connected !== undefined) {
    return player.connected ? "online" : "offline";
  }

  return player.presence === "online" ? "online" : "offline";
}

export function PresenceDot({ status, className = "" }: PresenceDotProps) {
  const statusStyles = {
    online: "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.7)]",
    reconnecting: "presence-dot-reconnecting bg-amber-300",
    offline: "bg-gray-400",
  } satisfies Record<PresenceDotStatus, string>;

  const label = {
    online: "Online",
    reconnecting: "Reconnecting",
    offline: "Offline",
  } satisfies Record<PresenceDotStatus, string>;

  return (
    <span
      aria-label={label[status]}
      title={label[status]}
      className={`absolute -right-0.5 -top-0.5 z-10 h-3 w-3 rounded-full border-2 border-[#e9dfd0] ${statusStyles[status]} ${className}`}
    />
  );
}
