import { afterEach, describe, it, expect, vi } from 'vitest';
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import BuilderLayout from '@/app/(builder)/layout';
import { useAuth } from '@/components/auth/auth-provider';
import { isCustomTemplateBuilderEnabled } from '@/lib/feature-flags';

vi.mock('@/components/auth/auth-provider', () => ({
  useAuth: vi.fn()
}));

vi.mock('@/lib/feature-flags', () => ({
  isCustomTemplateBuilderEnabled: vi.fn()
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    replace: vi.fn()
  }),
  usePathname: () => '/templates/custom/new/builder'
}));

const base = {
  admin: null,
  workspace: null,
  workspaceContext: null,
  workspaceStatus: 'idle' as const,
  capabilities: [] as string[],
  passwordChangeRequired: false,
  hasCapability: () => false,
  hasPlatformCapability: () => false,
  login: vi.fn(),
  logout: vi.fn(),
  refreshCurrentAdmin: vi.fn(),
  completePasswordChange: vi.fn(),
  selectWorkspace: vi.fn(),
  leaveWorkspace: vi.fn(),
  retrySession: vi.fn()
};

const context = { client: { public_id: 'c1', name: 'Client One', slug: 'one', status: 'active' }, tenant_role: 'editor', platform_role: null, membership_status: 'active', session_id: '1', capabilities: ['template:create'] };

describe('Builder route guard layout tests', () => {
  afterEach(() => cleanup());

  it('should render loading state when auth profile is loading', () => {
    vi.mocked(useAuth).mockReturnValue({ ...base, status: 'loading' });

    render(<BuilderLayout><div>Builder Workspace</div></BuilderLayout>);
    expect(screen.getByText(/Checking admin session/i)).toBeInTheDocument();
    expect(screen.queryByText('Builder Workspace')).not.toBeInTheDocument();
  });

  it('should render children when authenticated in a verified workspace, flag enabled, and template:create capability', () => {
    vi.mocked(useAuth).mockReturnValue({
      ...base,
      status: 'authenticated',
      admin: { id: '1', name: 'Admin', email: 'admin@test.com', role: 'editor' },
      workspace: { mode: 'selected', active_workspace: context },
      workspaceContext: context,
      workspaceStatus: 'ready',
      capabilities: context.capabilities,
      hasCapability: (capability: string) => context.capabilities.includes(capability)
    });
    vi.mocked(isCustomTemplateBuilderEnabled).mockReturnValue(true);

    render(<BuilderLayout><div>Builder Workspace</div></BuilderLayout>);
    expect(screen.getByText('Builder Workspace')).toBeInTheDocument();
  });

  it('should not render the builder without a verified workspace', () => {
    vi.mocked(useAuth).mockReturnValue({
      ...base,
      status: 'authenticated',
      admin: { id: '1', name: 'Admin', email: 'admin@test.com', role: 'super_admin' },
      workspace: { mode: 'platform', active_workspace: null }
    });
    vi.mocked(isCustomTemplateBuilderEnabled).mockReturnValue(true);

    render(<BuilderLayout><div>Builder Workspace</div></BuilderLayout>);
    expect(screen.queryByText('Builder Workspace')).not.toBeInTheDocument();
  });
});
