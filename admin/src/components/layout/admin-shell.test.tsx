import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminShell } from './admin-shell';

const logoutMock = vi.fn();
const navigationMock = vi.hoisted(() => ({ pathname: '/dashboard', replace: vi.fn(), leave: vi.fn(), platformRole: 'super_admin', role: 'super_admin' }));

vi.mock('next/navigation', () => ({ usePathname: () => navigationMock.pathname, useRouter: () => ({ replace: navigationMock.replace }) }));

vi.mock('@/components/auth/auth-provider', () => ({
  useAuth: () => ({
    status: 'authenticated',
    admin: { id: '1', name: 'Super Admin', email: 'admin@example.com', role: navigationMock.role, platformRole: navigationMock.platformRole },
    logout: logoutMock,
    hasCapability: () => true,
    leaveWorkspace: navigationMock.leave,
    workspaceContext: { client: { public_id: 'c1', name: 'Client One', slug: 'one', status: 'active' }, tenant_role: 'client_admin', capabilities: [] }
  })
}));

describe('AdminShell', () => {
  afterEach(() => {
    cleanup();
    logoutMock.mockReset();
    navigationMock.pathname = '/dashboard';
    navigationMock.role = 'super_admin';
    navigationMock.platformRole = 'super_admin';
    navigationMock.leave.mockReset();
    navigationMock.replace.mockReset();
  });

  it('renders the dashboard shell and available blog navigation safely', () => {
    render(<AdminShell><div>Dashboard content</div></AdminShell>);
    expect(screen.getByText('Dashboard content')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Blogs/ })).toHaveAttribute('href', '/blogs');
    expect(screen.getByRole('link', { name: /Templates/ })).toHaveAttribute('href', '/templates');
    expect(screen.getByRole('link', { name: /Media Library/ })).toHaveAttribute('href', '/media');
    expect(screen.getByText('Super Admin')).toBeInTheDocument();
    expect(document.querySelector('.crm-panel')).toHaveClass('h-screen', 'overflow-hidden');
    expect(screen.getByRole('main')).toHaveClass('overflow-x-clip');
  });

  it('marks Templates active on the Templates route', () => {
    navigationMock.pathname = '/templates';
    render(<AdminShell><div>Templates content</div></AdminShell>);
    expect(screen.getByRole('link', { name: /Templates/ })).toHaveAttribute('aria-current', 'page');
  });
  it('opens the mobile navigation and closes it with Escape', async () => {
    const user = userEvent.setup();
    render(<AdminShell><div>Dashboard content</div></AdminShell>);
    const openButton = screen.getByRole('button', { name: 'Open menu' });
    await user.click(openButton);
    expect(openButton).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{Escape}');
    expect(openButton).toHaveAttribute('aria-expanded', 'false');
  });

  it('logs out safely', async () => {
    const user = userEvent.setup();
    render(<AdminShell><div>Dashboard content</div></AdminShell>);
    await user.click(screen.getByRole('button', { name: 'User menu' }));
    await user.click(screen.getByRole('menuitem', { name: /Sign out/ }));
    expect(logoutMock).toHaveBeenCalledTimes(1);
  });

  it.each(['client_admin', 'editor', 'author', 'viewer'])('hides workspace switching for %s', async (role) => {
    navigationMock.role = role;
    navigationMock.platformRole = 'viewer';
    render(<AdminShell><div>Content</div></AdminShell>);
    await userEvent.setup().click(screen.getByRole('button', { name: 'User menu' }));
    expect(screen.queryByRole('menuitem', { name: /Switch workspace/i })).not.toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Sign out/i })).toBeInTheDocument();
  });

  it('allows a platform Super Admin to switch workspaces', async () => {
    navigationMock.leave.mockResolvedValue(undefined);
    render(<AdminShell><div>Content</div></AdminShell>);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'User menu' }));
    await user.click(screen.getByRole('menuitem', { name: /Switch workspace/i }));
    expect(navigationMock.leave).toHaveBeenCalledOnce();
    expect(navigationMock.replace).toHaveBeenCalledWith('/platform');
  });
});




