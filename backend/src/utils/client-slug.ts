/**
 * Storage roots that a client slug may never take. New media lives at {client_slug}/media/..., so a slug equal to one of
 * these would collide with the older object layouts:
 *  - "clients": the earlier clients/{uuid}/... and clients/{slug}--{uuid}/... layouts.
 *  - "pixel-eye-blog", "invictus-blog-crm": prefixes used by the single-client generation of the app (R2_OBJECT_PREFIX).
 */
export const RESERVED_CLIENT_SLUGS: readonly string[] = ['clients', 'pixel-eye-blog', 'invictus-blog-crm'];

export const isReservedClientSlug = (slug: string): boolean => RESERVED_CLIENT_SLUGS.includes(slug.toLowerCase());
