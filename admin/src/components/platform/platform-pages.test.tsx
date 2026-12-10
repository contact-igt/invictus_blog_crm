import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PlatformHomePage from '@/app/(platform)/platform/page';
import ClientsPage from '@/app/(platform)/platform/clients/page';
import UsersPage from '@/app/(platform)/platform/users/page';
import UserDetailPage from '@/app/(platform)/platform/users/[userId]/page';
import { PlatformShell } from './platform-shell';

const api = vi.hoisted(() => ({
  listClients: vi.fn(), listUsers: vi.fn(), createClient: vi.fn(), createUser: vi.fn(), getUser: vi.fn(), recoverPassword: vi.fn(), setUserStatus: vi.fn()
}));
vi.mock('@/services/platform.service', () => ({ platformApi: api }));
const nav = vi.hoisted(() => ({ params: { userId: '9' } as Record<string, string> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }), usePathname: () => '/platform', useParams: () => nav.params }));
const auth = vi.hoisted(() => ({ caps: ['platform:clients:read', 'platform:clients:manage', 'platform:users:read', 'platform:users:manage', 'platform:memberships:manage'] as string[] }));
vi.mock('@/components/auth/auth-provider', () => ({
  useAuth: () => ({ admin: { id: '1', name: 'Root', email: 'root@example.com', role: 'super_admin' }, hasPlatformCapability: (c: string) => auth.caps.includes(c), selectWorkspace: vi.fn(), logout: vi.fn() })
}));

