import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import mysql from 'mysql2/promise';

// Opt-in: talks to the real local MariaDB. Every case runs in a transaction that is always rolled back.
//   RUN_DB_INTEGRITY=1 npx vitest run tests/tenant-db-integrity.test.ts
const enabled = process.env.RUN_DB_INTEGRITY === '1';
const businessTables = ['clients', 'admin_users', 'admin_user_clients', 'media_assets', 'blogs', 'blog_versions', 'blog_feedback', 'custom_templates', 'custom_template_versions', 'newsletter_subscribers', 'newsletter_campaigns', 'newsletter_deliveries', 'system_settings'];

let conn: mysql.Connection;

async function counts() {
  const out: Record<string, number> = {};
  for (const table of businessTables) {
    const [rows] = await conn.query<mysql.RowDataPacket[]>(`SELECT COUNT(*) AS c FROM \`${table}\``);
    out[table] = Number(rows[0]!.c);
  }
  return out;
}

async function insert(sql: string, params: unknown[] = []) {
  const [result] = await conn.query<mysql.ResultSetHeader>(sql, params);
  return result.insertId;
}

// Runs fn inside a transaction that is always rolled back.
async function sandbox(fn: (ids: Awaited<ReturnType<typeof seed>>) => Promise<void>) {
  await conn.beginTransaction();
  try {
    await fn(await seed());
  } finally {
    await conn.rollback();
  }
}

async function seed() {
  const tag = Math.random().toString(36).slice(2, 10);
  const clientA = await insert('INSERT INTO clients (public_id, client_name, client_slug) VALUES (UUID(), ?, ?)', ['A', `a-${tag}`]);
  const clientB = await insert('INSERT INTO clients (public_id, client_name, client_slug) VALUES (UUID(), ?, ?)', ['B', `b-${tag}`]);
  const user = await insert('INSERT INTO admin_users (name, email, password_hash) VALUES (?, ?, ?)', ['T', `t-${tag}@example.invalid`, 'x']);
  const media = (client: number) => insert("INSERT INTO media_assets (client_id, purpose, original_filename, mime_type, size_bytes) VALUES (?, 'blog_featured', 'f.png', 'image/png', 1)", [client]);
  const blog = (client: number, slug: string) => insert('INSERT INTO blogs (client_id, slug) VALUES (?, ?)', [client, slug]);
  const version = (client: number, blogId: number, n: number) => insert("INSERT INTO blog_versions (client_id, blog_id, version_number, version_type, title, template_key, template_version, template_config_json) VALUES (?, ?, ?, 'draft', 't', 'k', 1, '{}')", [client, blogId, n]);
  const template = (client: number, name: string) => insert('INSERT INTO custom_templates (client_id, name, owner_id) VALUES (?, ?, ?)', [client, name, user]);
  const templateVersion = (client: number, templateId: number, n: number) => insert("INSERT INTO custom_template_versions (client_id, custom_template_id, version_number, schema_version, layout_config_json) VALUES (?, ?, ?, 1, '{}')", [client, templateId, n]);
  const subscriber = (client: number, email: string) => insert('INSERT INTO newsletter_subscribers (client_id, email, normalized_email) VALUES (?, ?, ?)', [client, email, email]);
  const campaign = (client: number, blogId: number, versionId: number) => insert("INSERT INTO newsletter_campaigns (client_id, blog_id, blog_version_id, subject) VALUES (?, ?, ?, 's')", [client, blogId, versionId]);
  return { clientA, clientB, user, media, blog, version, template, templateVersion, subscriber, campaign, tag };
}

const run = (sql: string, params: unknown[] = []) => conn.query(sql, params);

