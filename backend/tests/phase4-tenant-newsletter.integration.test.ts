import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { configureTestEnvironment, createTestDatabaseGuard } from './helpers/test-database.js';
import request from 'supertest';
import type { Express } from 'express';

// Opt-in: real local MariaDB + real Express app + real worker functions, with MOCKED SMTP and MOCKED R2 storage.
//   RUN_DB_INTEGRITY=1 npx vitest run tests/phase4-tenant-newsletter.integration.test.ts
// No real email is ever sent. Real rows (admin_users / audit_logs) are preserved: only rows created by this run are removed.
const enabled = process.env.RUN_DB_INTEGRITY === '1';
const PASSWORD = 'Synthetic-Pass-1234!';
const mustBeEmpty = [
  'newsletter_deliveries', 'newsletter_campaigns', 'newsletter_subscribers', 'blog_feedback', 'blog_versions', 'blogs', 'media_assets',
  'custom_template_versions', 'custom_templates', 'admin_user_clients', 'system_settings', 'clients'
];

const mail = vi.hoisted(() => ({ sent: [] as any[] }));
vi.mock('../src/services/integrations/mail.service.js', async (importOriginal) => {
  const original = await importOriginal<any>();
  return {
    ...original,
    isMailConfigured: () => true,
    verifyMailConnection: async () => undefined,
    createMailTransporter: () => ({
      sendMail: async (options: any) => {
        mail.sent.push(options);
        return { messageId: options.messageId ?? `<mock-${mail.sent.length}@mock.invalid>` };
      }
    })
  };
});
const storage = vi.hoisted(() => ({ uploaded: [] as string[] }));
vi.mock('../src/services/integrations/cloudflare.service.js', async (importOriginal) => {
  const original = await importOriginal<any>();
  return {
    ...original,
    getR2Configuration: () => ({ configured: true, bucketName: 'mock-bucket', objectPrefix: 'mock', region: 'auto', endpoint: 'https://mock.invalid', publicBaseUrl: 'https://mock.invalid' }),
    buildR2PublicUrl: (key: string) => `https://mock.invalid/${key}`,
    uploadR2Object: async (input: any) => { storage.uploaded.push(input.key); return { key: input.key, bucket: 'mock-bucket', url: `https://mock.invalid/${input.key}`, contentType: input.contentType, cacheControl: 'none' }; },
    deleteR2Objects: async () => undefined,
    verifyR2ObjectsExist: async () => true
  };
});

type Json = any;
interface Person { id: string; email: string; password: string }

