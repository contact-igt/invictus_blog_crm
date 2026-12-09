import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { configureTestEnvironment, createTestDatabaseGuard } from './helpers/test-database.js';

// Opt-in: runs ONLY against the isolated test database (invictus_blog_crm_test) with MOCKED SMTP and MOCKED R2 storage.
//   RUN_DB_INTEGRITY=1 npx vitest run tests/phase5-settings-recovery.integration.test.ts
const enabled = process.env.RUN_DB_INTEGRITY === '1';
const PASSWORD = 'Synthetic-Pass-1234!';

vi.mock('../src/services/integrations/mail.service.js', async (importOriginal) => {
  const original = await importOriginal<any>();
  return { ...original, isMailConfigured: () => true, verifyMailConnection: async () => undefined, createMailTransporter: () => ({ sendMail: async () => ({ messageId: '<mock@mock.invalid>' }) }) };
});
vi.mock('../src/services/integrations/cloudflare.service.js', async (importOriginal) => {
  const original = await importOriginal<any>();
  return {
    ...original,
    getR2Configuration: () => ({ configured: true, bucketName: 'mock-bucket', objectPrefix: 'mock', region: 'auto', endpoint: 'https://mock.invalid', publicBaseUrl: 'https://mock.invalid' }),
    buildR2PublicUrl: (key: string) => `https://mock.invalid/${key}`,
    uploadR2Object: async (input: any) => ({ key: input.key, bucket: 'mock-bucket', url: `https://mock.invalid/${input.key}`, contentType: input.contentType, cacheControl: 'none' }),
    deleteR2Objects: async () => undefined,
    verifyR2ObjectsExist: async () => true
  };
});

type Json = any;
const guard = createTestDatabaseGuard();

