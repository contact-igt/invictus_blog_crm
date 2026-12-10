import { beforeEach, describe, expect, it, vi } from 'vitest';
import { canEditBlog, canTrashMedia, canPublishBlog, canCreateBlog, canSendNewsletter, canManageNewsletter } from './permissions';
import { publicBlogPath } from './public-links';
import { capabilitiesForRole } from '@/test/auth-caps';
import { publicClientBase, getPublicBlogBySlug } from '@/services/public-blog.service';
import { setActiveWorkspaceId, resetWorkspaceStoreForTests } from '@/services/workspace-store';
import { loadLocalDraft, saveLocalDraft } from '@/components/blogs/custom-template/builder/local-draft';
import { sampleFrontendCustomTemplateConfig } from '@/components/blogs/custom-template/custom-template-sample';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const has = (role: string) => (c: string) => capabilitiesForRole(role).includes(c);

describe('capability helpers', () => {
  it('viewer is read-only everywhere', () => {
    const v = has('viewer');
    expect(canCreateBlog(v)).toBe(false);
    expect(canEditBlog(v, 'viewer', { author: { id: '1' }, status: 'draft' }, '1')).toBe(false);
    expect(canTrashMedia(v, 'viewer', { uploaded_by: { id: '1' } }, '1')).toBe(false);
    expect(canManageNewsletter(v)).toBe(false);
    expect(canSendNewsletter(v)).toBe(false);
  });

  it('author edits only own unpublished blogs and cannot publish', () => {
    const a = has('author');
    expect(canEditBlog(a, 'author', { author: { id: '1' }, status: 'draft' }, '1')).toBe(true);
    expect(canEditBlog(a, 'author', { author: { id: '2' }, status: 'draft' }, '1')).toBe(false);
    expect(canEditBlog(a, 'author', { author: { id: '1' }, status: 'published' }, '1')).toBe(false);
    expect(canPublishBlog(a)).toBe(false);
    expect(canTrashMedia(a, 'author', { uploaded_by: { id: '2' } }, '1')).toBe(false);
  });

  it('editor manages all content and may send newsletters', () => {
    const e = has('editor');
    expect(canEditBlog(e, 'editor', { author: { id: '9' }, status: 'published' }, '1')).toBe(true);
    expect(canPublishBlog(e)).toBe(true);
    expect(canSendNewsletter(e)).toBe(true);
  });
});

describe('public client-scoped routes', () => {
  it('builds paths only with a client id and never defaults', () => {
    expect(publicBlogPath(A, 'hello world')).toBe(`/blog/${A}/hello%20world`);
    expect(publicBlogPath(null, 'x')).toBeNull();
    expect(publicBlogPath(A, '')).toBeNull();
  });

  it('rejects malformed client ids before any request', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    expect(() => publicClientBase('pixel-eye')).toThrow();
    await expect(getPublicBlogBySlug('', 'slug')).rejects.toThrow();
    expect(spy).not.toHaveBeenCalled();
    expect(publicClientBase(A.toUpperCase())).toBe(`/public/clients/${A}`);
    spy.mockRestore();
  });
});

describe('workspace-scoped local drafts', () => {
  beforeEach(() => {
    sessionStorage.clear();
    resetWorkspaceStoreForTests();
  });

  it('workspace B never sees workspace A drafts', () => {
    setActiveWorkspaceId(A);
    saveLocalDraft(JSON.parse(JSON.stringify(sampleFrontendCustomTemplateConfig)));
    expect(loadLocalDraft()).not.toBeNull();
    expect(Object.keys(sessionStorage).every((k) => k.endsWith(`::ws:${A}`))).toBe(true);

    setActiveWorkspaceId(B);
    expect(loadLocalDraft()).toBeNull();
    expect(Object.keys(sessionStorage)).toHaveLength(0);
  });

  it('does nothing without an active workspace', () => {
    saveLocalDraft(JSON.parse(JSON.stringify(sampleFrontendCustomTemplateConfig)));
    expect(Object.keys(sessionStorage)).toHaveLength(0);
    expect(loadLocalDraft()).toBeNull();
  });
});
