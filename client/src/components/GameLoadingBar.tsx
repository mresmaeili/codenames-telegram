export function GameLoadingBar({ visible }: { visible: boolean }) {
  if (!visible) return null;

  return (
    <div
      className="game-loading-bar"
      role="progressbar"
      aria-label="Syncing game"
      aria-valuetext="Syncing"
    />
  );
}
