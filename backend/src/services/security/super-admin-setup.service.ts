import { z } from 'zod';
import { AdminUser } from '../../modules/auth/index.js';
import { writeAuthAuditLog } from '../../modules/admin/auth/auth-audit.service.js';
import { hashPassword } from './password.service.js';

export const superAdminSetupSchema = z.object({
  name: z.string().trim().min(1).max(150),
  email: z.string().trim().toLowerCase().email().max(191),
  password: z.string().min(12, 'Use at least 12 characters').max(128)
});
export type SuperAdminSetupInput = z.infer<typeof superAdminSetupSchema>;

export type SuperAdminSetupResult =
  | { status: 'created'; adminUserId: string; email: string }
  | { status: 'already_exists'; adminUserId: string; email: string };

/**
 * Idempotent platform Super Admin provisioning. Only reachable from the local setup command; there is no HTTP route.
 * - Same email already a Super Admin: no change (password is NOT overwritten).
 * - Email belongs to a non-Super-Admin identity: refused (no silent privilege elevation).
 * - A different Super Admin already exists: refused unless `allowAdditional` is set.
 * The password and its hash are never returned, logged or audited.
 */
export async function provisionPlatformSuperAdmin(raw: SuperAdminSetupInput, options: { allowAdditional?: boolean } = {}): Promise<SuperAdminSetupResult> {
  const input = superAdminSetupSchema.parse(raw);
  if (input.password.toLowerCase().includes(input.email.split('@')[0]!.toLowerCase()) && input.email.split('@')[0]!.length >= 4) {
    throw new Error('Password must not contain the email name');
  }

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
