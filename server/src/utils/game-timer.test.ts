import assert from "node:assert/strict";
import test from "node:test";

import {
  calculateTurnEndsAt,
  getRemainingSeconds,
} from "../../../shared/src/utils/game-timer.js";

test("counts down into negative overtime using the server-clock timestamp", () => {
  const turnEndsAt = new Date(20_000);

  assert.equal(getRemainingSeconds(turnEndsAt, 18_001), 2);
  assert.equal(getRemainingSeconds(turnEndsAt, 20_000), 0);
  assert.equal(getRemainingSeconds(turnEndsAt, 20_001), -1);
  assert.equal(getRemainingSeconds(turnEndsAt, 21_000), -1);
  assert.equal(getRemainingSeconds(turnEndsAt, 21_001), -2);
  assert.equal(getRemainingSeconds(turnEndsAt, 95_000), -75);
  assert.equal(getRemainingSeconds(null, 25_000), null);
});

test("resets the authoritative deadline on phase and team switches", () => {
  const settings = {
    timer: "60",
    spymasterTimer: 30,
    operativeTimer: 20,
    firstClueBonus: 5,
  };
  const initialDeadline = calculateTurnEndsAt(
    {
      status: "active",
      phase: "spymaster",
      phaseStartedAt: new Date(10_000),
      hintHistory: [],
    },
    settings,
  );
  const operativeDeadline = calculateTurnEndsAt(
    {
      status: "active",
      phase: "operatives",
      phaseStartedAt: new Date(15_000),
      hintSubmittedAt: new Date(15_000),
      hintHistory: [{}],
    },
    settings,
  );
  const switchedTeamDeadline = calculateTurnEndsAt(
    {
      status: "active",
      phase: "spymaster",
      phaseStartedAt: new Date(40_000),
      hintHistory: [{}],
    },
    settings,
  );
  const finishedDeadline = calculateTurnEndsAt(
    {
      status: "finished",
      phase: "spymaster",
      phaseStartedAt: new Date(40_000),
      hintHistory: [{}],
    },
    settings,
  );

  assert.equal(initialDeadline?.getTime(), 45_000);
  assert.equal(operativeDeadline?.getTime(), 35_000);
  assert.equal(switchedTeamDeadline?.getTime(), 70_000);
  assert.equal(finishedDeadline, null);
});
