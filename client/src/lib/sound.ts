import type { GameTheme } from "@/../shared/src/types/theme";
import type { GameSoundCue, Turn } from "@/../shared/src/types/game";
import memeBlueCorrectGuess from "@/assets/themes/meme/blue/audio/meme-blue-correct-guess.mp3";
import memeBlueNeutralSelection from "@/assets/themes/meme/blue/audio/meme-blue-neutral-card-selection.mp3";
import memeBlueAssassinSelection from "@/assets/themes/meme/blue/audio/meme-blue-assassin-card-selection.mp3";
import memeBlueOpponentSelection from "@/assets/themes/meme/blue/audio/meme-blue-opponent-card-selection.mp3";
import memeBlueWin from "@/assets/themes/meme/blue/audio/meme-blue-win.mp3";
import memeRedCorrectGuess from "@/assets/themes/meme/red/audio/meme-red-correct-guess.mp3";
import memeRedNeutralSelection from "@/assets/themes/meme/red/audio/meme-red-neutral-card-selection.mp3";
import memeRedAssassinSelection from "@/assets/themes/meme/red/audio/meme-red-assassin-card-selection.mp3";
import memeRedOpponentSelection from "@/assets/themes/meme/red/audio/meme-red-opponent-card-selection.mp3";
import memeRedWin from "@/assets/themes/meme/red/audio/meme-red-win.mp3";

const SOUND_ENABLED_KEY = "codenames.soundEnabled";

let audioContext: AudioContext | null = null;
let audioPlayer: HTMLAudioElement | null = null;
const activeOscillators = new Set<OscillatorNode>();

export function isSoundEnabled(): boolean {
  try {
    return window.localStorage.getItem(SOUND_ENABLED_KEY) === "true";
  } catch {
    return false;
  }
}

export function setSoundEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(SOUND_ENABLED_KEY, String(enabled));
  } catch {
    // ignored in restricted browser contexts
  }
  if (!enabled) stopCurrentAudio();
}

