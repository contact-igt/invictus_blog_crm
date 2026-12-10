import { z } from 'zod';
import { isReservedClientSlug } from '../../utils/client-slug.js';
import { clientMembershipRoles } from '../../database/tables/admin-user-clients.table.js';
import { publicTenantSettingKeys } from '../../database/tables/system-settings.table.js';
import { settingDefinitionByKey } from '../settings/settings.definitions.js';

const trimmed = (max: number) => z.string().trim().min(1).max(max);

export const clientSlugSchema = z.string().trim().toLowerCase().min(2).max(63).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and single hyphens')
  .refine((slug) => !isReservedClientSlug(slug), 'This slug is reserved for storage and cannot be used');
const hostSchema = z.string().trim().toLowerCase().max(253).regex(/^(localhost|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63})$/, 'Use a bare hostname without scheme, port or path');
const secretLikeKey = /(secret|password|passwd|token|api[_-]?key|private[_-]?key|credential)/i;

const settingSchema = z.object({
  setting_key: z.string().trim().min(2).max(120).regex(/^[a-z][a-z0-9_]*$/).refine((key) => !secretLikeKey.test(key), 'Secrets must not be stored in tenant settings'),
  setting_value: z.string().max(5000).nullable().optional(),
  setting_group: z.string().trim().min(1).max(50).regex(/^[a-z][a-z0-9_]*$/).optional(),
  is_public: z.boolean().optional()
}).strict().refine((s) => !s.is_public || publicTenantSettingKeys.has(s.setting_key), { path: ['is_public'], message: 'Only approved public setting keys may be public' });

const membershipRole = z.enum(clientMembershipRoles);
// Manual passwords follow the existing onboarding policy (12-128 characters).
const manualPassword = z.string().min(12).max(128);

export const createClientSchema = z.object({
  client_name: trimmed(191),
  // Optional: when omitted the backend derives a unique slug from the company name.
  client_slug: clientSlugSchema.optional(),
  public_host: hostSchema.nullable().optional(),
  website_url: z.string().trim().refine((value) => settingDefinitionByKey.get('website_url')!.schema.safeParse(value).success, 'Use an HTTP or HTTPS URL without credentials, query or fragment').optional(),
  administrator: z.discriminatedUnion('password_method', [
    z.object({ name: trimmed(150), email: z.string().trim().toLowerCase().email().max(191), role: membershipRole.default('client_admin'), password_method: z.literal('automatic') }).strict(),
    z.object({ name: trimmed(150), email: z.string().trim().toLowerCase().email().max(191), role: membershipRole.default('client_admin'), password_method: z.literal('manual'), password: manualPassword }).strict()
  ]).optional(),
  initial_status: z.enum(['pending', 'active']).default('pending'),
  initial_settings: z.array(settingSchema).max(50).default([])
    .refine((items) => new Set(items.map((i) => i.setting_key)).size === items.length, 'Duplicate setting keys')
}).strict();

// client_slug and public_id are immutable; status changes use the activate/deactivate operations.
export const updateClientSchema = z.object({
  client_name: trimmed(191).optional(),
  public_host: hostSchema.nullable().optional()
}).strict().refine((v) => Object.keys(v).length > 0, 'At least one field is required');

export const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().max(100).optional()
});
export const listClientsQuerySchema = listQuerySchema.extend({ status: z.enum(['pending', 'active', 'inactive']).optional() });
export const listUsersQuerySchema = listQuerySchema.extend({ status: z.enum(['active', 'inactive', 'blocked']).optional(), client_public_id: z.string().uuid().optional() });

// Platform Super Admin accounts are created only by the local setup command, never through the API.
export const createUserSchema = z.object({
  name: trimmed(150),
  email: z.string().trim().toLowerCase().email().max(191),
  // Optional. When supplied the account is usable immediately (no forced change); otherwise a one-time temporary password is generated.
  password: manualPassword.optional(),
  memberships: z.array(z.object({ client_public_id: z.string().uuid(), role: membershipRole }).strict()).max(50).default([])
    .refine((items) => new Set(items.map((i) => i.client_public_id)).size === items.length, 'Duplicate client memberships')
}).strict();

export const updateUserSchema = z.object({
  name: trimmed(150).optional(),
  email: z.string().trim().toLowerCase().email().max(191).optional()
}).strict().refine((v) => Object.keys(v).length > 0, 'At least one field is required');

export const assignMembershipSchema = z.object({ client_public_id: z.string().uuid(), role: membershipRole }).strict();
export const updateMembershipSchema = z.object({ role: membershipRole.optional(), status: z.enum(['active', 'inactive']).optional() }).strict()
  .refine((v) => Object.keys(v).length > 0, 'At least one field is required');

export const uuidParam = z.string().uuid();
export const idParam = z.string().regex(/^\d{1,19}$/);
