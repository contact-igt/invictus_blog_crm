import { beforeAll, describe, expect, it, vi } from 'vitest';

// Synthetic R2 configuration so nothing depends on the developer's real .env. No network access happens here:
// every R2 call is a mock and the "database" is an in-memory repository.
vi.hoisted(() => {
  Object.assign(process.env, {
    APP_STAGE: 'local',
    NODE_ENV: 'test',
    DB_NAME: 'synthetic',
    DB_USER: 'synthetic',
    JWT_ACCESS_SECRET: 'j'.repeat(40),
    CLOUDFLARE_ACCOUNT_ID: 'synthetic-account',
    R2_ACCESS_KEY_ID: 'synthetic-key',
    R2_SECRET_ACCESS_KEY: 'synthetic-secret',
    R2_BUCKET_NAME: 'synthetic-media-bucket',
    R2_ENDPOINT: 'https://synthetic-account.r2.invalid',
    R2_PUBLIC_BASE_URL: 'https://media.example.invalid'
  });
});

import { createMediaService } from '../src/modules/media/media.service.js';
import {
  buildClientStoragePrefix,
  generateR2ObjectKey,
  isObjectKeyOwnedByClient,
  resolveMediaPublicUrl
} from '../src/services/integrations/cloudflare.service.js';
import { slugify } from '../src/modules/platform/platform-clients.service.js';
import { clientSlugSchema } from '../src/modules/platform/platform.validation.js';
import { Client, initializeClientTable } from '../src/database/tables/clients.table.js';
import { sequelize } from '../src/config/database.js';
import type { TenantActor } from '../src/modules/admin/tenant/tenant-actor.js';

const uuid = (n: number) => `${String(n).repeat(8)}-aaaa-4aaa-8aaa-${String(n).repeat(12)}`;
const clientA = { id: '1', publicId: uuid(1), slug: 'rio-hospital' };
const clientB = { id: '2', publicId: uuid(2), slug: 'birthwave' };

const jpeg = (size = 2048) => {
  const buffer = Buffer.alloc(size, 1);
  buffer[0] = 0xff; buffer[1] = 0xd8; buffer[2] = 0xff;
  return { buffer, size, mimetype: 'image/jpeg', originalname: 'photo.jpg' } as unknown as Express.Multer.File;
};

const variantNames = ['original', 'thumbnail', 'card', 'content', 'hero', 'avatar'] as const;
const fakeProcessor = (async () => ({
  source: { width: 100, height: 100, format: 'jpeg', pages: 1 },
  variants: variantNames.map((name) => ({ name, buffer: Buffer.from(name), width: 10, height: 10, sizeBytes: 4, mimeType: 'image/webp' as const }))
})) as never;

function harness() {
  const rows: Array<Record<string, any>> = [];
  const uploaded: string[] = [];
  const deleted: string[] = [];
  const repository = {
    async create(values: Record<string, unknown>) {
      const row: Record<string, any> = {
        id: String(rows.length + 1), createdAt: new Date(), ...values,
        async update(patch: Record<string, unknown>) { Object.assign(row, patch); return row; }
      };
      rows.push(row);
      return row;
    },
    async findOne(options: { where: Record<string, unknown> }) {
      return rows.find((row) => Object.entries(options.where).every(([key, value]) => String(row[key]) === String(value))) ?? null;
    },
    async findByPk(id: string) { return rows.find((row) => row.id === id) ?? null; },
    async findAll() { return rows.filter((row) => row.status === 'trashed'); }
  };
  const service = createMediaService({
    repository,
    imageProcessor: fakeProcessor,
    uploadObject: (async (input: { key: string }) => { uploaded.push(input.key); return { key: input.key, bucket: 'b', url: '', contentType: 'image/webp', cacheControl: '' }; }) as never,
    deleteObjects: (async (keys: string[]) => { deleted.push(...keys); }) as never,
    verifyObjects: (async () => undefined) as never,
    auditWriter: (async () => undefined) as never,
    clientPublicIdLookup: async () => new Map([[clientA.id, { slug: clientA.slug, publicId: clientA.publicId }], [clientB.id, { slug: clientB.slug, publicId: clientB.publicId }]])
  });
  return { service, rows, uploaded, deleted };
}

