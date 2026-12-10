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
  isObjectKeyOwnedByClient
} from '../src/services/integrations/cloudflare.service.js';
import { resolveMediaPublicUrl } from '../src/services/integrations/cloudflare.service.js';
import { slugify } from '../src/modules/platform/platform-clients.service.js';
import type { TenantActor } from '../src/modules/admin/tenant/tenant-actor.js';

const uuid = (n: number) => `${String(n).repeat(8)}-aaaa-4aaa-8aaa-${String(n).repeat(12)}`;
const clientA = { id: '1', publicId: uuid(1), slug: 'acme-eye-care' };
const clientB = { id: '2', publicId: uuid(2), slug: 'bright-smiles' };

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
    auditWriter: (async () => undefined) as never,
    clientPublicIdLookup: async () => new Map([[clientA.id, clientA.publicId], [clientB.id, clientB.publicId]])
  });
  return { service, rows, uploaded, deleted };
}

const upload = (service: ReturnType<typeof harness>['service'], client: typeof clientA, purpose = 'content' as const, extraBody: Record<string, unknown> = {}) =>
  service.uploadMediaAsset({ file: jpeg(), body: { purpose, uploaded_by: 'admin-1', ...extraBody } as never, client });

const actorFor = (client: typeof clientA): TenantActor => ({ id: 'admin-1', role: 'client_admin', clientId: client.id, clientPublicId: client.publicId, clientSlug: client.slug });

describe('tenant media storage keys', () => {
  it('builds readable immutable folders: clients/{slug}--{public_id}/media/{media_id}/{variant}.webp', () => {
    const mediaId = uuid(9);
    expect(generateR2ObjectKey(clientA, mediaId, 'hero')).toBe(`clients/acme-eye-care--${clientA.publicId}/media/${mediaId}/hero.webp`);
    expect(buildClientStoragePrefix(clientB)).toBe(`clients/bright-smiles--${clientB.publicId}`);
  });

  it('rejects malformed slugs and ids so a crafted value can never alter the path', () => {
    for (const slug of ['', 'a', 'Has Space', '../evil', 'two--hyphens', 'trailing-', '-leading', 'a/b', 'x'.repeat(64)]) {
      expect(() => buildClientStoragePrefix({ slug, publicId: clientA.publicId })).toThrow();
    }
    expect(() => buildClientStoragePrefix({ slug: 'ok-slug', publicId: '../../etc' })).toThrow();
    expect(() => generateR2ObjectKey(clientA, '../../x')).toThrow();
  });

  it.each([
    ['Dr. Smith & Sons — Eye Care!', 'dr-smith-sons-eye-care'],
    ['  Café   Ñandú  ', 'cafe-nandu'],
    ['日本語の会社', 'client'],
    ['A/B "Test" <Co>', 'a-b-test-co']
  ])('company name %j yields a path-safe slug (%s) that builds a valid prefix', (name, expected) => {
    const slug = slugify(name);
    expect(slug).toBe(expected);
    expect(buildClientStoragePrefix({ slug, publicId: clientA.publicId })).toMatch(/^clients\/[a-z0-9-]+--[a-f0-9-]{36}$/);
  });

  it('keeps similar or duplicate company names in separate folders because the public id is part of the path', () => {
    const first = buildClientStoragePrefix({ slug: slugify('Acme Eye Care'), publicId: uuid(1) });
    const second = buildClientStoragePrefix({ slug: slugify('Acme Eye Care'), publicId: uuid(2) });
    const third = buildClientStoragePrefix({ slug: slugify('Acme  Eye-Care'), publicId: uuid(3) });
    expect(new Set([first, second, third]).size).toBe(3);
  });

  it('does not depend on the display name: only the immutable slug and public id build the key', () => {
    const before = generateR2ObjectKey({ slug: clientA.slug, publicId: clientA.publicId }, uuid(9));
    // A renamed company keeps the same registered slug/public id, so keys (and stored URLs) are unchanged.
    const afterRename = generateR2ObjectKey({ slug: clientA.slug, publicId: clientA.publicId }, uuid(9));
    expect(afterRename).toBe(before);
  });
});

