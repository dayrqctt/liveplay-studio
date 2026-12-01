import { EventEmitter } from 'node:events';
import { z } from 'zod';
import {
  ConnectorFailure,
  roomIdPattern,
  type ConnectorListener,
  type LiveConnector,
} from './connector.js';

type Library = typeof import('tiktok-live-connector');
type Connection = InstanceType<Library['TikTokLiveConnection']> & EventEmitter;
const room = z.object({
  user: z.object({ roomId: z.string().regex(roomIdPattern).optional() }).optional(),
  liveRoom: z.object({ status: z.number().int() }),
});
const htmlRoom = z.object({ LiveRoom: z.object({ liveRoomUserInfo: room }) });
const controlAction = z.object({ action: z.number().int() });
const socketClose = z.object({ code: z.number().int() });
const socketError = z.object({ exception: z.unknown() });
const maxHttpBytes = 2 * 1024 * 1024;

async function publicRoom(username: string, signal: AbortSignal): Promise<string> {
  const url = `https://www.tiktok.com/@${encodeURIComponent(username)}/live`;
  let response: Response;
  try {
    response = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    });
  } catch {
    throw new ConnectorFailure('network');
  }
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 429) {
      const header = response.headers.get('retry-after');
      const seconds = Number(header);
      const delay =
        header && !Number.isFinite(seconds) ? Date.parse(header) - Date.now() : seconds * 1000;
      throw new ConnectorFailure('rate_limited', delay);
    }
    if (response.status === 401 || response.status === 403)
      throw new ConnectorFailure('auth_required');
    if (response.status === 404) throw new ConnectorFailure('invalid_username');
    if (response.status >= 500) throw new ConnectorFailure('network');
    throw new ConnectorFailure('unsupported_response');
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const read = await reader.read().catch(() => {
        throw new ConnectorFailure('network');
      });
      if (read.done) break;
      size += read.value.byteLength;
      if (size > maxHttpBytes) throw new ConnectorFailure('unsupported_response');
      chunks.push(read.value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const html = Buffer.concat(chunks, size).toString('utf8');
  const state = /<script id="SIGI_STATE" type="application\/json">([\s\S]*?)<\/script>/.exec(
    html,
  )?.[1];
  if (!state) throw new ConnectorFailure('unsupported_response');
  let decoded: unknown;
  try {
    decoded = JSON.parse(state);
  } catch {
    throw new ConnectorFailure('unsupported_response');
  }
  const info = htmlRoom.safeParse(decoded);
  if (!info.success) throw new ConnectorFailure('unsupported_response');
  const { user, liveRoom } = info.data.LiveRoom.liveRoomUserInfo;
  if (liveRoom.status === 4) throw new ConnectorFailure('offline');
  if (liveRoom.status !== 2 || !user?.roomId) throw new ConnectorFailure('unsupported_response');
  return user.roomId;
}

const errorShape = z.object({
  code: z.string().optional(),
  response: z.object({ statusCode: z.number() }).optional(),
  message: z.string().optional(),
});

function classify(lib: Library, error: unknown): ConnectorFailure {
  if (error instanceof ConnectorFailure) return error;
  if (error instanceof lib.UserOfflineError) return new ConnectorFailure('offline');
  if (error instanceof lib.InvalidUniqueIdError) return new ConnectorFailure('invalid_username');
  if (error instanceof lib.SignatureRateLimitError)
    return new ConnectorFailure('rate_limited', error.retryAfter);
  if (
    error instanceof lib.AuthenticatedWebSocketConnectionError ||
    error instanceof lib.PremiumFeatureError
  ) {
    return new ConnectorFailure('auth_required');
  }
  if (error instanceof lib.SignAPIError) {
    if (error.reason === 'Connect Error') return new ConnectorFailure('network');
    if (
      error.reason === 'Empty Cookies' ||
      /Unexpected sign server status (401|403)\b/.test(error.message)
    ) {
      return new ConnectorFailure('auth_required');
    }
    if (
      error.reason === 'Sign Error' &&
      /Unexpected sign server status 5\d\d\b/.test(error.message)
    ) {
      return new ConnectorFailure('network');
    }
  }
  const original =
    error instanceof lib.InvalidResponseError ? (error.config.requestErr ?? error) : error;
  const parsed = errorShape.safeParse(original);
  const status = parsed.data?.response?.statusCode;
  const message = parsed.data?.message ?? '';
  if (status === 429) return new ConnectorFailure('rate_limited');
  if (status === 401 || status === 403 || /captcha|might be blocked/i.test(message)) {
    return new ConnectorFailure('auth_required');
  }
  if (status === 404) return new ConnectorFailure('invalid_username');
  if (
    (status && status >= 500) ||
    error instanceof lib.ConnectTimeoutError ||
    /^(EAI_AGAIN|ENOTFOUND|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|ENETUNREACH)$/.test(
      parsed.data?.code ?? '',
    )
  ) {
    return new ConnectorFailure('network');
  }
  return new ConnectorFailure('unsupported_response');
}