const upload = (service: ReturnType<typeof harness>['service'], client: typeof clientA, purpose = 'content' as const, extraBody: Record<string, unknown> = {}) =>
  service.uploadMediaAsset({ file: jpeg(), body: { purpose, uploaded_by: 'admin-1', ...extraBody } as never, client });

const actorFor = (client: typeof clientA): TenantActor => ({ id: 'admin-1', role: 'client_admin', clientId: client.id, clientPublicId: client.publicId, clientSlug: client.slug });
const owner = (client: typeof clientA) => ({ slug: client.slug, publicId: client.publicId });

describe('root-level company folders: {client_slug}/media/{media_id}/{variant}.webp', () => {
  it('uses the immutable company slug as the root folder, with no clients/ parent and no UUID suffix', () => {
    const mediaId = uuid(9);
    expect(generateR2ObjectKey({ slug: 'rio-hospital' }, mediaId, 'original')).toBe(`rio-hospital/media/${mediaId}/original.webp`);
    expect(generateR2ObjectKey({ slug: 'pixel-eye-hospitals' }, mediaId, 'hero')).toBe(`pixel-eye-hospitals/media/${mediaId}/hero.webp`);
    expect(buildClientStoragePrefix({ slug: 'birthwave' })).toBe('birthwave');
  });

  it('rejects malformed or reserved slugs so a crafted value can never alter the path or collide with an older layout', () => {
    for (const slug of ['', 'a', 'Has Space', '../evil', 'two--hyphens', 'trailing-', '-leading', 'a/b', 'x'.repeat(64), 'clients', 'pixel-eye-blog', 'invictus-blog-crm']) {
      expect(() => buildClientStoragePrefix({ slug })).toThrow();
    }
    expect(() => generateR2ObjectKey({ slug: 'ok-slug' }, '../../x')).toThrow();
  });

  it('refuses to register a reserved slug', () => {
    for (const slug of ['clients', 'pixel-eye-blog', 'invictus-blog-crm']) expect(clientSlugSchema.safeParse(slug).success).toBe(false);
    expect(clientSlugSchema.safeParse('rio-hospital').success).toBe(true);
  });

  it.each([
    ['Dr. Smith & Sons — Eye Care!', 'dr-smith-sons-eye-care'],
    ['  Café   Ñandú  ', 'cafe-nandu'],
    ['日本語の会社', 'client'],
    ['A/B "Test" <Co>', 'a-b-test-co']
  ])('company name %j yields a path-safe slug (%s) that builds a valid folder', (name, expected) => {
    const slug = slugify(name);
    expect(slug).toBe(expected);
    expect(buildClientStoragePrefix({ slug })).toBe(expected);
  });

  it('keeps duplicate or similar company names in separate folders because each gets its own unique slug', () => {
    // The database enforces unique slugs; registration appends -2, -3, ... to a taken slug.
    const folders = ['acme-eye-care', 'acme-eye-care-2', 'acme-eye-care-3'].map((slug) => buildClientStoragePrefix({ slug }));
    expect(new Set(folders).size).toBe(3);
  });

  it('does not depend on the company display name: only the immutable slug builds the key', () => {
    const before = generateR2ObjectKey({ slug: clientA.slug }, uuid(9));
    const afterRename = generateR2ObjectKey({ slug: clientA.slug }, uuid(9)); // renamed company, same registered slug
    expect(afterRename).toBe(before);
  });
});

describe('slug immutability', () => {
  it('the Client model refuses to change client_slug', async () => {
    initializeClientTable(sequelize);
    const client = Client.build({ id: 1, publicId: uuid(1), clientName: 'Rio', clientSlug: 'rio-hospital', status: 'active' } as never, { isNewRecord: false, raw: true });
    client.set('clientName', 'Rio Hospital Group');
    await expect(Client.runHooks('beforeUpdate', client)).resolves.not.toThrow();
    client.set('clientSlug', 'something-else');
    await expect(Client.runHooks('beforeUpdate', client)).rejects.toThrow(/immutable/);
    await expect(Client.runHooks('beforeBulkUpdate', { attributes: { clientSlug: 'x' } })).rejects.toThrow(/immutable/);
  });
});

