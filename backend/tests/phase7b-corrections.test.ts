import express from 'express';
import cors from 'cors';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const rows = vi.hoisted(() => ({
  clients: new Map<string, { id: number; status: string; publicHost: string | null }>(),
  websiteUrl: new Map<number, string>(),
  queries: [] as Array<{ sql: string; replacements: Record<string, unknown> }>
}));

vi.mock('../src/database/tables/clients.table.js', () => ({
  Client: { findOne: vi.fn(async ({ where }: any) => (rows.clients.has(where.publicId) ? { ...rows.clients.get(where.publicId) } : null)) }
}));
vi.mock('../src/database/tables/system-settings.table.js', () => ({
  SystemSetting: { findOne: vi.fn(async ({ where }: any) => (rows.websiteUrl.has(where.clientId) ? { settingValue: rows.websiteUrl.get(where.clientId) } : null)) }
}));
vi.mock('../src/config/database.js', () => ({
  sequelize: { query: vi.fn(async (sql: string, options: any) => { rows.queries.push({ sql, replacements: options.replacements }); return [{ draft_count: 2, published_count: 1, total_blog_count: 3 }]; }) }
}));

import { corsOptions } from '../src/config/cors.js';
import { env, validateEnvironment } from '../src/config/environment.js';
import { createPublicReadRateLimiter, createPublicWriteRateLimiter, createRateLimiter } from '../src/middlewares/rate-limit.js';
const { createTemplateService } = await import('../src/modules/templates/template.service.js');

const p = env.API_PREFIX;
const corsApp = () => {
  const app = express();
  app.use(cors(corsOptions));
  app.use((_req, res) => { res.json({ ok: true }); });
  app.use((error: any, _req: any, res: any, _next: any) => { res.status(error.statusCode ?? error.status ?? 500).json({ error: error.message }); });
  return app;
};

function resetRows() {
  rows.clients.clear(); rows.websiteUrl.clear(); rows.queries.length = 0;
  rows.clients.set(A, { id: 1, status: 'active', publicHost: null });
  rows.clients.set(B, { id: 2, status: 'active', publicHost: null });
  rows.websiteUrl.set(1, 'https://www.alpha.test/blog');
  rows.websiteUrl.set(2, 'https://www.bravo.test');
}

describe('tenant-bound public CORS', () => {
  beforeEach(resetRows);
  const get = (path: string, origin?: string) => { const r = request(corsApp()).get(path); return origin ? r.set('Origin', origin) : r; };
  it('authorises a client origin only on its own canonical routes', async () => {
    expect((await get(`${p}/public/clients/${A}/blogs`, 'https://www.alpha.test')).headers['access-control-allow-origin']).toBe('https://www.alpha.test');
    expect((await get(`${p}/public/clients/${B}/blogs`, 'https://www.alpha.test')).status).toBe(403);
    expect((await get(`${p}/public/clients/${B}/blogs`, 'https://www.bravo.test')).status).toBe(200);
  });
  it('handles OPTIONS preflight per client', async () => {
    const ok = await request(corsApp()).options(`${p}/public/clients/${A}/newsletter/subscribe`).set('Origin', 'https://www.alpha.test').set('Access-Control-Request-Method', 'POST').set('Access-Control-Request-Headers', 'content-type');
    expect(ok.status).toBe(204);
    expect(ok.headers['access-control-allow-origin']).toBe('https://www.alpha.test');
    expect(ok.headers['access-control-allow-credentials']).toBe('true');
    const bad = await request(corsApp()).options(`${p}/public/clients/${B}/newsletter/subscribe`).set('Origin', 'https://www.alpha.test').set('Access-Control-Request-Method', 'POST');
    expect(bad.status).toBe(403);
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });
  it('rejects alias routes, admin routes, unregistered origins and unknown or malformed clients', async () => {
    expect((await get(`${p}/public/blogs`, 'https://www.alpha.test')).status).toBe(403);
    expect((await get(`${p}/blogs`, 'https://www.alpha.test')).status).toBe(403);
    expect((await get(`${p}/public/clients/${A}/blogs`, 'https://evil.test')).status).toBe(403);
    expect((await get(`${p}/public/clients/33333333-3333-4333-8333-333333333333/blogs`, 'https://www.alpha.test')).status).toBe(403);
    expect((await get(`${p}/public/clients/not-a-uuid/blogs`, 'https://www.alpha.test')).status).toBe(403);
  });
  it('keeps server-side requests without Origin and the static admin origin working', async () => {
    expect((await get(`${p}/public/clients/${A}/blogs`)).status).toBe(200);
    expect((await get(`${p}/blogs`)).status).toBe(200);
    expect((await get(`${p}/blogs`, env.corsOrigins[0])).status).toBe(200);
  });
  it('applies client deactivation and website URL changes immediately', async () => {
    expect((await get(`${p}/public/clients/${A}/blogs`, 'https://www.alpha.test')).status).toBe(200);
    rows.clients.get(A)!.status = 'inactive';
    expect((await get(`${p}/public/clients/${A}/blogs`, 'https://www.alpha.test')).status).toBe(403);
    rows.clients.get(A)!.status = 'active';
    rows.websiteUrl.set(1, 'https://new.alpha.test');
    expect((await get(`${p}/public/clients/${A}/blogs`, 'https://www.alpha.test')).status).toBe(403);
    expect((await get(`${p}/public/clients/${A}/blogs`, 'https://new.alpha.test')).status).toBe(200);
  });
});

