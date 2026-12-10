import type { Request } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { env } from '../config/environment.js';

const publicPrefix = () => `${env.API_PREFIX}/public/`;
const isPublic = (request: Request) => request.path.startsWith(publicPrefix());
const tooMany = (request: Request, response: import('express').Response) => {
  response.status(429).json({ success: false, message: 'Too many requests. Please try again later.', request_id: request.requestId });
};

/** Public requests are bucketed per caller IP AND per addressed client, so one tenant's traffic can never exhaust another's allowance. */
function publicKey(request: Request): string {
  const client = /\/public\/clients\/([^/]+)/.exec(request.path)?.[1]?.toLowerCase() ?? request.header('x-client-public-id')?.toLowerCase() ?? (typeof request.query.client_public_id === 'string' ? request.query.client_public_id.toLowerCase() : 'none');
  return `${ipKeyGenerator(request.ip ?? '')}|${client.slice(0, 40)}`;
}

/** Everything except public routes (admin, auth refresh, platform, health). Login keeps its own stricter limiter. */
export function createRateLimiter(limit = env.RATE_LIMIT_MAX) {
  return rateLimit({ windowMs: env.RATE_LIMIT_WINDOW_MS, limit, standardHeaders: 'draft-8', legacyHeaders: false, skip: isPublic, handler: tooMany });
}

/** Public GET/HEAD/OPTIONS: generous, because a website's server-side rendering shares one egress IP. */
export function createPublicReadRateLimiter(limit = env.PUBLIC_READ_RATE_LIMIT_MAX) {
  return rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS, limit, standardHeaders: 'draft-8', legacyHeaders: false,
    skip: (request) => !isPublic(request) || !['GET', 'HEAD', 'OPTIONS'].includes(request.method),
    keyGenerator: publicKey, handler: tooMany
  });
}

/** Public writes (feedback, subscribe, verify, unsubscribe, resubscribe): strict, to prevent email bombing and feedback stuffing. */
export function createPublicWriteRateLimiter(limit = env.PUBLIC_WRITE_RATE_LIMIT_MAX) {
  return rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS, limit, standardHeaders: 'draft-8', legacyHeaders: false,
    skip: (request) => !isPublic(request) || ['GET', 'HEAD', 'OPTIONS'].includes(request.method),
    keyGenerator: publicKey, handler: tooMany
  });
}