describe('mocked two-tenant upload', () => {
  let h: ReturnType<typeof harness>;
  beforeAll(async () => {
    h = harness();
    await upload(h.service, clientA, 'content');
    await upload(h.service, clientB, 'hero');
  });

  it('stores every variant of each client under that client\'s own root folder', () => {
    const a = h.uploaded.filter((key) => key.startsWith('rio-hospital/media/'));
    const b = h.uploaded.filter((key) => key.startsWith('birthwave/media/'));
    expect(a).toHaveLength(6);
    expect(b).toHaveLength(6);
    expect(a.length + b.length).toBe(h.uploaded.length);
    expect(h.uploaded.some((key) => key.startsWith('clients/'))).toBe(false);
    expect(h.uploaded.every((key) => key.endsWith('.webp'))).toBe(true);
  });

  it('records the generated key, bucket and a public URL built from R2_PUBLIC_BASE_URL', () => {
    const [rowA, rowB] = h.rows;
    expect(rowA!.clientId).toBe(clientA.id);
    expect(rowB!.clientId).toBe(clientB.id);
    expect(rowA!.originalObjectKey).toMatch(/^rio-hospital\/media\/[a-f0-9-]{36}\/original\.webp$/);
    expect(rowA!.originalUrl).toBe(`https://media.example.invalid/${rowA!.originalObjectKey}`);
    expect(rowA!.bucketName).toBe('synthetic-media-bucket');
  });

  it('ignores any client-supplied folder or tenant field in the request body', async () => {
    const local = harness();
    await upload(local.service, clientA, 'content', { folder: 'clients/evil', client_id: clientB.id, client_slug: clientB.slug, prefix: '../x' });
    expect(local.uploaded.every((key) => key.startsWith('rio-hospital/media/'))).toBe(true);
    expect(local.rows[0]!.clientId).toBe(clientA.id);
  });

  it.each(['avatar', 'thumbnail', 'card', 'content', 'hero'] as const)('uses the same company folder for %s uploads (logo, featured, content and template media)', async (purpose) => {
    const local = harness();
    await upload(local.service, clientB, purpose);
    expect(local.uploaded.every((key) => key.startsWith('birthwave/media/'))).toBe(true);
  });
});

describe('cross-tenant isolation', () => {
  it('rejects reading, editing, trashing, restoring and deleting another client\'s asset as not found', async () => {
    const h = harness();
    const asset = await upload(h.service, clientA);
    const intruder = actorFor(clientB);
    await expect(h.service.getMediaAsset(asset.id, clientB.id)).rejects.toMatchObject({ statusCode: 404 });
    await expect(h.service.updateMediaAsset(asset.id, { alt_text: 'x' }, intruder)).rejects.toMatchObject({ statusCode: 404 });
    await expect(h.service.moveMediaAssetToTrash(asset.id, intruder)).rejects.toMatchObject({ statusCode: 404 });
    await expect(h.service.restoreMediaAsset(asset.id, intruder)).rejects.toMatchObject({ statusCode: 404 });
    await expect(h.service.permanentlyDeleteMediaAsset(asset.id, intruder)).rejects.toMatchObject({ statusCode: 404 });
    expect(h.deleted).toHaveLength(0);
  });

  it('refuses permanent deletion and restore when a record points into another client\'s folder', async () => {
    const h = harness();
    const asset = await upload(h.service, clientA);
    Object.assign(h.rows[0]!, { status: 'trashed', originalObjectKey: `birthwave/media/${uuid(7)}/original.webp`, variantsJson: {} });
    await expect(h.service.permanentlyDeleteMediaAsset(asset.id, actorFor(clientA))).rejects.toMatchObject({ statusCode: 409 });
    await expect(h.service.restoreMediaAsset(asset.id, actorFor(clientA))).rejects.toMatchObject({ statusCode: 409 });
    expect(h.deleted).toHaveLength(0);
  });

  it('deletes only the owning client\'s own keys on permanent delete', async () => {
    const h = harness();
    const asset = await upload(h.service, clientA);
    h.rows[0]!.status = 'trashed';
    await h.service.permanentlyDeleteMediaAsset(asset.id, actorFor(clientA));
    expect(h.deleted.length).toBeGreaterThan(0);
    expect(h.deleted.every((key) => key.startsWith('rio-hospital/media/'))).toBe(true);
  });
});