(enabled ? describe : describe.skip)('Phase 5 client settings, branding and account recovery (isolated test database)', () => {
  let app: Express;
  let prefix: string;
  let sequelize: any;
  let models: any;
  let png: Buffer;
  let getNewsletterTenantConfig: (clientId: string) => Promise<any>;
  const tag = Math.random().toString(36).slice(2, 8);
  const S = { email: `super-${tag}@example.invalid`, password: PASSWORD, token: '' };
  let A: { id: string; pid: string }, B: { id: string; pid: string }, C: { id: string; pid: string };
  const tok: Record<string, string> = {};
  const people: Record<string, { id: string; email: string }> = {};
  const media: Record<string, string> = {};

  const api = (path: string) => `${prefix}${path}`;
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function loginRaw(email: string, password: string) {
    return request(app).post(api('/auth/login')).send({ email, password });
  }
  async function login(email: string, password: string): Promise<string> {
    const response = await loginRaw(email, password);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return response.body.data.access_token;
  }
  async function createClient(slug: string, status: 'active' | 'pending' = 'active') {
    const response = await request(app).post(api('/platform/clients')).set(auth(S.token)).send({ client_name: `Synthetic ${slug}`, client_slug: slug, initial_status: status });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    const publicId = response.body.data.client.public_id as string;
    const row = await models.Client.findOne({ where: { publicId } });
    return { id: String(row.id), pid: publicId };
  }
  async function createPerson(name: string, memberships: Array<{ client_public_id: string; role: string }>): Promise<string> {
    const email = `${name}-${tag}@example.invalid`;
    const created = await request(app).post(api('/platform/users')).set(auth(S.token)).send({ name, email, memberships });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    people[name] = { id: created.body.data.user.id, email };
    const temp = created.body.data.temporary_password as string;
    const first = await login(email, temp);
    const changed = await request(app).patch(api('/auth/change-password')).set(auth(first)).send({ current_password: temp, new_password: PASSWORD });
    expect(changed.status).toBe(200);
    return login(email, PASSWORD);
  }
  async function select(token: string, client: { pid: string }) {
    const response = await request(app).post(api('/auth/workspace/select')).set(auth(token)).send({ client_public_id: client.pid });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
  }
  async function upload(token: string): Promise<string> {
    const response = await request(app).post(api('/media/assets')).set(auth(token)).field('purpose', 'content').field('alt_text', 'Synthetic alt').attach('file', png, { filename: 's.png', contentType: 'image/png' });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    return String(response.body.data.id);
  }
  const patchSettings = (token: string, body: Json) => request(app).patch(api('/settings')).set(auth(token)).send(body);
  const getSettings = (token: string) => request(app).get(api('/settings')).set(auth(token));
  const publicSettings = (client: { pid: string }) => request(app).get(api(`/public/clients/${client.pid}/settings`));

  beforeAll(async () => {
    configureTestEnvironment();
    await guard.verify();
    await guard.reset();
    process.env.AUTH_MAX_FAILED_ATTEMPTS = '20';
    const { env } = await import('../src/config/environment.js');
    if (env.DB_NAME !== 'invictus_blog_crm_test') throw new Error('Refusing to run against anything but the isolated test database');
    prefix = env.API_PREFIX;
    ({ sequelize } = await import('../src/config/database.js'));
    models = {
      ...(await import('../src/modules/auth/index.js')),
      ...(await import('../src/database/tables/clients.table.js')),
      ...(await import('../src/database/tables/system-settings.table.js')),
      ...(await import('../src/database/tables/media-assets.table.js')),
      ...(await import('../src/database/tables/admin-user-clients.table.js')),
      ...(await import('../src/database/tables/newsletter-delivery.table.js'))
    };
    ({ getNewsletterTenantConfig } = await import('../src/modules/newsletters/newsletter-tenant.service.js'));
    const { provisionPlatformSuperAdmin } = await import('../src/services/security/super-admin-setup.service.js');
    const sharp = (await import('sharp')).default;
    png = await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 10, g: 120, b: 200 } } }).png().toBuffer();
    const { createApp } = await import('../src/app.js');
    app = createApp(async () => undefined, 10_000);

    await provisionPlatformSuperAdmin({ name: 'Synthetic Super', email: S.email, password: S.password }, { allowAdditional: true });
    S.token = await login(S.email, S.password);
    A = await createClient(`alpha-${tag}`);
    B = await createClient(`bravo-${tag}`);
    C = await createClient(`charlie-${tag}`);
    tok.aAdmin = await createPerson('a-admin', [{ client_public_id: A.pid, role: 'client_admin' }]);
    tok.aEditor = await createPerson('a-editor', [{ client_public_id: A.pid, role: 'editor' }]);
    tok.aAuthor = await createPerson('a-author', [{ client_public_id: A.pid, role: 'author' }]);
    tok.aViewer = await createPerson('a-viewer', [{ client_public_id: A.pid, role: 'viewer' }]);
    tok.bAdmin = await createPerson('b-admin', [{ client_public_id: B.pid, role: 'client_admin' }]);
    for (const token of ['aAdmin', 'aEditor', 'aAuthor', 'aViewer']) await select(tok[token]!, A);
    await select(tok.bAdmin!, B);
    media.a = await upload(tok.aAdmin!);
    media.b = await upload(tok.bAdmin!);
  }, 180_000);

  afterAll(async () => {
    try {
      if (guard.verified) await guard.reset();
    } finally {
      await sequelize?.close();
      await guard.close();
    }
  });

  it('lets only Client Admins and Super Admins modify settings; everyone with settings access can read', async () => {
    for (const role of ['aEditor', 'aAuthor', 'aViewer']) {
      expect((await patchSettings(tok[role]!, { blog_display_title: 'Nope' })).status, role).toBe(403);
      expect((await getSettings(tok[role]!)).status, role).toBe(200);
    }
    const ok = await patchSettings(tok.aAdmin!, {
      client_display_name: 'Alpha Clinic', blog_display_title: 'Alpha Journal', blog_description: 'Alpha notes', website_url: 'https://alpha.example/',
      primary_theme_colour: '#AA00BB', secondary_theme_colour: '#112233', appearance: 'dark',
      public_contact_information: { email: 'hello@alpha.example', phone: '+1 555 0100' },
      newsletter_sender_display_name: 'Alpha Newsletter', newsletter_reply_to_email: 'Reply@Alpha.example'
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.data.settings).toMatchObject({ website_url: 'https://alpha.example', primary_theme_colour: '#aa00bb', newsletter_reply_to_email: 'reply@alpha.example' });
    const viaSuper = await request(app).patch(api('/settings')).set(auth(S.token)).send({ client_display_name: 'x' });
    expect(viaSuper.status, 'a Super Admin without a selected workspace has no tenant context').toBe(403);
    await select(S.token, A);
    expect((await request(app).patch(api('/settings')).set(auth(S.token)).send({ blog_description: 'Alpha notes (super)' })).status).toBe(200);
    expect((await getSettings(tok.aViewer!)).body.data.settings.blog_description).toBe('Alpha notes (super)');
    const audit = await models.AuditLog.findAll({ where: { action: 'CLIENT_SETTINGS_UPDATED', clientId: A.id } });
    expect(audit.length).toBeGreaterThanOrEqual(2);
  });

  // Client creation seeds only the neutral brand defaults; nothing written for client A may ever appear on client B.
  async function expectOnlyNeutralDefaults(clientId: string) {
    const keys = (await models.SystemSetting.findAll({ where: { clientId }, raw: true })).map((r: { settingKey: string }) => r.settingKey).sort();
    expect(keys).toEqual(['appearance', 'primary_theme_colour', 'secondary_theme_colour']);
  }

  it('isolates settings per client and ignores any client selector in the request', async () => {
    const b = await getSettings(tok.bAdmin!);
    expect(b.body.data.settings.client_display_name).toBeNull();
    expect(b.body.data.settings.blog_display_title).toBeNull();
    expect((await patchSettings(tok.aAdmin!, { client_id: B.id, blog_display_title: 'Hijack' })).status).toBe(422);
    expect((await request(app).patch(api(`/settings?client_public_id=${B.pid}`)).set(auth(tok.aAdmin!)).send({ blog_display_title: 'Alpha Journal' })).status).toBe(200);
    expect((await getSettings(tok.bAdmin!)).body.data.settings.blog_display_title).toBeNull();
    expect((await request(app).get(api('/settings'))).status).toBe(401);
    await expectOnlyNeutralDefaults(B.id);
  });

  it('validates types strictly and rejects anything outside the allowlist', async () => {
    const bad = [
      { primary_theme_colour: 'red' }, { appearance: 'neon' }, { website_url: 'javascript:alert(1)' }, { website_url: 'https://user:pw@alpha.example' },
      { newsletter_reply_to_email: 'not-an-email' }, { blog_display_title: '<script>x</script>' }, { public_contact_information: { website: 'x' } },
      { smtp_password: 'secret' }, { r2_secret_access_key: 'secret' }, { logo_media_id: 'abc' }, {}
    ];
    for (const body of bad) expect((await patchSettings(tok.aAdmin!, body)).status, JSON.stringify(body)).toBe(422);
    expect((await patchSettings(tok.aAdmin!, { logo_media_id: '99999999' })).status).toBe(422);
  });

  it('accepts logo and favicon only from the same client media library', async () => {
    const cross = await patchSettings(tok.aAdmin!, { logo_media_id: media.b });
    expect(cross.status, JSON.stringify(cross.body)).toBe(422);
    expect((await patchSettings(tok.aAdmin!, { favicon_media_id: media.b })).status).toBe(422);
    const own = await patchSettings(tok.aAdmin!, { logo_media_id: media.a, favicon_media_id: media.a });
    expect(own.status, JSON.stringify(own.body)).toBe(200);
    await expectOnlyNeutralDefaults(B.id);
    await models.MediaAsset.update({ status: 'trashed' }, { where: { id: media.a } });
    expect((await publicSettings(A)).body.data.logo_url).toBeNull();
    await models.MediaAsset.update({ status: 'active' }, { where: { id: media.a } });
    expect((await publicSettings(A)).body.data.logo_url).toMatch(/^https:\/\/mock\.invalid\//);
  });

  it('exposes only approved public settings through the public client resolver', async () => {
    await models.SystemSetting.create({ clientId: A.id, settingKey: 'internal_note', settingValue: 'private', settingGroup: 'internal', isPublic: true });
    await models.SystemSetting.create({ clientId: A.id, settingKey: 'smtp_password', settingValue: 'private', settingGroup: 'internal', isPublic: true });
    const response = await publicSettings(A);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(Object.keys(response.body.data).sort()).toEqual([
      'appearance', 'blog_description', 'blog_display_title', 'client_display_name', 'favicon_url', 'logo_url', 'primary_theme_colour',
      'public_contact_information', 'secondary_theme_colour', 'website_url'
    ]);
    expect(response.body.data).toMatchObject({ client_display_name: `Synthetic alpha-${tag}`, blog_display_title: `Synthetic alpha-${tag} Blog`, appearance: 'dark', website_url: 'https://alpha.example' });
    const text = JSON.stringify(response.body);
    for (const secret of ['private', 'reply@alpha.example', 'Alpha Newsletter', 'internal_note', 'smtp']) expect(text).not.toContain(secret);
    const header = await request(app).get(api('/public/settings')).set('X-Client-Public-Id', A.pid);
    expect(header.body.data.client_display_name).toBe(`Synthetic alpha-${tag}`);
    expect((await request(app).get(api('/public/settings'))).status).toBe(400);
    expect((await request(app).get(api('/public/clients/00000000-0000-4000-8000-000000000000/settings'))).status).toBe(404);
  });

  it('serves safe platform-neutral defaults without any default client or Pixel Eye values', async () => {
    const response = await publicSettings(C);
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ client_display_name: 'Synthetic ' + `charlie-${tag}`, appearance: 'light', primary_theme_colour: '#1f2937', logo_url: null, favicon_url: null, website_url: null });
    expect(JSON.stringify(response.body)).not.toMatch(/pixel ?eye/i);
    const pending = await createClient(`delta-${tag}`, 'pending');
    expect((await publicSettings(pending)).status).toBe(404);
  });

  it('resolves newsletter branding per client from the settings APIs without sending anything', async () => {
    const a = await getNewsletterTenantConfig(A.id);
    expect(a).toMatchObject({ senderName: `Synthetic alpha-${tag}`, replyTo: 'reply@alpha.example', websiteUrl: 'https://alpha.example', clientPublicId: A.pid });
    expect(a.brand.logoUrl).toMatch(/^https:\/\/mock\.invalid\//);
    expect(a.fromEmail).toBe(process.env.MAIL_FROM_EMAIL ?? a.fromEmail);
    await expect(getNewsletterTenantConfig(B.id)).rejects.toMatchObject({ statusCode: 503 });
    expect((await patchSettings(tok.bAdmin!, { newsletter_sender_display_name: 'Bravo Labs', website_url: 'https://bravo.example' })).status).toBe(200);
    const b = await getNewsletterTenantConfig(B.id);
    expect(b).toMatchObject({ senderName: `Synthetic bravo-${tag}`, replyTo: null, websiteUrl: 'https://bravo.example', clientPublicId: B.pid });
    expect(b.brand.logoUrl).toBeNull();
    expect(a.brand.logoUrl).not.toBe(b.brand.logoUrl);
    expect(await models.NewsletterDelivery.count()).toBe(0);
  });

  it('lets only the Super Admin recover a client user: temporary password, forced change, sessions revoked, audited without credentials', async () => {
    const target = people['a-editor']!;
    expect((await getSettings(tok.aEditor!)).status).toBe(200);
    const denied = await request(app).post(api(`/platform/users/${target.id}/password-recovery`)).set(auth(tok.aAdmin!));
    expect(denied.status, 'a Client Admin must not recover accounts').toBe(403);
    expect((await request(app).post(api(`/platform/users/${target.id}/password-recovery`))).status).toBe(401);

    const recovered = await request(app).post(api(`/platform/users/${target.id}/password-recovery`)).set(auth(S.token));
    expect(recovered.status, JSON.stringify(recovered.body)).toBe(200);
    expect(recovered.headers['cache-control']).toContain('no-store');
    const temp = recovered.body.data.temporary_password as string;
    expect(temp.length).toBeGreaterThanOrEqual(20);
    expect(JSON.stringify(recovered.body.data.user)).not.toMatch(/hash|password"/i);

    expect((await getSettings(tok.aEditor!)).status, 'existing sessions are revoked').toBe(401);
    expect((await loginRaw(target.email, PASSWORD)).status, 'the old password stops working').toBe(401);
    const first = await loginRaw(target.email, temp);
    expect(first.status).toBe(200);
    expect(first.body.data.admin.passwordChangeRequired).toBe(true);
    const blocked = await request(app).get(api('/workspace/context')).set(auth(first.body.data.access_token));
    expect(blocked.status).toBe(403);
    expect(blocked.body.data.code).toBe('PASSWORD_CHANGE_REQUIRED');
    expect((await getSettings(first.body.data.access_token)).status).toBe(403);
    const changed = await request(app).patch(api('/auth/change-password')).set(auth(first.body.data.access_token)).send({ current_password: temp, new_password: 'Recovered-Pass-5678!' });
    expect(changed.status).toBe(200);

    const rows = await models.AuditLog.findAll({ where: { action: 'ADMIN_USER_PASSWORD_RECOVERED' } });
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0].toJSON())).not.toContain(temp);
    expect(await models.AdminUserClient.count({ where: { adminUserId: target.id, role: 'editor' } })).toBe(1);
  });

  it('cannot be used to escalate: Super Admin, self, memberless and blocked accounts are refused', async () => {
    const superRow = await models.AdminUser.findOne({ where: { email: S.email } });
    const onSuper = await request(app).post(api(`/platform/users/${superRow.id}/password-recovery`)).set(auth(S.token));
    expect(onSuper.status).toBe(403);
    expect(onSuper.body.data.code).toBe('PLATFORM_ACCOUNT_PROTECTED');
    expect((await loginRaw(S.email, S.password)).status).toBe(200);
    const memberless = await models.AdminUser.create({ name: 'No Membership', email: `none-${tag}@example.invalid`, passwordHash: 'x', role: 'viewer', status: 'active', lockedUntil: null, lastLoginAt: null, passwordChangedAt: new Date() });
    expect((await request(app).post(api(`/platform/users/${memberless.id}/password-recovery`)).set(auth(S.token))).status).toBe(409);
    const blockedUser = people['a-author']!;
    await models.AdminUser.update({ status: 'blocked' }, { where: { id: blockedUser.id } });
    expect((await request(app).post(api(`/platform/users/${blockedUser.id}/password-recovery`)).set(auth(S.token))).status).toBe(409);
    expect((await request(app).post(api('/platform/users/999999999/password-recovery')).set(auth(S.token))).status).toBe(404);
    expect((await request(app).post(api('/platform/users/abc/password-recovery')).set(auth(S.token))).status).toBe(422);
  });
});
