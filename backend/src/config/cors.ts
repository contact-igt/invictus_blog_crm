import type { CorsOptions, CorsOptionsDelegate } from 'cors';
import type { Request } from 'express';
import { env } from './environment.js';
import { ApiError } from '../utils/api-error.js';
import { Client } from '../database/tables/clients.table.js';
import { SystemSetting } from '../database/tables/system-settings.table.js';
import { logger } from './logger.js';

const baseOptions: CorsOptions = {
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-ID', 'X-Workspace-Id', 'X-Client-Public-Id'],
  exposedHeaders: ['X-Request-ID', 'Content-Disposition']
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function originOf(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : null;
  } catch {
    return null;
  }
}

/** The client addressed by the canonical route `/public/clients/:uuid/...`; null for every other path (including the alias routes). */
function canonicalPublicClientId(request: Request): string | null {
  const match = new RegExp(`^${env.API_PREFIX.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/public/clients/([^/]+)(?:/|$)`).exec(request.path);
  return match && UUID.test(match[1]!) ? match[1]!.toLowerCase() : null;
}

/**
 * Whether `origin` is a registered website of THIS active client (system_settings.website_url, or its public_host).
 * Read from the database on every cross-origin public request - deliberately uncached, so deactivating a client or
 * changing its website URL takes effect immediately.
 */
export async function isClientOrigin(clientPublicId: string, origin: string): Promise<boolean> {
  const client = await Client.findOne({ where: { publicId: clientPublicId }, attributes: ['id', 'status', 'publicHost'], raw: true });
  if (!client || client.status !== 'active') return false;
  if (client.publicHost && (origin === `https://${client.publicHost}` || (env.NODE_ENV !== 'production' && origin === `http://${client.publicHost}`))) return true;
  const setting = await SystemSetting.findOne({ where: { clientId: client.id, settingKey: 'website_url' }, attributes: ['settingValue'], raw: true });
  return originOf(setting?.settingValue) === origin;
}

/**
 * Protected admin/platform APIs: only the static CORS_ORIGINS (admin frontend) are allowed.
 * Canonical public routes (`/public/clients/:uuid/*`, including their OPTIONS preflight): additionally allow the website
 * origin registered by THAT client. A client's origin is never authorised for another client's routes or the alias routes.
 * Requests without an Origin header (server-side fetches) are not a CORS matter and always pass.
 * Lookup failures fail closed.
 */
export const corsOptions: CorsOptionsDelegate<Request> = (request, callback) => {
  const origin = request.header('origin');
  const reject = () => callback(new ApiError(403, 'Origin is not allowed by CORS policy'));
  const allow = () => callback(null, { ...baseOptions, origin: true });
  if (!origin || env.corsOrigins.includes(origin)) return allow();
  const clientPublicId = canonicalPublicClientId(request);
  if (!clientPublicId) return reject();
  isClientOrigin(clientPublicId, origin)
    .then((ok) => (ok ? allow() : reject()))
    .catch((error) => {
      logger.warn({ err: error }, 'Tenant CORS origin lookup failed; rejecting');
      reject();
    });
};