describe('ownership across all three storage layouts', () => {
  const id = clientA.publicId;
  const m = uuid(5);

  it('accepts a client\'s own keys in the current and both earlier clients/ layouts', () => {
    expect(isObjectKeyOwnedByClient(`rio-hospital/media/${m}/original.webp`, owner(clientA))).toBe(true);
    expect(isObjectKeyOwnedByClient(`clients/${id}/media/${m}/original.webp`, owner(clientA))).toBe(true);
    expect(isObjectKeyOwnedByClient(`clients/rio-hospital--${id}/media/${m}/original.webp`, owner(clientA))).toBe(true);
  });

  it('keeps the single-client era prefixes (reserved roots) governed by the tenant-scoped record', () => {
    expect(isObjectKeyOwnedByClient(`pixel-eye-blog/media/${m}/original.webp`, owner(clientA))).toBe(true);
    expect(isObjectKeyOwnedByClient(`invictus-blog-crm/media/${m}/original.webp`, owner(clientA))).toBe(true);
  });

  it('rejects another client\'s keys in every layout, and unknown roots', () => {
    expect(isObjectKeyOwnedByClient(`birthwave/media/${m}/original.webp`, owner(clientA))).toBe(false);
    expect(isObjectKeyOwnedByClient(`clients/${clientB.publicId}/media/${m}/original.webp`, owner(clientA))).toBe(false);
    expect(isObjectKeyOwnedByClient(`clients/birthwave--${clientB.publicId}/media/${m}/original.webp`, owner(clientA))).toBe(false);
    expect(isObjectKeyOwnedByClient(`rio-hospital/other/${m}/original.webp`, owner(clientA))).toBe(false);
    expect(isObjectKeyOwnedByClient(`unknown-root/media/${m}/original.webp`, owner(clientA))).toBe(false);
  });

  it.each([
    ['earlier clients/{uuid}/ layout', `clients/${clientA.publicId}/media/${uuid(6)}/original.webp`],
    ['earlier clients/{slug}--{uuid}/ layout', `clients/rio-hospital--${clientA.publicId}/media/${uuid(6)}/original.webp`],
    ['single-client pixel-eye-blog/ layout', `pixel-eye-blog/media/${uuid(6)}/original.webp`]
  ])('still permanently deletes existing media stored in the %s using its stored keys and URL unchanged', async (_label, legacyKey) => {
    const h = harness();
    const asset = await upload(h.service, clientA);
    const storedUrl = `https://media.example.invalid/${legacyKey}`;
    Object.assign(h.rows[0]!, { status: 'trashed', originalObjectKey: legacyKey, variantsJson: {}, originalUrl: storedUrl });
    await h.service.permanentlyDeleteMediaAsset(asset.id, actorFor(clientA));
    expect(h.deleted).toEqual([legacyKey]);
    expect(h.rows[0]!.originalUrl).toBe(storedUrl);
  });

  it('restores existing media from the earlier layouts', async () => {
    const h = harness();
    const asset = await upload(h.service, clientA);
    Object.assign(h.rows[0]!, { status: 'trashed', originalObjectKey: `clients/${id}/media/${uuid(6)}/original.webp`, variantsJson: {} });
    const restored = await h.service.restoreMediaAsset(asset.id, actorFor(clientA));
    expect(restored.status).toBe('active');
  });
});

