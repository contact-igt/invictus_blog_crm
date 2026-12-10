import { z } from 'zod';
import { AdminUser } from '../../modules/auth/index.js';
import { writeAuthAuditLog } from '../../modules/admin/auth/auth-audit.service.js';
import { revokeAllSessionsForUser } from '../../modules/admin/auth/auth-session-lifecycle.service.js';
import { hashPassword } from './password.service.js';

export const superAdminSetupSchema = z.object({
  name: z.string().trim().min(1).max(150),
  email: z.string().trim().toLowerCase().email().max(191),
  password: z.string().min(12, 'must be at least 12 characters').max(128, 'must be at most 128 characters')
});
export type SuperAdminSetupInput = z.infer<typeof superAdminSetupSchema>;

const resetSchema = superAdminSetupSchema.omit({ name: true });
type EnvSource = Record<string, string | undefined>;

const KEYS = { name: 'INITIAL_SUPER_ADMIN_NAME', email: 'INITIAL_SUPER_ADMIN_EMAIL', password: 'INITIAL_SUPER_ADMIN_PASSWORD' } as const;

/**
 * Reads the credentials from the environment (backend/.env is loaded by the environment configuration). Nothing is prompted
 * or generated. Errors name the variable and the rule only, never the value.
 */
export function readSuperAdminCredentials(source: EnvSource = process.env, options: { requireName: boolean }): SuperAdminSetupInput {
  const wanted = options.requireName ? (['name', 'email', 'password'] as const) : (['email', 'password'] as const);
  const missing = wanted.filter((field) => !source[KEYS[field]]?.trim());
  if (missing.length > 0) throw new Error(`Missing required .env value(s): ${missing.map((field) => KEYS[field]).join(', ')}`);

  const schema = options.requireName ? superAdminSetupSchema : resetSchema;
  const parsed = schema.safeParse({ name: source[KEYS.name], email: source[KEYS.email], password: source[KEYS.password] });
  if (!parsed.success) {
    throw new Error(`Invalid .env value(s): ${parsed.error.issues.map((issue) => `${KEYS[issue.path[0] as keyof typeof KEYS] ?? String(issue.path[0])} ${issue.message}`).join('; ')}`);
  }
  const data = parsed.data as SuperAdminSetupInput;
  assertPasswordPolicy(data.email, data.password);
  return data;
}

function assertPasswordPolicy(email: string, password: string): void {
  const local = email.split('@')[0]!.toLowerCase();
  if (local.length >= 4 && password.toLowerCase().includes(local)) throw new Error(`Invalid .env value(s): ${KEYS.password} must not contain the email name`);
}

export type SuperAdminSetupResult =
  | { status: 'created'; adminUserId: string; email: string }
  | { status: 'already_exists'; adminUserId: string; email: string };

/**
 * Idempotent platform Super Admin provisioning. Only reachable from the local setup command; there is no HTTP route.
 * - Same email already a Super Admin: no change (password is NOT overwritten; use the reset command for that).
 * - Email belongs to a non-Super-Admin identity: refused (no silent privilege elevation).
 * - A different Super Admin already exists: refused unless `allowAdditional` is set.
 * Only the scrypt hash is stored; the password and hash are never returned, logged or audited.
 */
export async function provisionPlatformSuperAdmin(raw: SuperAdminSetupInput, options: { allowAdditional?: boolean } = {}): Promise<SuperAdminSetupResult> {
  const input = superAdminSetupSchema.parse(raw);
  assertPasswordPolicy(input.email, input.password);

  const existing = await AdminUser.findOne({ where: { email: input.email }, paranoid: false });
  if (existing) {
    if (existing.role === 'super_admin') return { status: 'already_exists', adminUserId: String(existing.id), email: existing.email };
    throw new Error('An identity with this email already exists and is not a Super Admin; refusing to elevate it');
  }
  if (!options.allowAdditional) {
    const anySuperAdmin = await AdminUser.findOne({ where: { role: 'super_admin' } });
    if (anySuperAdmin) throw new Error('A platform Super Admin already exists; pass --allow-additional to create another');
  }

  const user = await AdminUser.create({
    name: input.name,
    email: input.email,
    passwordHash: await hashPassword(input.password),
    role: 'super_admin',
    status: 'active',
    lockedUntil: null,
    lastLoginAt: null,
    passwordChangedAt: new Date()
  });
  await writeAuthAuditLog({ action: 'PLATFORM_SUPER_ADMIN_PROVISIONED', adminUserId: String(user.id), clientId: null, entityType: 'admin_user', entityId: String(user.id), metadata: { source: 'local_setup_command' } });
  return { status: 'created', adminUserId: String(user.id), email: user.email };
}

/** Replaces the hash of an existing, active-or-inactive Super Admin and revokes every session. Never creates accounts. */
export async function resetPlatformSuperAdminPassword(raw: { email: string; password: string }): Promise<{ adminUserId: string; email: string; revokedSessions: number }> {
  const input = resetSchema.parse(raw);
  assertPasswordPolicy(input.email, input.password);
  const user = await AdminUser.findOne({ where: { email: input.email } });
  if (!user || user.role !== 'super_admin') throw new Error('No platform Super Admin exists with the configured email; nothing was changed');

  const passwordHash = await hashPassword(input.password);
  await user.update({ passwordHash, passwordChangedAt: new Date(), failedLoginAttempts: 0, lockedUntil: null });
  const revokedSessions = await revokeAllSessionsForUser(String(user.id));
  await writeAuthAuditLog({ action: 'PLATFORM_SUPER_ADMIN_PASSWORD_RESET', adminUserId: String(user.id), clientId: null, entityType: 'admin_user', entityId: String(user.id), metadata: { source: 'local_reset_command', revoked_sessions: revokedSessions } });
  return { adminUserId: String(user.id), email: user.email, revokedSessions };
}
