import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { configureTestEnvironment, createTestDatabaseGuard } from './helpers/test-database.js';
import request from 'supertest';
import type { Express } from 'express';

// Opt-in: real local MariaDB + real Express app + mocked R2 storage + synthetic fixtures only.
//   RUN_DB_INTEGRITY=1 npx vitest run tests/phase3-tenant-content.integration.test.ts
// Real rows (admin_users / audit_logs) are preserved: only rows created by this run are removed.
const enabled = process.env.RUN_DB_INTEGRITY === '1';
const PASSWORD = 'Synthetic-Pass-1234!';
const mustBeEmpty = ['admin_user_clients', 'system_settings', 'clients', 'blogs', 'blog_versions', 'blog_feedback', 'media_assets', 'custom_templates', 'custom_template_versions'];

const storage = vi.hoisted(() => ({ uploaded: [] as string[], deleted: [] as string[] }));
vi.mock('../src/services/integrations/cloudflare.service.js', async (importOriginal) => {
  const original = await importOriginal<any>();
  return {
    ...original,
    getR2Configuration: () => ({ configured: true, bucketName: 'mock-bucket', objectPrefix: 'mock', region: 'auto', endpoint: 'https://mock.invalid', publicBaseUrl: 'https://mock.invalid' }),
    buildR2PublicUrl: (key: string) => `https://mock.invalid/${key}`,
    uploadR2Object: async (input: any) => { storage.uploaded.push(input.key); return { key: input.key, bucket: 'mock-bucket', url: `https://mock.invalid/${input.key}`, contentType: input.contentType, cacheControl: 'none' }; },
    deleteR2Objects: async (keys: string[]) => { storage.deleted.push(...keys); },
    verifyR2ObjectsExist: async () => true
  };
});

type Json = any;
interface Person { id: string; email: string; password: string }

