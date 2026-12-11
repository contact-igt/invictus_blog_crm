import { writeFileSync } from 'node:fs';
import { Op } from 'sequelize';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultBlogBlocks } from '../src/modules/blogs/blog-block.types.js';
import { createBlogService } from '../src/modules/blogs/blog.service.js';

// Synthetic, in-memory fixtures only: no database connection or write is made. The fake Blog model applies the same
// tenant (client_id), status, search, sort, pagination and *column projection* the service asks Sequelize for, so these
// tests fail if the summary query requests content columns or loses a tenant filter.
type Row = Record<string, any>;
const db = vi.hoisted(() => ({ blogs: [] as Row[], queries: [] as any[] }));

vi.mock('../src/config/database.js', () => ({ sequelize: {} }));
vi.mock('../src/modules/auth/index.js', () => ({ AdminUser: { name: 'AdminUser' } }));
vi.mock('../src/modules/media/media.model.js', () => ({ MediaAsset: { name: 'MediaAsset', findAll: async () => [] } }));
vi.mock('../src/modules/blogs/blog-version.model.js', () => ({ BlogVersion: { name: 'BlogVersion' } }));
vi.mock('../src/modules/custom-templates/custom-template.model.js', () => ({ CustomTemplate: {}, CustomTemplateVersion: {} }));
vi.mock('../src/modules/admin/auth/auth-audit.service.js', () => ({ writeAuthAuditLog: async () => undefined }));
vi.mock('../src/modules/blogs/blog.model.js', () => {
  const project = (source: Row | null | undefined, attrs?: string[]) => {
    if (!source) return source ?? null;
    if (!attrs) return { ...source };
    return Object.fromEntries(attrs.filter((key) => key in source).map((key) => [key, source[key]]));
  };
  const hydrate = (row: Row, options: any) => {
    const includes: any[] = options.include ?? [];
    const out: Row = project(row, options.attributes) as Row;
    for (const include of includes) {
      const alias = include.as as string;
      if (alias in row) out[alias] = project(row[alias], include.attributes);
    }
    return { get: () => out, ...out };
  };
  const matches = (row: Row, where: Row) => {
    if (where.clientId !== undefined && String(row.clientId) !== String(where.clientId)) return false;
    if (where.status !== undefined && row.status !== where.status) return false;
    if (where.slug !== undefined && row.slug !== where.slug) return false;
    const or = where[Op.or as unknown as string] as Row[] | undefined;
    if (or) {
      const hit = or.some((condition) => {
        const [key, clause] = Object.entries(condition)[0] as [string, any];
        const needle = String(clause[Op.like as unknown as string]).replace(/%/g, '').toLowerCase();
        const value = key === 'slug' ? row.slug : key.includes('title') ? row.currentPublishedVersion?.title : row.currentPublishedVersion?.excerpt;
        return String(value ?? '').toLowerCase().includes(needle);
      });
      if (!hit) return false;
    }
    return true;
  };
  const Blog = {
    async findAndCountAll(options: any) {
      db.queries.push(options);
      const rows = db.blogs.filter((row) => matches(row, options.where));
      const [[column, direction, extra]] = options.order as any[];
      const sorted = [...rows].sort((a, b) => {
        const left = typeof column === 'string' ? a[column] : a.currentPublishedVersion?.title;
        const right = typeof column === 'string' ? b[column] : b.currentPublishedVersion?.title;
        const dir = (typeof column === 'string' ? direction : extra) === 'ASC' ? 1 : -1;
        return (left > right ? 1 : left < right ? -1 : 0) * dir;
      });
      const page = sorted.slice(options.offset, options.offset + options.limit);
      return { count: rows.length, rows: page.map((row) => hydrate(row, options)) };
    },
    async findOne(options: any) {
      const row = db.blogs.find((item) => matches(item, options.where));
      return row ? hydrate(row, options) : null;
    }
  };
  return { Blog };
});


