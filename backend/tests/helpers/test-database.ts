import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import mysql from 'mysql2/promise';

/** Present while a manual browser-testing session owns the test database; automated cleanup must not run then. */
export const BROWSER_SESSION_LOCK = resolve(process.cwd(), '.browser-test-session.lock');

/**
 * The ONLY gateway for database-backed tests. A test may create fixtures or clean up only after `guard.verify()` succeeds,
 * and verification requires, all at once:
 *   - credentials from `.env.test` / TEST_DB_* (never the development or production variables),
 *   - the exact database name below on a local host and a dedicated test user (never root),
 *   - the server confirming DATABASE() and CURRENT_USER() match, and
 *   - the identity marker row that only `npm run db:test:setup` writes (the development database has no such table).
 * Any failed check throws before a single row is written, and `guard.reset()` refuses to run unless verification passed.
 */
export const TEST_DATABASE_NAME = 'invictus_blog_crm_test';
export const TEST_DATABASE_USER_PREFIX = 'invictus_test';
export const TEST_DATABASE_MARKER = 'invictus_blog_crm_test:isolated-test-database:v1';
const LOCAL_HOSTS = ['localhost', '127.0.0.1'];

// Tables emptied between suites. FK checks are disabled only on the verified test connection.
export const testApplicationTables = [
  'newsletter_deliveries', 'newsletter_campaigns', 'newsletter_subscribers', 'newsletter_worker_heartbeats', 'blog_feedback', 'blog_versions', 'blogs',
  'media_assets', 'custom_template_versions', 'custom_templates', 'audit_logs', 'admin_sessions', 'admin_user_clients', 'system_settings', 'clients', 'admin_users'
] as const;

export interface TestDatabaseConfig { host: string; port: number; name: string; user: string; password: string }

/** Loads only `.env.test` and points EVERY database variable (including stage-prefixed ones) at the test database. */
export function configureTestEnvironment(): TestDatabaseConfig {
  try {
    process.loadEnvFile('.env.test');
  } catch {
    throw new Error('Missing backend/.env.test. Run `npm run db:test:setup` to create the isolated test database.');
  }
  const config: TestDatabaseConfig = {
    host: process.env.TEST_DB_HOST || '',
    port: Number(process.env.TEST_DB_PORT || 3306),
    name: process.env.TEST_DB_NAME || '',
    user: process.env.TEST_DB_USER || '',
    password: process.env.TEST_DB_PASSWORD || ''
  };
  assertTestConfig(config);
  for (const prefix of ['', 'LOCAL_', 'DEVELOPMENT_', 'PRODUCTION_']) {
    process.env[`${prefix}DB_HOST`] = config.host;
    process.env[`${prefix}DB_PORT`] = String(config.port);
    process.env[`${prefix}DB_NAME`] = config.name;
    process.env[`${prefix}DB_USER`] = config.user;
    process.env[`${prefix}DB_PASSWORD`] = config.password;
  }
  process.env.APP_STAGE = 'local';
  // Tests never reach real services: dev credentials loaded from `.env` are blanked, and delivery stays disabled.
  for (const key of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD', 'EMAIL_SERVICE', 'EMAIL_USER', 'EMAIL_PASS', 'R2_BUCKET_NAME', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'CLOUDFLARE_ACCOUNT_ID']) process.env[key] = '';
  process.env.ENABLE_NEWSLETTER_DELIVERY = 'false';
  return config;
}

export function assertTestConfig(config: TestDatabaseConfig): void {
  if (config.name !== TEST_DATABASE_NAME) throw new Error(`Refusing to run: database must be exactly "${TEST_DATABASE_NAME}"`);
  if (!LOCAL_HOSTS.includes(config.host)) throw new Error('Refusing to run: the test database host must be local');
  if (!config.user.startsWith(TEST_DATABASE_USER_PREFIX)) throw new Error(`Refusing to run: the test database user must start with "${TEST_DATABASE_USER_PREFIX}" (never root or the development user)`);
}

export function createTestDatabaseGuard() {
  let connection: mysql.Connection | null = null;
  let verified = false;
  return {
    get verified() { return verified; },
    /** Throws unless this is provably the isolated test database. */
    async verify(): Promise<void> {
      verified = false;
      const config: TestDatabaseConfig = {
        host: process.env.DB_HOST || '', port: Number(process.env.DB_PORT || 3306), name: process.env.DB_NAME || '', user: process.env.DB_USER || '', password: process.env.DB_PASSWORD || ''
      };
      assertTestConfig(config);
      if (process.env.DB_NAME !== process.env.TEST_DB_NAME || process.env.DB_USER !== process.env.TEST_DB_USER) throw new Error('Refusing to run: DB_* does not match TEST_DB_*');
      connection = await mysql.createConnection({ host: config.host, port: config.port, user: config.user, password: config.password, database: config.name });
      const [[identity]] = await connection.query<mysql.RowDataPacket[][]>('SELECT DATABASE() AS db, CURRENT_USER() AS user_name');
      if (identity?.db !== TEST_DATABASE_NAME || !String(identity?.user_name).startsWith(TEST_DATABASE_USER_PREFIX)) throw new Error('Refusing to run: the server reports a different database or user');
      const [marker] = await connection.query<mysql.RowDataPacket[]>('SELECT marker FROM `__test_database_identity` LIMIT 1').catch(() => [[]] as unknown as [mysql.RowDataPacket[]]);
      if (marker[0]?.marker !== TEST_DATABASE_MARKER) throw new Error('Refusing to run: identity marker missing. Run `npm run db:test:setup`.');
      verified = true;
    },
    /** Empties application tables. Refuses unless verify() succeeded. Never touches migration history or the marker. */
    async reset(): Promise<void> {
      if (!verified || !connection) throw new Error('Refusing to clean: the test database identity was not verified');
      if (existsSync(BROWSER_SESSION_LOCK)) throw new Error('Refusing to clean: a manual browser-testing session is active (.browser-test-session.lock). Run `npm run browser-test:stop` first.');
      await connection.query('SET FOREIGN_KEY_CHECKS = 0');
      try {
        for (const table of testApplicationTables) await connection.query(`DELETE FROM \`${table}\``);
      } finally {
        await connection.query('SET FOREIGN_KEY_CHECKS = 1');
      }
    },
    async close(): Promise<void> {
      verified = false;
      await connection?.end().catch(() => undefined);
      connection = null;
    }
  };
}