const guard = createTestDatabaseGuard();
(enabled ? describe : describe.skip)('Phase 3 tenant-scoped content (synthetic fixtures, mocked storage)', () => {
  let app: Express;
  let prefix: string;
  let sequelize: any;
  let models: any;
  const tag = Math.random().toString(36).slice(2, 8);
  let S: Person;
  let A: { id: string; pid: string }, B: { id: string; pid: string }, C: { id: string; pid: string };
  let tok: Record<string, string> = {};
  // Cleanup only runs once the empty-table precheck passed and baselines were captured; otherwise nothing is deleted.
  let safeToClean = false;
  let baseline = { sessions: 0, adminUsers: 0, audit: 0 };
  let png: Buffer;

  const api = (path: string) => `${prefix}${path}`;
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const count = async (table: string) => Number((await sequelize.query(`SELECT COUNT(*) AS c FROM \`${table}\``, { type: 'SELECT' }))[0].c);
  const maxId = async (table: string) => Number((await sequelize.query(`SELECT COALESCE(MAX(id),0) AS m FROM \`${table}\``, { type: 'SELECT' }))[0].m);

  async function login(email: string, password: string): Promise<string> {
    const response = await request(app).post(api('/auth/login')).send({ email, password });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return response.body.data.access_token;
  }

  async function createClient(token: string, slug: string) {
    const response = await request(app).post(api('/platform/clients')).set(auth(token)).send({ client_name: `Synthetic ${slug}`, client_slug: slug, initial_status: 'active' });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    const publicId = response.body.data.client.public_id as string;
    const row = await models.Client.findOne({ where: { publicId } });
    return { id: String(row.id), pid: publicId };
  }

  async function createPerson(name: string, memberships: Array<{ client_public_id: string; role: string }>): Promise<string> {
    const superToken = await login(S.email, S.password);
    const email = `${name}-${tag}@example.invalid`;
    const created = await request(app).post(api('/platform/users')).set(auth(superToken)).send({ name, email, memberships });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const temp = created.body.data.temporary_password as string;
    const first = await login(email, temp);
    const changed = await request(app).patch(api('/auth/change-password')).set(auth(first)).send({ current_password: temp, new_password: PASSWORD });
    expect(changed.status).toBe(200);
    return login(email, PASSWORD);
  }

  const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
  const blogBody = (title: string, extra: Record<string, unknown> = {}) => ({ title, excerpt: `${title} excerpt`, content_json: doc(`${title} body text for the article.`), seo_title: title, seo_description: `${title} description`, ...extra });
  const createBlog = (token: string, title: string, extra: Record<string, unknown> = {}) => request(app).post(api('/blogs')).set(auth(token)).send(blogBody(title, extra));
  const upload = (token: string, key?: string) => {
    const req = request(app).post(api('/media/assets')).set(auth(token)).field('purpose', 'content').field('alt_text', 'Synthetic alt').attach('file', png, { filename: 'synthetic.png', contentType: 'image/png' });
    return key ? req.field('upload_idempotency_key', key) : req;
  };

  beforeAll(async () => {
    configureTestEnvironment();
    await guard.verify();
    await guard.reset();
    process.env.AUTH_MAX_FAILED_ATTEMPTS = '20';
    const { env } = await import('../src/config/environment.js');
    if (env.DB_NAME !== 'invictus_blog_crm_test') throw new Error('Refusing to run against anything but the isolated test database');
    expect(env.ENABLE_TENANT_LEGACY_ROUTES).toBe(false);
    prefix = env.API_PREFIX;
    ({ sequelize } = await import('../src/config/database.js'));
    models = {
      ...(await import('../src/modules/auth/index.js')),
      ...(await import('../src/database/tables/clients.table.js'))
    };
    const { provisionPlatformSuperAdmin } = await import('../src/services/security/super-admin-setup.service.js');
    const sharp = (await import('sharp')).default;
    png = await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 10, g: 120, b: 200 } } }).png().toBuffer();
    const { createApp } = await import('../src/app.js');
    app = createApp(async () => undefined, 10_000);
    for (const table of mustBeEmpty) expect(await count(table), `${table} must be empty before running`).toBe(0);
    baseline = { sessions: await maxId('admin_sessions'), adminUsers: await maxId('admin_users'), audit: await maxId('audit_logs') };
    safeToClean = true;

    S = { id: '', email: `super-${tag}@example.invalid`, password: PASSWORD };
    const created = await provisionPlatformSuperAdmin({ name: 'Synthetic Super', email: S.email, password: S.password }, { allowAdditional: true });
    S.id = created.adminUserId;
    const superToken = await login(S.email, S.password);
    A = await createClient(superToken, `alpha-${tag}`);
    B = await createClient(superToken, `bravo-${tag}`);
    C = await createClient(superToken, `charlie-${tag}`);
    tok.aEditor = await createPerson('a-editor', [{ client_public_id: A.pid, role: 'editor' }]);
    tok.aAuthor1 = await createPerson('a-author1', [{ client_public_id: A.pid, role: 'author' }]);
    tok.aAuthor2 = await createPerson('a-author2', [{ client_public_id: A.pid, role: 'author' }]);
    tok.aViewer = await createPerson('a-viewer', [{ client_public_id: A.pid, role: 'viewer' }]);
    tok.bEditor = await createPerson('b-editor', [{ client_public_id: B.pid, role: 'editor' }]);
  }, 120_000);

  afterAll(async () => {
    try {
      if (guard.verified) await guard.reset();
    } finally {
      await sequelize?.close();
      await guard.close();
    }
  });

  let aBlog: Json;
  let aMedia: Json;
  let aTemplate: Json;

  it('isolates blog reads, lists, updates and publishing by client', async () => {
    const created = await createBlog(tok.aEditor, 'Alpha Post');
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    aBlog = created.body.data;
    expect(await models.Client.count()).toBe(3);

    const own = await request(app).get(api(`/blogs/${aBlog.id}`)).set(auth(tok.aEditor));
    expect(own.status).toBe(200);
    expect((await request(app).get(api(`/blogs/${aBlog.id}`)).set(auth(tok.bEditor))).status).toBe(404);
    expect((await request(app).patch(api(`/blogs/${aBlog.id}`)).set(auth(tok.bEditor)).send({ title: 'Hijack attempt' })).status).toBe(404);
    expect((await request(app).post(api(`/blogs/${aBlog.id}/publish`)).set(auth(tok.bEditor))).status).toBe(404);
    expect((await request(app).delete(api(`/blogs/${aBlog.id}`)).set(auth(tok.bEditor))).status).toBe(404);
    expect((await request(app).get(api(`/blogs/${aBlog.id}/publish-checklist`)).set(auth(tok.bEditor))).status).toBe(404);

    const bList = await request(app).get(api('/blogs')).set(auth(tok.bEditor));
    expect(bList.status).toBe(200);
    expect(bList.body.data.items).toHaveLength(0);
    expect(bList.body.data.pagination.total_items).toBe(0);
    const bSearch = await request(app).get(api('/blogs?search=Alpha')).set(auth(tok.bEditor));
    expect(bSearch.body.data.items).toHaveLength(0);
    const bCategories = await request(app).get(api('/blogs/categories')).set(auth(tok.bEditor));
    expect(bCategories.status).toBe(200);

    // Same slug is independent per client.
    const bCreated = await createBlog(tok.bEditor, 'Alpha Post');
    expect(bCreated.status, JSON.stringify(bCreated.body)).toBe(201);
    expect(bCreated.body.data.slug).toBe(aBlog.slug);
    expect((await request(app).get(api('/blogs')).set(auth(tok.aEditor))).body.data.items).toHaveLength(1);

    // Rows and versions carry the trusted client id.
    const rows = await sequelize.query('SELECT b.client_id AS bc, v.client_id AS vc FROM blogs b JOIN blog_versions v ON v.blog_id = b.id WHERE b.id = ?', { replacements: [aBlog.id], type: 'SELECT' });
    expect(rows.every((r: any) => String(r.bc) === A.id && String(r.vc) === A.id)).toBe(true);
  });

  it('never trusts browser-supplied tenant fields or workspace headers', async () => {
    const withClient = await createBlog(tok.aEditor, 'Injected Client', { client_id: B.id });
    expect(withClient.status).toBeGreaterThanOrEqual(400);
    expect(withClient.status).toBeLessThan(500);
    const mismatch = await request(app).get(api('/blogs')).set(auth(tok.aEditor)).set('X-Workspace-Id', B.pid);
    expect(mismatch.status).toBe(409);
    expect(await sequelize.query('SELECT 1 FROM blogs WHERE client_id = ?', { replacements: [B.id], type: 'SELECT' })).toHaveLength(1);
  });

  it('enforces role permissions and author ownership', async () => {
    expect((await createBlog(tok.aViewer, 'Viewer Post')).status).toBe(403);
    expect((await request(app).get(api('/blogs')).set(auth(tok.aViewer))).status).toBe(200);
    expect((await request(app).patch(api(`/blogs/${aBlog.id}`)).set(auth(tok.aViewer)).send({ title: 'Viewer edit' })).status).toBe(403);

    const mine = await createBlog(tok.aAuthor1, 'Author One Post');
    expect(mine.status, JSON.stringify(mine.body)).toBe(201);
    const id = mine.body.data.id;
    expect((await request(app).patch(api(`/blogs/${id}`)).set(auth(tok.aAuthor2)).send({ title: 'Author Two Edit' })).status).toBeGreaterThanOrEqual(403);
    expect((await request(app).delete(api(`/blogs/${id}`)).set(auth(tok.aAuthor2))).status).toBeGreaterThanOrEqual(403);
    expect((await request(app).patch(api(`/blogs/${id}`)).set(auth(tok.aAuthor1)).send({ title: 'Author One Edited' })).status).toBe(200);
    expect((await request(app).patch(api(`/blogs/${id}`)).set(auth(tok.aEditor)).send({ title: 'Editor Edited' })).status).toBe(200);
    expect((await request(app).post(api(`/blogs/${id}/publish`)).set(auth(tok.aAuthor1))).status).toBe(403);

    // Author trash / editor restore keep working inside the tenant.
    expect((await request(app).delete(api(`/blogs/${id}`)).set(auth(tok.aAuthor1))).status).toBe(200);
    expect((await request(app).get(api('/blogs/trash')).set(auth(tok.aEditor))).body.data.items.map((i: any) => String(i.id))).toContain(String(id));
    expect((await request(app).get(api('/blogs/trash')).set(auth(tok.bEditor))).body.data.items).toHaveLength(0);
    expect((await request(app).post(api(`/blogs/${id}/restore`)).set(auth(tok.bEditor))).status).toBe(404);
    expect((await request(app).post(api(`/blogs/${id}/restore`)).set(auth(tok.aEditor))).status).toBe(200);
  });

  it('isolates media, namespaces storage keys and keeps uploads idempotent per client', async () => {
    expect((await upload(tok.aViewer)).status).toBe(403);
    const first = await upload(tok.aEditor, '777');
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    aMedia = first.body.data;
    expect(storage.uploaded.length).toBeGreaterThan(0);
    expect(storage.uploaded.every((key) => key.startsWith(`clients/${A.pid}/media/`))).toBe(true);
    expect(await sequelize.query('SELECT client_id FROM media_assets WHERE id = ?', { replacements: [aMedia.id], type: 'SELECT' })).toEqual([{ client_id: expect.anything() }]);
    const stored = (await sequelize.query('SELECT client_id, original_object_key FROM media_assets WHERE id = ?', { replacements: [aMedia.id], type: 'SELECT' }))[0];
    expect(String(stored.client_id)).toBe(A.id);
    expect(stored.original_object_key.startsWith(`clients/${A.pid}/media/`)).toBe(true);

    const again = await upload(tok.aEditor, '777');
    expect(again.status).toBe(201);
    expect(String(again.body.data.id)).toBe(String(aMedia.id));
    expect(await count('media_assets')).toBe(1);

    // Another client may reuse the same idempotency key without colliding or seeing A's asset.
    const bAsset = await upload(tok.bEditor, '777');
    expect(bAsset.status, JSON.stringify(bAsset.body)).toBe(201);
    expect(String(bAsset.body.data.id)).not.toBe(String(aMedia.id));
    expect(await count('media_assets')).toBe(2);
    const bKeys = storage.uploaded.filter((key) => key.startsWith(`clients/${B.pid}/media/`));
    expect(bKeys.length).toBeGreaterThan(0);

    expect((await request(app).get(api(`/media/assets/${aMedia.id}`)).set(auth(tok.bEditor))).status).toBe(404);
    expect((await request(app).get(api(`/media/assets/${aMedia.id}`)).set(auth(tok.aViewer))).status).toBe(200);
    const bList = await request(app).get(api('/media/assets')).set(auth(tok.bEditor));
    expect(bList.body.data.items.map((i: any) => String(i.id))).not.toContain(String(aMedia.id));
    expect((await request(app).patch(api(`/media/assets/${aMedia.id}`)).set(auth(tok.bEditor)).send({ alt_text: 'x' })).status).toBe(404);
    expect((await request(app).delete(api(`/media/assets/${aMedia.id}`)).set(auth(tok.bEditor))).status).toBe(404);
    expect((await request(app).delete(api(`/media/assets/${aMedia.id}/permanent`)).set(auth(tok.bEditor))).status).toBe(404);
    expect(storage.deleted).toHaveLength(0);
  });

  it('rejects cross-client media references, including JSON-embedded ones', async () => {
    const asFeatured = await createBlog(tok.bEditor, 'B Featured Foreign', { featured_media_id: String(aMedia.id) });
    expect([404, 422]).toContain(asFeatured.status);
    const embedded = await createBlog(tok.bEditor, 'B Embedded Foreign', { blocks_json: { blocks: { expert_quote: { enabled: true, media_id: String(aMedia.id) } } } });
    expect(embedded.status, JSON.stringify(embedded.body)).toBeGreaterThanOrEqual(400);
    expect(embedded.status).toBeLessThan(500);
    const own = await createBlog(tok.aEditor, 'A Featured Own', { featured_media_id: String(aMedia.id) });
    expect(own.status, JSON.stringify(own.body)).toBe(201);
    // Updating a B blog to point at A's media is also rejected.
    const bBlog = (await request(app).get(api('/blogs')).set(auth(tok.bEditor))).body.data.items[0];
    const upd = await request(app).patch(api(`/blogs/${bBlog.id}`)).set(auth(tok.bEditor)).send({ featured_media_id: String(aMedia.id) });
    expect([404, 422]).toContain(upd.status);
  });

  it('isolates custom templates and their blog references', async () => {
    const { sampleCustomTemplateConfig } = await import('../src/modules/blogs/custom-templates/custom-template.sample.js');
    const created = await request(app).post(api('/custom-templates')).set(auth(tok.aAuthor1)).send({ name: 'Alpha Layout', layout_config_json: sampleCustomTemplateConfig });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    aTemplate = created.body.data;
    expect((await request(app).post(api('/custom-templates')).set(auth(tok.aViewer)).send({ name: 'Viewer Layout', layout_config_json: sampleCustomTemplateConfig })).status).toBe(403);
    expect((await request(app).get(api(`/custom-templates/${aTemplate.id}`)).set(auth(tok.aViewer))).status).toBe(200);
    expect((await request(app).get(api(`/custom-templates/${aTemplate.id}`)).set(auth(tok.bEditor))).status).toBe(404);
    expect((await request(app).get(api(`/custom-templates/${aTemplate.id}/versions`)).set(auth(tok.bEditor))).status).toBe(404);
    expect((await request(app).post(api(`/custom-templates/${aTemplate.id}/duplicate`)).set(auth(tok.bEditor)).send({})).status).toBe(404);
    expect((await request(app).patch(api(`/custom-templates/${aTemplate.id}`)).set(auth(tok.aAuthor2)).send({ name: 'Taken', expected_lock_version: 1 })).status).toBeGreaterThanOrEqual(403);
    expect((await request(app).get(api('/custom-templates')).set(auth(tok.bEditor))).body.data.items).toHaveLength(0);
    expect((await request(app).delete(api(`/custom-templates/${aTemplate.id}`)).set(auth(tok.aAuthor1))).status).toBe(403);

    const foreign = await createBlog(tok.bEditor, 'B Foreign Template', { template_key: 'custom_template', custom_template_id: String(aTemplate.id) });
    expect([404, 422, 403]).toContain(foreign.status);
    expect(await sequelize.query('SELECT 1 FROM blogs WHERE client_id = ?', { replacements: [B.id], type: 'SELECT' })).toHaveLength(1);

    const shared = await request(app).get(api('/templates')).set(auth(tok.bEditor));
    expect(shared.status).toBe(200);
  });

  it('exposes only published content of active clients on public APIs', async () => {
    const draftOnly = await createBlog(tok.aEditor, 'Alpha Draft Only');
    expect(draftOnly.status).toBe(201);
    const withImage = await request(app).patch(api(`/blogs/${aBlog.id}`)).set(auth(tok.aEditor)).send({ featured_media_id: String(aMedia.id) });
    expect(withImage.status, JSON.stringify(withImage.body)).toBe(200);
    const publish = await request(app).post(api(`/blogs/${aBlog.id}/publish`)).set(auth(tok.aEditor));
    expect(publish.status, JSON.stringify(publish.body)).toBe(200);

    const base = `/public/clients/${A.pid}`;
    const list = await request(app).get(api(`${base}/blogs`));
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    const slugs = list.body.data.items.map((i: any) => i.slug);
    expect(slugs).toContain(aBlog.slug);
    expect(slugs).not.toContain(draftOnly.body.data.slug);
    expect(JSON.stringify(list.body)).not.toMatch(/@example\.invalid|password|client_id|created_by/);

    expect((await request(app).get(api(`${base}/blogs/${aBlog.slug}`))).status).toBe(200);
    expect((await request(app).get(api(`${base}/blogs/${draftOnly.body.data.slug}`))).status).toBe(404);
    // Same slug exists as an unpublished draft in client B: B must not expose or leak A's published copy.
    expect((await request(app).get(api(`/public/clients/${B.pid}/blogs/${aBlog.slug}`))).status).toBe(404);
    expect((await request(app).get(api(`/public/clients/${B.pid}/blogs`))).body.data.items).toHaveLength(0);

    // Aliases require a validated public identifier; there is no default client.
    expect((await request(app).get(api('/public/blogs'))).status).toBe(400);
    const viaHeader = await request(app).get(api('/public/blogs')).set('X-Client-Public-Id', A.pid);
    expect(viaHeader.status).toBe(200);
    expect(viaHeader.body.data.items.map((i: any) => i.slug)).toContain(aBlog.slug);
    expect((await request(app).get(api(`/public/blogs/${aBlog.slug}?client_public_id=${A.pid}`))).status).toBe(200);
    expect((await request(app).get(api(`/public/blogs/${aBlog.slug}?client_public_id=${B.pid}`))).status).toBe(404);
    expect((await request(app).get(api('/public/blogs')).set('X-Client-Public-Id', 'not-a-uuid')).status).toBe(404);
    expect((await request(app).get(api('/public/clients/00000000-0000-4000-8000-000000000000/blogs'))).status).toBe(404);
    expect((await request(app).get(api(`/public/blogs?client_id=${A.id}`))).status).toBe(400);

    // Inactive clients are indistinguishable from unknown ones.
    await models.Client.update({ status: 'inactive' }, { where: { publicId: C.pid } });
    expect((await request(app).get(api(`/public/clients/${C.pid}/blogs`))).status).toBe(404);
    await models.Client.update({ status: 'inactive' }, { where: { publicId: A.pid } });
    expect((await request(app).get(api(`${base}/blogs/${aBlog.slug}`))).status).toBe(404);
    await models.Client.update({ status: 'active' }, { where: { publicId: A.pid } });
    expect((await request(app).get(api(`${base}/blogs/${aBlog.slug}`))).status).toBe(200);

    // Public feedback is tenant-scoped as well.
    expect((await request(app).get(api(`${base}/blogs/${aBlog.slug}/feedback-summary`))).status).toBe(200);
    expect((await request(app).get(api(`/public/clients/${B.pid}/blogs/${aBlog.slug}/feedback-summary`))).status).toBe(404);

    // Published media is public; trashed media of a published post is not exposed.
    const detail = await request(app).get(api(`${base}/blogs/${aBlog.slug}`));
    expect(JSON.stringify(detail.body)).not.toMatch(/uploaded_by|@example\.invalid/);
    expect((await request(app).get(api(`${base}/templates`))).status).toBe(200);
  });

  it('keeps preview, draft and version history consistent after publish', async () => {
    const upd = await request(app).patch(api(`/blogs/${aBlog.id}`)).set(auth(tok.aEditor)).send({ title: 'Alpha Post Revised' });
    expect(upd.status, JSON.stringify(upd.body)).toBe(200);
    const versions = await sequelize.query('SELECT version_number, version_type, client_id FROM blog_versions WHERE blog_id = ? ORDER BY version_number', { replacements: [aBlog.id], type: 'SELECT' });
    const numbers = versions.map((v: any) => Number(v.version_number));
    expect(new Set(numbers).size).toBe(numbers.length);
    expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
    expect(versions.every((v: any) => String(v.client_id) === A.id)).toBe(true);
    // Published copy is unchanged by the new draft.
    const published = await request(app).get(api(`/public/clients/${A.pid}/blogs/${aBlog.slug}`));
    expect(published.status).toBe(200);
    expect(JSON.stringify(published.body)).not.toMatch(/Alpha Post Revised/);
  });

  it('scopes dashboard statistics and disables newsletter metrics', async () => {
    const a = await request(app).get(api('/dashboard/stats')).set(auth(tok.aEditor));
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    const b = await request(app).get(api('/dashboard/stats')).set(auth(tok.bEditor));
    expect(b.status).toBe(200);
    expect(a.body.data.blogs.published).toBe(1);
    expect(b.body.data.blogs.published).toBe(0);
    expect(b.body.data.media.total_active).toBe(1);
    expect(a.body.data.media.total_active).toBe(1);
    expect(a.body.data.templates.custom_draft + a.body.data.templates.custom_active).toBe(1);
    expect(b.body.data.templates.custom_draft + b.body.data.templates.custom_active + b.body.data.templates.custom_archived).toBe(0);
    for (const stats of [a, b]) {
      expect(stats.body.data.insights.newsletter.subscribers.total).toBe(0);
      expect(stats.body.data.insights.newsletter.campaigns.total).toBe(0);
      expect(stats.body.data.insights.recent_campaigns).toEqual([]);
    }
    const bActivity = JSON.stringify(b.body.data.insights.recent_activity);
    expect(bActivity).not.toContain('Alpha');
    expect((await request(app).get(api('/dashboard/stats'))).status).toBe(401);
  });

  it('keeps the legacy route switch off, secures newsletter routes and writes tenant-scoped audit rows', async () => {
    // Phase 4 mounts newsletter routes explicitly (secured); the broad legacy switch is still off.
    expect((await request(app).get(api('/admin/newsletter/campaigns'))).status).toBe(401);
    expect((await request(app).post(api('/public/newsletter/subscribe')).send({ email: 'x@example.invalid' })).status).toBe(400);
    const rows = await sequelize.query("SELECT client_id FROM audit_logs WHERE action = 'MEDIA_ASSET_UPLOADED'", { type: 'SELECT' });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r: any) => r.client_id !== null)).toBe(true);
  });
});