const filler = (label: string, size: number) => `<p>${label} `.padEnd(size, 'lorem ipsum dolor sit amet ') + '</p>';
const blocks = (label: string) => {
  const doc = createDefaultBlogBlocks();
  doc.blocks.key_takeaways = { enabled: true, heading: 'Key', items: Array.from({ length: 5 }, (_, i) => `${label} takeaway ${i} ${'x'.repeat(120)}`) };
  doc.blocks.faq = { enabled: true, heading: 'FAQ', items: Array.from({ length: 8 }, (_, i) => ({ question: `${label} question ${i}?`, answer: 'answer '.repeat(30) })) };
  return doc;
};

const media = (clientId: number, n: number, extra: Row = {}) => ({
  id: n,
  clientId,
  status: 'active',
  originalUrl: `https://cdn.example.com/client-${clientId}/media/${n}/original.webp`,
  altText: `alt ${n}`,
  variantsJson: {
    thumbnail: { url: `https://cdn.example.com/client-${clientId}/media/${n}/thumbnail.webp`, width: 150, height: 150 },
    card: { url: `https://cdn.example.com/client-${clientId}/media/${n}/card.webp`, width: 600, height: 400 },
    content: { url: `https://cdn.example.com/client-${clientId}/media/${n}/content.webp`, width: 1200, height: 800 },
    hero: { url: `https://cdn.example.com/client-${clientId}/media/${n}/hero.webp`, width: 1920, height: 1080 },
    avatar: { url: `https://cdn.example.com/client-${clientId}/media/${n}/avatar.webp`, width: 96, height: 96 },
    original: { url: `https://cdn.example.com/client-${clientId}/media/${n}/original.webp`, width: 3000, height: 2000 }
  },
  ...extra
});

function article(clientId: number, n: number, over: Row = {}): Row {
  const title = over.title ?? `Article ${n}`;
  return {
    id: clientId * 1000 + n,
    clientId,
    slug: over.slug ?? `article-${n}`,
    status: over.status ?? 'published',
    authorId: 5,
    featuredMediaId: n,
    publishedAt: new Date(Date.UTC(2026, 0, n)),
    createdAt: new Date(Date.UTC(2026, 0, n)),
    updatedAt: new Date(Date.UTC(2026, 1, n)),
    author: { id: 5, name: `Author ${clientId}`, email: 'secret@example.com', role: 'editor' },
    featuredMedia: media(clientId, n),
    currentDraftVersion: { id: 9, title: 'DRAFT ONLY TITLE', contentHtml: '<p>unpublished draft</p>' },
    currentPublishedVersion: {
      id: clientId * 1000 + n,
      blogId: clientId * 1000 + n,
      versionNumber: 1,
      versionType: 'published',
      title,
      excerpt: over.excerpt ?? `Excerpt of ${title}`,
      contentHtml: filler(title, 20_000),
      contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x'.repeat(8_000) }] }] },
      blocksJson: blocks(title),
      seoTitle: 'seo',
      seoDescription: 'seo desc',
      canonicalUrl: 'https://example.com',
      templateKey: 'template_1',
      templateVersion: 2,
      templateConfigJson: {},
      createdAt: new Date()
    }
  };
}

const CONTENT_KEYS = ['content_html', 'content_json', 'blocks_json', 'template_config_json', 'published_version', 'draft_version', 'seo_title', 'seo_description', 'canonical_url'];
const service = () => createBlogService();

beforeEach(() => {
  db.queries.length = 0;
  db.blogs = [
    ...Array.from({ length: 12 }, (_, i) => article(1, i + 1)),
    article(1, 13, { slug: 'draft-hidden', title: 'Hidden Draft', status: 'draft' }),
    article(1, 14, { slug: 'knee-pain-guide', title: 'Knee Pain Guide' }),
    ...Array.from({ length: 5 }, (_, i) => article(2, i + 1, { title: `Tenant Two ${i + 1}`, slug: `t2-${i + 1}` })),
    article(2, 6, { slug: 'knee-pain-guide', title: 'Knee Pain Guide (tenant 2)' })
  ];
});