describe('mocked two-tenant upload', () => {
  let h: ReturnType<typeof harness>;
  beforeAll(async () => {
    h = harness();
    await upload(h.service, clientA, 'content');
    await upload(h.service, clientB, 'hero');
  });

  it('stores every variant of each client under that client\'s own folder', () => {
    const a = h.uploaded.filter((key) => key.startsWith(`clients/acme-eye-care--${clientA.publicId}/media/`));
    const b = h.uploaded.filter((key) => key.startsWith(`clients/bright-smiles--${clientB.publicId}/media/`));
    expect(a).toHaveLength(6);
    expect(b).toHaveLength(6);
    expect(a.length + b.length).toBe(h.uploaded.length);
    expect(h.uploaded.every((key) => key.endsWith('.webp'))).toBe(true);
  });

  it('records the generated key, bucket and public URL on the tenant-scoped asset', () => {
    const [rowA, rowB] = h.rows;
    expect(rowA!.clientId).toBe(clientA.id);
    expect(rowB!.clientId).toBe(clientB.id);
    expect(rowA!.originalObjectKey).toMatch(new RegExp(`^clients/acme-eye-care--${clientA.publicId}/media/[a-f0-9-]{36}/original\\.webp$`));
    expect(rowA!.originalUrl).toBe(`https://media.example.invalid/${rowA!.originalObjectKey}`);
    expect(rowA!.bucketName).toBe('synthetic-media-bucket');
  });

  it('ignores any client-supplied folder or tenant field in the request body', async () => {
    const local = harness();
    await upload(local.service, clientA, 'content', { folder: 'clients/evil', client_id: clientB.id, client_slug: clientB.slug, prefix: '../x' });
    expect(local.uploaded.every((key) => key.startsWith(`clients/acme-eye-care--${clientA.publicId}/`))).toBe(true);
    expect(local.rows[0]!.clientId).toBe(clientA.id);
  });

  it.each(['avatar', 'thumbnail', 'card', 'content', 'hero'] as const)('uses the same client folder for %s uploads (logo, featured, content and template media)', async (purpose) => {
    const local = harness();
    await upload(local.service, clientB, purpose);
    expect(local.uploaded.every((key) => key.startsWith(`clients/bright-smiles--${clientB.publicId}/media/`))).toBe(true);
  });
});

describe('cross-tenant isolation', () => {
  it('rejects reading, editing, trashing and deleting another client\'s asset as not found', async () => {
    const h = harness();
    const asset = await upload(h.service, clientA);
    const intruder = actorFor(clientB);
    await expect(h.service.getMediaAsset(asset.id, clientB.id)).rejects.toMatchObject({ statusCode: 404 });
    await expect(h.service.updateMediaAsset(asset.id, { alt_text: 'x' }, intruder)).rejects.toMatchObject({ statusCode: 404 });
    await expect(h.service.moveMediaAssetToTrash(asset.id, intruder)).rejects.toMatchObject({ statusCode: 404 });
    await expect(h.service.permanentlyDeleteMediaAsset(asset.id, intruder)).rejects.toMatchObject({ statusCode: 404 });
    expect(h.deleted).toHaveLength(0);
  });

  it('refuses to delete objects stored under another client\'s folder even if a record points at them', async () => {
    const h = harness();
    const asset = await upload(h.service, clientA);
    const row = h.rows[0]!;
    row.status = 'trashed';
    row.originalObjectKey = `clients/bright-smiles--${clientB.publicId}/media/${uuid(7)}/original.webp`;
    await expect(h.service.permanentlyDeleteMediaAsset(asset.id, actorFor(clientA))).rejects.toMatchObject({ statusCode: 409 });
    expect(h.deleted).toHaveLength(0);
  });

  it('deletes only the owning client\'s own keys on permanent delete', async () => {
    const h = harness();
    const asset = await upload(h.service, clientA);
    h.rows[0]!.status = 'trashed';
    await h.service.permanentlyDeleteMediaAsset(asset.id, actorFor(clientA));
    expect(h.deleted.length).toBeGreaterThan(0);
    expect(h.deleted.every((key) => key.startsWith(`clients/acme-eye-care--${clientA.publicId}/`))).toBe(true);
  });
});

