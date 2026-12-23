import { useEffect } from "react";

import { Icon } from "@/components/Icon";

interface SettingsPopupProps {
  open: boolean;
  title?: string;
  onClose: () => void;
  children?: React.ReactNode;
  playerCount?: number;
}

export function SettingsPopup({
  open,
  title,
  onClose,
  children,
  playerCount,
}: SettingsPopupProps) {
  useEffect(() => {
    if (!open) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose, open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-3">
      <button
        type="button"
        aria-label="Close settings"
        className="absolute inset-0 cursor-default border-0 bg-black/80 p-0 backdrop-blur-sm"
        onClick={onClose}
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-popup-title"
        className="relative max-h-[calc(100dvh-2rem)] w-full max-w-full overflow-y-auto rounded-[26px] border-2 border-white/30 bg-[linear-gradient(180deg,#505050_0%,#252525_100%)] p-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.14),0_18px_50px_rgba(0,0,0,0.58)] sm:max-h-[calc(100dvh-4rem)] sm:max-w-xl"
      >
        <div className="mb-3 flex items-center justify-between gap-3 border-b border-white/15 pb-3">
          <div className="min-w-0">
            <h2
              id="settings-popup-title"
              className="truncate text-xl font-black uppercase tracking-tight text-white sm:text-2xl"
            >
              {title ?? "Settings"}
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close settings"
            onClick={onClose}
            className="flex h-10 min-h-10 w-10 min-w-10 shrink-0 items-center justify-center rounded-full border-2 border-white/60 bg-white/5 text-2xl leading-none text-white transition hover:bg-white/15 active:scale-95"
          >
            <Icon name="close" />
          </button>
        </div>

        {/* Tabs removed — settings displayed via registered popup content only */}

        <div className="space-y-3 sm:space-y-4">{children}</div>
      </div>
    </div>
  );
}
