import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { validateEnvironment } from '../src/config/environment.js';

// Synthetic configuration only: validateEnvironment is a pure function of the object passed in.
const productionInput = (overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv => ({
  APP_STAGE: 'production',
  NODE_ENV: 'production',
  DB_HOST: 'db.invalid',
  DB_NAME: 'synthetic',
  DB_USER: 'synthetic',
  DB_PASSWORD: 'synthetic-password',
  ADMIN_FRONTEND_URL: 'https://admin.example.invalid',
  CORS_ORIGINS: 'https://admin.example.invalid',
  JWT_ACCESS_SECRET: 'j'.repeat(40),
  NEWSLETTER_HASH_SECRET: 'n8Qz4rT1vXw9LpK2mB7cD5fH3sJ6aYe0',
  FEEDBACK_VISITOR_HASH_SECRET: 'f3Vk8sQ2xN6yR1bW5tG9uC4jM7hZ0pLa',
  ...overrides
});

describe('production environment validation', () => {
  it('starts without PUBLIC_WEBSITE_URL (tenant websites come from client records)', () => {
    const parsed = validateEnvironment(productionInput());
    expect(parsed.NODE_ENV).toBe('production');
    expect('PUBLIC_WEBSITE_URL' in parsed).toBe(false);
  });

  it('ignores a leftover PUBLIC_WEBSITE_URL without adding a global website fallback', () => {
    const parsed = validateEnvironment(productionInput({ PUBLIC_WEBSITE_URL: 'https://legacy.example.invalid' }));
    expect('PUBLIC_WEBSITE_URL' in parsed).toBe(false);
  });

  it.each(['DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASSWORD', 'ADMIN_FRONTEND_URL', 'CORS_ORIGINS', 'JWT_ACCESS_SECRET', 'NEWSLETTER_HASH_SECRET', 'FEEDBACK_VISITOR_HASH_SECRET'])(
    'still requires %s',
    (key) => {
      expect(() => validateEnvironment(productionInput({ [key]: '' }))).toThrow(/Invalid (production )?environment configuration/);
    }
  );
});

describe('production secret validation', () => {
  it.each(['NEWSLETTER_HASH_SECRET', 'FEEDBACK_VISITOR_HASH_SECRET'])('rejects a short or placeholder %s', (key) => {
    expect(() => validateEnvironment(productionInput({ [key]: 'short' }))).toThrow(/at least 32 characters/);
    expect(() => validateEnvironment(productionInput({ [key]: 'local-development-feedback-secret-not-for-prod' }))).toThrow(/placeholder/);
    expect(() => validateEnvironment(productionInput({ [key]: 'default-feedback-secret-change-in-prod' }))).toThrow(/placeholder/);
  });

  it('allows the local-only feedback default outside production but never in production', () => {
    const local = { APP_STAGE: 'local', NODE_ENV: 'test', DB_NAME: 'synthetic', DB_USER: 'synthetic', JWT_ACCESS_SECRET: 'j'.repeat(40) } as NodeJS.ProcessEnv;
    expect(validateEnvironment(local).FEEDBACK_VISITOR_HASH_SECRET).toContain('not-for-prod');
    expect(() => validateEnvironment(productionInput({ FEEDBACK_VISITOR_HASH_SECRET: undefined }))).toThrow(/missing FEEDBACK_VISITOR_HASH_SECRET/);
  });

  it('no longer exposes the removed legacy-route flag', () => {
    expect('ENABLE_TENANT_LEGACY_ROUTES' in validateEnvironment(productionInput())).toBe(false);
  });
});

describe('centralised newsletter settings', () => {
  it('provides validated defaults and honours explicit values', () => {
    const base = validateEnvironment(productionInput());
    expect(base.NEWSLETTER_STALE_DELIVERY_MINUTES).toBe(30);
    expect(base.NEWSLETTER_VERIFICATION_TOKEN_TTL_HOURS).toBe(24);
    expect(base.NEWSLETTER_VERIFICATION_RESEND_COOLDOWN_MINUTES).toBe(5);
    const custom = validateEnvironment(productionInput({ NEWSLETTER_STALE_DELIVERY_MINUTES: '45', NEWSLETTER_VERIFICATION_TOKEN_TTL_HOURS: '12', NEWSLETTER_VERIFICATION_RESEND_COOLDOWN_MINUTES: '10' }));
    expect([custom.NEWSLETTER_STALE_DELIVERY_MINUTES, custom.NEWSLETTER_VERIFICATION_TOKEN_TTL_HOURS, custom.NEWSLETTER_VERIFICATION_RESEND_COOLDOWN_MINUTES]).toEqual([45, 12, 10]);
    expect(() => validateEnvironment(productionInput({ NEWSLETTER_STALE_DELIVERY_MINUTES: '0' }))).toThrow(/NEWSLETTER_STALE_DELIVERY_MINUTES/);
  });
});

// Loads the Sequelize config in a child process with synthetic values. Nothing connects to a database.
describe('production database change authorization (sequelize-config)', () => {
  const load = (extra: Record<string, string>, argv: string[] = ['db:migrate']) =>
    spawnSync(process.execPath, ['-e', 'process.argv.push("sequelize-cli",...JSON.parse(process.env.FAKE_ARGV)); const c=require("./src/database/sequelize-config.cjs"); console.log(c.production.database)'], {
      cwd: process.cwd(),
      encoding: 'utf8',
      env: { ...process.env, APP_STAGE: 'production', PRODUCTION_DB_HOST: 'db.invalid', PRODUCTION_DB_NAME: 'synthetic_prod', PRODUCTION_DB_USER: 'u', PRODUCTION_DB_PASSWORD: 'p', FAKE_ARGV: JSON.stringify(argv), ALLOW_PRODUCTION_DB_CHANGES: '', ...extra }
    });

  it('refuses without authorization', () => {
    const result = load({});
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/explicit authorization/);
  });

  it('allows a migration only when the database name is confirmed', () => {
    const result = load({ ALLOW_PRODUCTION_DB_CHANGES: 'synthetic_prod' });
    expect(result.status).toBe(0);
    expect(result.stdout.trim().split(/\r?\n/).pop()).toBe('synthetic_prod');
  });

  it('lets the read-only migration status run without authorization', () => {
    const result = load({}, ['db:migrate:status']);
    expect(result.status).toBe(0);
  });

  it('always refuses drops against production, even when authorized', () => {
    const result = load({ ALLOW_PRODUCTION_DB_CHANGES: 'synthetic_prod' }, ['db:drop']);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/Refusing to run "db:drop"/);
  });
});
