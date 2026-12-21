import { useState } from "react";

interface HintComposerProps {
  word: string;
  number: string;
  submitting: boolean;
  onWordChange: (word: string) => void;
  onNumberChange: (number: string) => void;
  onSubmit: () => void;
  canPass?: boolean;
  onPass?: () => void;
}

export function HintComposer({
  word,
  number,
  submitting,
  onWordChange,
  onNumberChange,
  onSubmit,
  canPass = false,
  onPass,
}: HintComposerProps) {
  const quickNumbers = Array.from({ length: 10 }, (_, index) => index);
  const selectedNumber = number || "0";
  const [numberPickerOpen, setNumberPickerOpen] = useState(false);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
      className="relative z-20 w-full shrink-0 overflow-visible rounded-[16px] border-2 border-[#202020] bg-[#292929] shadow-[0_4px_0_rgba(0,0,0,0.38),0_6px_12px_rgba(0,0,0,0.28)] backdrop-blur-sm animate-event-in sm:rounded-[18px]"
    >
      {numberPickerOpen ? (
        <div className="absolute bottom-[calc(100%+0.4rem)] left-0 right-0 grid grid-cols-10 gap-0.5 rounded-[16px] border-2 border-[#202020] bg-[#363636] px-1 py-1 shadow-[0_4px_0_rgba(0,0,0,0.38),0_6px_12px_rgba(0,0,0,0.28)] sm:gap-1 sm:rounded-[18px] sm:px-1.5 sm:py-1.5">
          {quickNumbers.map((quickNumber) => {
            const isSelected = selectedNumber === String(quickNumber);
            return (
              <button
                key={quickNumber}
                type="button"
                aria-label={`Choose ${quickNumber} cards`}
                aria-pressed={isSelected}
                disabled={submitting}
                onClick={() => {
                  onNumberChange(quickNumber === 0 ? "" : String(quickNumber));
                  setNumberPickerOpen(false);
                }}
                className={`flex aspect-square w-full items-center justify-center rounded-full border-2 border-[#bfc4c8] bg-[#f7f8f8] text-[clamp(1.1rem,4.5vw,2rem)] font-black leading-none text-[#e44842] shadow-[inset_0_-2px_0_rgba(0,0,0,0.12),0_2px_3px_rgba(0,0,0,0.45)] transition-transform hover:-translate-y-0.5 hover:brightness-105 active:scale-90 ${isSelected ? "ring-2 ring-[#51df20] ring-offset-1 ring-offset-[#363636]" : ""}`}
              >
                {quickNumber}
              </button>
            );
          })}
        </div>
      ) : null}

      <div className="flex items-center gap-1 bg-[#292929] p-1 sm:gap-1.5 sm:p-1.5">
        <div className="min-w-0 flex-1">
          <label htmlFor="hintWord" className="sr-only">
            Hint Word
          </label>
          <input
            id="hintWord"
            type="text"
            value={word}
            onChange={(event) => onWordChange(event.target.value)}
            placeholder="Your clue"
            disabled={submitting}
            className="font-persian h-10 w-full rounded-full border-[3px] border-[#171717] bg-white px-3 text-center text-2xl font-black uppercase leading-none text-black placeholder:text-[#444] shadow-[inset_0_-2px_0_rgba(0,0,0,0.12)] transition-shadow focus:border-[#6ee51b] focus:outline-none focus:ring-4 focus:ring-[#6ee51b]/25 disabled:opacity-60 sm:h-12 sm:px-4 sm:text-3xl"
          />
        </div>

        <div className="relative shrink-0">
          <label htmlFor="hintNumber" className="sr-only">
            Number of Cards (1-25)
          </label>
          <button
            id="hintNumber"
            type="button"
            aria-label="Choose hint card count"
            aria-expanded={numberPickerOpen}
            disabled={submitting}
            onClick={() => setNumberPickerOpen((open) => !open)}
            className="flex h-10 w-10 min-w-10 items-center justify-center rounded-full border-2 border-[#171717] bg-white text-2xl font-black tabular-nums text-[#e44842] shadow-[inset_0_-2px_0_rgba(0,0,0,0.12),0_2px_3px_rgba(0,0,0,0.35)] transition-transform duration-150 hover:brightness-105 active:scale-90 sm:h-12 sm:w-12 sm:text-3xl"
          >
            <span key={selectedNumber} className="animate-number-change">
              {selectedNumber}
            </span>
          </button>
        </div>

        {canPass && onPass ? (
          <button
            type="button"
            onClick={onPass}
            aria-label="Pass turn"
            title="Pass turn"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 border-[#b8ff8e] bg-[#51df20] px-0.5 text-[9px] font-black uppercase leading-none text-white shadow-[0_2px_5px_rgba(0,0,0,0.35)]"
          >
            Pass
          </button>
        ) : null}

        <button
          type="submit"
          disabled={submitting || !word.trim() || !number}
          aria-label="Send hint"
          className="flex h-10 w-14 shrink-0 items-center justify-center rounded-full border-2 border-[#9be783] bg-[#35b94b] px-2 text-2xl font-black text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_3px_0_#247b35] transition-transform hover:brightness-110 active:translate-y-0.5 active:scale-90 disabled:opacity-60 sm:h-12 sm:w-18 sm:px-3 sm:text-3xl"
        >
          {submitting ? "..." : "↑"}
        </button>
      </div>
    </form>
  );
}