describe('public blog listing: view=summary', () => {
  it('excludes full article content, templates and SEO payload from every item', async () => {
    const result = await service().listPublicBlogs({ view: 'summary', limit: '20' }, '1');
    expect(result.items.length).toBeGreaterThan(0);
    for (const item of result.items) {
      for (const key of CONTENT_KEYS) expect(item, key).not.toHaveProperty(key);
      expect(Object.keys(item).sort()).toEqual(['author', 'excerpt', 'featured_media', 'id', 'published_at', 'slug', 'status', 'title', 'updated_at']);
    }
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('lorem ipsum');
    expect(serialized).not.toContain('takeaway');
    expect(serialized).not.toContain('DRAFT ONLY');
    expect(serialized).not.toContain('secret@example.com');
  });

  it('never asks the database for content columns', async () => {
    await service().listPublicBlogs({ view: 'summary' }, '1');
    const query = db.queries[0];
    expect(query.attributes).toEqual(expect.arrayContaining(['id', 'slug', 'status', 'publishedAt', 'updatedAt']));
    const version = query.include.find((include: any) => include.as === 'currentPublishedVersion');
    expect(version.attributes).toEqual(['id', 'blogId', 'title', 'excerpt']);
    for (const column of ['contentHtml', 'contentJson', 'blocksJson', 'templateConfigJson']) expect(version.attributes).not.toContain(column);
    expect(query.include.map((include: any) => include.as).sort()).toEqual(['author', 'currentPublishedVersion', 'featuredMedia']);
  });

  it('returns the listing fields: title, slug, excerpt, author name, dates and trimmed image variants', async () => {
    const result = await service().listPublicBlogs({ view: 'summary', search: 'knee' }, '1');
    expect(result.items).toHaveLength(1);
    const item = result.items[0];
    expect(item).toMatchObject({ title: 'Knee Pain Guide', slug: 'knee-pain-guide', excerpt: 'Excerpt of Knee Pain Guide', status: 'published', author: { id: '5', name: 'Author 1' } });
    expect(item.published_at).toBeInstanceOf(Date);
    expect(item.updated_at).toBeInstanceOf(Date);
    expect(Object.keys(item.featured_media!.variants).sort()).toEqual(['card', 'content', 'hero', 'thumbnail']);
    expect(item.featured_media!.variants.card).toEqual({ url: 'https://cdn.example.com/client-1/media/14/card.webp', width: 600, height: 400 });
    expect(item.featured_media!.original_url).toContain('/original.webp');
  });

  it('keeps pagination, search, sorting and published-only filtering', async () => {
    const svc = service();
    const first = await svc.listPublicBlogs({ view: 'summary', limit: '5', page: '1' }, '1');
    const third = await svc.listPublicBlogs({ view: 'summary', limit: '5', page: '3' }, '1');
    expect(first.pagination).toEqual({ page: 1, limit: 5, total_items: 13, total_pages: 3, has_next_page: true, has_previous_page: false });
    expect(third.items).toHaveLength(3);
    expect(third.pagination.has_next_page).toBe(false);
    const all = (await svc.listPublicBlogs({ view: 'summary', limit: '50' }, '1')).items.map((i) => i.slug);
    expect(all).not.toContain('draft-hidden');
    const oldest = await svc.listPublicBlogs({ view: 'summary', sort_by: 'published_at', sort_order: 'asc', limit: '3' }, '1');
    expect(oldest.items.map((i) => i.slug)).toEqual(['article-1', 'article-2', 'article-3']);
    const byTitle = await svc.listPublicBlogs({ view: 'summary', sort_by: 'title', sort_order: 'asc', limit: '2' }, '1');
    expect(byTitle.items.map((i) => i.title)).toEqual(['Article 1', 'Article 10']);
    expect((await svc.listPublicBlogs({ view: 'summary', search: 'no-such-thing' }, '1')).items).toEqual([]);
  });

  it('keeps two tenants isolated, including identical slugs', async () => {
    const svc = service();
    const one = await svc.listPublicBlogs({ view: 'summary', limit: '50' }, '1');
    const two = await svc.listPublicBlogs({ view: 'summary', limit: '50' }, '2');
    expect(two.items.map((i) => i.title).every((t) => t.startsWith('Tenant Two') || t.includes('tenant 2'))).toBe(true);
    expect(JSON.stringify(two)).not.toContain('client-1/');
    expect(JSON.stringify(one)).not.toContain('client-2/');
    expect(JSON.stringify(one)).not.toContain('Tenant Two');
    const search1 = await svc.listPublicBlogs({ view: 'summary', search: 'knee' }, '1');
    const search2 = await svc.listPublicBlogs({ view: 'summary', search: 'knee' }, '2');
    expect(search1.items[0].title).toBe('Knee Pain Guide');
    expect(search2.items[0].title).toBe('Knee Pain Guide (tenant 2)');
    for (const query of db.queries) expect(['1', '2']).toContain(String(query.where.clientId));
  });

  it('rejects an unknown view value', async () => {
    await expect(service().listPublicBlogs({ view: 'everything' }, '1')).rejects.toThrow();
  });
});

