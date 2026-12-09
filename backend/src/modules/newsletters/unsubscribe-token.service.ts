import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../../config/environment.js';
import { ApiError } from '../../utils/api-error.js';

const TOKEN_VERSION = 'v2';

function sign(input: string): string {
  return createHmac('sha256', env.NEWSLETTER_HASH_SECRET).update(input).digest('base64url');
}

/**
 * A stateless, self-verifying unsubscribe token: HMAC-signed over the client ID and subscriber ID using the
 * server-side NEWSLETTER_HASH_SECRET. The tenant is part of the signed payload, so a token can never be replayed
 * against another client. Deterministic so it can be regenerated at email-render time without persisting a secret.
 * Legacy single-tenant (v1) tokens carry no tenant and are rejected: there is no default client to resolve them to.
 */
export function createUnsubscribeToken(clientId: string | number, subscriberId: string | number): string {
  const payload = `${TOKEN_VERSION}.${clientId}.${subscriberId}`;
  return `${payload}.${sign(payload)}`;
}

export function verifyUnsubscribeToken(token: string): { clientId: string; subscriberId: string } {
  const parts = token.split('.');
  if (parts.length !== 4) throw new ApiError(404, 'Unsubscribe link is invalid');
  const [version, clientId, subscriberId, signature] = parts as [string, string, string, string];
  if (version !== TOKEN_VERSION || !/^\d+$/.test(clientId) || !/^\d+$/.test(subscriberId) || !signature) throw new ApiError(404, 'Unsubscribe link is invalid');

  const expected = Buffer.from(sign(`${version}.${clientId}.${subscriberId}`));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    throw new ApiError(404, 'Unsubscribe link is invalid');
  }

  return { clientId, subscriberId };
}
