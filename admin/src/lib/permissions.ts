/**
 * UI visibility helpers driven by the verified workspace capabilities (GET /workspace/context). The backend remains the
 * authority and re-checks every action, including author ownership.
 */
export type HasCapability = (capability: string) => boolean;

/** Roles that may act on every record in the workspace (authors are limited to their own). Mirrors the backend. */
export const managesAllContent = (role?: string | null): boolean => role === 'super_admin' || role === 'client_admin' || role === 'editor';

const owns = (ownerId: string | number | null | undefined, adminId?: string | null): boolean => ownerId != null && adminId != null && String(ownerId) === String(adminId);

export const canCreateBlog = (has: HasCapability) => has('blog:create');
export const canPublishBlog = (has: HasCapability) => has('blog:publish');
export const canRestoreBlog = (has: HasCapability) => has('blog:delete');
/** Edit/trash: authors only on their own unpublished posts; viewers never. */
export function canEditBlog(has: HasCapability, role: string | null | undefined, blog: { author?: { id?: string | number } | null; status?: string } | null | undefined, adminId?: string | null): boolean {
  if (!has('blog:update')) return false;
  if (!blog) return true;
  return managesAllContent(role) || (role === 'author' && owns(blog.author?.id, adminId) && blog.status !== 'published');
}

export const canUploadMedia = (has: HasCapability) => has('media:upload');
export const canPermanentlyDeleteMedia = (has: HasCapability) => has('media:manage');
export function canTrashMedia(has: HasCapability, role: string | null | undefined, asset: { uploaded_by?: { id?: string | number } | null }, adminId?: string | null): boolean {
  if (!has('media:upload')) return false;
  return managesAllContent(role) || (role === 'author' && owns(asset.uploaded_by?.id, adminId));
}

export const canCreateTemplate = (has: HasCapability) => has('template:create');
export const canDeleteTemplate = (has: HasCapability) => has('template:delete');
export function canEditCustomTemplate(has: HasCapability, role: string | null | undefined, template: { owner?: { id?: string | number } | null }, adminId?: string | null): boolean {
  return has('template:create') && (managesAllContent(role) || (role === 'author' && owns(template.owner?.id, adminId)));
}
export function canViewCustomTemplate(has: HasCapability, role: string | null | undefined, template: { owner?: { id?: string | number } | null }, adminId?: string | null): boolean {
  if (!has('template:read')) return false;
  return managesAllContent(role) || role === 'viewer' || (role === 'author' && owns(template.owner?.id, adminId));
}

export const canReadNewsletter = (has: HasCapability) => has('newsletter:read');
export const canManageNewsletter = (has: HasCapability) => has('newsletter:manage');
export const canSendNewsletter = (has: HasCapability) => has('newsletter:send');
export const canExportNewsletter = (has: HasCapability) => has('newsletter:export');
