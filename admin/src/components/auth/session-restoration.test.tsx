import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthGuard } from './auth-guard';
import { AuthProvider, resetAuthStartupForTests, useAuth } from './auth-provider';
import { resetApiClientCoordinationForTests, restoreAccessToken } from '@/services/api-client';
import { clearAccessToken, getAccessToken } from '@/services/auth-token';
import { getActiveWorkspaceId, setActiveWorkspaceId } from '@/services/workspace-store';

// MOCKED browser-reload tests: fetch is a stub that plays the backend (cookies are not involved). They verify the admin
// app's session-restoration logic, not real cookie behaviour in a browser.

const replaceMock = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: replaceMock }), usePathname: () => '/blogs' }));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const CLIENT = { public_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Acme', slug: 'acme', status: 'active' };
const tenantContext = { client: CLIENT, tenant_role: 'client_admin', platform_role: 'client', membership_status: 'active', session_id: '9', capabilities: ['workspace:read'] };
const clientAdmin = { id: '1', name: 'Client Admin', email: 'client@example.com', role: 'client_admin', status: 'active' };
const superAdmin = { id: '2', name: 'Super', email: 'super@example.com', role: 'super_admin', status: 'active' };

function backend(routes: { refresh: () => Response; me: () => Response; context?: () => Response }) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/auth/refresh')) return routes.refresh();
    if (url.includes('/auth/me')) return routes.me();
    if (url.includes('/workspace/context')) return routes.context ? routes.context() : json({ success: true, data: tenantContext });
    return json({ message: 'unexpected' }, 404);
  });
}

const refreshOk = (admin = clientAdmin) => () => json({ success: true, data: { access_token: 'restored-access', token_type: 'Bearer', admin } });

function Probe() {
  const { status, admin, workspace, workspaceStatus } = useAuth();
  return <div data-testid="probe">{status}|{admin?.email ?? 'none'}|{workspace?.mode ?? 'none'}|{workspace?.active_workspace?.client.public_id ?? 'none'}|{workspaceStatus}</div>;
}

afterEach(() => {
  cleanup();
  clearAccessToken();
  setActiveWorkspaceId(null);
  resetAuthStartupForTests();
  resetApiClientCoordinationForTests();
  replaceMock.mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

describe('session restoration after a browser reload (mocked backend)', () => {
  it('restores a Client Admin session and the selected workspace without redirecting to login', async () => {
    vi.stubGlobal('fetch', backend({
      refresh: refreshOk(),
      me: () => json({ success: true, data: { admin: clientAdmin, workspace: { mode: 'selected', active_workspace: tenantContext } } })
    }));
    render(<AuthProvider><Probe /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('probe').textContent).toBe(`authenticated|client@example.com|selected|${CLIENT.public_id}|ready`));
    expect(getActiveWorkspaceId()).toBe(CLIENT.public_id);
    expect(replaceMock).not.toHaveBeenCalledWith('/login');
  });

  it('restores a Super Admin session in platform mode', async () => {
    vi.stubGlobal('fetch', backend({
      refresh: refreshOk(superAdmin),
      me: () => json({ success: true, data: { admin: superAdmin, workspace: { mode: 'platform', active_workspace: null } } })
    }));
    render(<AuthProvider><Probe /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('probe').textContent).toBe('authenticated|super@example.com|platform|none|idle'));
    expect(replaceMock).not.toHaveBeenCalledWith('/login');
  });

  it('keeps the access token in memory only (never localStorage or sessionStorage)', async () => {
    vi.stubGlobal('fetch', backend({ refresh: refreshOk(), me: () => json({ success: true, data: { admin: clientAdmin, workspace: { mode: 'selected', active_workspace: tenantContext } } }) }));
    render(<AuthProvider><Probe /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId('probe').textContent).toContain('authenticated'));
    expect(getAccessToken()).toBe('restored-access');
    const stored = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });
    expect(stored).not.toContain('restored-access');
    expect(stored.toLowerCase()).not.toContain('refresh');
  });

  it('sends the user to login only when the backend rejects the session (401)', async () => {
    vi.stubGlobal('fetch', backend({ refresh: () => json({ message: 'Refresh token has been revoked' }, 401), me: () => json({}, 401) }));
    render(<AuthProvider><AuthGuard><div>Protected</div></AuthGuard></AuthProvider>);
    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('/login'));
    expect(screen.queryByText('Protected')).not.toBeInTheDocument();
  });

  it('does NOT log out on a transient network failure: shows a retry screen, then recovers', async () => {
    let online = false;
    vi.stubGlobal('fetch', backend({
      refresh: () => { if (!online) throw new TypeError('Failed to fetch'); return refreshOk()(); },
      me: () => json({ success: true, data: { admin: clientAdmin, workspace: { mode: 'selected', active_workspace: tenantContext } } })
    }));
    render(<AuthProvider><AuthGuard><Probe /></AuthGuard></AuthProvider>);
    await screen.findByText(/could not reach the server/i, undefined, { timeout: 8000 });
    expect(replaceMock).not.toHaveBeenCalledWith('/login');
    online = true;
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    await waitFor(() => expect(screen.getByTestId('probe').textContent).toContain('authenticated|client@example.com'));
    expect(replaceMock).not.toHaveBeenCalledWith('/login');
  }, 15_000);

  it('does NOT log out when the server answers 503 during restoration', async () => {
    vi.stubGlobal('fetch', backend({ refresh: () => json({ message: 'Service unavailable' }, 503), me: () => json({}, 503) }));
    render(<AuthProvider><AuthGuard><div>Protected</div></AuthGuard></AuthProvider>);
    await screen.findByText(/could not reach the server/i, undefined, { timeout: 8000 });
    expect(replaceMock).not.toHaveBeenCalledWith('/login');
  }, 15_000);
});

describe('multi-tab refresh coordination (mocked BroadcastChannel)', () => {
  it('announces a refresh and releases other tabs with the result instead of leaving them to time out', async () => {
    const posted: Array<{ type: string }> = [];
    class FakeChannel { onmessage: unknown = null; postMessage(message: { type: string }) { posted.push(message); } close() {} }
    vi.stubGlobal('BroadcastChannel', FakeChannel);
    vi.stubGlobal('fetch', vi.fn(async () => refreshOk()()));
    await restoreAccessToken();
    expect(posted.map((message) => message.type)).toEqual(['refresh-started', 'refresh-succeeded']);
  });

  it('tells other tabs when a refresh fails', async () => {
    const posted: Array<{ type: string }> = [];
    class FakeChannel { onmessage: unknown = null; postMessage(message: { type: string }) { posted.push(message); } close() {} }
    vi.stubGlobal('BroadcastChannel', FakeChannel);
    vi.stubGlobal('fetch', vi.fn(async () => json({ message: 'revoked' }, 401)));
    await expect(restoreAccessToken()).rejects.toMatchObject({ status: 401 });
    expect(posted.map((message) => message.type)).toEqual(['refresh-started', 'refresh-failed']);
  });

  it('shares one request between a startup restore and a concurrent 401-triggered refresh in the same tab', async () => {
    const fetchMock = vi.fn(async () => refreshOk()());
    vi.stubGlobal('fetch', fetchMock);
    await Promise.all([restoreAccessToken(), restoreAccessToken()]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
