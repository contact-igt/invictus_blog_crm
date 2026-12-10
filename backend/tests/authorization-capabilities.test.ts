import { describe, expect, it } from 'vitest';
import { hasPlatformCapability, platformCapabilities, roleHasTenantCapability, tenantCapabilities, type EffectiveTenantRole } from '../src/modules/admin/authorization/capabilities.js';

describe('capability matrix', () => {
  it('grants platform capabilities only to the platform Super Admin', () => {
    for (const capability of platformCapabilities) {
      expect(hasPlatformCapability('super_admin', capability)).toBe(true);
      expect(hasPlatformCapability(null, capability)).toBe(false);
      expect(hasPlatformCapability(undefined, capability)).toBe(false);
    }
  });

  it('never gives any tenant role a platform capability', () => {
    for (const role of ['client_admin', 'editor', 'author', 'viewer'] as const) {
      for (const capability of platformCapabilities) expect(hasPlatformCapability(role as never, capability)).toBe(false);
    }
  });

  it('keeps tenant roles strictly nested: viewer < author < editor < client_admin', () => {
    const order: EffectiveTenantRole[] = ['viewer', 'author', 'editor', 'client_admin'];
    for (let i = 0; i < order.length - 1; i += 1) {
      const lower = tenantCapabilities.filter((c) => roleHasTenantCapability(order[i]!, c));
      const higher = tenantCapabilities.filter((c) => roleHasTenantCapability(order[i + 1]!, c));
      expect(lower.every((c) => higher.includes(c))).toBe(true);
      expect(higher.length).toBeGreaterThan(lower.length);
    }
  });

  it('restricts sensitive capabilities', () => {
    expect(roleHasTenantCapability('viewer', 'blog:create')).toBe(false);
    expect(roleHasTenantCapability('author', 'blog:publish')).toBe(false);
    expect(roleHasTenantCapability('editor', 'settings:manage')).toBe(false);
    expect(roleHasTenantCapability('client_admin', 'settings:manage')).toBe(true);
    expect(roleHasTenantCapability('platform_super_admin', 'settings:manage')).toBe(true);
  });

  it('treats unknown roles, including legacy global roles, as having no capability', () => {
    expect(roleHasTenantCapability('super_admin' as never, 'blog:read')).toBe(false);
    expect(roleHasTenantCapability(undefined as never, 'workspace:read')).toBe(false);
  });
});