(enabled ? describe : describe.skip)('tenant database integrity (rollback-only)', () => {
  beforeAll(async () => {
    process.loadEnvFile('.env');
    const stage = process.env.APP_STAGE || 'local';
    const pick = (key: string, fallback = '') => process.env[`${stage.toUpperCase()}_${key}`] ?? process.env[key] ?? fallback;
    const cfg = { host: pick('DB_HOST', '127.0.0.1'), port: Number(pick('DB_PORT', '3306')), database: pick('DB_NAME'), username: pick('DB_USER'), password: pick('DB_PASSWORD') };
    if (stage !== 'local' || cfg.database !== 'invictus_blog_crm' || !['localhost', '127.0.0.1'].includes(cfg.host)) throw new Error('Refusing to run integrity tests against an unexpected database');
    conn = await mysql.createConnection({ host: cfg.host, port: cfg.port, user: cfg.username, password: cfg.password, database: cfg.database });
    expect(Object.values(await counts()).every((n) => n === 0)).toBe(true);
  });

  afterAll(async () => {
    if (!conn) return;
    expect(Object.values(await counts()).every((n) => n === 0)).toBe(true);
    await conn.end();
  });

  it('rejects cross-client blog/media associations', () => sandbox(async (s) => {
    const mediaB = await s.media(s.clientB);
    const blogA = await s.blog(s.clientA, 'x');
    await expect(run('UPDATE blogs SET featured_media_id = ? WHERE id = ?', [mediaB, blogA])).rejects.toThrow(/Invalid tenant or parent/);
    const mediaA = await s.media(s.clientA);
    await expect(run('UPDATE blogs SET featured_media_id = ? WHERE id = ?', [mediaA, blogA])).resolves.toBeDefined();
    await expect(run('INSERT INTO blogs (client_id, slug, featured_media_id) VALUES (?, ?, ?)', [s.clientA, 'y', mediaB])).rejects.toThrow(/Invalid tenant or parent/);
    const versionA = await s.version(s.clientA, blogA, 1);
    await expect(run('UPDATE blog_versions SET featured_media_id = ? WHERE id = ?', [mediaB, versionA])).rejects.toThrow(/Invalid tenant or parent/);
  }));

  it('rejects cross-client blog/version associations and wrong same-client parent pointers', () => sandbox(async (s) => {
    const blogA = await s.blog(s.clientA, 'a');
    await expect(s.version(s.clientB, blogA, 1)).rejects.toThrow();
    const blogA2 = await s.blog(s.clientA, 'a2');
    const versionOfA2 = await s.version(s.clientA, blogA2, 1);
    await expect(run('UPDATE blogs SET current_draft_version_id = ? WHERE id = ?', [versionOfA2, blogA])).rejects.toThrow(/Invalid tenant or parent/);
    await expect(run('UPDATE blogs SET current_published_version_id = ? WHERE id = ?', [versionOfA2, blogA])).rejects.toThrow(/Invalid tenant or parent/);
    const blogB = await s.blog(s.clientB, 'b');
    const versionB = await s.version(s.clientB, blogB, 1);
    await expect(run('UPDATE blogs SET current_draft_version_id = ? WHERE id = ?', [versionB, blogA])).rejects.toThrow(/Invalid tenant or parent/);
    const own = await s.version(s.clientA, blogA, 1);
    await expect(run('UPDATE blogs SET current_draft_version_id = ? WHERE id = ?', [own, blogA])).resolves.toBeDefined();
    await expect(run('UPDATE blog_versions SET blog_id = ? WHERE id = ?', [blogA2, own])).rejects.toThrow();
    await expect(run("INSERT INTO blog_feedback (client_id, blog_id, blog_version_id, response, visitor_key_hash) VALUES (?, ?, ?, 'yes', 'h')", [s.clientA, blogA, versionOfA2])).rejects.toThrow();
  }));

  it('rejects cross-client custom-template associations', () => sandbox(async (s) => {
    const tplA = await s.template(s.clientA, 'T');
    const tplB = await s.template(s.clientB, 'T');
    await expect(s.templateVersion(s.clientB, tplA, 1)).rejects.toThrow();
    const tvA = await s.templateVersion(s.clientA, tplA, 1);
    const tvB = await s.templateVersion(s.clientB, tplB, 1);
    await expect(run('UPDATE custom_templates SET current_version_id = ? WHERE id = ?', [tvB, tplA])).rejects.toThrow(/Invalid tenant or parent/);
    await expect(run('UPDATE custom_templates SET current_version_id = ? WHERE id = ?', [tvA, tplA])).resolves.toBeDefined();
    const blogA = await s.blog(s.clientA, 'a');
    const v = await s.version(s.clientA, blogA, 1);
    await expect(run('UPDATE blog_versions SET custom_template_id = ? WHERE id = ?', [tplB, v])).rejects.toThrow(/Invalid tenant or parent/);
    await expect(run('UPDATE blog_versions SET custom_template_id = ?, custom_template_version_id = ? WHERE id = ?', [tplA, tvB, v])).rejects.toThrow(/Invalid tenant or parent/);
    await expect(run('UPDATE blog_versions SET custom_template_id = ?, custom_template_version_id = ? WHERE id = ?', [tplA, tvA, v])).resolves.toBeDefined();
  }));

  it('rejects cross-client newsletter relationships', () => sandbox(async (s) => {
    const blogA = await s.blog(s.clientA, 'a');
    const vA = await s.version(s.clientA, blogA, 1);
    await expect(s.campaign(s.clientB, blogA, vA)).rejects.toThrow();
    const campaignA = await s.campaign(s.clientA, blogA, vA);
    const subA = await s.subscriber(s.clientA, 'a@example.invalid');
    const subB = await s.subscriber(s.clientB, 'a@example.invalid');
    await expect(run('INSERT INTO newsletter_deliveries (client_id, campaign_id, subscriber_id) VALUES (?, ?, ?)', [s.clientA, campaignA, subB])).rejects.toThrow();
    await expect(run('INSERT INTO newsletter_deliveries (client_id, campaign_id, subscriber_id) VALUES (?, ?, ?)', [s.clientB, campaignA, subB])).rejects.toThrow();
    await expect(run('INSERT INTO newsletter_deliveries (client_id, campaign_id, subscriber_id) VALUES (?, ?, ?)', [s.clientA, campaignA, subA])).resolves.toBeDefined();
  }));

  it('scopes slug, email, template-name and setting-key uniqueness to the client', () => sandbox(async (s) => {
    await s.blog(s.clientA, 'same');
    await expect(s.blog(s.clientB, 'same')).resolves.toBeGreaterThan(0);
    await expect(s.blog(s.clientA, 'same')).rejects.toThrow(/Duplicate/);
    await s.subscriber(s.clientA, 'e@example.invalid');
    await expect(s.subscriber(s.clientB, 'e@example.invalid')).resolves.toBeGreaterThan(0);
    await expect(s.subscriber(s.clientA, 'e@example.invalid')).rejects.toThrow(/Duplicate/);
    await s.template(s.clientA, 'N');
    await expect(s.template(s.clientB, 'N')).resolves.toBeGreaterThan(0);
    await expect(s.template(s.clientA, 'N')).rejects.toThrow(/Duplicate/);
    await run("INSERT INTO system_settings (client_id, setting_key) VALUES (?, 'k')", [s.clientA]);
    await expect(run("INSERT INTO system_settings (client_id, setting_key) VALUES (?, 'k')", [s.clientB])).resolves.toBeDefined();
    await expect(run("INSERT INTO system_settings (client_id, setting_key) VALUES (?, 'k')", [s.clientA])).rejects.toThrow(/Duplicate/);
  }));

  it('rejects duplicate version numbers for one blog but allows them across blogs', () => sandbox(async (s) => {
    const b1 = await s.blog(s.clientA, 'one');
    const b2 = await s.blog(s.clientA, 'two');
    await s.version(s.clientA, b1, 1);
    await expect(s.version(s.clientA, b1, 1)).rejects.toThrow(/Duplicate/);
    await expect(s.version(s.clientA, b2, 1)).resolves.toBeGreaterThan(0);
  }));

  it('keeps media upload idempotency tenant/uploader-scoped', () => sandbox(async (s) => {
    const ins = (client: number, uploader: number | null, key: number) => run("INSERT INTO media_assets (client_id, uploaded_by, upload_idempotency_key, purpose, original_filename, mime_type, size_bytes) VALUES (?, ?, ?, 'blog_featured', 'f.png', 'image/png', 1)", [client, uploader, key]);
    await ins(s.clientA, s.user, 7);
    await expect(ins(s.clientA, s.user, 7)).rejects.toThrow(/Duplicate/);
    await expect(ins(s.clientB, s.user, 7)).resolves.toBeDefined();
    await expect(ins(s.clientA, s.user, 8)).resolves.toBeDefined();
  }));

  it('keeps nullable-reference and cascade behaviour correct', () => sandbox(async (s) => {
    const mediaA = await s.media(s.clientA);
    const blogA = await s.blog(s.clientA, 'a');
    const v = await s.version(s.clientA, blogA, 1);
    await run('UPDATE blogs SET featured_media_id = ?, current_draft_version_id = ?, current_published_version_id = ? WHERE id = ?', [mediaA, v, v, blogA]);
    await run('DELETE FROM media_assets WHERE id = ?', [mediaA]);
    const [[row]] = (await run('SELECT featured_media_id f, client_id c FROM blogs WHERE id = ?', [blogA])) as any;
    expect(row.f).toBeNull();
    expect(Number(row.c)).toBe(s.clientA);
    // deleting a blog cascades to its versions despite the circular current_*_version pointers
    await run('DELETE FROM blogs WHERE id = ?', [blogA]);
    const [versions] = (await run('SELECT id FROM blog_versions WHERE id = ?', [v])) as any;
    expect(versions).toHaveLength(0);
    // a client with content cannot be deleted
    await s.blog(s.clientB, 'keep');
    await expect(run('DELETE FROM clients WHERE id = ?', [s.clientB])).rejects.toThrow();
  }));

  it('rejects unauthorised tenant ownership reassignment', () => sandbox(async (s) => {
    const blogA = await s.blog(s.clientA, 'a');
    const mediaA = await s.media(s.clientA);
    const tplA = await s.template(s.clientA, 'T');
    const tvA = await s.templateVersion(s.clientA, tplA, 1);
    const subA = await s.subscriber(s.clientA, 's@example.invalid');
    const vA = await s.version(s.clientA, blogA, 1);
    const campaignA = await s.campaign(s.clientA, blogA, vA);
    await run("INSERT INTO system_settings (client_id, setting_key) VALUES (?, 'k')", [s.clientA]);
    const delivery = await insert('INSERT INTO newsletter_deliveries (client_id, campaign_id, subscriber_id) VALUES (?, ?, ?)', [s.clientA, campaignA, subA]);
    const feedback = await insert("INSERT INTO blog_feedback (client_id, blog_id, blog_version_id, response, visitor_key_hash) VALUES (?, ?, ?, 'yes', 'h')", [s.clientA, blogA, vA]);
    const targets: Array<[string, number | string]> = [['blogs', blogA], ['media_assets', mediaA], ['custom_templates', tplA], ['custom_template_versions', tvA], ['newsletter_subscribers', subA], ['newsletter_campaigns', campaignA], ['blog_versions', vA], ['newsletter_deliveries', delivery], ['blog_feedback', feedback]];
    for (const [table, id] of targets) {
      await expect(run(`UPDATE \`${table}\` SET client_id = ? WHERE id = ?`, [s.clientB, id]), table).rejects.toThrow();
    }
    await expect(run('UPDATE system_settings SET client_id = ? WHERE client_id = ?', [s.clientB, s.clientA])).rejects.toThrow(/Tenant ownership/);
  }));
});
