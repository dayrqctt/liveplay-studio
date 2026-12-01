import { SourceEventSchema, type NormalizedEvent } from '@liveplay/shared-protocol';
export interface SourceAdapter {
  adapt(input: unknown): unknown;
}
export class IngestError extends Error {
  constructor(
    readonly reason: 'invalid' | 'oversize' | 'full' | 'closing',
    readonly statusCode: number,
  ) {
    super(reason);
  }
}
export function normalize(raw: unknown, limit: number, adapter?: SourceAdapter): NormalizedEvent {
  function check(value: unknown) {
    if (Buffer.byteLength(JSON.stringify(value)) > limit) throw new IngestError('oversize', 413);
  }
  try {
    check(raw);
    const input = adapter ? adapter.adapt(raw) : raw;
    if (adapter) check(input);
    const e = SourceEventSchema.parse(input);
    return {
      ...e,
      eventId: crypto.randomUUID(),
      receivedAt: new Date().toISOString(),
      schemaVersion: '1.0.0',
    };
  } catch (error) {
    if (error instanceof IngestError) throw error;
    throw new IngestError('invalid', 400);
  }
}
