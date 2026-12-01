import { stripTypeScriptTypes } from 'node:module';
import { readFile } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';

export function registerStudioAssets(app: FastifyInstance): void {
  const studioScript = '/studio/studio.js';
  const assets = [
    ['/studio', '../../src/studio/index.html', 'text/html; charset=utf-8'],
    ['/studio/studio.css', '../../src/studio/studio.css', 'text/css; charset=utf-8'],
    [studioScript, '../studio/studio.js', 'text/javascript; charset=utf-8'],
    ['/studio/signal-catch', '../../src/signal-catch/index.html', 'text/html; charset=utf-8'],
    ['/studio/signal-catch/game.css', '../../src/signal-catch/game.css', 'text/css; charset=utf-8'],
    [
      '/studio/signal-catch/game.js',
      '../../dist/signal-catch/browser.bundle.js',
      'text/javascript; charset=utf-8',
    ],
  ] as const;
  for (const [route, path, type] of assets) {
    app.get(route, async (_request, reply) => {
      const sourceMode = import.meta.url.endsWith('/src/routes/studio.ts');
      const sourceScript = sourceMode && route === studioScript;
      const assetPath = sourceScript ? path.replace(/\.js$/, '.ts') : path;
      const asset = await readFile(new URL(assetPath, import.meta.url), 'utf8');
      const content = sourceScript ? stripTypeScriptTypes(asset) : asset;
      return reply.type(type).header('Cache-Control', 'no-store').send(content);
    });
  }
}
