/** Deterministic simulation input generation. Pure functions: same seed and request yield the same events. */
import type { GiftSettings, LoadRequest, ScenarioRequest, SimulationMix } from './schema.js';

export interface GeneratedInput {
  streamId: string;
  input: Record<string, unknown>;
}

/** mulberry32: small, fast, deterministic, no dependency. */
export class SimulationRandom {
  private state: number;
  constructor(seed: number) {
    this.state = seed >>> 0;
  }
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }
  pick<T>(values: readonly T[]): T {
    return values[Math.min(values.length - 1, Math.floor(this.next() * values.length))]!;
  }
  chance(probability: number): boolean {
    return this.next() < probability;
  }
}

const gifts = ['rose', 'donut', 'heart', 'galaxy', 'lion'];
const comments = [
  'nice play',
  'gg',
  'lagi lagi',
  'mantap',
  'ez',
  'clutch',
  'wkwk',
  'good luck',
];
const mixKeys = ['gift', 'like', 'comment', 'follow', 'share', 'join', 'subscribe'] as const;

function chooseType(rng: SimulationRandom, mix: SimulationMix): (typeof mixKeys)[number] {
  const total = mixKeys.reduce((sum, key) => sum + mix[key], 0);
  let roll = rng.next() * total;
  for (const key of mixKeys) {
    roll -= mix[key];
    if (roll < 0) return key;
  }
  return 'like';
}

interface StreakState {
  streakId: string;
  cumulative: number;
  updates: number;
}

/**
 * Builds valid source events. Streams keep their own open gift streaks so a simulated
 * combination reports cumulative counts, exactly like a real adapter would.
 */
export class EventFactory {
  private rng: SimulationRandom;
  private streaks = new Map<string, StreakState>();
  private sequence = 0;
  private prefix: string;
  constructor(
    seed: number,
    prefix: string,
    private mix: SimulationMix,
    private giftSettings: GiftSettings,
  ) {
    this.rng = new SimulationRandom(seed);
    this.prefix = prefix;
  }
  /** Source IDs are stable and unique per generated event, so duplicates only appear on request. */
  private sourceId(): string {
    this.sequence += 1;
    return `${this.prefix}-${this.sequence}`;
  }
  private user(streamId: string, users: number) {
    const index = this.rng.int(0, users - 1);
    return { userId: `sim-u${index}`, username: `sim_user_${index}`, displayName: `Sim User ${index}` };
  }
  private gift(streamId: string, users: number, common: Record<string, unknown>) {
    const user = this.user(streamId, users);
    const openKey = [...this.streaks.keys()].find((key) => key.startsWith(`${streamId}\u0000${user.userId}\u0000`));
    const open = openKey ? this.streaks.get(openKey) : undefined;
    if (open && this.rng.chance(0.75)) {
      const giftId = openKey!.split('\u0000')[2]!;
      open.cumulative += this.rng.int(this.giftSettings.minCount, this.giftSettings.maxCount);
      open.updates += 1;
      const final = open.updates >= this.giftSettings.maxUpdates || this.rng.chance(0.35);
      if (final) this.streaks.delete(openKey!);
      return {
        ...common,
        ...user,
        eventType: 'gift',
        sourceEventId: this.sourceId(),
        payload: { mode: 'streak', giftId, streakId: open.streakId, count: open.cumulative, final },
      };
    }
    if (this.rng.chance(this.giftSettings.streakRatio)) {
      const giftId = this.rng.pick(gifts);
      const state: StreakState = {
        streakId: `${this.prefix}-streak-${this.sequence + 1}`,
        cumulative: this.rng.int(this.giftSettings.minCount, this.giftSettings.maxCount),
        updates: 1,
      };
      const key = `${streamId}\u0000${user.userId}\u0000${giftId}`;
      const final = this.rng.chance(0.25) || this.giftSettings.maxUpdates === 1;
      if (!final && this.streaks.size < 512) this.streaks.set(key, state);
      return {
        ...common,
        ...user,
        eventType: 'gift',
        sourceEventId: this.sourceId(),
        payload: { mode: 'streak', giftId, streakId: state.streakId, count: state.cumulative, final },
      };
    }
    return {
      ...common,
      ...user,
      eventType: 'gift',
      sourceEventId: this.sourceId(),
      payload: { mode: 'single', giftId: this.rng.pick(gifts), count: this.rng.int(this.giftSettings.minCount, this.giftSettings.maxCount) },
    };
  }
  /** One valid source event for the given stream. */
  create(streamId: string, users: number): GeneratedInput {
    const common = { source: 'simulator', streamId };
    const type = chooseType(this.rng, this.mix);
    switch (type) {
      case 'gift':
        return { streamId, input: this.gift(streamId, users, common) };
      case 'like':
        return {
          streamId,
          input: {
            ...common,
            ...this.user(streamId, users),
            eventType: 'like',
            sourceEventId: this.sourceId(),
            payload: { count: this.rng.int(1, 25) },
          },
        };
      case 'comment':
        return {
          streamId,
          input: {
            ...common,
            ...this.user(streamId, users),
            eventType: 'comment',
            sourceEventId: this.sourceId(),
            payload: { text: this.rng.pick(comments) },
          },
        };
      default:
        return {
          streamId,
          input: {
            ...common,
            ...this.user(streamId, users),
            eventType: type,
            sourceEventId: this.sourceId(),
            payload: {},
          },
        };
    }
  }
}

/** Deterministic, bounded scenario: every event is generated up front and can be previewed. */
export function scenarioEvents(request: ScenarioRequest): GeneratedInput[] {
  const factory = new EventFactory(request.seed, `sim-${request.seed}`, request.mix, request.gifts);
  const out: GeneratedInput[] = [];
  for (const stream of request.streams) {
    for (let index = 0; index < stream.events; index++) out.push(factory.create(stream.streamId, stream.users));
  }
  return out;
}

/** Bounded total of a load run; also used to reject oversized requests early. */
export function loadTotal(request: LoadRequest): number {
  return request.ratePerSecond * request.durationSeconds;
}
