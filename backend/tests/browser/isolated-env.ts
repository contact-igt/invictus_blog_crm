/**
 * Isolated local browser-testing backend (port 5001) on the dedicated test database ONLY.
 *
 *   npm run browser-test:start   verify DB identity, take the session lock, serve the API, seed synthetic data once
 *   npm run browser-test:stop    release the session lock (automated test cleanup may run again)
 *
 * Safety: every database variable (including stage-prefixed ones) is forced to the restricted test credentials from
 * `.env.test`; the identity of the connected database is verified (name, user, marker row) BEFORE anything is written;
 * SMTP and R2 credentials are blanked; newsletter delivery and media destructive jobs stay disabled; the newsletter worker
 * and media purge are separate processes that are never started here. While `.browser-test-session.lock` exists the
 * automated test guard refuses to wipe the database.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { BROWSER_SESSION_LOCK, configureTestEnvironment, createTestDatabaseGuard } from '../helpers/test-database.js';

const API_PORT = 5001;
const FRONTEND_ORIGIN = 'http://localhost:3001';
const CREDENTIALS_FILE = resolve(process.cwd(), '.browser-test-credentials.json');
const secret = (bytes = 24) => randomBytes(bytes).toString('base64url');

async function stop(): Promise<void> {
  rmSync(BROWSER_SESSION_LOCK, { force: true });
  console.log('Browser-test session lock released. Stop the port 5001 process separately if it is still running.');
}

async function start(): Promise<void> {
  configureTestEnvironment();
  Object.assign(process.env, {
    PORT: String(API_PORT),
    NODE_ENV: 'development',
    ADMIN_FRONTEND_URL: FRONTEND_ORIGIN,
    PUBLIC_WEBSITE_URL: FRONTEND_ORIGIN,
    CORS_ORIGINS: FRONTEND_ORIGIN,
    REFRESH_COOKIE_NAME: 'pe_refresh_token_isolated',
    JWT_ACCESS_SECRET: secret(48),
    JWT_ISSUER: 'invictus-isolated-test-api',
    JWT_AUDIENCE: 'invictus-isolated-test-admin',
    FEEDBACK_VISITOR_HASH_SECRET: secret(),
    NEWSLETTER_HASH_SECRET: secret(),
    ENABLE_NEWSLETTER_DELIVERY: 'false',
    ENABLE_MEDIA_DESTRUCTIVE_JOBS: 'false',
    ENABLE_TENANT_LEGACY_ROUTES: 'false',
    LOG_LEVEL: 'warn'
  });

  const guard = createTestDatabaseGuard();
  await guard.verify(); // throws unless the server itself reports the isolated test database + restricted user + marker
  console.log(`Database identity verified: ${process.env.DB_NAME} as ${process.env.DB_USER} (isolated test database)`);

  const fresh = !existsSync(BROWSER_SESSION_LOCK);
  if (fresh) await guard.reset();
  writeFileSync(BROWSER_SESSION_LOCK, JSON.stringify({ pid: process.pid, started_at: new Date().toISOString(), api_port: API_PORT }));
  await guard.close();

  const { createApp } = await import('../../src/app.js');
  const { authenticateDatabase } = await import('../../src/config/database.js');
  const { env } = await import('../../src/config/environment.js');
  if (env.DB_NAME !== 'invictus_blog_crm_test' || env.PORT !== API_PORT) throw new Error('Refusing to start: unexpected environment');
  await authenticateDatabase();
  const server = createServer(createApp());
  await new Promise<void>((done) => server.listen(API_PORT, done));
  console.log(`Isolated API listening on http://localhost:${API_PORT}${env.API_PREFIX} (CORS: ${FRONTEND_ORIGIN})`);

  if (fresh) await seed(env.API_PREFIX);
  const release = () => { rmSync(BROWSER_SESSION_LOCK, { force: true }); server.close(() => process.exit(0)); };
  process.once('SIGINT', release);
  process.once('SIGTERM', release);
}

async function seed(prefix: string): Promise<void> {
  const { provisionPlatformSuperAdmin } = await import('../../src/services/security/super-admin-setup.service.js');
  const base = `http://localhost:${API_PORT}${prefix}`;
  const superAdmin = { name: 'Synthetic Super Admin', email: 'super@isolated.invalid', password: `Sa-${secret(14)}` };
  await provisionPlatformSuperAdmin(superAdmin);

  const login = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: superAdmin.email, password: superAdmin.password }) });
  const token = ((await login.json()) as { data: { access_token: string } }).data.access_token;

  const clients = [
    { key: 'alpha', name: 'Alpha Eye Clinic', slug: 'alpha-clinic', colour: '#0f766e', secondary: '#99f6e4', admin: { name: 'Alpha Admin', email: 'admin@alpha.isolated.invalid' } },
    { key: 'bravo', name: 'Bravo Design Studio', slug: 'bravo-studio', colour: '#b45309', secondary: '#fde68a', admin: { name: 'Bravo Admin', email: 'admin@bravo.isolated.invalid' } }
  ];
  const out: Record<string, unknown> = { super_admin: { email: superAdmin.email, password: superAdmin.password }, clients: {} as Record<string, unknown> };
  for (const c of clients) {
    const password = `Tmp-${secret(14)}`;
    const response = await fetch(`${base}/platform/clients`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({
        client_name: c.name, client_slug: c.slug, initial_status: 'active', website_url: `https://${c.slug}.example.com`,
        administrator: { name: c.admin.name, email: c.admin.email, password_method: 'manual', password },
        initial_settings: [
          { setting_key: 'client_display_name', setting_value: c.name, is_public: true },
          { setting_key: 'blog_display_title', setting_value: `${c.name} Blog`, is_public: true },
          { setting_key: 'primary_theme_colour', setting_value: c.colour, is_public: true },
          { setting_key: 'secondary_theme_colour', setting_value: c.secondary, is_public: true }
        ]
      })
    });
    const body = (await response.json()) as { data?: { client: { public_id: string } }; message?: string };
    if (response.status !== 201 || !body.data) throw new Error(`Seeding ${c.slug} failed: ${response.status} ${body.message}`);
    (out.clients as Record<string, unknown>)[c.key] = { name: c.name, public_id: body.data.client.public_id, admin_email: c.admin.email, temporary_password: password };
  }
  writeFileSync(CREDENTIALS_FILE, JSON.stringify(out, null, 2));
  console.log(`Seeded 1 Super Admin and ${clients.length} synthetic clients. Credentials: ${CREDENTIALS_FILE}`);
}

const command = process.argv[2];
(command === 'stop' ? stop() : start()).catch((error: unknown) => {
  console.error(`Isolated environment failed: ${error instanceof Error ? error.message : String(error)}`);
  rmSync(BROWSER_SESSION_LOCK, { force: true });
  process.exit(1);
});
