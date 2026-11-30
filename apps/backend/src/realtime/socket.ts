import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { HandshakeSchema, HeartbeatSchema, PROTOCOL_VERSION } from '@liveplay/shared-protocol';
import type { AppConfig } from '../config/env.js';
import { tokenMatches } from '../middleware/auth.js';
import type { Logger } from 'pino';

export function createRealtimeServer(httpServer: HttpServer, config: AppConfig, logger: Logger) {
  const io = new Server(httpServer, {
    maxHttpBufferSize: 64 * 1024,
    cors: { origin: config.CORS_ORIGINS, credentials: false },
  });
  io.use((socket, next) => {
    const token = socket.handshake.auth['token'];
    if (typeof token !== 'string' || !tokenMatches(token, config.API_TOKEN))
      return next(new Error('unauthorized'));
    const parsed = HandshakeSchema.safeParse(socket.handshake.auth['handshake']);
    if (!parsed.success) return next(new Error('invalid_handshake'));
    socket.data.client = parsed.data.client;
    next();
  });
  io.on('connection', (socket) => {
    const client = socket.data.client as { clientId: string; clientName: string; gameId?: string };
    logger.info(
      { socketId: socket.id, clientId: client.clientId, gameId: client.gameId },
      'Realtime client connected',
    );
    socket.emit('server:welcome', {
      protocolVersion: PROTOCOL_VERSION,
      socketId: socket.id,
      connectedAt: new Date().toISOString(),
    });
    socket.on('client:heartbeat', (message: unknown, acknowledge?: (response: unknown) => void) => {
      const parsed = HeartbeatSchema.safeParse(message);
      acknowledge?.({
        protocolVersion: PROTOCOL_VERSION,
        receivedAt: new Date().toISOString(),
        valid: parsed.success,
      });
    });
    socket.on('disconnect', (reason) =>
      logger.info(
        { socketId: socket.id, clientId: client.clientId, reason },
        'Realtime client disconnected',
      ),
    );
  });
  return io;
}
