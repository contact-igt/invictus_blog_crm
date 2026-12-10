import { describe, expect, it } from 'vitest';
import { assertTestConfig, createTestDatabaseGuard, TEST_DATABASE_NAME } from './helpers/test-database.js';

const ok = { host: '127.0.0.1', port: 3306, name: TEST_DATABASE_NAME, user: 'invictus_test', password: 'x' };

describe('test database isolation guard', () => {
  it('accepts only the exact isolated test database identity', () => {
    expect(() => assertTestConfig(ok)).not.toThrow();
    expect(() => assertTestConfig({ ...ok, name: 'invictus_blog_crm' })).toThrow(/exactly/);
    expect(() => assertTestConfig({ ...ok, name: `${TEST_DATABASE_NAME}_2` })).toThrow(/exactly/);
    expect(() => assertTestConfig({ ...ok, host: 'db.example.com' })).toThrow(/local/);
    expect(() => assertTestConfig({ ...ok, user: 'root' })).toThrow(/user/);
  });

  it('refuses to clean when verification has not succeeded', async () => {
    const guard = createTestDatabaseGuard();
    await expect(guard.reset()).rejects.toThrow(/not verified/);
    expect(guard.verified).toBe(false);
  });

  it('fails verification (without connecting) when DB_* points at the development database', async () => {
    const saved = { ...process.env };
    try {
      Object.assign(process.env, { DB_NAME: 'invictus_blog_crm', DB_USER: 'root', DB_HOST: '127.0.0.1', TEST_DB_NAME: TEST_DATABASE_NAME, TEST_DB_USER: 'invictus_test' });
      const guard = createTestDatabaseGuard();
      await expect(guard.verify()).rejects.toThrow(/Refusing/);
      expect(guard.verified).toBe(false);
      await expect(guard.reset()).rejects.toThrow(/not verified/);
    } finally {
      process.env = saved;
    }
  });
});
