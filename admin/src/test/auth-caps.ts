// Test-only helper: derives the capability list the backend would return for a role, so page tests can mock useAuth().
const viewer = ['workspace:read', 'settings:read', 'blog:read', 'media:read', 'template:read', 'newsletter:read'];
const author = [...viewer, 'blog:create', 'blog:update', 'media:upload', 'template:create'];
const editor = [...author, 'blog:publish', 'blog:delete', 'media:manage', 'template:manage', 'newsletter:manage', 'newsletter:send', 'newsletter:export'];
const admin = [...editor, 'settings:manage', 'template:delete'];
const byRole: Record<string, string[]> = { viewer, author, editor, client_admin: admin, super_admin: admin };

export function capabilitiesForRole(role?: string | null): string[] {
  return byRole[role ?? ''] ?? [];
}

export function withCaps<T extends { admin?: { role?: string } | null }>(value: T, options: { platform?: boolean } = {}) {
  const role = value.admin?.role ?? 'viewer';
  const capabilities = capabilitiesForRole(role);
  return {
    workspace: { mode: 'selected', active_workspace: null },
    workspaceContext: { client: { public_id: '11111111-1111-4111-8111-111111111111', name: 'Client One', slug: 'client-one', status: 'active' }, tenant_role: role, capabilities },
    capabilities,
    hasCapability: (capability: string) => capabilities.includes(capability),
    hasPlatformCapability: () => Boolean(options.platform),
    ...value
  };
}
