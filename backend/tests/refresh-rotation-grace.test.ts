import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  Object.assign(process.env, { APP_STAGE: 'local', NODE_ENV: 'test', DB_NAME: 'synthetic', DB_USER: 'synthetic', JWT_ACCESS_SECRET: 'j'.repeat(40) });
});

import { REFRESH_ROTATION_GRACE_MS, classifyPresentedRefreshSession } from '../src/modules/admin/auth/auth.service.js';

// Pure decision logic only (no database). End-to-end rotation is covered by tenant-auth.integration.test.ts, which needs the
// isolated test database and was NOT run for this change.
const now = new Date('2026-12-10T12:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms);
const future = new Date(now.getTime() + 86_400_000);
const liveSuccessor = { revokedAt: null, expiresAt: future };

describe('refresh token rotation grace window', () => {
  it('treats a never-rotated token as active', () => {
    expect(classifyPresentedRefreshSession({ revokedAt: null, replacedBySessionId: null }, null, now)).toBe('active');
  });

  it('accepts a just-rotated token (second tab, reload during refresh, lost response) and continues from its successor', () => {
    expect(classifyPresentedRefreshSession({ revokedAt: ago(2_000), replacedBySessionId: '2' }, liveSuccessor, now)).toBe('grace');
    expect(classifyPresentedRefreshSession({ revokedAt: ago(REFRESH_ROTATION_GRACE_MS), replacedBySessionId: '2' }, liveSuccessor, now)).toBe('grace');
  });

  it('treats a rotated token presented after the grace window as reuse (family is revoked)', () => {
    expect(classifyPresentedRefreshSession({ revokedAt: ago(REFRESH_ROTATION_GRACE_MS + 1), replacedBySessionId: '2' }, liveSuccessor, now)).toBe('revoked');
  });

  it('never honours a revoked token that was not rotated (logout, password change, family revoke)', () => {
    expect(classifyPresentedRefreshSession({ revokedAt: ago(1_000), replacedBySessionId: null }, null, now)).toBe('revoked');
  });

  it('does not continue from a successor that is itself revoked or expired', () => {
    expect(classifyPresentedRefreshSession({ revokedAt: ago(1_000), replacedBySessionId: '2' }, { revokedAt: ago(500), expiresAt: future }, now)).toBe('revoked');
    expect(classifyPresentedRefreshSession({ revokedAt: ago(1_000), replacedBySessionId: '2' }, { revokedAt: null, expiresAt: ago(10) }, now)).toBe('revoked');
    expect(classifyPresentedRefreshSession({ revokedAt: ago(1_000), replacedBySessionId: '2' }, null, now)).toBe('revoked');
  });
});
