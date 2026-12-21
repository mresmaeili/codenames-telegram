import type { SettingsFormState } from "./Lobby";

interface WordPool {
  name: string;
  language: "fa" | "en";
  words: string[];
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

interface LobbySettingsPanelProps {
  settingsForm: SettingsFormState;
  isOwner: boolean;
  onResetTeams: () => void;
  onRandomizeTeams: () => void;
  onOpenTimerSettings: () => void;
  onOpenWordPackSettings: () => void;
  onOpenThemeSettings: () => void;
}

export function LobbySettingsPanel({
  settingsForm,
  isOwner,
  onResetTeams,
  onRandomizeTeams,
  onOpenTimerSettings,
  onOpenWordPackSettings,
  onOpenThemeSettings,
}: LobbySettingsPanelProps) {
  const themeName =
    settingsForm.theme === "persian"
      ? "Persian"
      : settingsForm.theme === "meme"
        ? "Meme"
        : "Classic";
  const languageName =
    settingsForm.language === "en"
      ? "English"
      : settingsForm.language === "fa"
        ? "Farsi"
        : settingsForm.language === "es"
          ? "Spanish"
          : "Hebrew";
  const wordPackName =
    settingsForm.wordPack === "classic"
      ? "Classic"
      : settingsForm.wordPack === "party"
        ? "Party"
        : "Custom";
  const timerSummary =
    settingsForm.timer === "none"
      ? "Timer off"
      : `${settingsForm.spymasterTimer}s / ${settingsForm.operativeTimer}s`;

  if (!isOwner) {
    return (
      <div
        id="lobby-settings"
        className="lobby-settings-summary mt-2 rounded-xl border border-white/15 bg-white/5 px-3 py-2"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="shrink-0 text-[10px] font-black uppercase tracking-[0.16em] text-white/60">
            Game settings
          </h2>
          <div className="flex min-w-0 flex-wrap justify-end gap-x-2 text-[10px] font-semibold text-white/80">
            <span>{themeName}</span>
            <span>{languageName} / {wordPackName}</span>
            <span>{timerSummary}</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      id="lobby-settings"
      className="lobby-settings mt-4 shrink-0 scroll-mt-16 rounded-2xl border-2 border-white/35 bg-gradient-to-b from-[#5a5a5a] via-[#3e3e3e] to-[#242424] p-3 shadow-[inset_0_0_0_2px_rgba(255,255,255,0.12),0_8px_18px_rgba(0,0,0,0.35)]"
    >
      <h2 className="mb-3 text-center text-lg font-black uppercase tracking-wide text-white/90">
        Game Settings
      </h2>
      <div className="lobby-option-grid grid gap-2 sm:grid-cols-3">
        <button
          type="button"
          onClick={onOpenThemeSettings}
          disabled={!isOwner}
          className={`lobby-option lobby-theme-option order-3 rounded-xl border-2 border-white/25 bg-gradient-to-b from-[#555555] to-[#303030] px-3 py-3 text-left text-white shadow-[inset_0_0_0_2px_rgba(255,255,255,0.08),0_3px_0_rgba(0,0,0,0.22)] ${isOwner ? "cursor-pointer hover:shadow-md" : "cursor-not-allowed opacity-60"} sm:col-start-3 sm:row-start-1`}
        >
          <span className="text-[10px] font-black uppercase tracking-[0.16em] text-white/80">
            Theme
          </span>
          <span className="mt-1 block text-base font-black">
            {themeName}
          </span>
        </button>
        <button
          type="button"
          onClick={onOpenWordPackSettings}
          disabled={!isOwner}
          className={`lobby-option lobby-word-pack-language rounded-xl border-2 px-3 py-3 text-left text-white shadow-[inset_0_0_0_2px_rgba(255,255,255,0.12),0_2px_0_rgba(0,0,0,0.22)] active:bg-white/15 ${
            isOwner
              ? "hover:shadow-md cursor-pointer"
              : "opacity-60 cursor-not-allowed pointer-events-none"
          }`}
        >
          <div className="lobby-setting-icon lobby-word-pack-icon">
            <span>
              {settingsForm.language === "en"
                ? "ENGLISH"
                : settingsForm.language === "fa"
                  ? "FARSI"
                  : settingsForm.language === "es"
                    ? "SPANISH"
                    : "HEBREW"}
            </span>
          </div>
          <div className="lobby-setting-copy">
            <div className="text-[10px] font-black uppercase tracking-[0.16em] text-white/70">
              Word packs & language
            </div>
            <div className="mt-1 text-base font-black">
              {languageName} / {wordPackName}
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={onOpenTimerSettings}
          disabled={!isOwner}
          className={`lobby-option lobby-timer rounded-xl border-2 border-white/25 bg-gradient-to-b from-[#555555] to-[#303030] px-3 py-3 text-left text-white shadow-[inset_0_0_0_2px_rgba(255,255,255,0.08),0_3px_0_rgba(0,0,0,0.22)] active:bg-white/20 ${
            isOwner
              ? "hover:shadow-md cursor-pointer"
              : "opacity-60 cursor-not-allowed pointer-events-none"
          }`}
        >
          <div className="lobby-setting-icon lobby-timer-icon">⏱</div>
          <div className="lobby-setting-copy">
            <div className="text-[10px] font-black uppercase tracking-[0.16em] text-white/80">
              Timer
            </div>
            <div className="mt-1 text-base font-black">
              {settingsForm.timer === "none" ? "OFF" : timerSummary}
            </div>
          </div>
        </button>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={onResetTeams}
          disabled={!isOwner}
          className="lobby-secondary-action rounded-full border-2 border-white/70 bg-white/5 px-3 py-2 text-xs font-black uppercase text-white hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Reset teams
        </button>
        <button
          type="button"
          onClick={onRandomizeTeams}
          disabled={!isOwner}
          className="lobby-secondary-action rounded-full border-2 border-white/70 bg-white/5 px-3 py-2 text-xs font-black uppercase text-white hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Randomize teams
        </button>
      </div>
    </div>
  );
}
