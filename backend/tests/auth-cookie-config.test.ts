import type { Request } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Loads the cookie service under synthetic local / hosted configurations. No network or database is used.
async function cookieOptions(env: Record<string, string>, requestHostname: string) {
  vi.resetModules();
  Object.assign(process.env, { DB_NAME: 'synthetic', DB_USER: 'synthetic', JWT_ACCESS_SECRET: 'j'.repeat(40), REFRESH_COOKIE_NAME: 'invictus_blog_refresh_token', ...env });
  const service = await import('../src/modules/admin/auth/auth-cookie.service.js');
  return { options: service.getRefreshCookieOptions({ hostname: requestHostname, headers: {} } as unknown as Request), name: service.refreshCookieName };
}

afterEach(() => { vi.resetModules(); });

describe('refresh cookie configuration', () => {
  it('local development: lax, not Secure, HttpOnly, scoped to the auth path', async () => {
    const { options, name } = await cookieOptions({ APP_STAGE: 'local', NODE_ENV: 'development', ADMIN_FRONTEND_URL: 'http://localhost:3000' }, 'localhost');
    expect(name).toBe('invictus_blog_refresh_token');
    expect(options).toMatchObject({ httpOnly: true, secure: false, sameSite: 'lax', path: '/api/v1/auth' });
    expect(options.domain).toBeUndefined();
  });

  it('hosted with admin and API on different sites: SameSite=None; Secure; HttpOnly', async () => {
    const { options } = await cookieOptions({ APP_STAGE: 'production', NODE_ENV: 'production', ADMIN_FRONTEND_URL: 'https://admin.example.invalid' }, 'api.other-site.invalid');
    expect(options).toMatchObject({ httpOnly: true, secure: true, sameSite: 'none', path: '/api/v1/auth' });
  });

  it('hosted with admin and API on the same hostname: lax', async () => {
    const { options } = await cookieOptions({ APP_STAGE: 'production', NODE_ENV: 'production', ADMIN_FRONTEND_URL: 'https://app.example.invalid' }, 'app.example.invalid');
    expect(options).toMatchObject({ httpOnly: true, secure: true, sameSite: 'lax' });
  });

  it('persists across browser restarts (explicit max-age, not a session cookie)', async () => {
    const { options } = await cookieOptions({ APP_STAGE: 'production', NODE_ENV: 'production', ADMIN_FRONTEND_URL: 'https://admin.example.invalid', REFRESH_TOKEN_EXPIRES_IN_DAYS: '30' }, 'api.other-site.invalid');
    expect(options.maxAge).toBe(30 * 24 * 60 * 60 * 1000);
  });
});
