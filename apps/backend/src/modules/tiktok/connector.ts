import type { ConnectorErrorCode } from '@liveplay/shared-protocol';

export const roomIdPattern = /^[1-9]\d{0,29}$/;

export type SourceMessage = { kind: string; data: unknown };
export interface ConnectorListener {
  event(message: SourceMessage): void;
  closed(error: ConnectorFailure): void;
  warning(code: ConnectorErrorCode): void;
}
export interface LiveConnector {
  open(username: string, listener: ConnectorListener, signal: AbortSignal): Promise<string>;
  close(): Promise<void>;
}
export type ConnectorFactory = () => LiveConnector;

export class ConnectorFailure extends Error {
  constructor(
    readonly code: ConnectorErrorCode,
    readonly retryAfterMs = 0,
  ) {
    super(code);
  }
}
