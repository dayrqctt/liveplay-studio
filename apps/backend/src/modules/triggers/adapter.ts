import type { ActionCommand } from '@liveplay/shared-protocol';

export class TemporaryActionError extends Error {}
export class PermanentActionError extends Error {}
export interface ActionDispatcher { deliver(command: ActionCommand): Promise<void>; }

/** Deterministic adapter for tests; it never invokes a game or network service. */
export class MockGameAdapter implements ActionDispatcher {
  readonly received: ActionCommand[] = [];
  readonly duplicates: string[] = [];
  private seen = new Set<string>();
  constructor(private mode: 'success' | 'temporary_failure' | 'permanent_failure' | 'delayed_ack' = 'success', private delayMs = 0) {}
  async deliver(command: ActionCommand): Promise<void> {
    if (this.seen.has(command.idempotencyKey)) { this.duplicates.push(command.idempotencyKey); return; }
    if (this.mode === 'temporary_failure') throw new TemporaryActionError('temporary adapter failure');
    if (this.mode === 'permanent_failure') throw new PermanentActionError('permanent adapter failure');
    if (this.mode === 'delayed_ack' && this.delayMs) await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    this.seen.add(command.idempotencyKey);
    this.received.push(command);
  }
}
