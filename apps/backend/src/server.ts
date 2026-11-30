import { loadConfig } from './config/env.js';
import { buildApp } from './app.js';

const config = loadConfig();
const app = await buildApp(config);
try {
  await app.listen({ host: config.HOST, port: config.PORT });
  app.log.info({ host: config.HOST, port: config.PORT }, 'LivePlay Studio backend started');
} catch (error) {
  app.log.error({ err: error }, 'Server startup failed');
  await app.close();
  process.exitCode = 1;
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    app.log.info({ signal }, 'Shutdown requested');
    void app
      .close()
      .then(() => {
        app.log.info('Shutdown complete');
        process.exit(0);
      })
      .catch((error: unknown) => {
        app.log.error({ err: error }, 'Shutdown failed');
        process.exit(1);
      });
  });
}