describe('public blog listing: full mode and detail are unchanged', () => {
  it('defaults to the full response with published_version content', async () => {
    const result = await service().listPublicBlogs({ limit: '2' }, '1');
    expect(db.queries[0].attributes).toBeUndefined();
    const item: any = result.items[0];
    expect(item.published_version.content_html).toContain('lorem ipsum');
    expect(item.published_version.blocks_json.blocks.faq.items.length).toBe(8);
    expect(item.published_version.template_key).toBe('template_1');
    const explicit: any = (await service().listPublicBlogs({ view: 'full', limit: '2' }, '1')).items[0];
    expect(Object.keys(explicit).sort()).toEqual(Object.keys(item).sort());
  });

  it('detail endpoint still returns complete content and stays tenant scoped', async () => {
    const detail: any = await service().getPublicBlogBySlug('knee-pain-guide', '1');
    expect(detail.title).toBe('Knee Pain Guide');
    expect(detail.published_version.content_html).toContain('lorem ipsum');
    expect(detail.published_version.blocks_json.blocks.key_takeaways.items).toHaveLength(5);
    expect(detail.published_version.seo_title).toBe('seo');
    const other: any = await service().getPublicBlogBySlug('knee-pain-guide', '2');
    expect(other.title).toBe('Knee Pain Guide (tenant 2)');
    await expect(service().getPublicBlogBySlug('draft-hidden', '1')).rejects.toThrow(/not found/i);
    await expect(service().getPublicBlogBySlug('t2-1', '1')).rejects.toThrow(/not found/i);
  });
});

describe('payload size, summary vs full (identical synthetic fixtures)', () => {
  it('is dramatically smaller', async () => {
    const svc = service();
    const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify({ success: true, message: 'Published blogs fetched', data: value }));
    const full = bytes(await svc.listPublicBlogs({ limit: '9' }, '1'));
    const summary = bytes(await svc.listPublicBlogs({ view: 'summary', limit: '9' }, '1'));
    const reduction = 1 - summary / full;
    console.log(`[payload] 9 articles: full=${full} B, summary=${summary} B, reduction=${(reduction * 100).toFixed(1)}%`);
    expect(summary).toBeLessThan(full * 0.1);
    if (process.env.PHASE4_DUMP) {
      writeFileSync(process.env.PHASE4_DUMP, JSON.stringify({ success: true, message: 'Published blogs fetched', data: await svc.listPublicBlogs({ view: 'summary', limit: '9' }, '1') }));
    }
  });
});
