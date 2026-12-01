import { IngestError } from './modules/events/normalize.js';
import { EventEngine } from './modules/events/engine.js';
import { TriggerEngine } from './modules/triggers/engine.js';
import { GameRepository } from './modules/games/repository.js';
import { GameCredentialRepository } from './modules/games/credentials.js';
import { CommandBus, RoutedActionDispatcher } from './modules/commands/bus.js';
import { MockGameAdapter } from './modules/triggers/adapter.js';
import { gameRoutes } from './routes/games.js';
import { tiktokRoutes } from './routes/tiktok.js';
import { TikTokConnectionManager } from './modules/tiktok/manager.js';
import { EulerHostedConnector } from './modules/tiktok/euler-hosted.js';
import { TikTokConnector } from './modules/tiktok/tiktok.js';
import type { ConnectorFactory } from './modules/tiktok/connector.js';
import { simulatorRoutes } from './routes/simulator.js';
import { SimulatorRunner } from './modules/simulator/runner.js';
import { triggerRoutes } from './routes/triggers.js';
import { registerStudioAssets } from './routes/studio.js';
import { eventRoutes } from './routes/events.js';
import { MonitorNotice } from '@liveplay/shared-protocol';
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import type { AppConfig } from './config/env.js';
import { createLogger } from './core/logger.js';
import { Metrics } from './core/metrics.js';
import { openDatabase } from './database/database.js';
import { registerRoutes } from './routes/register.js';
import { createRealtimeServer } from './realtime/socket.js';
import { GameGateway } from './realtime/game-gateway.js';

export async function buildApp(
  config: AppConfig,
  tiktokFactory: ConnectorFactory = () =>
    config.TIKTOK_PROVIDER === 'euler'
      ? new EulerHostedConnector(config.TIKTOK_EULER_API_KEY?.trim())
      : new TikTokConnector(config.TIKTOK_EULER_API_KEY),
): Promise<FastifyInstance> {
  const logger = createLogger(config);
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      serializers: {
        req: (req: import('fastify').FastifyRequest) => ({
          method: req.method,
          route: req.routeOptions?.url,
        }),
      },
      redact: {
        paths: [
          'req.headers.authorization',
          'headers.authorization',
          '*.token',
          '*.API_TOKEN',
          '*.TIKTOK_EULER_API_KEY',
          'apiToken',
        ],
        censor: '[REDACTED]',
      },
    },
    bodyLimit: 64 * 1024,
    genReqId: () => crypto.randomUUID(),
  });
  const database = await openDatabase(config.DATABASE_PATH, logger);
  const metrics = new Metrics();
  const startedAt = Date.now();
  await app.register(helmet);
  await app.register(cors, { origin: config.CORS_ORIGINS, credentials: false });
  await app.register(rateLimit, { max: 120, timeWindow: '1 minute' });
  if (config.DOCS_ENABLED) {
    await app.register(swagger, {
      openapi: {
        info: { title: 'LivePlay Studio API', version: '0.1.0' },
        components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } } },
      },
    });
    await app.register(swaggerUi, { routePrefix: '/docs' });
  }
  const games = new GameRepository(database.client);
  const credentials = new GameCredentialRepository(database.client);
  const commands = new CommandBus(database.client, games, config);
  const engine = new EventEngine(database.client, config, () => logger.error('Event worker or observer failure'));
  const triggers = new TriggerEngine(database.client, config, (notice) => engine.bus.publish(notice), new RoutedActionDispatcher(commands, new MockGameAdapter()));
  engine.setTrigger(triggers);
  const simulator = new SimulatorRunner(database.client, config, engine);
  const tiktok = new TikTokConnectionManager(database.client, config, engine, tiktokFactory);
  app.decorate('tiktok', tiktok);
  app.decorate('events', engine);
  app.decorate('triggers', triggers);
  app.decorate('games', games);
  app.decorate('gameCredentials', credentials);
  app.decorate('commands', commands);
  app.decorate('simulator', simulator);

  registerRoutes(app, config, metrics, database.client, startedAt);
  registerStudioAssets(app);
  app.addHook('onResponse', async (request, reply) => {
    metrics.record(reply.statusCode);
  });
  app.setErrorHandler((error, request, reply) => {
    request.log.warn({ requestId: request.id }, 'Request failed');
    const candidateStatus =
      typeof error === 'object' && error !== null && 'statusCode' in error
        ? error.statusCode
        : undefined;
    const status =
      typeof candidateStatus === 'number' && candidateStatus >= 400 && candidateStatus <= 503
        ? candidateStatus
        : 500;
    const message = error instanceof IngestError ? error.reason : 'Request failed';
    void reply.code(status).send({
      error: {
        code: status === 503 ? 'UNAVAILABLE' : status === 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST',
        message: status === 500 ? 'Internal server error' : message,
      },
      requestId: request.id,
    });
  });
  app.setNotFoundHandler((request, reply) => {
    void reply
      .code(404)
      .send({ error: { code: 'NOT_FOUND', message: 'Route not found' }, requestId: request.id });
  });
  await app.register(async (scope) => eventRoutes(scope, config), { prefix: '/api/v1' });
  await app.register(async (scope) => triggerRoutes(scope, config), { prefix: '/api/v1' });
  await app.register(async (scope) => gameRoutes(scope, config), { prefix: '/api/v1' });
  await app.register(async (scope) => simulatorRoutes(scope, config), { prefix: '/api/v1' });
  await app.register(async (scope) => tiktokRoutes(scope, config), { prefix: '/api/v1' });
  app.addHook('onClose', async () => {
    database.close();
    logger.info('Database closed');
  });
  const io = createRealtimeServer(app.server, config, logger);
  app.decorate('io', io);
  const gameGateway = new GameGateway(io, config, games, credentials, commands, logger);
  commands.setTransport(gameGateway);
  app.decorate('gameGateway', gameGateway);
  engine.bus.subscribe((signal) => {
    if (signal.type === 'normalized' || signal.type === 'gift.finalized') return;
    const notice = MonitorNotice.parse(signal);
    io.to('event-monitors').emit(notice.type, notice);
  });
  app.addHook('preClose', async () => {
    await tiktok.close();
    await simulator.close();
    await engine.close();
    io.disconnectSockets(true);
  });
  app.addHook('onClose', async () => {
    await io.close();
  });
  app.log.info({ host: config.HOST, port: config.PORT }, 'Application initialized');
  return app;
}

declare module 'fastify' {
  interface FastifyInstance {
    events: EventEngine;
    triggers: TriggerEngine;
    games: GameRepository;
    gameCredentials: GameCredentialRepository;
    commands: CommandBus;
    simulator: SimulatorRunner;
    tiktok: TikTokConnectionManager;
    gameGateway: GameGateway;
    io: import('socket.io').Server;
  }
}
