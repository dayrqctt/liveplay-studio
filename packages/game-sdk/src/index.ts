import { io, type Socket } from 'socket.io-client';
import {
  CommandEnvelopeSchema, GameHandshakeSchema, GAME_PROTOCOL_VERSION,
  type CommandEnvelope,
} from '@liveplay/shared-protocol';
import { z } from 'zod';

export type CommandResult = { status: 'completed' } | { status: 'failed'; message: string };
export interface IdempotencyStore {
  get(key: string): Promise<'completed' | undefined>;
  set(key: string, value: 'completed'): Promise<void>;
}
/** In-memory deduplication only; use a persistent store to survive game restarts. */
export class MemoryIdempotencyStore implements IdempotencyStore {
  private readonly values = new Set<string>();
  async get(key: string) { return this.values.has(key) ? 'completed' as const : undefined; }
  async set(key: string) { this.values.add(key); }
}
export type GameSdkOptions = {
  url: string; credential: string; handshake: z.input<typeof GameHandshakeSchema>;
  idempotencyStore?: IdempotencyStore; log?: (level: 'debug' | 'warn' | 'error', message: string) => void;
  reconnect?: boolean;
};
type Handler = { payload: z.ZodType; run: (command: CommandEnvelope) => Promise<void> | void };

export class LivePlayGameClient {
  private socket?: Socket;
  private readonly handlers = new Map<string, Handler>();
  private readonly store: IdempotencyStore;
  constructor(private readonly options: GameSdkOptions) {
    GameHandshakeSchema.parse(options.handshake); this.store = options.idempotencyStore ?? new MemoryIdempotencyStore();
  }
  onCommand<T>(action: CommandEnvelope['action'], payload: z.ZodType<T>, handler: (payload: T, command: CommandEnvelope) => Promise<void> | void): this {
    this.handlers.set(action, { payload, run: async (command) => handler(payload.parse(command.payload), command) }); return this;
  }
  connect(): void {
    if (this.socket) return;
    const socket = io(this.options.url + '/game', { transports: ['websocket'], reconnection: this.options.reconnect ?? true, auth: { credential: this.options.credential, handshake: this.options.handshake } });
    this.socket = socket;
    socket.on('connect', () => this.options.log?.('debug', 'Game connected'));
    socket.on('disconnect', () => this.options.log?.('warn', 'Game disconnected'));
    socket.on('connect_error', (error) => this.options.log?.('error', `Game connection failed: ${error.message}`));
    socket.on('game:command', (input: unknown) => void this.receive(input));
  }
  private acknowledge(commandId: string, status: 'accepted' | 'completed' | 'failed', message?: string): void {
    this.socket?.emit('game:command-ack', { protocolVersion: GAME_PROTOCOL_VERSION, commandId, status, receivedAt: new Date().toISOString(), ...(message ? { message } : {}) });
  }
  private async receive(input: unknown): Promise<void> {
    const parsed = CommandEnvelopeSchema.safeParse(input);
    if (!parsed.success) { this.options.log?.('warn', 'Rejected malformed game command'); return; }
    const command = parsed.data;
    if (Date.parse(command.expiresAt) <= Date.now()) { this.acknowledge(command.commandId, 'failed', 'Command expired'); return; }
    if (await this.store.get(command.idempotencyKey)) { this.acknowledge(command.commandId, 'completed'); return; }
    const handler = this.handlers.get(command.action);
    if (!handler) { this.acknowledge(command.commandId, 'failed', 'Unsupported action'); return; }
    this.acknowledge(command.commandId, 'accepted');
    try { await handler.run(command); await this.store.set(command.idempotencyKey, 'completed'); this.acknowledge(command.commandId, 'completed'); }
    catch (error) { const message = error instanceof Error ? error.message.slice(0, 500) : 'Action execution failed'; this.options.log?.('error', message); this.acknowledge(command.commandId, 'failed', message); }
  }
  disconnect(): void { this.socket?.disconnect(); delete this.socket; }
  dispose(): void { this.disconnect(); this.handlers.clear(); }
  get connected(): boolean { return Boolean(this.socket?.connected); }
}
