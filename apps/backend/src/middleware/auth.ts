import { timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppConfig } from '../config/env.js';

export function tokenMatches(candidate: string, expected: string): boolean {
  const left = Buffer.from(candidate);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function authenticate(config: AppConfig) {
  return async function requireAuth(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    const header = request.headers.authorization;
    const candidate = header?.startsWith('Bearer ') ? header.slice(7) : '';
    if (!candidate || !tokenMatches(candidate, config.API_TOKEN)) {
      await reply
        .code(401)
        .send({
          error: { code: 'UNAUTHORIZED', message: 'Authentication required' },
          requestId: request.id,
        });
    }
  };
}
