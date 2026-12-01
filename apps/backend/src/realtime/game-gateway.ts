import type { Namespace, Server } from 'socket.io';
import {
  CommandAcknowledgmentSchema, GameHandshakeSchema, GameHeartbeatSchema, GAME_PROTOCOL_VERSION,
  type CommandEnvelope,
} from '@liveplay/shared-protocol';
import type { Logger } from 'pino';
import type { AppConfig } from '../config/env.js';
import { CommandBus, type GameCommandTransport } from '../modules/commands/bus.js';
import { GameCredentialRepository } from '../modules/games/credentials.js';
import { GameRepository } from '../modules/games/repository.js';

type Connection = { socketId: string; sessionId: string; gameId: string; credentialId: string; connectedAt: string; clientId: string };

/** Private Socket.IO namespace for executable game clients, separate from owner monitoring. */
export class GameGateway implements GameCommandTransport {
  private readonly connections = new Map<string, Connection>();
  private readonly sessionSockets = new Map<string, string>();
  private readonly namespace: Namespace;
  constructor(io: Server, config: AppConfig, games: GameRepository, credentials: GameCredentialRepository, bus: CommandBus, logger: Logger) {
    const game = io.of('/game'); this.namespace = game;
    game.use((socket, next) => {
      if (this.connections.size >= config.GAME_MAX_CONNECTIONS) return next(new Error('connection_limit'));
      const parsed = GameHandshakeSchema.safeParse(socket.handshake.auth?.['handshake']);
      const credential = socket.handshake.auth?.['credential'];
      if (!parsed.success) return next(new Error('invalid_handshake'));
      const verified = typeof credential === 'string' && credential.length <= 512 ? credentials.verify(credential, parsed.data.sessionId) : undefined;
      if (!verified) return next(new Error('unauthorized'));
      const session = games.getSession(parsed.data.sessionId); const registered = games.getGame(parsed.data.gameId);
      if (!session || !registered || session.state !== 'active' || session.gameId !== parsed.data.gameId) return next(new Error('inactive_session'));
      if (registered.version !== parsed.data.gameVersion || registered.protocolVersion !== parsed.data.protocolVersion) return next(new Error('unsupported_version'));
      socket.data.game = { ...parsed.data, credentialId: verified.id }; next();
    });
    game.on('connection', (socket) => {
      const handshake = socket.data.game as ReturnType<typeof GameHandshakeSchema.parse> & { credentialId: string };
      const previous = this.sessionSockets.get(handshake.sessionId);
      if (previous && previous !== socket.id) game.sockets.get(previous)?.disconnect(true);
      this.sessionSockets.set(handshake.sessionId, socket.id);
      this.connections.set(socket.id, { socketId: socket.id, sessionId: handshake.sessionId, gameId: handshake.gameId, credentialId: handshake.credentialId, connectedAt: new Date().toISOString(), clientId: handshake.clientId });
      if (previous) bus.noteReconnect();
      socket.emit('game:welcome', { protocolVersion: GAME_PROTOCOL_VERSION, sessionId: handshake.sessionId, connectedAt: new Date().toISOString() });
      socket.on('game:heartbeat', (input: unknown, ack?: (response: unknown) => void) => {
        const valid = GameHeartbeatSchema.safeParse(input).success;
        if (typeof ack === 'function') ack({ protocolVersion: GAME_PROTOCOL_VERSION, valid, receivedAt: new Date().toISOString() });
      });
      socket.on('game:command-ack', (input: unknown, ack?: (response: unknown) => void) => {
        const parsed = CommandAcknowledgmentSchema.safeParse(input);
        if (!parsed.success) { if (typeof ack === 'function') ack({ accepted: false, code: 'INVALID_ACK' }); return; }
        bus.acknowledge(handshake.sessionId, parsed.data);
        if (typeof ack === 'function') ack({ accepted: true });
      });
      socket.on('disconnect', (reason) => {
        this.connections.delete(socket.id);
        if (this.sessionSockets.get(handshake.sessionId) === socket.id) this.sessionSockets.delete(handshake.sessionId);
        logger.info({ sessionId: handshake.sessionId, reason }, 'Game client disconnected');
      });
      logger.info({ sessionId: handshake.sessionId, gameId: handshake.gameId }, 'Game client connected');
    });
  }
  send(sessionId: string, command: CommandEnvelope): boolean {
    const socketId = this.sessionSockets.get(sessionId);
    if (!socketId) return false;
    const connection = this.connections.get(socketId);
    if (!connection || connection.gameId !== command.gameId) return false;
    // Direct socket delivery prevents room based cross-session broadcasts.
    return this.emit(socketId, command);
  }
  private emit(socketId: string, command: CommandEnvelope): boolean {
    const socket = this.namespace.sockets.get(socketId);
    if (!socket) return false;
    socket.emit('game:command', command); return true;
  }
  get connectedCount(): number { return this.connections.size; }
  disconnectCredential(credentialId: string): void {
    for (const connection of this.connections.values()) if (connection.credentialId === credentialId) this.namespace.sockets.get(connection.socketId)?.disconnect(true);
  }
  status() { return { connected: this.connections.size, items: [...this.connections.values()].map((connection) => ({ sessionId: connection.sessionId, gameId: connection.gameId, connectedAt: connection.connectedAt, clientId: connection.clientId })) }; }
}
