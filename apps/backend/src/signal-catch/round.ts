const roundLengthMs = 45_000;
const dropLengthMs = 1_450;
const intervalMs = 1_700;
const laneSequence = [1, 0, 2, 1, 2, 0, 2, 1, 0] as const;
const maxQueuedBonuses = 6;
export const lanes = ['Left', 'Center', 'Right'] as const;
export type Lane = 0 | 1 | 2;

type Target = { lane: Lane; bonus: boolean; startsAt: number };
export type Round = {
  startedAt: number;
  score: number;
  misses: number;
  nextDropAt: number;
  dropIndex: number;
  bonusQueue: number;
  nextAudienceLane: Lane | null;
  target: Target | null;
};

export function startRound(now: number): Round {
  return {
    startedAt: now,
    score: 0,
    misses: 0,
    nextDropAt: now,
    dropIndex: 0,
    bonusQueue: 0,
    nextAudienceLane: null,
    target: null,
  };
}

export function timeLeft(round: Round, now: number): number {
  return Math.max(0, roundLengthMs - (now - round.startedAt));
}

export function targetProgress(target: Target, now: number): number {
  return Math.max(0, Math.min(1, (now - target.startsAt) / dropLengthMs));
}

export function advanceRound(round: Round, now: number): void {
  const end = round.startedAt + roundLengthMs;
  const current = Math.min(now, end);
  while (round.nextDropAt <= current && round.nextDropAt < end) {
    if (round.target) round.misses++;
    const bonus = round.bonusQueue > 0;
    if (bonus) round.bonusQueue--;
    const lane = round.nextAudienceLane ?? laneSequence[round.dropIndex % laneSequence.length] ?? 1;
    round.nextAudienceLane = null;
    round.target = { lane, bonus, startsAt: round.nextDropAt };
    round.dropIndex++;
    round.nextDropAt += intervalMs;
  }
  if (round.target && (current === end || targetProgress(round.target, current) >= 1)) {
    round.misses++;
    round.target = null;
  }
}

export function catchSignal(round: Round, lane: Lane, now: number): boolean {
  advanceRound(round, now);
  const target = round.target;
  if (!target || target.lane !== lane || targetProgress(target, now) < 0.55) return false;
  round.score += target.bonus ? 3 : 1;
  round.target = null;
  return true;
}

export function queueBonus(round: Round, now: number): boolean {
  advanceRound(round, now);
  const available = Math.ceil((round.startedAt + roundLengthMs - round.nextDropAt) / intervalMs);
  if (round.bonusQueue >= Math.min(maxQueuedBonuses, available)) return false;
  round.bonusQueue++;
  return true;
}

export function queueAudienceLane(round: Round, lane: Lane, now: number): boolean {
  advanceRound(round, now);
  if (round.nextDropAt >= round.startedAt + roundLengthMs || round.nextAudienceLane !== null)
    return false;
  round.nextAudienceLane = lane;
  return true;
}
