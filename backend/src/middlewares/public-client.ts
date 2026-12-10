import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { Client } from '../database/tables/clients.table.js';
import '../modules/admin/tenant/tenant-context.js';
import { ApiError } from '../utils/api-error.js';

declare module 'express-serve-static-core' {
  interface Request {
    /** Active client resolved from a validated public identifier. Never a default, never numeric. */
    publicClient?: { id: string; publicId: string };
  }
}

const uuid = z.string().uuid();

/**
 * Resolves the client for public endpoints from its public UUID: path param `clientPublicId`, else the
 * `X-Client-Public-Id` header, else `client_public_id` query. There is no default client. Unknown, malformed and inactive
 * clients are indistinguishable (404) so identifiers cannot be probed.
 */
export async function resolvePublicClient(request: Request, _response: Response, next: NextFunction): Promise<void> {
  try {
    const raw = request.params.clientPublicId ?? request.header('x-client-public-id') ?? (typeof request.query.client_public_id === 'string' ? request.query.client_public_id : undefined);
    if (!raw) throw new ApiError(400, 'A client public identifier is required', undefined, undefined, { code: 'CLIENT_REQUIRED' });
    const parsed = uuid.safeParse(raw);
    const client = parsed.success ? await Client.findOne({ where: { publicId: parsed.data.toLowerCase() } }) : null;
    if (!client || client.status !== 'active') throw new ApiError(404, 'Client was not found', undefined, undefined, { code: 'CLIENT_NOT_FOUND' });
    request.publicClient = { id: String(client.id), publicId: client.publicId };
    next();
  } catch (error) {
    next(error);
  }
}

export function publicClientId(request: Request): string {
  if (!request.publicClient) throw new ApiError(404, 'Client was not found', undefined, undefined, { code: 'CLIENT_NOT_FOUND' });
  return request.publicClient.id;
}