function getAudioContext(): AudioContext | null {
  if (audioContext) return audioContext;
  const AudioContextConstructor =
    window.AudioContext ??
    (window as typeof window & { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioContextConstructor) return null;
  audioContext = new AudioContextConstructor();
  return audioContext;
}

export type GameplaySound =
  | "select"
  | "confirm"
  | "hint"
  | "pass"
  | "take"
  | "start"
  | "reveal"
  | "error"
  | "join"
  | "leave"
  | "theme"
  | "win"
  | "lose";

type SoundTheme = GameTheme;

type MemeScenarioSound =
  | "correct-guess"
  | "neutral-card-selection"
  | "assassin-card-selection"
  | "opponent-card-selection"
  | "win";

const MEME_SCENARIO_AUDIO: Record<Turn, Record<MemeScenarioSound, string>> = {
  blue: {
    "correct-guess": memeBlueCorrectGuess,
    "neutral-card-selection": memeBlueNeutralSelection,
    "assassin-card-selection": memeBlueAssassinSelection,
    "opponent-card-selection": memeBlueOpponentSelection,
    win: memeBlueWin,
  },
  red: {
    "correct-guess": memeRedCorrectGuess,
    "neutral-card-selection": memeRedNeutralSelection,
    "assassin-card-selection": memeRedAssassinSelection,
    "opponent-card-selection": memeRedOpponentSelection,
    win: memeRedWin,
  },
};

function stopCurrentAudio(): void {
  if (audioPlayer) {
    audioPlayer.pause();
    audioPlayer.currentTime = 0;
  }
  for (const oscillator of activeOscillators) {
    oscillator.stop();
    oscillator.disconnect();
  }
  activeOscillators.clear();
}

function getAudioPlayer(): HTMLAudioElement {
  if (!audioPlayer) {
    audioPlayer = new Audio();
    audioPlayer.preload = "auto";
  }
  return audioPlayer;
}

const CLASSIC_SOUND_SEQUENCES: Record<
  GameplaySound,
  Array<[number, number]>
> = {
  select: [[260, 0.08]],
  confirm: [
    [420, 0.1],
    [560, 0.1],
    [720, 0.16],
  ],
  hint: [
    [330, 0.08],
    [440, 0.08],
    [660, 0.18],
  ],
  pass: [
    [360, 0.09],
    [240, 0.16],
  ],
  take: [
    [300, 0.08],
    [450, 0.08],
    [600, 0.14],
  ],
  start: [
    [262, 0.08],
    [392, 0.1],
    [523, 0.18],
  ],
  reveal: [
    [220, 0.08],
    [330, 0.1],
  ],
  error: [[150, 0.14]],
  join: [[392, 0.1]],
  leave: [[260, 0.12]],
  theme: [
    [330, 0.08],
    [494, 0.14],
  ],
  win: [
    [392, 0.1],
    [494, 0.1],
    [587, 0.1],
    [784, 0.28],
  ],
  lose: [
    [330, 0.14],
    [262, 0.14],
    [196, 0.3],
  ],
};

const PERSIAN_SOUND_SEQUENCES: Record<
  GameplaySound,
  Array<[number, number]>
> = {
  select: [[196, 0.09]],
  confirm: [
    [196, 0.09],
    [294, 0.1],
    [392, 0.18],
  ],
  hint: [
    [220, 0.08],
    [277, 0.08],
    [330, 0.08],
    [440, 0.2],
  ],
  pass: [
    [330, 0.1],
    [247, 0.18],
  ],
  take: [
    [196, 0.08],
    [247, 0.08],
    [330, 0.14],
  ],
  start: [
    [146, 0.1],
    [196, 0.1],
    [247, 0.1],
    [294, 0.1],
    [392, 0.24],
  ],
  reveal: [
    [196, 0.08],
    [247, 0.08],
    [330, 0.16],
  ],
  error: [
    [185, 0.1],
    [147, 0.16],
  ],
  join: [[294, 0.12]],
  leave: [[185, 0.14]],
  theme: [
    [220, 0.08],
    [277, 0.08],
    [370, 0.16],
  ],
  win: [
    [196, 0.1],
    [247, 0.1],
    [294, 0.1],
    [392, 0.1],
    [494, 0.32],
  ],
  lose: [
    [294, 0.12],
    [220, 0.12],
    [147, 0.28],
  ],
};

function playSoundSequence(kind: GameplaySound, theme: SoundTheme): void {
  const context = getAudioContext();
  if (!context) return;

  void context.resume();
  const sequence =
    theme === "persian"
      ? PERSIAN_SOUND_SEQUENCES[kind]
      : CLASSIC_SOUND_SEQUENCES[kind];
  let offset = 0;
  for (const [frequency, duration] of sequence) {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const start = context.currentTime + offset;
    oscillator.type =
      kind === "lose"
        ? "square"
        : theme === "persian"
          ? "sawtooth"
          : "triangle";
    oscillator.frequency.setValueAtTime(frequency, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.045, start + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.onended = () => {
      activeOscillators.delete(oscillator);
      oscillator.disconnect();
      gain.disconnect();
    };
    activeOscillators.add(oscillator);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.02);
    offset += duration + 0.018;
  }
}

export function playActionSound(
  kind: GameplaySound,
  theme: SoundTheme = "classic",
): void {
  stopCurrentAudio();
  if (!isSoundEnabled()) return;
  playSoundSequence(kind, theme);
}

function memeAudioForCue(cue: GameSoundCue): string {
  const team: Turn =
    "team" in cue
      ? cue.team
      : cue.key === "red_win"
        ? "red"
        : "blue";
  const sound: MemeScenarioSound =
    cue.key === "correct_guess"
      ? "correct-guess"
      : cue.key === "opponent_card"
        ? "opponent-card-selection"
        : cue.key === "neutral_card"
          ? "neutral-card-selection"
          : cue.key === "assassin"
            ? "assassin-card-selection"
            : "win";
  return MEME_SCENARIO_AUDIO[team][sound];
}

function gameplaySoundForCue(cue: GameSoundCue): GameplaySound {
  if (cue.key === "correct_guess") return "reveal";
  if (cue.key === "neutral_card") return "select";
  if (cue.key === "opponent_card" || cue.key === "assassin") return "lose";
  return "win";
}

export function playRevealSoundCue(
  cue: GameSoundCue,
  theme: SoundTheme = "classic",
): void {
  stopCurrentAudio();
  if (!isSoundEnabled() || typeof window === "undefined") return;

  if (theme === "meme") {
    const player = getAudioPlayer();
    player.src = memeAudioForCue(cue);
    player.currentTime = 0;
    void player.play().catch(() => undefined);
    return;
  }

  playSoundSequence(gameplaySoundForCue(cue), theme);
}