describe('existing media compatibility', () => {
  it('still recognises the earlier clients/{public_id}/ layout, the new layout and non-clients legacy keys as owned', () => {
    const id = clientA.publicId;
    expect(isObjectKeyOwnedByClient(`clients/${id}/media/${uuid(5)}/original.webp`, id)).toBe(true);
    expect(isObjectKeyOwnedByClient(`clients/acme-eye-care--${id}/media/${uuid(5)}/original.webp`, id)).toBe(true);
    expect(isObjectKeyOwnedByClient(`pixel-eye-blog/media/${uuid(5)}/original.webp`, id)).toBe(true);
    expect(isObjectKeyOwnedByClient(`clients/${clientB.publicId}/media/${uuid(5)}/original.webp`, id)).toBe(false);
    expect(isObjectKeyOwnedByClient(`clients/bright-smiles--${clientB.publicId}/media/x/original.webp`, id)).toBe(false);
  });

  it('permanently deletes an existing asset stored with the earlier layout using its stored keys unchanged', async () => {
    const h = harness();
    const asset = await upload(h.service, clientA);
    const legacyKey = `clients/${clientA.publicId}/media/${uuid(6)}/original.webp`;
    Object.assign(h.rows[0]!, { status: 'trashed', originalObjectKey: legacyKey, variantsJson: {}, originalUrl: `https://media.example.invalid/${legacyKey}` });
    await h.service.permanentlyDeleteMediaAsset(asset.id, actorFor(clientA));
    expect(h.deleted).toEqual([legacyKey]);
    expect(h.rows[0]!.originalUrl).toBe(`https://media.example.invalid/${legacyKey}`);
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
    expect(h.deleted.filter((key) => key.includes(clientA.publicId))).toHaveLength(6);
    expect(h.deleted.filter((key) => key.includes(clientB.publicId))).toHaveLength(6);
  });

  it('refuses and flags an asset whose keys point into another client\'s folder; other assets still purge', async () => {
    const h = harness();
    await upload(h.service, clientA);
    await upload(h.service, clientB);
    h.rows.forEach(trash);
    h.rows[0]!.originalObjectKey = `clients/bright-smiles--${clientB.publicId}/media/${uuid(8)}/original.webp`;
    h.rows[0]!.variantsJson = {};
    const result = await h.service.purgeExpiredTrashedMediaAssets({ now: new Date() });
    expect(result).toMatchObject({ scanned: 2, purged: 1, failed: 1 });
    expect(h.rows[0]!.status).toBe('delete_failed');
    expect(h.deleted.some((key) => key.includes('bright-smiles--') && key === h.rows[0]!.originalObjectKey)).toBe(false);
    expect(h.deleted.every((key) => key.includes(clientB.publicId))).toBe(true);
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

  it('still purges existing assets stored with the earlier clients/{public_id}/ layout', async () => {
    const h = harness();
    await upload(h.service, clientA);
    h.rows.forEach(trash);
    const legacy = `clients/${clientA.publicId}/media/${uuid(4)}/original.webp`;
    Object.assign(h.rows[0]!, { originalObjectKey: legacy, variantsJson: {} });
    const result = await h.service.purgeExpiredTrashedMediaAssets({ now: new Date() });
    expect(result).toMatchObject({ purged: 1, failed: 0 });
    expect(h.deleted).toEqual([legacy]);
  });
});

describe('public media URLs follow the configured base URL', () => {
  const key = `clients/acme-eye-care--${clientA.publicId}/media/${uuid(3)}/hero.webp`;

  it('presents an old stored domain on the current R2_PUBLIC_BASE_URL (domain change keeps existing images working)', () => {
    expect(resolveMediaPublicUrl(`https://pub-oldhash.r2.dev/${key}`)).toBe(`https://media.example.invalid/${key}`);
  });

  it('leaves URLs already on the current base, and empty values, unchanged', () => {
    expect(resolveMediaPublicUrl(`https://media.example.invalid/${key}`)).toBe(`https://media.example.invalid/${key}`);
    expect(resolveMediaPublicUrl(null)).toBeNull();
    expect(resolveMediaPublicUrl('not a url')).toBe('not a url');
  });

  it('builds new upload URLs from the configured base, never a hard-coded domain', async () => {
    const h = harness();
    await upload(h.service, clientA);
    expect(h.rows[0]!.originalUrl.startsWith('https://media.example.invalid/clients/acme-eye-care--')).toBe(true);
  });
});
