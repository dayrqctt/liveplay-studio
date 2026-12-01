import type { NormalizedEvent, MonitorNotice } from '@liveplay/shared-protocol';
import type { z } from 'zod';
export type GiftResult = {
  delta: number;
  total: number;
  finalized: boolean;
  reason?: 'single' | 'source' | 'timeout';
};
export type Signal =
  | { type: 'normalized'; event: NormalizedEvent; gift?: GiftResult }
  | {
      type: 'gift.finalized';
      eventId: string;
      total: number;
      reason: 'timeout' | 'single' | 'source';
    }
  | z.infer<typeof MonitorNotice>;
type Listener = (message: Signal) => void | Promise<void>;
export class EventBus {
  private listeners = new Set<Listener>();
  constructor(private report: () => void) {}
  subscribe(fn: Listener) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  publish(message: Signal) {
    for (const fn of this.listeners) {
      try {
        const p = fn(message);
        if (p) p.catch(this.report);
      } catch {
        this.report();
      }
    }
  }
  close() {
    this.listeners.clear();
  }
}