describe('rate limiting', () => {
  beforeEach(resetRows);
  function limitedApp(hops: number, read = 3, write = 2, general = 2) {
    const app = express();
    app.set('trust proxy', hops);
    app.use(createRateLimiter(general), createPublicReadRateLimiter(read), createPublicWriteRateLimiter(write));
    app.use((req, res) => { res.json({ ip: req.ip }); });
    return app;
  }
  it('keeps separate buckets for public reads, public writes and everything else', async () => {
    const app = limitedApp(0);
    for (let i = 0; i < 3; i++) expect((await request(app).get(`${p}/public/clients/${A}/blogs`)).status).toBe(200);
    expect((await request(app).get(`${p}/public/clients/${A}/blogs`)).status).toBe(429);
    expect((await request(app).post(`${p}/public/clients/${A}/newsletter/subscribe`)).status).toBe(200);
    expect((await request(app).post(`${p}/public/clients/${A}/newsletter/subscribe`)).status).toBe(200);
    expect((await request(app).post(`${p}/public/clients/${A}/newsletter/subscribe`)).status).toBe(429);
    expect((await request(app).get(`${p}/blogs`)).status).toBe(200);
  });
  it('does not let one client\'s public reads exhaust another client\'s allowance', async () => {
    const app = limitedApp(0, 2);
    for (let i = 0; i < 3; i++) await request(app).get(`${p}/public/clients/${A}/blogs`);
    expect((await request(app).get(`${p}/public/clients/${A}/blogs`)).status).toBe(429);
    expect((await request(app).get(`${p}/public/clients/${B}/blogs`)).status).toBe(200);
  });
  it('ignores spoofed X-Forwarded-For unless trusted proxy hops are configured', async () => {
    const direct = limitedApp(0, 2);
    for (const ip of ['1.1.1.1', '2.2.2.2', '3.3.3.3']) await request(direct).get(`${p}/public/clients/${A}/blogs`).set('X-Forwarded-For', ip);
    expect((await request(direct).get(`${p}/public/clients/${A}/blogs`).set('X-Forwarded-For', '4.4.4.4')).status).toBe(429);
    const proxied = limitedApp(1, 2);
    const seen = await request(proxied).get(`${p}/public/clients/${A}/blogs`).set('X-Forwarded-For', '9.9.9.9, 10.0.0.1');
    expect(seen.body.ip).toBe('10.0.0.1');
    expect(seen.body.ip).not.toBe('9.9.9.9');
  });
});

describe('template tenant isolation', () => {
  beforeEach(resetRows);
  it('scopes every usage query to the supplied client', async () => {
    const service = createTemplateService();
    await service.listTemplates('7');
    await service.getTemplate('template_1', '8');
    expect(rows.queries.length).toBeGreaterThan(0);
    for (const query of rows.queries) expect(query.sql).toMatch(/blogs\.client_id = :clientId/);
    expect(rows.queries.some((q) => q.replacements.clientId === '7')).toBe(true);
    expect(rows.queries.some((q) => q.replacements.clientId === '8')).toBe(true);
    expect(rows.queries.every((q) => ['7', '8'].includes(String(q.replacements.clientId)))).toBe(true);
  });
  it('public templates carry no usage counts and run no queries', () => {
    rows.queries.length = 0;
    const service = createTemplateService();
    expect(JSON.stringify(service.listPublicTemplates())).not.toContain('usage');
    expect(service.getPublicTemplate('template_1')).not.toHaveProperty('usage');
    expect(rows.queries).toHaveLength(0);
  });
});

describe('environment stage and database selection', () => {
  const base = { NODE_ENV: 'development', JWT_ACCESS_SECRET: 'x'.repeat(40), ADMIN_FRONTEND_URL: 'http://localhost:3000', CORS_ORIGINS: 'http://localhost:3000', NEWSLETTER_HASH_SECRET: 'q7Zr-synthetic-test-secret-value-0123456789', FEEDBACK_VISITOR_HASH_SECRET: 'k2Wp-synthetic-feedback-secret-value-9876543210', PRODUCTION_DB_PASSWORD: 'p' };
  it('selects the LOCAL_ database for APP_STAGE=local and the PRODUCTION_ one only when requested', () => {
    const input = { ...base, LOCAL_DB_HOST: '127.0.0.1', LOCAL_DB_NAME: 'local_db', LOCAL_DB_USER: 'l', PRODUCTION_DB_HOST: '203.0.113.9', PRODUCTION_DB_NAME: 'prod_db', PRODUCTION_DB_USER: 'p' };
    expect(validateEnvironment({ ...input, APP_STAGE: 'local' })).toMatchObject({ DB_HOST: '127.0.0.1', DB_NAME: 'local_db' });
    expect(validateEnvironment({ ...input, APP_STAGE: 'production', NODE_ENV: 'development' })).toMatchObject({ DB_HOST: '203.0.113.9', DB_NAME: 'prod_db' });
  });
  it('defaults to no trusted proxy and no R2 object prefix setting', () => {
    const parsed = validateEnvironment({ ...base, APP_STAGE: 'local', LOCAL_DB_NAME: 'd', LOCAL_DB_USER: 'u' });
    expect(parsed.TRUST_PROXY_HOPS).toBe(0);
    expect(parsed).not.toHaveProperty('R2_OBJECT_PREFIX');
  });
});
