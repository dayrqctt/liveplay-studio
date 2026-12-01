import type { ConnectorFailure } from './connector.js';

export function reconnectDelay(
  failure: ConnectorFailure,
  attempt: number,
  baseMs: number,
  random = Math.random,
): number | undefined {
  if (!['network', 'rate_limited', 'offline'].includes(failure.code)) return undefined;
  const ceiling = Math.min(120_000, baseMs * 2 ** (attempt - 1));
  const delay = Math.round(ceiling * (0.75 + random() * 0.25));
  const minimum = Number.isFinite(failure.retryAfterMs) ? failure.retryAfterMs : 0;
  return Math.max(
    failure.code === 'offline' ? 30_000 : delay,
    failure.code === 'rate_limited' ? Math.max(30_000, minimum) : 0,
  );
}
