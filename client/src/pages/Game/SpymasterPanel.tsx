import type { Room, Team } from "@/../shared/src/types/room";
import type { GameTheme } from "@/../shared/src/types/theme";
import { avatarUrlForPlayerInTheme } from "@/lib/avatar";
import { PlayerAdminBadge } from "@/components/PlayerAdminBadge";
import {
  getPlayerPresenceStatus,
  PresenceDot,
  type PresenceDotStatus,
} from "@/components/PresenceDot";

interface SpymasterPanelProps {
  team: Team;
  player?: Room["players"][number];
  ownerIds?: number[];
  active: boolean;
  canManagePlayers: boolean;
  onPlayerClick: (player: Room["players"][number]) => void;
  className?: string;
  compact?: boolean;
  theme?: GameTheme;
  localTelegramId?: number;
  localPresenceStatus?: PresenceDotStatus;
}

const panelStyles = {
  blue: {
    panel: "bg-[#168fc5]",
    border: "border-[#23d4ff]",
    avatar: "border-[#9ef3ff]",
    fallback: "🐟",
  },
  red: {
    panel: "bg-[#d66055]",
    border: "border-[#efaa9d]",
    avatar: "border-[#ffc3be]",
    fallback: "🐙",
  },
} as const;

export function SpymasterPanel({
  team,
  player,
  ownerIds = [],
  active,
  canManagePlayers,
  onPlayerClick,
  className = "",
  compact = false,
  theme,
  localTelegramId,
  localPresenceStatus,
}: SpymasterPanelProps) {
  const styles = panelStyles[team];
  const presenceStatus =
    player?.telegramId === localTelegramId && localPresenceStatus
      ? localPresenceStatus
      : player
        ? getPlayerPresenceStatus(player)
        : "offline";

  return (
    <div
      className={`${className} game-team-panel game-team-panel-${team} ${theme === "persian" ? "game-team-panel-persian" : ""} overflow-hidden rounded-xl border ${active ? "border-[#9af55a]" : "border-white/20"} ${styles.panel} ${compact ? "p-1" : "p-1.5"} text-white shadow-[0_5px_12px_rgba(0,0,0,0.18)] transition-colors duration-200`}
    >
      <div
        className={`${compact ? "text-[7px]" : "text-[8px]"} text-center font-black uppercase tracking-[0.14em] text-white/85`}
      >
        Cluegivers
      </div>
      <div
        className={`${compact ? "mt-0" : "mt-1"} flex flex-col items-center justify-center gap-0.5`}
      >
        <button
          type="button"
          onClick={() => player && onPlayerClick(player)}
          disabled={!canManagePlayers || !player}
          className={`game-spymaster-avatar ${compact ? "game-spymaster-avatar-compact" : ""} relative flex ${compact ? "size-7 min-h-7 min-w-7 max-h-7 max-w-7" : "size-9 min-h-9 min-w-9 max-h-9 max-w-9"} shrink-0 items-center justify-center overflow-visible rounded-full border p-0 leading-none ${styles.avatar} bg-white/10 shadow-[0_4px_12px_rgba(0,0,0,0.25)]`}
          aria-label={
            player ? `Manage ${player.displayName}` : `No ${team} cluegiver`
          }
        >
          {player ? (
            <>
              <span
                className={`${compact ? "size-6" : "size-8"} block shrink-0 overflow-hidden rounded-full`}
              >
                <img
                  src={avatarUrlForPlayerInTheme(player, theme, "spymaster")}
                  alt={player.displayName}
                  title={player.displayName}
                  className={`block h-full w-full object-cover ${presenceStatus === "offline" ? "opacity-60" : ""}`}
                />
              </span>
              <PresenceDot status={presenceStatus} className="border-white" />
              <PlayerAdminBadge
                isAdmin={ownerIds.includes(player.telegramId)}
              />
            </>
          ) : (
            <span className="text-base">{styles.fallback}</span>
          )}
        </button>
        <div
          className={`${compact ? "text-[7px]" : "text-[8px]"} text-center font-bold text-white/95`}
        >
          {player?.displayName ?? "None"}
        </div>
      </div>
    </div>
  );
}
