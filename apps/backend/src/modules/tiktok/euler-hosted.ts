import { WebSocket } from 'ws';
import { z } from 'zod';
import {
  ConnectorFailure,
  roomIdPattern,
  type ConnectorListener,
  type LiveConnector,
} from './connector.js';

const maxFrameBytes = 1024 * 1024;
const event = z.object({ type: z.string().max(128), data: z.unknown() });
const bundle = z.object({ messages: z.array(event).max(512) });
const roomIdentifier = z
  .union([z.string(), z.number().int().positive().max(Number.MAX_SAFE_INTEGER)])
  .transform(String)
  .pipe(z.string().regex(roomIdPattern));
const roomFields = z.object({
  roomId: roomIdentifier.optional().catch(undefined),
  room_id: roomIdentifier.optional().catch(undefined),
  id_str: roomIdentifier.optional().catch(undefined),
  id: roomIdentifier.optional().catch(undefined),
});
const roomInfo = roomFields.extend({
  roomInfo: roomFields.optional(),
  room: roomFields.optional(),
  data: roomFields.optional(),
});
const roomStatus = z.object({
  state: z.enum(['connecting', 'connected', 'reconnecting', 'offline', 'ended', 'error']),
  roomId: roomIdentifier.optional().catch(undefined),
  code: z.number().int().optional(),
  terminal: z.boolean().optional(),
});
const control = z.object({ action: z.union([z.literal(3), z.literal(4)]) });
const eventKinds = new Map([
  ['WebcastChatMessage', 'chat'],
  ['WebcastLikeMessage', 'like'],
  ['WebcastGiftMessage', 'gift'],
  ['WebcastMemberMessage', 'member'],
  ['WebcastSubNotifyMessage', 'subNotify'],
]);
const social = z.object({ common: z.object({ displayText: z.object({ key: z.string() }) }) });

function readRoomId(input: z.infer<typeof roomFields>): string | undefined {
  return input.roomId ?? input.room_id ?? input.id_str ?? input.id;
}

function closeFailure(code: number): ConnectorFailure {
  switch (code) {
    case 4005:
    case 4404:
      return new ConnectorFailure('offline');
    case 1008:
    case 4401:
    case 4403:
      return new ConnectorFailure('auth_required');
    case 4429:
      return new ConnectorFailure('rate_limited');
    case 4400:
      return new ConnectorFailure('unsupported_response');
    default:
      return new ConnectorFailure('network');
  }
}

type OpenSocket = (url: URL) => WebSocket;
const openEulerSocket: OpenSocket = (url) =>
  new WebSocket(url, {
    followRedirects: false,
    handshakeTimeout: 10000,
    maxPayload: maxFrameBytes,
  });

export class EulerHostedConnector implements LiveConnector {
  private socket: WebSocket | undefined;

  constructor(
    private readonly apiKey: string | undefined,
    private readonly openSocket: OpenSocket = openEulerSocket,
  ) {}