const guard = createTestDatabaseGuard();
(enabled ? describe : describe.skip)('Phase 4 tenant newsletter (synthetic fixtures, mocked SMTP)', () => {
  let app: Express;
  let prefix: string;
  let sequelize: any;
  let models: any;
  let worker: any;
  let createUnsubscribeToken: (clientId: string, subscriberId: string) => string;
  const tag = Math.random().toString(36).slice(2, 8);
  let S: Person;
  let A: { id: string; pid: string }, B: { id: string; pid: string }, C: { id: string; pid: string };
  const tok: Record<string, string> = {};
  // Cleanup only runs once the empty-table precheck passed and baselines were captured; otherwise nothing is deleted.
  let safeToClean = false;
  let baseline = { sessions: 0, adminUsers: 0, audit: 0, heartbeats: 0 };
  let png: Buffer;
  const blog: Record<string, Json> = {};
  const campaign: Record<string, Json> = {};

  const api = (path: string) => `${prefix}${path}`;
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const count = async (table: string) => Number((await sequelize.query(`SELECT COUNT(*) AS c FROM \`${table}\``, { type: 'SELECT' }))[0].c);
  const maxId = async (table: string) => Number((await sequelize.query(`SELECT COALESCE(MAX(id),0) AS m FROM \`${table}\``, { type: 'SELECT' }))[0].m);
  const publicBase = (client: { pid: string }) => `/public/clients/${client.pid}/newsletter`;
  const tokenFrom = (message: any) => /token=([a-f0-9]{64})/.exec(`${message.text}`)?.[1] ?? '';
  const sentTo = (email: string) => mail.sent.filter((m) => m.to === email);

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
  async function publishedBlog(token: string, title: string) {
    const media = await request(app).post(api('/media/assets')).set(auth(token)).field('purpose', 'content').field('alt_text', 'Synthetic alt').attach('file', png, { filename: 's.png', contentType: 'image/png' });
    expect(media.status, JSON.stringify(media.body)).toBe(201);
    const created = await request(app).post(api('/blogs')).set(auth(token)).send({ title, excerpt: `${title} excerpt`, content_json: doc(`${title} body text for the article.`), seo_title: title, seo_description: `${title} description`, featured_media_id: String(media.body.data.id) });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const published = await request(app).post(api(`/blogs/${created.body.data.id}/publish`)).set(auth(token));
    expect(published.status, JSON.stringify(published.body)).toBe(200);
    return created.body.data;
  }
  async function addSubscriber(client: { id: string }, email: string, status = 'subscribed') {
    const row = await models.NewsletterSubscriber.create({ clientId: client.id, email, normalizedEmail: email.toLowerCase(), status, source: 'synthetic', consentVersion: 'v1', consentAt: new Date(), verifiedAt: status === 'subscribed' ? new Date() : null, subscribedAt: status === 'subscribed' ? new Date() : null });
    return String(row.id);
  }
  async function drain() {
    for (let i = 0; i < 10; i += 1) if ((await worker.processDeliveries()) === 0) return;
  }

  beforeAll(async () => {
    configureTestEnvironment();
    await guard.verify();
    await guard.reset();
    process.env.AUTH_MAX_FAILED_ATTEMPTS = '20';
    process.env.MAIL_FROM_EMAIL = 'newsletter@example.invalid';
    process.env.SMTP_HOST = 'smtp.mock.invalid';
    process.env.SMTP_USER = 'mock';
    process.env.SMTP_PASSWORD = 'mock';
    const { env } = await import('../src/config/environment.js');
    if (env.DB_NAME !== 'invictus_blog_crm_test') throw new Error('Refusing to run against anything but the isolated test database');
    expect(env.ENABLE_TENANT_LEGACY_ROUTES).toBe(false);
    prefix = env.API_PREFIX;
    ({ sequelize } = await import('../src/config/database.js'));
    models = {
      ...(await import('../src/modules/auth/index.js')),
      ...(await import('../src/database/tables/clients.table.js')),
      ...(await import('../src/database/tables/system-settings.table.js')),
      ...(await import('../src/modules/newsletters/newsletter-subscriber.model.js')),
      ...(await import('../src/modules/newsletters/newsletter-campaign.model.js')),
      ...(await import('../src/modules/newsletters/newsletter-delivery.model.js'))
    };
    ({ createUnsubscribeToken } = await import('../src/modules/newsletters/unsubscribe-token.service.js'));
    worker = await import('../src/workers/newsletter-delivery.worker.js');
    const { provisionPlatformSuperAdmin } = await import('../src/services/security/super-admin-setup.service.js');
    const sharp = (await import('sharp')).default;
    png = await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 10, g: 120, b: 200 } } }).png().toBuffer();
    const { createApp } = await import('../src/app.js');
    app = createApp(async () => undefined, 10_000);
    for (const table of mustBeEmpty) expect(await count(table), `${table} must be empty before running`).toBe(0);
    baseline = { sessions: await maxId('admin_sessions'), adminUsers: await maxId('admin_users'), audit: await maxId('audit_logs'), heartbeats: await count('newsletter_worker_heartbeats') };
    safeToClean = true;

    S = { id: '', email: `super-${tag}@example.invalid`, password: PASSWORD };
    const created = await provisionPlatformSuperAdmin({ name: 'Synthetic Super', email: S.email, password: S.password }, { allowAdditional: true });
    S.id = created.adminUserId;
    const superToken = await login(S.email, S.password);
    tok.super = superToken;
    A = await createClient(superToken, `alpha-${tag}`);
    B = await createClient(superToken, `bravo-${tag}`);
    C = await createClient(superToken, `charlie-${tag}`); // active but has NO newsletter sender configuration
    for (const [client, name, url] of [[A, 'Alpha Clinic', 'https://alpha.example'], [B, 'Bravo Labs', 'https://bravo.example']] as const) {
      await models.SystemSetting.create({ clientId: client.id, settingKey: 'newsletter_sender_display_name', settingValue: name, settingGroup: 'newsletter', isPublic: false });
      await models.SystemSetting.create({ clientId: client.id, settingKey: 'website_url', settingValue: url, settingGroup: 'general', isPublic: true });
    }
    tok.aEditor = await createPerson('a-editor', [{ client_public_id: A.pid, role: 'editor' }]);
    tok.aViewer = await createPerson('a-viewer', [{ client_public_id: A.pid, role: 'viewer' }]);
    tok.bEditor = await createPerson('b-editor', [{ client_public_id: B.pid, role: 'editor' }]);
    blog.a = await publishedBlog(tok.aEditor, 'Alpha Newsletter Post');
    blog.b = await publishedBlog(tok.bEditor, 'Bravo Newsletter Post');
  }, 180_000);

  afterAll(async () => {
    try {
      if (guard.verified) await guard.reset();
    } finally {
      await sequelize?.close();
      await guard.close();
    }
  });

  it('resolves the client for public subscription without any default and fails closed without sender configuration', async () => {
    const body = { email: 'reader@example.invalid', consent: true };
    expect((await request(app).post(api('/public/newsletter/subscribe')).send(body)).status).toBe(400);
    expect((await request(app).post(api('/public/newsletter/subscribe')).set('X-Client-Public-Id', 'not-a-uuid').send(body)).status).toBe(404);
    expect((await request(app).post(api('/public/clients/00000000-0000-4000-8000-000000000000/newsletter/subscribe')).send(body)).status).toBe(404);
    const noConfig = await request(app).post(api(`${publicBase(C)}/subscribe`)).send(body);
    expect(noConfig.status).toBe(503);
    expect(noConfig.body.data?.code ?? noConfig.body.code).toBe('NEWSLETTER_SENDER_NOT_CONFIGURED');
    expect(await count('newsletter_subscribers')).toBe(0);
    expect(mail.sent).toHaveLength(0);
    await models.Client.update({ status: 'inactive' }, { where: { publicId: B.pid } });
    expect((await request(app).post(api(`${publicBase(B)}/subscribe`)).send(body)).status).toBe(404);
    await models.Client.update({ status: 'active' }, { where: { publicId: B.pid } });
  });

  it('keeps subscriptions, verification and uniqueness per client with tenant sender identity', async () => {
    const email = 'shared-reader@example.invalid';
    for (const client of [A, B]) {
      const response = await request(app).post(api(`${publicBase(client)}/subscribe`)).send({ email, consent: true });
      expect(response.status, JSON.stringify(response.body)).toBe(200);
    }
    expect(await count('newsletter_subscribers')).toBe(2); // same address, two clients, two rows
    const [first, second] = sentTo(email);
    expect(first.from).toMatchObject({ name: `Synthetic alpha-${tag}`, address: 'newsletter@example.invalid' });
    expect(second.from).toMatchObject({ name: `Synthetic bravo-${tag}`, address: 'newsletter@example.invalid' });
    expect(first.text).toContain(`https://alpha.example/newsletter/verify?client_public_id=${A.pid}&token=`);
    expect(second.text).toContain(`https://bravo.example/newsletter/verify?client_public_id=${B.pid}&token=`);
    for (const message of [first, second]) expect(`${message.html}${message.text}${message.subject}`).not.toMatch(/Pixel Eye|pixeleye/i);

    // A repeated request inside one client does not duplicate; verification tokens are client bound.
    await request(app).post(api(`${publicBase(A)}/subscribe`)).send({ email, consent: true });
    expect(await count('newsletter_subscribers')).toBe(2);
    const aToken = tokenFrom(first);
    expect((await request(app).post(api(`${publicBase(B)}/verify`)).send({ token: aToken })).status).toBe(404);
    expect((await request(app).post(api(`${publicBase(A)}/verify`)).send({ token: aToken })).status).toBe(200);
    const rows = await sequelize.query('SELECT client_id, status FROM newsletter_subscribers ORDER BY client_id', { type: 'SELECT' });
    expect(rows.find((r: any) => String(r.client_id) === A.id).status).toBe('subscribed');
    expect(rows.find((r: any) => String(r.client_id) === B.id).status).toBe('pending');
    expect((await request(app).post(api(`${publicBase(B)}/verify`)).send({ token: tokenFrom(second) })).status).toBe(200);
  });

  it('isolates subscriber management, search, statistics and export by client and role', async () => {
    await addSubscriber(A, 'a-one@example.invalid');
    await addSubscriber(A, 'a-two@example.invalid');
    await addSubscriber(B, 'b-one@example.invalid');
    await addSubscriber(B, 'b-two@example.invalid');
    const aList = await request(app).get(api('/admin/newsletter/subscribers?limit=50')).set(auth(tok.aEditor));
    expect(aList.status, JSON.stringify(aList.body)).toBe(200);
    const aEmails = aList.body.data.items.map((i: any) => i.email);
    expect(aEmails).toEqual(expect.arrayContaining(['a-one@example.invalid', 'a-two@example.invalid', 'shared-reader@example.invalid']));
    expect(aEmails.some((e: string) => e.startsWith('b-'))).toBe(false);
    const bSearch = await request(app).get(api('/admin/newsletter/subscribers?search=a-one')).set(auth(tok.bEditor));
    expect(bSearch.body.data.items).toHaveLength(0);
    expect((await request(app).get(api('/admin/newsletter/subscribers/stats')).set(auth(tok.aEditor))).body.data.total_subscribers).toBe(3);
    expect((await request(app).get(api('/admin/newsletter/subscribers/stats')).set(auth(tok.bEditor))).body.data.total_subscribers).toBe(3);

    const aOne = aList.body.data.items.find((i: any) => i.email === 'a-one@example.invalid');
    expect((await request(app).get(api(`/admin/newsletter/subscribers/${aOne.id}`)).set(auth(tok.bEditor))).status).toBe(404);
    expect((await request(app).delete(api(`/admin/newsletter/subscribers/${aOne.id}`)).set(auth(tok.bEditor))).status).toBe(404);
    expect((await request(app).post(api(`/admin/newsletter/subscribers/${aOne.id}/resend-verification`)).set(auth(tok.bEditor))).status).toBe(404);

    // Role gates: viewers read, editors manage/export.
    expect((await request(app).get(api('/admin/newsletter/subscribers')).set(auth(tok.aViewer))).status).toBe(200);
    expect((await request(app).get(api('/admin/newsletter/subscribers/export')).set(auth(tok.aViewer))).status).toBe(403);
    expect((await request(app).post(api('/admin/newsletter/subscribers')).set(auth(tok.aViewer)).send({ email: 'v@example.invalid' })).status).toBe(403);
    const csv = await request(app).get(api('/admin/newsletter/subscribers/export')).set(auth(tok.aEditor));
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('a-one@example.invalid');
    expect(csv.text).not.toContain('b-one@example.invalid');

    // Manual add is client scoped and uses the client's sender identity.
    const sentBefore = mail.sent.length;
    const added = await request(app).post(api('/admin/newsletter/subscribers')).set(auth(tok.bEditor)).send({ email: 'a-one@example.invalid' });
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    expect(mail.sent.length).toBe(sentBefore + 1);
    expect(mail.sent.at(-1).from.name).toBe(`Synthetic bravo-${tag}`);
    expect(await count('newsletter_subscribers')).toBe(7);
    await sequelize.query("DELETE FROM newsletter_subscribers WHERE email = 'a-one@example.invalid' AND client_id = ?", { replacements: [B.id] });
  });

  it('binds unsubscribe tokens to the correct tenant and subscriber', async () => {
    const id = await addSubscriber(A, 'leaving@example.invalid');
    const token = createUnsubscribeToken(A.id, id);
    expect((await request(app).post(api(`${publicBase(B)}/unsubscribe`)).send({ token })).status).toBe(404);
    expect((await models.NewsletterSubscriber.findByPk(id)).status).toBe('subscribed');
    const forged = `v2.${B.id}.${id}.${token.split('.')[3]}`;
    expect((await request(app).post(api(`${publicBase(B)}/unsubscribe`)).send({ token: forged })).status).toBe(404);
    expect((await request(app).post(api(`${publicBase(A)}/unsubscribe`)).send({ token: forged })).status).toBe(404);
    expect((await request(app).post(api(`${publicBase(A)}/unsubscribe`)).send({ token: `v1.${id}.abc` })).status).toBe(404);
    expect((await request(app).post(api(`${publicBase(A)}/unsubscribe`)).send({ token })).status).toBe(200);
    expect((await models.NewsletterSubscriber.findByPk(id)).status).toBe('unsubscribed');
    // Another tenant's subscriber with the same numeric position is untouched.
    expect((await models.NewsletterSubscriber.count({ where: { clientId: B.id, status: 'subscribed' } }))).toBe(3);
  });

  it('isolates campaigns and rejects cross-client blogs, versions and recipients', async () => {
    const created = await request(app).post(api('/admin/newsletter/campaigns')).set(auth(tok.aEditor)).send({ blog_id: String(blog.a.id), subject: 'Alpha campaign' });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    campaign.a = created.body.data;
    expect((await request(app).post(api('/admin/newsletter/campaigns')).set(auth(tok.aEditor)).send({ blog_id: String(blog.b.id), subject: 'Cross blog' })).status).toBe(404);
    expect((await request(app).post(api('/admin/newsletter/campaigns')).set(auth(tok.aViewer)).send({ blog_id: String(blog.a.id), subject: 'Viewer' })).status).toBe(403);
    const bCreated = await request(app).post(api('/admin/newsletter/campaigns')).set(auth(tok.bEditor)).send({ blog_id: String(blog.b.id), subject: 'Bravo campaign' });
    expect(bCreated.status, JSON.stringify(bCreated.body)).toBe(201);
    campaign.b = bCreated.body.data;

    const id = campaign.a.id;
    for (const [method, path] of [['get', `/campaigns/${id}`], ['get', `/campaigns/${id}/queue-preview`], ['get', `/campaigns/${id}/delivery-diagnostics`], ['patch', `/campaigns/${id}`], ['post', `/campaigns/${id}/queue`], ['post', `/campaigns/${id}/pause`], ['post', `/campaigns/${id}/resume`], ['post', `/campaigns/${id}/cancel`], ['post', `/campaigns/${id}/retry-failed`], ['post', `/campaigns/${id}/send-test`], ['delete', `/campaigns/${id}`]] as const) {
      const response = await (request(app) as any)[method](api(`/admin/newsletter${path}`)).set(auth(tok.bEditor)).send(method === 'get' ? undefined : method === 'patch' ? { subject: 'x' } : path.endsWith('/send-test') ? { recipient_email: 'x@example.invalid' } : {});
      // Resume checks shared worker health first (503 when no worker runs), which reveals nothing about other clients.
      expect(path.endsWith('/resume') ? [404, 503] : [404], `${method} ${path}`).toContain(response.status);
    }
    expect((await request(app).get(api('/admin/newsletter/campaigns')).set(auth(tok.bEditor))).body.data.items.map((i: any) => String(i.id))).not.toContain(String(id));
    expect((await request(app).get(api('/admin/newsletter/campaigns/stats')).set(auth(tok.aEditor))).body.data.total_campaigns).toBe(1);
    expect((await request(app).post(api(`/admin/newsletter/campaigns/${id}/queue`)).set(auth(tok.aViewer))).status).toBe(403);

    // The database itself refuses a delivery that mixes a campaign of one client with a subscriber of another.
    const bSub = await models.NewsletterSubscriber.findOne({ where: { clientId: B.id } });
    await expect(models.NewsletterDelivery.create({ clientId: A.id, campaignId: id, subscriberId: String(bSub.id), status: 'pending' })).rejects.toThrow();
    await expect(models.NewsletterDelivery.create({ clientId: B.id, campaignId: id, subscriberId: String(bSub.id), status: 'pending' })).rejects.toThrow();

    // Test emails use the tenant identity and a disabled unsubscribe link.
    const before = mail.sent.length;
    expect((await request(app).post(api(`/admin/newsletter/campaigns/${id}/send-test`)).set(auth(tok.aEditor)).send({ recipient_email: 'qa@example.invalid' })).status).toBe(200);
    const testMail = mail.sent[before];
    expect(testMail.from.name).toBe(`Synthetic alpha-${tag}`);
    expect(testMail.text).toContain('https://alpha.example/blog/');
    expect(`${testMail.html}${testMail.text}`).not.toMatch(/Pixel Eye|pixeleye/i);
  });

  it('selects only the client\'s own recipients when queueing and sends exactly once with tenant sender, links and unsubscribe', async () => {
    const preview = await request(app).get(api(`/admin/newsletter/campaigns/${campaign.a.id}/queue-preview`)).set(auth(tok.aEditor));
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    expect(preview.body.data.eligible_recipient_count).toBe(3); // shared-reader, a-one, a-two (leaving@ already unsubscribed)
    expect((await request(app).post(api(`/admin/newsletter/campaigns/${campaign.a.id}/queue`)).set(auth(tok.aEditor))).status).toBe(200);
    expect((await request(app).post(api(`/admin/newsletter/campaigns/${campaign.b.id}/queue`)).set(auth(tok.bEditor))).status).toBe(200);
    const deliveries = await sequelize.query('SELECT d.client_id, c.client_id AS campaign_client, s.client_id AS subscriber_client FROM newsletter_deliveries d JOIN newsletter_campaigns c ON c.id = d.campaign_id JOIN newsletter_subscribers s ON s.id = d.subscriber_id', { type: 'SELECT' });
    expect(deliveries).toHaveLength(6);
    expect(deliveries.every((d: any) => String(d.client_id) === String(d.campaign_client) && String(d.client_id) === String(d.subscriber_client))).toBe(true);

    const sentBefore = mail.sent.length;
    await drain();
    const batch = mail.sent.slice(sentBefore);
    expect(batch).toHaveLength(6);
    const aRecipients = ['shared-reader@example.invalid', 'a-one@example.invalid', 'a-two@example.invalid'];
    const bRecipients = ['shared-reader@example.invalid', 'b-one@example.invalid', 'b-two@example.invalid'];
    const toA = batch.filter((m) => m.from.name === `Synthetic alpha-${tag}`);
    const toB = batch.filter((m) => m.from.name === `Synthetic bravo-${tag}`);
    expect(toA.map((m) => m.to).sort()).toEqual([...aRecipients].sort());
    expect(toB.map((m) => m.to).sort()).toEqual([...bRecipients].sort());
    for (const message of toA) {
      expect(message.text).toContain('https://alpha.example/blog/');
      expect(message.text).toContain(`https://alpha.example/newsletter/unsubscribe?client_public_id=${A.pid}&token=v2.` + A.id + '.');
      expect(message.text).not.toContain('bravo.example');
    }
    for (const message of toB) {
      expect(message.text).toContain(`https://bravo.example/newsletter/unsubscribe?client_public_id=${B.pid}&token=v2.` + B.id + '.');
      expect(message.text).not.toContain('alpha.example');
    }
    expect(batch.every((m) => !/Pixel Eye|pixeleye/i.test(`${m.html}${m.text}`))).toBe(true);
    expect(new Set(batch.map((m) => m.messageId)).size).toBe(6);

    // Duplicate prevention: another worker pass sends nothing, and the statuses are final.
    await drain();
    expect(mail.sent.length).toBe(sentBefore + 6);
    const statuses = await sequelize.query('SELECT status, COUNT(*) AS c FROM newsletter_deliveries GROUP BY status', { type: 'SELECT' });
    expect(statuses).toEqual([{ status: 'sent', c: 6 }]);
    expect((await request(app).get(api(`/admin/newsletter/campaigns/${campaign.a.id}`)).set(auth(tok.aEditor))).body.data).toMatchObject({ status: 'completed', sent_count: 3 });
    expect((await request(app).get(api(`/admin/newsletter/campaigns/${campaign.b.id}`)).set(auth(tok.bEditor))).body.data).toMatchObject({ status: 'completed', sent_count: 3 });

    // The unsubscribe link delivered to a tenant recipient works only for that tenant.
    const aLink = /token=(v2\.[^\s&]+)/.exec(toA[0].text)![1]!;
    expect((await request(app).post(api(`${publicBase(B)}/unsubscribe`)).send({ token: decodeURIComponent(aLink) })).status).toBe(404);
  });

  it('keeps deliveries of inactive clients untouched and fails closed when sender configuration is removed', async () => {
    const second = await request(app).post(api('/admin/newsletter/campaigns')).set(auth(tok.bEditor)).send({ blog_id: String(blog.b.id), subject: 'Bravo second' });
    expect(second.status).toBe(201);
    expect((await request(app).post(api(`/admin/newsletter/campaigns/${second.body.data.id}/queue`)).set(auth(tok.bEditor))).status).toBe(200);
    await models.Client.update({ status: 'inactive' }, { where: { publicId: B.pid } });
    const before = mail.sent.length;
    await drain();
    expect(mail.sent.length).toBe(before);
    const pending = await sequelize.query('SELECT status FROM newsletter_deliveries WHERE campaign_id = ?', { replacements: [second.body.data.id], type: 'SELECT' });
    expect(pending.every((d: any) => d.status === 'pending')).toBe(true);
    // The admin API refuses an inactive workspace too.
    expect((await request(app).get(api('/admin/newsletter/campaigns')).set(auth(tok.bEditor))).status).toBeGreaterThanOrEqual(403);
    await models.Client.update({ status: 'active' }, { where: { publicId: B.pid } });

    // Missing sender configuration blocks sending (retry later), never falls back to another identity.
    await models.SystemSetting.destroy({ where: { clientId: B.id, settingKey: 'website_url' } });
    await drain();
    expect(mail.sent.length).toBe(before);
    const blocked = await sequelize.query('SELECT status, last_error_code FROM newsletter_deliveries WHERE campaign_id = ?', { replacements: [second.body.data.id], type: 'SELECT' });
    expect(blocked.every((d: any) => d.status === 'retry_pending' && d.last_error_code === 'NEWSLETTER_SENDER_NOT_CONFIGURED')).toBe(true);
    expect((await request(app).post(api('/admin/newsletter/subscribers')).set(auth(tok.bEditor)).send({ email: 'nope@example.invalid' })).status).toBe(503);
    await models.SystemSetting.create({ clientId: B.id, settingKey: 'website_url', settingValue: 'https://bravo.example', settingGroup: 'general', isPublic: true });
  });

  it('exposes tenant newsletter metrics and restricts worker health to the platform', async () => {
    const a = await request(app).get(api('/dashboard/stats')).set(auth(tok.aEditor));
    const b = await request(app).get(api('/dashboard/stats')).set(auth(tok.bEditor));
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(a.body.data.insights.newsletter.subscribers.total).toBe(4);
    expect(a.body.data.insights.newsletter.subscribers.unsubscribed).toBe(1);
    expect(a.body.data.insights.newsletter.campaigns.total).toBe(1);
    expect(a.body.data.insights.newsletter.deliveries.sent).toBe(3);
    expect(b.body.data.insights.newsletter.campaigns.total).toBe(2);
    expect(b.body.data.insights.newsletter.deliveries.sent).toBe(3);
    expect(JSON.stringify(a.body.data.insights.newsletter.worker)).not.toMatch(/worker_instance|latest_worker":\{/);
    expect(a.body.data.insights.recent_campaigns.map((c: any) => c.subject)).toEqual(['Alpha campaign']);

    expect((await request(app).get(api('/admin/newsletter/worker-health')).set(auth(tok.aEditor))).status).toBe(403);
    expect((await request(app).get(api('/admin/newsletter/worker-health')).set(auth(tok.super))).status).toBe(200);
    expect((await request(app).get(api('/admin/newsletter/subscribers'))).status).toBe(401);
  });

  it('records client-scoped audit rows for newsletter actions', async () => {
    const rows = await sequelize.query("SELECT action, client_id FROM audit_logs WHERE id > ? AND action LIKE 'CAMPAIGN_%'", { replacements: [baseline.audit], type: 'SELECT' });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r: any) => r.client_id !== null)).toBe(true);
  });
});
