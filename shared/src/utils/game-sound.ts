import type {
  CardColor,
  GameCompletionReason,
  GameEffect,
  GameSoundCue,
  Turn,
} from "../types/game.js";

export function createCardRevealEffect(input: {
  seq: number;
  actingTeam: Turn;
  cardColor: CardColor | null;
  winningTeam?: Turn | null;
  completionReason?: GameCompletionReason | null;
}): GameEffect {
  const soundCue = getCardRevealSoundCue(
    input.cardColor,
    input.actingTeam,
    input.winningTeam,
  );
  const cardColor = input.cardColor ?? undefined;

  if (input.winningTeam) {
    return {
      seq: input.seq,
      type: "game_finished",
      team: input.winningTeam,
      cardColor,
      reason: input.completionReason ?? undefined,
      soundCue,
    };
  }

  return {
    seq: input.seq,
    type: "card_revealed",
    team: input.actingTeam,
    cardColor,
    soundCue,
  };
}

function getCardRevealSoundCue(
  cardColor: CardColor | null,
  actingTeam: Turn,
  winningTeam?: Turn | null,
): GameSoundCue {
  if (winningTeam) {
    return { key: winningTeam === "red" ? "red_win" : "blue_win" };
  }
  if (cardColor === "assassin") {
    return { key: "assassin", team: actingTeam };
  }
  if (cardColor === "neutral" || cardColor === null) {
    return { key: "neutral_card", team: actingTeam };
  }
  if (cardColor === actingTeam) {
    return { key: "correct_guess", team: actingTeam };
  }
  return { key: "opponent_card", team: actingTeam };
}