  async open(username: string, listener: ConnectorListener, signal: AbortSignal): Promise<string> {
    if (!this.apiKey) throw new ConnectorFailure('auth_required');
    if (signal.aborted) throw new ConnectorFailure('network');
    const url = new URL('wss://ws.eulerstream.com/');
    url.searchParams.set('uniqueId', username);
    url.searchParams.set('apiKey', this.apiKey);
    url.searchParams.set('features.schemaVersion', 'v2');
    url.searchParams.set('features.bundleEvents', 'true');
    url.searchParams.set('features.rawMessages', 'false');
    url.searchParams.set('features.syntheticPresence', 'false');

    const socket = this.openSocket(url);
    this.socket = socket;
    return new Promise<string>((resolve, reject) => {
      let roomId: string | undefined;
      let paused = false;
      let settled = false;
      const cleanHandshake = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
      };
      const finish = (failure: ConnectorFailure) => {
        if (settled) return;
        settled = true;
        cleanHandshake();
        if (roomId) listener.closed(failure);
        else reject(failure);
        void this.close();
      };
      const abort = () => finish(new ConnectorFailure('network'));
      const timer = setTimeout(() => finish(new ConnectorFailure('unsupported_response')), 15000);
      timer.unref();
      signal.addEventListener('abort', abort, { once: true });

      const confirm = (candidate: string | undefined) => {
        if (!candidate) return;
        if (roomId && roomId !== candidate) {
          finish(new ConnectorFailure('unsupported_response'));
          return;
        }
        if (!roomId) {
          roomId = candidate;
          cleanHandshake();
          resolve(candidate);
        }
        paused = false;
      };
      const streamEnd = () => {
        if (roomId) listener.event({ kind: 'streamEnd', data: { action: 3 } });
        finish(new ConnectorFailure('offline'));
      };

      socket.on('message', (raw) => {
        if (settled || signal.aborted) return;
        const frames = Buffer.isBuffer(raw)
          ? raw
          : Array.isArray(raw)
            ? Buffer.concat(raw)
            : Buffer.from(raw);
        if (frames.byteLength > maxFrameBytes) {
          finish(new ConnectorFailure('unsupported_response'));
          return;
        }
        let value: unknown;
        try {
          value = JSON.parse(frames.toString('utf8'));
        } catch {
          finish(new ConnectorFailure('unsupported_response'));
          return;
        }
        const parsed = bundle.safeParse(value);
        if (!parsed.success) {
          finish(new ConnectorFailure('unsupported_response'));
          return;
        }
        // Readiness and its initial event batch are kept out of the admission pipeline.
        const wasReady = Boolean(roomId);
        for (const item of parsed.data.messages) {
          if (settled) break;
          if (item.type === 'roomInfo') {
            const info = roomInfo.safeParse(item.data).data;
            if (!info) continue;
            confirm(
              readRoomId(info) ??
                (info.room && readRoomId(info.room)) ??
                (info.roomInfo && readRoomId(info.roomInfo)) ??
                (info.data && readRoomId(info.data)),
            );
          } else if (item.type === 'room.status') {
            const status = roomStatus.safeParse(item.data).data;
            if (!status) continue;
            if (status.state === 'connected') confirm(status.roomId ?? roomId);
            else if (status.state === 'reconnecting') paused = true;
            else if (status.state === 'ended') streamEnd();
            else if (status.state === 'offline') finish(new ConnectorFailure('offline'));
            else if (status.state === 'error' && status.terminal)
              finish(closeFailure(status.code ?? 1011));
          } else if (item.type === 'WebcastControlMessage') {
            const action = control.safeParse(item.data).data?.action;
            if (action === 3) streamEnd();
            if (action === 4) finish(new ConnectorFailure('auth_required'));
          } else if (wasReady && !paused) {
            const socialKey =
              item.type === 'WebcastSocialMessage'
                ? social.safeParse(item.data).data?.common.displayText.key
                : undefined;
            const kind = socialKey?.includes('follow')
              ? 'follow'
              : socialKey?.includes('share')
                ? 'share'
                : eventKinds.get(item.type);
            if (kind) listener.event({ kind, data: item.data });
          }
        }
      });
      socket.on('unexpected-response', (_request, response) => {
        response.destroy();
        const status = response.statusCode;
        finish(
          new ConnectorFailure(
            status === 401 || status === 403
              ? 'auth_required'
              : status === 429
                ? 'rate_limited'
                : status && status >= 500
                  ? 'network'
                  : 'unsupported_response',
          ),
        );
      });
      socket.on('close', (code) => {
        if (code === 4005) streamEnd();
        else finish(closeFailure(code));
      });
      socket.on('error', () => finish(new ConnectorFailure('network')));
    });
  }

  async close(): Promise<void> {
    const socket = this.socket;
    this.socket = undefined;
    if (socket && socket.readyState !== WebSocket.CLOSED) socket.terminate();
  }
}
