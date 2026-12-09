import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthGuard } from './auth-guard';
import { AuthProvider, resetAuthStartupForTests, useAuth } from './auth-provider';
import { TenantGuard } from './tenant-guard';
import { PlatformGuard } from './platform-guard';
import { apiRequest, resetApiClientCoordinationForTests, setWorkspaceMismatchHandler, WORKSPACE_CHANGED } from '@/services/api-client';
import { clearAccessToken } from '@/services/auth-token';
import { getActiveWorkspaceId, resetWorkspaceStoreForTests, setActiveWorkspaceId } from '@/services/workspace-store';

const replaceMock = vi.fn();
let pathname = '/dashboard';
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: replaceMock }), usePathname: () => pathname }));

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const ws = (id: string, name: string, role = 'editor') => ({ client: { public_id: id, name, slug: name.toLowerCase(), status: 'active' }, tenant_role: role, platform_role: null, membership_status: 'active', session_id: '1' });

interface Scenario { admin: Record<string, unknown>; workspace: unknown; context?: unknown }
function stubBackend(scenario: Scenario) {
  const calls: Array<{ url: string; headers: Headers }> = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, headers: new Headers(init?.headers) });
    if (url.endsWith('/auth/refresh')) return json({ success: true, data: { access_token: 'tok', token_type: 'Bearer', admin: scenario.admin, workspace: scenario.workspace } });
    if (url.endsWith('/auth/me')) return json({ success: true, data: { admin: scenario.admin, workspace: scenario.workspace } });
    if (url.endsWith('/workspace/context')) return json({ success: true, data: scenario.context });
    return json({ message: 'unexpected' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

function Probe() {
  const { capabilities, admin } = useAuth();
  return <div>probe:{admin?.role}:{capabilities.join(',')}</div>;
}
const tenantTree = () => <AuthProvider><AuthGuard><TenantGuard><Probe /></TenantGuard></AuthGuard></AuthProvider>;

describe('workspace-aware admin flow', () => {
  afterEach(() => {
    cleanup();
    clearAccessToken();
    resetAuthStartupForTests();
    resetWorkspaceStoreForTests();
    resetApiClientCoordinationForTests();
    replaceMock.mockReset();
    vi.unstubAllGlobals();
    pathname = '/dashboard';
  });

  it('enters the single authorized workspace, verifies it via /workspace/context and sends X-Workspace-Id', async () => {
    const calls = stubBackend({
      admin: { id: '5', name: 'Ed', email: 'ed@example.com', role: 'viewer', passwordChangeRequired: false },
      workspace: { mode: 'selected', active_workspace: ws(A, 'Alpha'), available_workspaces: [{ public_id: A, name: 'Alpha', slug: 'alpha', role: 'editor' }] },
      context: { ...ws(A, 'Alpha'), capabilities: ['workspace:read', 'blog:read'] }
    });
    render(tenantTree());
    await screen.findByText('probe:editor:workspace:read,blog:read');
    expect(getActiveWorkspaceId()).toBe(A);
    const context = calls.find((call) => call.url.endsWith('/workspace/context'))!;
    expect(context.headers.get('X-Workspace-Id')).toBe(A);
    expect(calls.filter((call) => /\/auth\//.test(call.url)).every((call) => !call.headers.has('X-Workspace-Id'))).toBe(true);
  });

  it('never renders tenant pages for multi-membership users until a workspace is selected', async () => {
    stubBackend({
      admin: { id: '5', name: 'Multi', email: 'm@example.com', role: 'viewer', passwordChangeRequired: false },
      workspace: { mode: 'selection_required', active_workspace: null, available_workspaces: [] }
    });
    render(tenantTree());
    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('/workspaces'));
    expect(screen.queryByText(/probe:/)).not.toBeInTheDocument();
    expect(getActiveWorkspaceId()).toBeNull();
  });

  it('keeps users without membership out of tenant pages', async () => {
    stubBackend({ admin: { id: '6', name: 'None', email: 'n@example.com', role: 'viewer' }, workspace: { mode: 'no_access', active_workspace: null, available_workspaces: [] } });
    render(tenantTree());
    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('/workspaces'));
    expect(screen.queryByText(/probe:/)).not.toBeInTheDocument();
  });

  it('starts the Super Admin in platform mode with no workspace and routes tenant pages to /platform', async () => {
    stubBackend({ admin: { id: '1', name: 'Root', email: 'r@example.com', role: 'super_admin' }, workspace: { mode: 'platform', active_workspace: null } });
    render(tenantTree());
    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('/platform'));
    expect(screen.queryByText(/probe:/)).not.toBeInTheDocument();
    expect(getActiveWorkspaceId()).toBeNull();
  });

  it('keeps client users out of platform routes', async () => {
    stubBackend({
      admin: { id: '5', name: 'Ed', email: 'ed@example.com', role: 'viewer' },
      workspace: { mode: 'selected', active_workspace: ws(A, 'Alpha') },
      context: { ...ws(A, 'Alpha', 'client_admin'), capabilities: ['workspace:read', 'settings:manage'] }
    });
    render(<AuthProvider><AuthGuard><PlatformGuard><div>platform area</div></PlatformGuard></AuthGuard></AuthProvider>);
    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('/dashboard'));
    expect(screen.queryByText('platform area')).not.toBeInTheDocument();
  });

  it('confines a user with a mandatory password change to the change-password screen', async () => {
    stubBackend({ admin: { id: '7', name: 'New', email: 'new@example.com', role: 'viewer', passwordChangeRequired: true, password_change_required: true }, workspace: { mode: 'selected', active_workspace: ws(A, 'Alpha') } });
    render(tenantTree());
    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('/change-password'));
    expect(screen.queryByText(/probe:/)).not.toBeInTheDocument();
  });
});

