/** Path of a published article in this app's public reader. Always carries the owning client's public id: there is no default client. */
export function publicBlogPath(clientPublicId: string | null | undefined, slug: string | null | undefined): string | null {
  if (!clientPublicId || !slug) return null;
  return `/blog/${encodeURIComponent(clientPublicId)}/${encodeURIComponent(slug)}`;
}