const client = (n: number, status = 'active') => ({ public_id: `00000000-0000-4000-8000-00000000000${n}`, client_name: `Client ${n}`, client_slug: `client-${n}`, public_host: null, status, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' });
const page = (clients: unknown[], total = clients.length) => ({ clients, pagination: { page: 1, limit: 15, total } });
const user = (over: Record<string, unknown> = {}) => ({ id: '9', name: 'Pat Client', email: 'pat@example.com', platform_role: null, status: 'active', is_locked: false, password_change_required: false, last_login_at: null, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', ...over });

describe('platform pages', () => {
  beforeEach(() => { auth.caps = ['platform:clients:read', 'platform:clients:manage', 'platform:users:read', 'platform:users:manage', 'platform:memberships:manage']; });
  afterEach(() => { cleanup(); Object.values(api).forEach((fn) => fn.mockReset()); sessionStorage.clear(); localStorage.clear(); });

  it('shows real counts from the platform APIs and a clear error state', async () => {
    api.listClients.mockImplementation(async (query: { status?: string; limit: number }) => query.limit === 6 ? page([client(1)], 1) : page([], query.status === 'active' ? 3 : query.status === 'pending' ? 1 : query.status === 'inactive' ? 0 : 4));
    api.listUsers.mockImplementation(async (query: { status?: string }) => ({ users: [], pagination: { page: 1, limit: 1, total: query.status === 'active' ? 6 : query.status === 'inactive' ? 1 : 7 } }));
    render(<PlatformHomePage />);
    const clients = await screen.findByLabelText('Client statistics');
    expect(within(clients).getByText('4')).toBeInTheDocument();
    expect(within(clients).getByText('3')).toBeInTheDocument();
    expect(within(screen.getByLabelText('User statistics')).getByText('7')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open workspace' })).toBeInTheDocument();
    cleanup();
    api.listClients.mockRejectedValue(new Error('boom'));
    render(<PlatformHomePage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('We could not load this data.');
  });

  it('searches, filters and creates clients through the existing endpoints', async () => {
    const user$ = userEvent.setup();
    api.listClients.mockResolvedValue(page([client(1), client(2, 'pending')]));
    api.createClient.mockResolvedValue({ client: client(3) });
    render(<ClientsPage />);
    await screen.findByText('Client 1');
    await user$.type(screen.getByLabelText('Search clients'), 'abc');
    await waitFor(() => expect(api.listClients).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'abc' }), expect.anything()));
    await user$.selectOptions(screen.getByLabelText('Filter by status'), 'pending');
    await waitFor(() => expect(api.listClients).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'pending', page: 1 }), expect.anything()));
    await user$.click(screen.getByRole('button', { name: /New client/ }));
    await user$.type(screen.getByLabelText('Company name'), 'Gamma Co');
    await user$.click(screen.getByRole('button', { name: 'Create client' }));
    expect(await screen.findByText(/Enter a full name/)).toBeInTheDocument();
    expect(api.createClient).not.toHaveBeenCalled();
    await user$.type(screen.getByLabelText('Full name'), 'Alex');
    await user$.type(screen.getByLabelText('Email address'), 'alex@example.com');
    await user$.type(screen.getByLabelText('Password'), 'secure-password-123');
    await user$.click(screen.getByRole('button', { name: 'Create client' }));
    await waitFor(() => expect(api.createClient).toHaveBeenCalledWith({ client_name: 'Gamma Co', initial_status: 'active', administrator: { name: 'Alex', email: 'alex@example.com', role: 'client_admin', password_method: 'manual', password: 'secure-password-123' } }));
  });

  it('hides management actions without platform manage capabilities', async () => {
    auth.caps = ['platform:clients:read'];
    api.listClients.mockResolvedValue(page([client(1)]));
    render(<ClientsPage />);
    await screen.findByText('Client 1');
    expect(screen.queryByRole('button', { name: /New client/ })).not.toBeInTheDocument();
  });

  it('offers a password visibility toggle and protects unsaved changes', async () => {
    const user$ = userEvent.setup();
    api.listClients.mockResolvedValue(page([]));
    render(<ClientsPage />);
    await user$.click(await screen.findByRole('button', { name: /New client/ }));
    await user$.type(screen.getByLabelText('Company name'), 'Gamma Co');
    expect(screen.queryByLabelText('Slug')).not.toBeInTheDocument();
    await user$.click(screen.getByRole('button', { name: 'Show password' }));
    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'text');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await user$.keyboard('{Escape}');
    expect(confirm).toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('creates a user with a required company and selected role', async () => {
    const user$ = userEvent.setup();
    api.listUsers.mockResolvedValue({ users: [], pagination: { page: 1, limit: 15, total: 0 } });
    api.listClients.mockResolvedValue(page([client(1)]));
    api.createUser.mockResolvedValue({ user: user(), memberships: [] });
    render(<UsersPage />);
    await user$.click(screen.getByRole('button', { name: /New user/ }));
    await user$.type(screen.getByLabelText('Full name'), 'Alex');
    await user$.type(screen.getByLabelText('Email address'), 'alex@example.com');
    await user$.type(screen.getByLabelText('Password'), 'secure-password-123');
    await user$.selectOptions(await screen.findByLabelText('Company / Blog workspace'), client(1).public_id);
    await user$.selectOptions(screen.getByLabelText('Access role'), 'editor');
    await user$.click(screen.getByRole('button', { name: 'Create user' }));
    await waitFor(() => expect(api.createUser).toHaveBeenCalledWith({ name: 'Alex', email: 'alex@example.com', password: 'secure-password-123', memberships: [{ client_public_id: client(1).public_id, role: 'editor' }] }));
    expect(screen.queryByTestId('temporary-password')).not.toBeInTheDocument();
  });

  it('shows a recovered temporary password once and never stores it', async () => {
    const user$ = userEvent.setup();
    api.getUser.mockResolvedValue({ user: user(), memberships: [] });
    api.recoverPassword.mockResolvedValue({ user: user(), temporary_password: 'Temp-Secret-ABC123' });
    render(<UserDetailPage />);
    await screen.findByText('Pat Client');
    await user$.click(screen.getByRole('button', { name: /Reset password/ }));
    await user$.click(await screen.findByRole('button', { name: 'Generate temporary password' }));
    expect(await screen.findByTestId('temporary-password')).toHaveTextContent('Temp-Secret-ABC123');
    expect(JSON.stringify({ ...sessionStorage, ...localStorage })).not.toContain('Temp-Secret');
    await user$.click(screen.getByRole('button', { name: 'I have saved it' }));
    await waitFor(() => expect(screen.queryByText('Temp-Secret-ABC123')).not.toBeInTheDocument());
    expect(api.recoverPassword).toHaveBeenCalledTimes(1);
  });

  it('offers no management actions on a protected Super Admin account', async () => {
    api.getUser.mockResolvedValue({ user: user({ platform_role: 'super_admin', name: 'Root Admin' }), memberships: [] });
    render(<UserDetailPage />);
    await screen.findByText('Root Admin');
    for (const name of [/Reset password/, /Deactivate/, /Edit/, /Assign/]) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  });

  it('platform navigation lists only entries allowed by platform capabilities', () => {
    auth.caps = ['platform:clients:read'];
    render(<PlatformShell><div>content</div></PlatformShell>);
    const navigation = screen.getByRole('navigation', { name: 'Platform navigation' });
    expect(within(navigation).getByText('Clients')).toBeInTheDocument();
    expect(within(navigation).queryByText('Users')).not.toBeInTheDocument();
  });
});
