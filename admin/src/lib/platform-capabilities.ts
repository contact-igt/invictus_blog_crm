import type { PlatformRole } from '@/types/auth';

/** Mirrors the backend's platform capability list. Only the platform Super Admin holds any of them. */
export const platformCapabilities = [
  'platform:clients:read',
  'platform:clients:manage',
  'platform:users:read',
  'platform:users:manage',
  'platform:memberships:manage'
] as const;
export type PlatformCapability = (typeof platformCapabilities)[number];

/** UI visibility only: the backend authorizes every platform request itself. */
export function platformCapabilitiesFor(role: PlatformRole | null | undefined): readonly PlatformCapability[] {
  return role === 'super_admin' ? platformCapabilities : [];
}