describe('workspace isolation in the API client', () => {
  afterEach(() => {
    clearAccessToken();
    resetWorkspaceStoreForTests();
    resetApiClientCoordinationForTests();
    vi.unstubAllGlobals();
  });

  it('discards a response that arrives after the workspace changed', async () => {
    setActiveWorkspaceId(A);
    let release: (value: Response) => void = () => undefined;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { release = resolve; })));
    const pending = apiRequest('/blogs');
    const assertion = expect(pending).rejects.toMatchObject({ data: { code: WORKSPACE_CHANGED } });
    setActiveWorkspaceId(B);
    release(json({ success: true, data: { title: 'client A secret' } }));
    await assertion;
  });

  it('clears tenant drafts and runs reset listeners when switching workspaces', () => {
    sessionStorage.setItem('pixel-eye-custom-template-builder-draft-v1', 'draft of A');
    sessionStorage.setItem('unrelated-key', 'keep');
    setActiveWorkspaceId(A);
    expect(sessionStorage.getItem('pixel-eye-custom-template-builder-draft-v1')).toBeNull();
    expect(sessionStorage.getItem('unrelated-key')).toBe('keep');
    sessionStorage.clear();
  });

  it('reports WORKSPACE_MISMATCH to the handler and surfaces the error', async () => {
    setActiveWorkspaceId(A);
    const handler = vi.fn();
    setWorkspaceMismatchHandler(handler);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ message: 'The active workspace has changed', data: { code: 'WORKSPACE_MISMATCH', active_workspace: B } }, 409)));
    await expect(apiRequest('/blogs')).rejects.toMatchObject({ status: 409, data: { code: 'WORKSPACE_MISMATCH' } });
    expect(handler).toHaveBeenCalledWith(B);
  });

  it('does not send a workspace header on account and platform routes', async () => {
    setActiveWorkspaceId(A);
    const fetchMock = vi.fn().mockResolvedValue(json({ success: true, data: {} }));
    vi.stubGlobal('fetch', fetchMock);
    await apiRequest('/platform/clients');
    await apiRequest('/blogs');
    expect(new Headers(fetchMock.mock.calls[0]![1].headers).has('X-Workspace-Id')).toBe(false);
    expect(new Headers(fetchMock.mock.calls[1]![1].headers).get('X-Workspace-Id')).toBe(A);
  });
});
