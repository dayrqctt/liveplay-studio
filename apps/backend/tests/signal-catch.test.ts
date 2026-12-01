import { expect, it } from 'vitest';
import {
  advanceRound,
  catchSignal,
  queueBonus,
  startRound,
  timeLeft,
} from '../src/signal-catch/round.js';

it('catches a signal only once and only in its lane during the catch window', () => {
  const round = startRound(0);
  expect(catchSignal(round, 1, 500)).toBe(false);
  expect(catchSignal(round, 0, 900)).toBe(false);
  expect(catchSignal(round, 1, 900)).toBe(true);
  expect(catchSignal(round, 1, 910)).toBe(false);
  expect(round.score).toBe(1);
});

it('queues bounded bonus drops, counts misses and ends after 45 seconds', () => {
  const round = startRound(100);
  for (let index = 0; index < 6; index++) expect(queueBonus(round, 100)).toBe(true);
  expect(queueBonus(round, 100)).toBe(false);
  expect(catchSignal(round, 0, 2700)).toBe(true);
  expect(round.score).toBe(3);
  expect(round.misses).toBe(1);
  advanceRound(round, 45100);
  expect(round.target).toBeNull();
  expect(timeLeft(round, 45100)).toBe(0);
  expect(queueBonus(round, 45100)).toBe(false);
  expect(catchSignal(round, 1, 45100)).toBe(false);
});

it('reserves at most the number of drops still available in the round', () => {
  const round = startRound(0);
  expect(queueBonus(round, 43200)).toBe(true);
  expect(queueBonus(round, 43200)).toBe(false);
  advanceRound(round, 44200);
  expect(round.target?.bonus).toBe(true);
});