export class TikTokConnector implements LiveConnector {
  private connection: Connection | undefined;
  constructor(private readonly eulerKey?: string) {}

  async open(username: string, listener: ConnectorListener, signal: AbortSignal): Promise<string> {
    const lib = await import('tiktok-live-connector').catch(() => {
      throw new ConnectorFailure('connector_unavailable');
    });
    signal.throwIfAborted();
    // Pin the signer and ignore the library's environment-based URL and key defaults.
    lib.SignConfig.basePath = 'https://api.eulerstream.com';
    lib.SignConfig.apiKey = this.eulerKey ?? '';
    lib.SignConfig.baseOptions = {
      ...lib.SignConfig.baseOptions,
      timeout: 10000,
      maxRedirects: 0,
      maxContentLength: maxHttpBytes,
    };
    // Complete the one public lookup before constructing the Webcast client.
    const roomId = await publicRoom(username, signal);
    signal.throwIfAborted();
    const deadline = new AbortController();
    const handshake = AbortSignal.any([signal, deadline.signal]);
    class PublicWebcastConnection extends lib.TikTokLiveConnection {
      protected override setupWebsocket(
        address: string,
        parameters: {
          room_id: string;
          internal_ext: string;
          cursor: string;
          [key: string]: string | undefined;
        },
        confirmedRoom: string,
      ): Promise<void> {
        handshake.throwIfAborted();
        const endpoint = URL.parse(address);
        if (
          !endpoint ||
          endpoint.protocol !== 'wss:' ||
          endpoint.port ||
          endpoint.username ||
          endpoint.password ||
          !/\.(tiktok\.com|tiktokv\.com)$/.test(endpoint.hostname) ||
          confirmedRoom !== roomId
        ) {
          throw new ConnectorFailure('unsupported_response');
        }
        return super.setupWebsocket(address, parameters, confirmedRoom);
      }
    }
    const websocketOptions = {
      // ws forwards the signal to the underlying HTTP upgrade request.
      signal: handshake,
      followRedirects: false,
      handshakeTimeout: 10000,
      maxPayload: 1024 * 1024,
    };
    const connection = new PublicWebcastConnection(username, {
      authenticateWs: false,
      useMobile: false,
      processInitialData: false,
      enableExtendedGiftInfo: false,
      fetchRoomInfoOnConnect: false,
      wsClientOptions: websocketOptions,
    });
    if (!(connection instanceof EventEmitter)) throw new ConnectorFailure('unsupported_response');
    this.connection = connection;
    const { ControlEvent, WebcastEvent } = lib;
    for (const event of [
      WebcastEvent.GIFT,
      WebcastEvent.LIKE,
      WebcastEvent.CHAT,
      WebcastEvent.FOLLOW,
      WebcastEvent.SHARE,
      WebcastEvent.MEMBER,
      WebcastEvent.SUB_NOTIFY,
    ]) {
      connection.on(event, (data: unknown) => listener.event({ kind: event, data }));
    }
    let ended = false;
    connection.on(WebcastEvent.CONTROL_MESSAGE, (data: unknown) => {
      const control = controlAction.safeParse(data);
      if (!control.success) return listener.warning('unsupported_response');
      if (control.data.action === lib.ControlAction.CONTROL_ACTION_STREAM_SUSPENDED) {
        ended = true;
        listener.closed(new ConnectorFailure('auth_required'));
      } else if (control.data.action === lib.ControlAction.CONTROL_ACTION_STREAM_ENDED) {
        ended = true;
        listener.event({ kind: 'streamEnd', data });
        listener.closed(new ConnectorFailure('offline'));
      }
    });
    connection.on(ControlEvent.DISCONNECTED, (data: unknown) => {
      if (ended) return;
      const code = socketClose.safeParse(data).data?.code;
      listener.closed(new ConnectorFailure(code === 1008 ? 'auth_required' : 'network'));
    });
    connection.on(ControlEvent.ERROR, (data: unknown) => {
      if (!connection.isConnected) return;
      const failure = classify(lib, socketError.safeParse(data).data?.exception);
      if (failure.code === 'unsupported_response') listener.warning(failure.code);
      else listener.closed(failure);
    });
    let abort!: () => void;
    const canceled = new Promise<never>((_resolve, reject) => {
      abort = () => reject(new ConnectorFailure('network'));
    });
    handshake.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => deadline.abort(), 20_000);
    try {
      const state = await Promise.race([connection.connect(roomId), canceled]);
      signal.throwIfAborted();
      if (!state.isConnected || state.roomId !== roomId)
        throw new ConnectorFailure('unsupported_response');
      return roomId;
    } catch (error) {
      throw classify(lib, error);
    } finally {
      clearTimeout(timer);
      handshake.removeEventListener('abort', abort);
    }
  }

  async close(): Promise<void> {
    const connection = this.connection;
    this.connection = undefined;
    if (!connection) return;
    try {
      if (connection.isConnected) await connection.disconnect();
      else (connection.wsClient as { terminate(): void } | null)?.terminate();
    } finally {
      connection.removeAllListeners();
    }
  }
}
