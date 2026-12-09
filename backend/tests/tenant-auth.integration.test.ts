import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';

// Opt-in: exercises the real local MariaDB through the real Express app with synthetic fixtures only.
//   RUN_DB_INTEGRITY=1 npx vitest run tests/tenant-auth.integration.test.ts
// Refuses to run unless every touched table is empty beforehand, and empties them again afterwards.
const enabled = process.env.RUN_DB_INTEGRITY === '1';
const PASSWORD = 'Synthetic-Pass-1234!';
const tables = ['audit_logs', 'admin_sessions', 'admin_user_clients', 'system_settings', 'clients', 'admin_users'];

type Json = any;
interface Login { token: string; refresh: string; body: Json }
interface Person { id: string; email: string; password: string }

(enabled ? describe : describe.skip)('tenant authentication and authorization (synthetic fixtures)', () => {
  let app: Express;
  let prefix: string;
  let sequelize: any;
  let models: any;
  let provisionPlatformSuperAdmin: any;
  let signAccessToken: any;
  const tag = Math.random().toString(36).slice(2, 8);
  let toggle = 0;
  let S: Person;
  let A: { id: string; pid: string }, B: { id: string; pid: string }, C: { id: string; pid: string };

  const api = (path: string) => `${prefix}${path}`;
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const authBase = () => (toggle++ % 2 === 0 ? '/auth' : '/admin/auth');
  const count = async (table: string) => Number((await sequelize.query(`SELECT COUNT(*) AS c FROM \`${table}\``, { type: 'SELECT' }))[0].c);
  const audits = async (where: Record<string, unknown>) => models.AuditLog.findAll({ where, raw: true });

  async function login(email: string, password: string): Promise<Login> {
    const response = await request(app).post(api(`${authBase()}/login`)).send({ email, password });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const cookie = (response.headers['set-cookie'] as unknown as string[] | undefined)?.find((c) => c.startsWith('pe_refresh_token=')) ?? '';
    return { token: response.body.data.access_token, refresh: decodeURIComponent(cookie.split(';')[0]!.split('=')[1] ?? ''), body: response.body.data };
  }
  const refresh = (token: string) => request(app).post(api('/auth/refresh')).send({ refresh_token: token });
  const select = (token: string, pid: string) => request(app).post(api('/auth/workspace/select')).set(auth(token)).send({ client_public_id: pid });
  const context = (token: string) => request(app).get(api('/workspace/context')).set(auth(token));

  async function createClient(token: string, slug: string, extra: Record<string, unknown> = {}) {
    const response = await request(app).post(api('/platform/clients')).set(auth(token)).send({ client_name: `Synthetic ${slug}`, client_slug: slug, initial_status: 'active', ...extra });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    const publicId = response.body.data.client.public_id as string;
    const row = await models.Client.findOne({ where: { publicId } });
    return { id: String(row.id), pid: publicId };
  }

  // Creates the identity through the API, then completes the forced first-login password change.
  async function createPerson(name: string, memberships: Array<{ client_public_id: string; role: string }>): Promise<Person> {
    const superLogin = await login(S.email, S.password);
    const email = `${name}-${tag}@example.invalid`;
    const created = await request(app).post(api('/platform/users')).set(auth(superLogin.token)).send({ name, email, memberships });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const temp = created.body.data.temporary_password as string;
    const first = await login(email, temp);
    expect(first.body.admin.passwordChangeRequired).toBe(true);
    const blocked = await context(first.token);
    expect(blocked.status).toBe(403);
    expect(blocked.body.data.code).toBe('PASSWORD_CHANGE_REQUIRED');
    const changed = await request(app).patch(api('/auth/change-password')).set(auth(first.token)).send({ current_password: temp, new_password: PASSWORD });
    expect(changed.status).toBe(200);
    return { id: created.body.data.user.id, email, password: PASSWORD };
  }

  beforeAll(async () => {
    process.loadEnvFile('.env');
    process.env.AUTH_MAX_FAILED_ATTEMPTS = '20';
    const { env } = await import('../src/config/environment.js');
    if (env.APP_STAGE !== 'local' || env.DB_NAME !== 'invictus_blog_crm' || !['localhost', '127.0.0.1'].includes(env.DB_HOST)) throw new Error('Refusing to run against an unexpected database');
    prefix = env.API_PREFIX;
    ({ sequelize } = await import('../src/config/database.js'));
    models = {
      ...(await import('../src/modules/auth/index.js')),
      ...(await import('../src/database/tables/clients.table.js')),
      ...(await import('../src/database/tables/admin-user-clients.table.js')),
      ...(await import('../src/database/tables/system-settings.table.js'))
    };
    ({ provisionPlatformSuperAdmin } = await import('../src/services/security/super-admin-setup.service.js'));
    ({ signAccessToken } = await import('../src/services/security/jwt.service.js'));
    const { createApp } = await import('../src/app.js');
    app = createApp(async () => undefined, 10_000);
    for (const table of tables) expect(await count(table), `${table} must be empty before running`).toBe(0);

    S = { id: '', email: `super-${tag}@example.invalid`, password: PASSWORD };
    const created = await provisionPlatformSuperAdmin({ name: 'Synthetic Super', email: S.email, password: S.password });
    S.id = created.adminUserId;
    const token = (await login(S.email, S.password)).token;
    A = await createClient(token, `alpha-${tag}`);
    B = await createClient(token, `bravo-${tag}`);
    C = await createClient(token, `charlie-${tag}`);
  }, 60_000);

  afterAll(async () => {
    if (!sequelize) return;
    await sequelize.query('SET FOREIGN_KEY_CHECKS = 0');
    for (const table of tables) await sequelize.query(`DELETE FROM \`${table}\``);
    await sequelize.query('SET FOREIGN_KEY_CHECKS = 1');
    for (const table of tables) expect(await count(table), `${table} must be empty afterwards`).toBe(0);
    await sequelize.close();
  });

  it('provisions the Super Admin idempotently without elevating or overwriting', async () => {
    expect(await provisionPlatformSuperAdmin({ name: 'x', email: S.email, password: 'Another-Pass-9876!' })).toMatchObject({ status: 'already_exists', adminUserId: S.id });
    await login(S.email, S.password); // original password is unchanged
    await expect(provisionPlatformSuperAdmin({ name: 'Other', email: `other-${tag}@example.invalid`, password: PASSWORD })).rejects.toThrow(/already exists/);
    await expect(provisionPlatformSuperAdmin({ name: 'Weak', email: `weak-${tag}@example.invalid`, password: 'short' }, { allowAdditional: true })).rejects.toThrow();
    const rows = await audits({ action: 'PLATFORM_SUPER_ADMIN_PROVISIONED' });
    expect(rows).toHaveLength(1);
    expect(rows[0].clientId).toBeNull();
  });

  it('authenticates the Super Admin into platform mode without any membership', async () => {
    const s = await login(S.email, S.password);
    expect(s.body.workspace.mode).toBe('platform');
    expect(s.body.workspace.active_workspace).toBeNull();
    expect(JSON.stringify(s.body)).not.toMatch(/password_hash|scrypt\$/);
    expect((await request(app).get(api('/platform/clients')).set(auth(s.token))).status).toBe(200);
    const noWorkspace = await context(s.token);
    expect(noWorkspace.status).toBe(403);
    expect(noWorkspace.body.data.code).toBe('WORKSPACE_REQUIRED');
  });

  it('lets the Super Admin select, switch and clear workspaces with correctly scoped audit rows', async () => {
    const s = await login(S.email, S.password);
    expect((await select(s.token, A.pid)).status).toBe(200);
    expect((await context(s.token)).body.data.tenant_role).toBe('platform_super_admin');
    expect((await select(s.token, B.pid)).status).toBe(200);
    expect((await request(app).delete(api('/auth/workspace')).set(auth(s.token))).status).toBe(200);
    expect((await context(s.token)).status).toBe(403);
    expect(await audits({ action: 'WORKSPACE_SELECTED', clientId: A.id })).not.toHaveLength(0);
    expect(await audits({ action: 'WORKSPACE_SWITCHED', clientId: B.id })).toHaveLength(1);
    expect(await audits({ action: 'WORKSPACE_CLEARED', clientId: B.id })).toHaveLength(1);
  });

  it('auto-selects a single membership and derives role and tenant server-side', async () => {
    const u = await createPerson('single', [{ client_public_id: A.pid, role: 'editor' }]);
    const l = await login(u.email, u.password);
    expect(l.body.workspace.mode).toBe('selected');
    const ctx = await context(l.token);
    expect(ctx.status).toBe(200);
    expect(ctx.body.data.client.public_id).toBe(A.pid);
    expect(ctx.body.data.tenant_role).toBe('editor');
    expect(ctx.body.data.capabilities).toContain('blog:publish');
    expect(ctx.body.data.capabilities).not.toContain('settings:manage');

    // Manipulated identifiers are ignored or rejected.
    const spoof = await request(app).get(api(`/workspace/context?client_id=${B.id}&role=client_admin`)).set({ ...auth(l.token), 'X-Client-Id': B.id });
    expect(spoof.body.data.client.public_id).toBe(A.pid);
    expect(spoof.body.data.tenant_role).toBe('editor');
    const mismatch = await request(app).get(api('/workspace/context')).set({ ...auth(l.token), 'X-Workspace-Id': B.pid });
    expect(mismatch.status).toBe(409);
    expect(mismatch.body.data.code).toBe('WORKSPACE_MISMATCH');
    const strict = await request(app).post(api('/auth/workspace/select')).set(auth(l.token)).send({ client_public_id: A.pid, client_id: B.id, role: 'client_admin' });
    expect(strict.status).toBe(422);
    expect((await select(l.token, B.pid)).status).toBe(403);
    expect((await context(l.token)).body.data.client.public_id).toBe(A.pid);

    // Valid signature but a forged role claim: the role is read from the database, not the token.
    const forged = signAccessToken({ sub: u.id, role: 'super_admin', session_id: l.body.admin.sessionId, token_type: 'access' });
    expect((await request(app).get(api('/platform/clients')).set(auth(forged))).status).toBe(403);
    expect((await request(app).get(api('/platform/clients')).set(auth(`${l.token}x`))).status).toBe(401);
    expect((await request(app).get(api('/platform/clients'))).status).toBe(401);
  });

  it('requires selection for multiple memberships and rejects unauthorized workspaces', async () => {
    const u = await createPerson('multi', [{ client_public_id: A.pid, role: 'viewer' }, { client_public_id: B.pid, role: 'author' }]);
    const l = await login(u.email, u.password);
    expect(l.body.workspace.mode).toBe('selection_required');
    expect(l.body.workspace.available_workspaces).toHaveLength(2);
    expect(JSON.stringify(l.body.workspace)).not.toContain(C.pid);
    expect((await context(l.token)).status).toBe(403);
    expect((await select(l.token, A.pid)).status).toBe(200);
    expect((await context(l.token)).body.data.tenant_role).toBe('viewer');
    expect((await select(l.token, B.pid)).status).toBe(200);
    expect((await context(l.token)).body.data.tenant_role).toBe('author');
    const denied = await select(l.token, C.pid);
    const unknown = await select(l.token, '00000000-0000-4000-8000-000000000000');
    expect(denied.status).toBe(403);
    expect(unknown.status).toBe(403);
    expect(unknown.body.message).toBe(denied.body.message);
    expect(await audits({ action: 'WORKSPACE_SELECTION_DENIED', adminUserId: u.id })).toHaveLength(2);
    expect((await context(l.token)).body.data.client.public_id).toBe(B.pid);

    // Two sessions of one user are isolated from each other.
    const other = await login(u.email, u.password);
    expect((await context(other.token)).status).toBe(403);
  });

  it('denies workspace access to a user without an active membership', async () => {
    const u = await createPerson('nomember', []);
    const l = await login(u.email, u.password);
    expect(l.body.workspace.mode).toBe('no_access');
    expect((await context(l.token)).status).toBe(403);
    expect((await select(l.token, A.pid)).status).toBe(403);
    expect((await request(app).get(api('/auth/workspaces')).set(auth(l.token))).body.data.workspaces).toEqual([]);
  });

  it('blocks tenant roles from platform APIs and from escalating', async () => {
    const admin = await createPerson('cadmin', [{ client_public_id: A.pid, role: 'client_admin' }]);
    const l = await login(admin.email, admin.password);
    expect((await context(l.token)).body.data.tenant_role).toBe('client_admin');
    const attempts = [
      request(app).get(api('/platform/clients')).set(auth(l.token)),
      request(app).post(api('/platform/clients')).set(auth(l.token)).send({ client_name: 'x', client_slug: `evil-${tag}` }),
      request(app).get(api(`/platform/clients/${B.pid}/memberships`)).set(auth(l.token)),
      request(app).get(api('/platform/users')).set(auth(l.token)),
      request(app).post(api('/platform/users')).set(auth(l.token)).send({ name: 'Evil', email: `evil-${tag}@example.invalid` }),
      request(app).post(api(`/platform/users/${admin.id}/memberships`)).set(auth(l.token)).send({ client_public_id: B.pid, role: 'client_admin' }),
      request(app).patch(api(`/platform/users/${admin.id}/memberships/${A.pid}`)).set(auth(l.token)).send({ role: 'client_admin' }),
      request(app).post(api(`/platform/users/${S.id}/deactivate`)).set(auth(l.token))
    ];
    for (const response of await Promise.all(attempts)) expect(response.status).toBe(403);
    expect(await models.Client.count({ where: { clientSlug: `evil-${tag}` } })).toBe(0);
    expect(await models.AdminUser.count({ where: { email: `evil-${tag}@example.invalid` } })).toBe(0);
    expect(await audits({ action: 'AUTHZ_DENIED', adminUserId: admin.id, clientId: A.id })).not.toHaveLength(0);
    expect(await models.AdminUserClient.findOne({ where: { adminUserId: admin.id, clientId: B.id } })).toBeNull();
  });

  it('protects Super Admin accounts and the caller from the user API', async () => {
    const s = await login(S.email, S.password);
    const dup = await request(app).post(api('/platform/users')).set(auth(s.token)).send({ name: 'Evil', email: `evil2-${tag}@example.invalid`, role: 'super_admin' });
    expect(dup.status).toBe(422);
    expect((await request(app).post(api(`/platform/users/${S.id}/memberships`)).set(auth(s.token)).send({ client_public_id: A.pid, role: 'editor' })).status).toBe(403);
    expect((await request(app).post(api(`/platform/users/${S.id}/deactivate`)).set(auth(s.token))).status).toBe(403);
    expect((await request(app).patch(api(`/platform/users/${S.id}`)).set(auth(s.token)).send({ name: 'renamed' })).status).toBe(403);
  });

  it('rejects stale tokens and refresh restoration after membership revocation', async () => {
    const u = await createPerson('revoked', [{ client_public_id: A.pid, role: 'editor' }, { client_public_id: B.pid, role: 'viewer' }]);
    const l = await login(u.email, u.password);
    await select(l.token, A.pid);
    expect((await context(l.token)).status).toBe(200);
    const s = await login(S.email, S.password);
    expect((await request(app).delete(api(`/platform/users/${u.id}/memberships/${A.pid}`)).set(auth(s.token))).status).toBe(200);
    expect((await request(app).delete(api(`/platform/users/${u.id}/memberships/${A.pid}`)).set(auth(s.token))).status).toBe(409);
    const stale = await context(l.token); // the pre-revocation access token
    expect(stale.status).toBe(403);
    expect(stale.body.data.code).toBe('WORKSPACE_REQUIRED');
    const refreshed = await refresh(l.refresh);
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.data.workspace.active_workspace).toBeNull();
    expect((await select(refreshed.body.data.access_token, A.pid)).status).toBe(403);
    expect(await audits({ action: 'MEMBERSHIP_REVOKED', clientId: A.id })).toHaveLength(1);
    // Re-assigning reactivates but never silently restores a workspace.
    const again = await request(app).post(api(`/platform/users/${u.id}/memberships`)).set(auth(s.token)).send({ client_public_id: A.pid, role: 'viewer' });
    expect(again.status).toBe(201);
    expect((await context(refreshed.body.data.access_token)).status).toBe(403);
    expect((await select(refreshed.body.data.access_token, A.pid)).status).toBe(200);
  });

  it('applies role updates immediately to existing tokens', async () => {
    const u = await createPerson('promoted', [{ client_public_id: B.pid, role: 'viewer' }]);
    const l = await login(u.email, u.password);
    expect((await context(l.token)).body.data.tenant_role).toBe('viewer');
    const s = await login(S.email, S.password);
    expect((await request(app).patch(api(`/platform/users/${u.id}/memberships/${B.pid}`)).set(auth(s.token)).send({ role: 'author' })).status).toBe(200);
    expect((await context(l.token)).body.data.tenant_role).toBe('author');
    expect(await audits({ action: 'MEMBERSHIP_ROLE_UPDATED', clientId: B.id })).not.toHaveLength(0);
  });

  it('enforces client status transitions and cuts off access on deactivation', async () => {
    const s = await login(S.email, S.password);
    const c = await createClient(s.token, `delta-${tag}`);
    const u = await createPerson('deactclient', [{ client_public_id: c.pid, role: 'editor' }]);
    const l = await login(u.email, u.password);
    expect((await context(l.token)).status).toBe(200);
    expect((await select(s.token, c.pid)).status).toBe(200);
    expect((await request(app).post(api(`/platform/clients/${c.pid}/activate`)).set(auth(s.token))).status).toBe(409);
    expect((await request(app).post(api(`/platform/clients/${c.pid}/deactivate`)).set(auth(s.token))).status).toBe(200);
    expect((await request(app).post(api(`/platform/clients/${c.pid}/deactivate`)).set(auth(s.token))).status).toBe(409);
    expect((await context(l.token)).status).toBe(403);
    expect((await context(s.token)).status).toBe(403);
    expect((await select(l.token, c.pid)).status).toBe(403);
    expect((await select(s.token, c.pid)).status).toBe(403);
    const refreshed = await refresh(l.refresh);
    expect(refreshed.body.data.workspace.active_workspace).toBeNull();
    expect((await login(u.email, u.password)).body.workspace.mode).toBe('no_access');
    expect(await audits({ action: 'CLIENT_STATUS_CHANGED', clientId: c.id })).toHaveLength(1);
    expect((await request(app).post(api(`/platform/clients/${c.pid}/activate`)).set(auth(s.token))).status).toBe(200);
    const fresh = refreshed.body.data.access_token;
    expect((await context(fresh)).status).toBe(403); // reactivation does not resurrect old workspaces
    expect((await select(fresh, c.pid)).status).toBe(200);
  });

  it('terminates all access when a user is deactivated', async () => {
    const u = await createPerson('deactuser', [{ client_public_id: A.pid, role: 'author' }]);
    const l = await login(u.email, u.password);
    expect((await context(l.token)).status).toBe(200);
    const s = await login(S.email, S.password);
    expect((await request(app).post(api(`/platform/users/${u.id}/deactivate`)).set(auth(s.token))).status).toBe(200);
    expect((await context(l.token)).status).toBe(401);
    expect((await refresh(l.refresh)).status).toBeGreaterThanOrEqual(401);
    expect((await request(app).post(api('/auth/login')).send({ email: u.email, password: u.password })).status).toBe(403);
    expect((await request(app).post(api(`/platform/users/${u.id}/activate`)).set(auth(s.token))).status).toBe(200);
    expect((await login(u.email, u.password)).body.workspace.mode).toBe('selected');
  });

  it('isolates refresh sessions and detects refresh token reuse', async () => {
    const u = await createPerson('refresher', [{ client_public_id: A.pid, role: 'editor' }]);
    const l = await login(u.email, u.password);
    const r1 = await refresh(l.refresh);
    expect(r1.status).toBe(200);
    expect(r1.body.data.workspace.active_workspace.client.public_id).toBe(A.pid);
    expect((await context(r1.body.data.access_token)).status).toBe(200);
    expect((await refresh(l.refresh)).status).toBe(401);
    expect(JSON.stringify(r1.body)).not.toContain('refresh_token');
  });

  it('enforces client uniqueness, immutability and validation', async () => {
    const s = (await login(S.email, S.password)).token;
    const post = (body: Record<string, unknown>) => request(app).post(api('/platform/clients')).set(auth(s)).send(body);
    expect((await post({ client_name: 'Dup', client_slug: `ALPHA-${tag}` })).status).toBe(409);
    const host = `host-${tag}.example.com`;
    expect((await post({ client_name: 'H', client_slug: `hosted-${tag}`, public_host: host })).status).toBe(201);
    expect((await post({ client_name: 'H2', client_slug: `hosted2-${tag}`, public_host: host.toUpperCase() })).status).toBe(409);
    expect((await post({ client_name: 'Bad', client_slug: `bad-${tag}`, public_host: 'https://x.com/path' })).status).toBe(422);
    expect((await post({ client_name: 'Bad', client_slug: 'Bad Slug' })).status).toBe(422);
    expect((await post({ client_name: 'Bad', client_slug: `s-${tag}`, initial_settings: [{ setting_key: 'smtp_password', setting_value: 'x' }] })).status).toBe(422);
    expect((await post({ client_name: 'Bad', client_slug: `s2-${tag}`, initial_settings: [{ setting_key: 'internal_note', setting_value: 'x', is_public: true }] })).status).toBe(422);
    expect((await post({ client_name: 'Bad', client_slug: `s3-${tag}`, public_id: 'x' })).status).toBe(422);
    const patch = (body: Record<string, unknown>) => request(app).patch(api(`/platform/clients/${A.pid}`)).set(auth(s)).send(body);
    expect((await patch({ client_slug: 'changed' })).status).toBe(422);
    expect((await patch({ public_id: '00000000-0000-4000-8000-000000000000' })).status).toBe(422);
    expect((await patch({ status: 'inactive' })).status).toBe(422);
    expect((await patch({ public_host: host })).status).toBe(409);
    const ok = await patch({ client_name: 'Renamed Alpha' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.client.public_id).toBe(A.pid);
    const list = await request(app).get(api('/platform/clients?limit=2&page=1')).set(auth(s));
    expect(list.body.data.clients).toHaveLength(2);
    expect(list.body.data.pagination.total).toBeGreaterThanOrEqual(4);
    const summary = await request(app).get(api(`/platform/clients/${A.pid}/summary`)).set(auth(s));
    expect(summary.body.data.summary.content.blogs).toBe(0);
    expect((await request(app).delete(api(`/platform/clients/${A.pid}`)).set(auth(s))).status).toBe(404);
  });

  it('creates clients transactionally with initial settings and rolls everything back on failure', async () => {
    const s = (await login(S.email, S.password)).token;
    const slug = `settings-${tag}`;
    const created = await request(app).post(api('/platform/clients')).set(auth(s)).send({ client_name: 'With settings', client_slug: slug, initial_settings: [{ setting_key: 'blog_display_title', setting_value: 'Hello', is_public: true }, { setting_key: 'internal_note', setting_value: 'n' }] });
    expect(created.status).toBe(201);
    const row = await models.Client.findOne({ where: { clientSlug: slug } });
    expect(row.status).toBe('pending');
    const rows = await models.SystemSetting.findAll({ where: { clientId: String(row.id) }, raw: true });
    expect(rows).toHaveLength(2);
    expect(rows.find((r: Json) => r.settingKey === 'internal_note').isPublic).toBeFalsy();

    const failSlug = `rollback-${tag}`;
    const auditsBefore = await models.AuditLog.count({ where: { action: 'CLIENT_CREATED' } });
    const spy = vi.spyOn(models.SystemSetting, 'bulkCreate').mockRejectedValueOnce(new Error('simulated failure'));
    const failed = await request(app).post(api('/platform/clients')).set(auth(s)).send({ client_name: 'Rollback', client_slug: failSlug, initial_settings: [{ setting_key: 'blog_display_title', setting_value: 'x' }] });
    spy.mockRestore();
    expect(failed.status).toBe(500);
    expect(await models.Client.count({ where: { clientSlug: failSlug } })).toBe(0);
    expect(await models.AuditLog.count({ where: { action: 'CLIENT_CREATED' } })).toBe(auditsBefore);
  });

  it('never exposes password material and never audits secrets', async () => {
    const s = (await login(S.email, S.password)).token;
    const users = await request(app).get(api('/platform/users?limit=100')).set(auth(s));
    const detail = await request(app).get(api(`/platform/users/${S.id}`)).set(auth(s));
    for (const body of [users.body, detail.body]) expect(JSON.stringify(body)).not.toMatch(/password_hash|passwordHash|scrypt\$|failed_login|refresh_token/i);
    const logs = JSON.stringify(await models.AuditLog.findAll({ raw: true }));
    expect(logs).not.toContain(PASSWORD);
    expect(logs).not.toMatch(/scrypt\$|temporary_password|access_token|refresh_token|eyJ/);
  });

  it('records tenant-correct audit rows (tenant events scoped, platform events null)', async () => {
    expect((await request(app).post(api('/auth/login')).send({ email: `nobody-${tag}@example.invalid`, password: 'wrong-password' })).status).toBe(401);
    const all = await audits({});
    const byAction = (action: string) => all.filter((r: Json) => r.action === action);
    expect(byAction('CLIENT_CREATED').length).toBeGreaterThan(0);
    for (const row of byAction('CLIENT_CREATED')) expect(String(row.clientId)).toBe(String(row.entityId));
    for (const row of byAction('ADMIN_USER_CREATED')) expect(row.clientId).toBeNull();
    for (const row of [...byAction('AUTH_LOGIN_FAILED'), ...byAction('PLATFORM_SUPER_ADMIN_PROVISIONED')]) expect(row.clientId).toBeNull();
    expect(byAction('MEMBERSHIP_ASSIGNED').length).toBeGreaterThan(0);
    for (const row of byAction('MEMBERSHIP_ASSIGNED')) expect(row.clientId).not.toBeNull();
    // A single-membership login records its tenant.
    expect(byAction('AUTH_LOGIN_SUCCESS').some((r: Json) => r.clientId !== null)).toBe(true);
  });

  it('keeps unconverted business routes disabled even for an authenticated Super Admin with a workspace', async () => {
    const s = await login(S.email, S.password);
    await select(s.token, A.pid);
    for (const path of ['/blogs', '/media', '/templates', '/custom-templates', '/dashboard', '/admin/newsletter/subscribers', '/public/blogs']) {
      expect((await request(app).get(api(path)).set(auth(s.token))).status, path).toBe(404);
    }
  });
});
