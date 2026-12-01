import type {
  ConnectorFailure,
  ConnectorListener,
  LiveConnector,
  SourceMessage,
} from './connector.js';

export class MockTikTokConnector implements LiveConnector {
  private listener: ConnectorListener | undefined;
  constructor(private readonly result: string | ConnectorFailure = '10001') {}

  async open(_username: string, listener: ConnectorListener, signal: AbortSignal): Promise<string> {
    signal.throwIfAborted();
    if (typeof this.result !== 'string') throw this.result;
    this.listener = listener;
    return this.result;
  }

  push(message: SourceMessage): void {
    this.listener?.event(message);
  }

  fail(failure: ConnectorFailure): void {
    this.listener?.closed(failure);
  }

  async close(): Promise<void> {
    this.listener = undefined;
  }
}
