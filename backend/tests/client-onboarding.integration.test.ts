import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type { Sequelize } from 'sequelize';
import { randomUUID } from 'node:crypto';
import { configureTestEnvironment, createTestDatabaseGuard } from './helpers/test-database.js';

const guard = createTestDatabaseGuard();
const tag = randomUUID().slice(0, 12);
const email = (name: string) => `${name}-${tag}@example.invalid`;
const slug = (name: string) => `${name}-${tag}`;
const password = 'Synthetic-Test-Password-123!';
let app: Express;
let db: Sequelize;
let prefix: string;
let superId: string;
let token: string;

describe('client onboarding on isolated database', () => {
  beforeAll(async () => {
    configureTestEnvironment();
    await guard.verify();
    const { env } = await import('../src/config/environment.js');
    if (env.DB_NAME !== 'invictus_blog_crm_test') throw new Error('Unexpected database');
    prefix = env.API_PREFIX;
    ({ sequelize: db } = await import('../src/config/database.js'));
    const { createApp } = await import('../src/app.js');
    app = createApp(async () => undefined, 1000);
    const { provisionPlatformSuperAdmin } = await import('../src/services/security/super-admin-setup.service.js');
    superId = (await provisionPlatformSuperAdmin({ name: 'Synthetic Super', email: email('super'), password }, { allowAdditional: true })).adminUserId;
    const login = await request(app).post(`${prefix}/auth/login`).send({ email: email('super'), password });
    expect(login.status).toBe(200);
    token = login.body.data.access_token;
  }, 60000);

  afterAll(async () => {
    if (guard.verified && db) {
      // Delete only fixtures carrying this run's random tag, with no table-wide cleanup.
      const [users] = await db.query<{ id: string }>('SELECT id FROM admin_users WHERE email LIKE :email', { replacements: { email: `%-${tag}@example.invalid` } });
      const [clients] = await db.query<{ id: string }>('SELECT id FROM clients WHERE client_slug LIKE :slug', { replacements: { slug: `%-${tag}%` } });
      const userIds = users.map((row) => row.id);
      const clientIds = clients.map((row) => row.id);
      if (userIds.length) {
        await db.query('DELETE FROM audit_logs WHERE admin_user_id IN (:ids) OR (entity_type = :type AND entity_id IN (:ids))', { replacements: { ids: userIds, type: 'admin_user' } });
        await db.query('DELETE FROM admin_sessions WHERE admin_user_id IN (:ids)', { replacements: { ids: userIds } });
        await db.query('DELETE FROM admin_user_clients WHERE admin_user_id IN (:ids)', { replacements: { ids: userIds } });
      }
      if (clientIds.length) {
        await db.query('DELETE FROM audit_logs WHERE client_id IN (:ids)', { replacements: { ids: clientIds } });
        await db.query('DELETE FROM system_settings WHERE client_id IN (:ids)', { replacements: { ids: clientIds } });
        await db.query('DELETE FROM clients WHERE id IN (:ids)', { replacements: { ids: clientIds } });
      }
      if (userIds.length) await db.query('DELETE FROM admin_users WHERE id IN (:ids)', { replacements: { ids: userIds } });
      await db.close();
    }
    await guard.close();
  }, 60000);

  it('creates clients, provisions users, and rolls back conflicts and injected failures', async () => {
    const post = (body: object) => request(app).post(`${prefix}/platform/clients`).set('Authorization', `Bearer ${token}`).send(body);
    const base = (name: string) => ({ client_name: `Synthetic ${name}`, client_slug: slug(name), initial_status: 'active' });
    const standalone = await post(base('standalone'));
    expect(standalone.status).toBe(201);
    expect(standalone.body.data.administrator).toBeUndefined();
    const manual = await post({ ...base('manual'), administrator: { name: 'Manual', email: email('manual'), password_method: 'manual', password } });
    expect(manual.status).toBe(201);
    expect(manual.headers['cache-control']).toContain('no-store');
    expect(JSON.stringify(manual.body)).not.toContain(password);
    const auto = await post({ ...base('automatic'), administrator: { name: 'Automatic', email: email('automatic'), password_method: 'automatic' } });
    expect(auto.status).toBe(201);
    const generated = auto.body.data.administrator.temporary_password as string;
    expect(generated.length).toBeGreaterThanOrEqual(12);
    const { AdminUser } = await import('../src/modules/auth/index.js');
    const { AdminUserClient } = await import('../src/database/tables/admin-user-clients.table.js');
    const { verifyPassword } = await import('../src/services/security/password.service.js');
    for (const [name, secret, response] of [['manual', password, manual], ['automatic', generated, auto]] as const) {
      const user = await AdminUser.findOne({ where: { email: email(name) } });
      expect(user).not.toBeNull();
      expect(user!.passwordHash).not.toBe(secret);
      expect(await verifyPassword(secret, user!.passwordHash)).toBe(true);
      if (name === 'manual') expect(user!.passwordChangedAt).not.toBeNull(); else expect(user!.passwordChangedAt).toBeNull();
      expect((await AdminUserClient.findOne({ where: { adminUserId: user!.id } }))?.role).toBe('client_admin');
      const login = await request(app).post(`${prefix}/auth/login`).send({ email: email(name), password: secret });
      expect(login.status).toBe(200);
      expect(login.body.data.admin.passwordChangeRequired).toBe(name === 'automatic');
      const blocked = await request(app).get(`${prefix}/workspace/context`).set('Authorization', `Bearer ${login.body.data.access_token}`);
      expect(blocked.status).toBe(name === 'automatic' ? 403 : 200);
      const later = await request(app).get(`${prefix}/platform/clients/${response.body.data.client.public_id}`).set('Authorization', `Bearer ${token}`);
      expect(JSON.stringify(later.body)).not.toContain(secret);
    }
    expect((await post({ ...base('duplicate-email'), administrator: { name: 'Duplicate', email: email('manual'), password_method: 'automatic' } })).status).toBe(409);
    expect((await post({ ...base('manual'), administrator: { name: 'Duplicate', email: email('unused'), password_method: 'automatic' } })).status).toBe(409);
    const createMembership = AdminUserClient.create.bind(AdminUserClient);
    const fail = vi.spyOn(AdminUserClient, 'create').mockImplementationOnce(async (...args) => {
      await createMembership(...args);
      throw new Error('synthetic failure after client, settings, user and membership inserts');
    });
    try { expect((await post({ ...base('rollback'), administrator: { name: 'Rollback', email: email('rollback'), password_method: 'automatic' } })).status).toBe(500); } finally { fail.mockRestore(); }
    const [failedClients] = await db.query<{ client_slug: string }>('SELECT client_slug FROM clients WHERE client_slug IN (:slugs)', { replacements: { slugs: [slug('duplicate-email'), slug('rollback')] } });
    expect(failedClients).toHaveLength(0);
    expect(await AdminUser.count({ where: { email: [email('unused'), email('rollback')] } })).toBe(0);
    for (const role of ['client_admin', 'editor', 'author', 'viewer']) {
      const created = await post({ client_name: `Company ${role} ${tag}`, initial_status: 'active', administrator: { name: 'Synthetic', email: email(role), role, password_method: 'manual', password } });
      expect(created.status).toBe(201);
      expect(JSON.stringify(created.body)).not.toContain(password);
      const person = await AdminUser.findOne({ where: { email: email(role) } });
      expect((await AdminUserClient.findOne({ where: { adminUserId: person!.id } }))?.role).toBe(role);
      const login = await request(app).post(`${prefix}/auth/login`).send({ email: email(role), password });
      expect(login.body.data.workspace.mode).toBe('selected');
      expect(login.body.data.admin.passwordChangeRequired).toBe(false);
    }
    const collisionName = `Collision ${tag}`;
    const one = await post({ client_name: collisionName, initial_status: 'active' });
    const two = await post({ client_name: collisionName, initial_status: 'active' });
    expect(one.status).toBe(201); expect(two.status).toBe(201);
    expect(one.body.data.client.client_slug).not.toBe(two.body.data.client.client_slug);
    const newUser = await request(app).post(`${prefix}/platform/users`).set('Authorization', `Bearer ${token}`).send({ name: 'Synthetic editor', email: email('extra'), password, memberships: [{ client_public_id: one.body.data.client.public_id, role: 'editor' }] });
    expect(newUser.status).toBe(201);
    expect(JSON.stringify(newUser.body)).not.toContain(password);
    const extraLogin = await request(app).post(`${prefix}/auth/login`).send({ email: email('extra'), password });
    expect(extraLogin.body.data.workspace.mode).toBe('selected');
    const denied = await request(app).post(`${prefix}/auth/workspace/select`).set('Authorization', `Bearer ${extraLogin.body.data.access_token}`).send({ client_public_id: two.body.data.client.public_id });
    expect(denied.status).toBe(403);
    const recovered = await request(app).post(`${prefix}/platform/users/${newUser.body.data.user.id}/password-recovery`).set('Authorization', `Bearer ${token}`);
    expect(recovered.status).toBe(200);
    const recoveredLogin = await request(app).post(`${prefix}/auth/login`).send({ email: email('extra'), password: recovered.body.data.temporary_password });
    expect(recoveredLogin.body.data.admin.passwordChangeRequired).toBe(true);
    expect(superId).toBeTruthy();
  }, 60000);
});