describe('scheduled purge ownership protection', () => {
  const trash = (row: Record<string, any>) => Object.assign(row, { status: 'trashed', purgeAfter: new Date(0) });

  it('purges only objects stored under the owning client\'s folder', async () => {
    const h = harness();
    await upload(h.service, clientA);
    await upload(h.service, clientB);
    h.rows.forEach(trash);
    const result = await h.service.purgeExpiredTrashedMediaAssets({ now: new Date() });
    expect(result).toMatchObject({ scanned: 2, purged: 2, failed: 0 });
    expect(h.deleted.filter((key) => key.startsWith('rio-hospital/'))).toHaveLength(6);
    expect(h.deleted.filter((key) => key.startsWith('birthwave/'))).toHaveLength(6);
  });

  it('refuses and flags an asset whose keys point into another client\'s folder; other assets still purge', async () => {
    const h = harness();
    await upload(h.service, clientA);
    await upload(h.service, clientB);
    h.rows.forEach(trash);
    h.rows[0]!.originalObjectKey = `birthwave/media/${uuid(8)}/original.webp`;
    h.rows[0]!.variantsJson = {};
    const result = await h.service.purgeExpiredTrashedMediaAssets({ now: new Date() });
    expect(result).toMatchObject({ scanned: 2, purged: 1, failed: 1 });
    expect(h.rows[0]!.status).toBe('delete_failed');
    expect(h.deleted.every((key) => key.startsWith('birthwave/'))).toBe(true);
    expect(h.deleted).not.toContain(h.rows[0]!.originalObjectKey);
  });

  it('refuses an asset whose owning client cannot be resolved', async () => {
    const h = harness();
    await upload(h.service, clientA);
    h.rows.forEach(trash);
    h.rows[0]!.clientId = '999';
    const result = await h.service.purgeExpiredTrashedMediaAssets({ now: new Date() });
    expect(result).toMatchObject({ purged: 0, failed: 1 });
    expect(h.deleted).toHaveLength(0);
  });

  it.each([
    `clients/${clientA.publicId}/media/${uuid(4)}/original.webp`,
    `clients/rio-hospital--${clientA.publicId}/media/${uuid(4)}/original.webp`
  ])('still purges existing assets stored with the earlier layout %s', async (legacy) => {
    const h = harness();
    await upload(h.service, clientA);
    h.rows.forEach(trash);
    Object.assign(h.rows[0]!, { originalObjectKey: legacy, variantsJson: {} });
    const result = await h.service.purgeExpiredTrashedMediaAssets({ now: new Date() });
    expect(result).toMatchObject({ purged: 1, failed: 0 });
    expect(h.deleted).toEqual([legacy]);
  });
});

describe('public media URLs follow the configured base URL', () => {
  const key = `rio-hospital/media/${uuid(3)}/hero.webp`;

  it('presents an old stored domain on the current R2_PUBLIC_BASE_URL (domain change keeps existing images working)', () => {
    expect(resolveMediaPublicUrl(`https://pub-oldhash.r2.dev/${key}`)).toBe(`https://media.example.invalid/${key}`);
    expect(resolveMediaPublicUrl(`https://pub-oldhash.r2.dev/clients/${uuid(1)}/media/${uuid(3)}/original.webp`)).toBe(`https://media.example.invalid/clients/${uuid(1)}/media/${uuid(3)}/original.webp`);
  });

  it('leaves URLs already on the current base, and empty values, unchanged', () => {
    expect(resolveMediaPublicUrl(`https://media.example.invalid/${key}`)).toBe(`https://media.example.invalid/${key}`);
    expect(resolveMediaPublicUrl(null)).toBeNull();
    expect(resolveMediaPublicUrl('not a url')).toBe('not a url');
  });

  it('builds new upload URLs from the configured base, never a hard-coded domain', async () => {
    const h = harness();
    await upload(h.service, clientA);
    expect(h.rows[0]!.originalUrl.startsWith('https://media.example.invalid/rio-hospital/media/')).toBe(true);
  });
});
