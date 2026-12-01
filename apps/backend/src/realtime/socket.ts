import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import {
  HandshakeSchema,
  HeartbeatSchema,
  MonitorSubscription,
  PROTOCOL_VERSION,
} from '@liveplay/shared-protocol';
import type { AppConfig } from '../config/env.js';
import { tokenMatches } from '../middleware/auth.js';
import type { Logger } from 'pino';

export function createRealtimeServer(httpServer: HttpServer, config: AppConfig, logger: Logger) {
  const io = new Server(httpServer, {
    maxHttpBufferSize: Math.min(64 * 1024, config.GAME_MAX_BYTES),
    cors: { origin: config.CORS_ORIGINS, credentials: false },
  });
  io.use((socket, next) => {
    const token = socket.handshake.auth?.['token'];
    if (typeof token !== 'string' || !tokenMatches(token, config.API_TOKEN))
      return next(new Error('unauthorized'));
    const parsed = HandshakeSchema.safeParse(socket.handshake.auth['handshake']);
    if (!parsed.success) return next(new Error('invalid_handshake'));
    socket.data.client = parsed.data.client;
    next();
  });
  io.on('connection', (socket) => {
    logger.info({ socketId: socket.id }, 'Realtime client connected');
    socket.emit('server:welcome', {
      protocolVersion: PROTOCOL_VERSION,
      socketId: socket.id,
      connectedAt: new Date().toISOString(),
    });
    socket.on('events:subscribe', (input: unknown, ack: unknown) => {
      const valid = MonitorSubscription.safeParse(input).success;
      if (valid) void socket.join('event-monitors');
      if (typeof ack === 'function') ack({ subscribed: valid });
    });
    socket.on('client:heartbeat', (message: unknown, acknowledge?: (response: unknown) => void) => {
      const parsed = HeartbeatSchema.safeParse(message);
      if (typeof acknowledge === 'function')
        acknowledge({
          protocolVersion: PROTOCOL_VERSION,
          receivedAt: new Date().toISOString(),
          valid: parsed.success,
        });
    });
    socket.on('disconnect', (reason) =>
      logger.info({ socketId: socket.id, reason }, 'Realtime client disconnected'),
    );
  });
  return io;
}
