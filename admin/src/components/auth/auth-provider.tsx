'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { ApiClientError, broadcastLogout, setAuthFailureHandler, setWorkspaceMismatchHandler, WORKSPACE_CHANGED } from '@/services/api-client';
import { clearAccessToken } from '@/services/auth-token';
import {
  changeAdminPassword, clearWorkspace, getCurrentAdmin, getWorkspaceContext, login as loginRequest, logout as logoutRequest,
  refreshSession, selectWorkspace as selectWorkspaceRequest
} from '@/services/auth.service';
import { clearTenantBrowserState, getActiveWorkspaceId, setActiveWorkspaceId } from '@/services/workspace-store';
import { homeRouteFor } from '@/lib/workspace-routes';
import { platformCapabilitiesFor, type PlatformCapability } from '@/lib/platform-capabilities';
import type { AdminRole, AuthenticatedAdmin, AuthStatus, BackendAdmin, WorkspaceContext, WorkspaceState } from '@/types/auth';

export type WorkspaceLoadStatus = 'idle' | 'loading' | 'ready' | 'error';

interface AuthContextValue {
  status: AuthStatus;
  /** Effective admin: `role` is the verified tenant role inside a workspace, otherwise the platform role. */
  admin: AuthenticatedAdmin | null;
  workspace: WorkspaceState | null;
  /** Verified GET /workspace/context for the active workspace (null in platform mode or while loading). */
  workspaceContext: WorkspaceContext | null;
  workspaceStatus: WorkspaceLoadStatus;
  capabilities: readonly string[];
  passwordChangeRequired: boolean;
  /** UI visibility only. The backend is the security authority. */
  hasCapability(capability: string): boolean;
  /** Platform capabilities (Super Admin only). UI visibility only; the backend authorizes every platform request. */
  hasPlatformCapability(capability: PlatformCapability): boolean;
  /** Resolves with the route the user belongs on. */
  login(email: string, password: string): Promise<string>;
  logout(): Promise<void>;
  refreshCurrentAdmin(): Promise<void>;
  /** Re-checks the session after status 'unavailable' (never signs the user out). */
  retrySession(): Promise<void>;
  completePasswordChange(currentPassword: string, newPassword: string): Promise<string>;
  selectWorkspace(clientPublicId: string): Promise<void>;
  leaveWorkspace(): Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

type StartupOutcome =
  | { kind: 'restored'; admin: BackendAdmin; workspace: WorkspaceState | undefined }
  | { kind: 'rejected' }
  | { kind: 'unavailable' };
let startupAuthPromise: Promise<StartupOutcome> | null = null;

const STARTUP_ATTEMPTS = 3;
const STARTUP_RETRY_DELAY_MS = 600;

/** Only an explicit 401/403 from the backend means the session is really gone. Everything else is a transient failure. */
const isSessionRejection = (error: unknown) => error instanceof ApiClientError && (error.status === 401 || error.status === 403);

/**
 * Restores the session from the HttpOnly refresh cookie. The user is only sent to login when the backend rejected the
 * session; network errors, timeouts and 5xx responses are retried and then reported as 'unavailable' (session kept).
 */
async function restoreSession(): Promise<StartupOutcome> {
  for (let attempt = 1; attempt <= STARTUP_ATTEMPTS; attempt += 1) {
    try {
      await refreshSession();
      const profile = await getCurrentAdmin();
      return { kind: 'restored', admin: profile.admin, workspace: profile.workspace };
    } catch (error) {
      if (isSessionRejection(error)) return { kind: 'rejected' };
      if (attempt < STARTUP_ATTEMPTS) await new Promise((resolve) => setTimeout(resolve, STARTUP_RETRY_DELAY_MS * attempt));
    }
  }
  return { kind: 'unavailable' };
}

function getStartupAuthPromise(): Promise<StartupOutcome> {
  if (!startupAuthPromise) {
    const attempt = restoreSession().then((outcome) => {
      // A transient outcome must not be cached: the next call (Retry) starts a fresh restoration.
      if (outcome.kind === 'unavailable' && startupAuthPromise === attempt) startupAuthPromise = null;
      return outcome;
    });
    startupAuthPromise = attempt;
  }
  return startupAuthPromise;
}

export function resetAuthStartupForTests(): void {
  startupAuthPromise = null;
}

const requiresPasswordChange = (admin: BackendAdmin) => Boolean(admin.passwordChangeRequired ?? admin.password_change_required);

function effectiveRole(admin: BackendAdmin, context: WorkspaceContext | null): AdminRole {
  if (!context) return admin.role;
  return context.tenant_role === 'platform_super_admin' ? 'super_admin' : (context.tenant_role as AdminRole);
}

export function AuthProvider({ children }: Readonly<{ children: React.ReactNode }>) {
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [backendAdmin, setBackendAdmin] = useState<BackendAdmin | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceState | null>(null);
  const [workspaceContext, setWorkspaceContext] = useState<WorkspaceContext | null>(null);
  const [workspaceStatus, setWorkspaceStatus] = useState<WorkspaceLoadStatus>('idle');
  const router = useRouter();
  const pathname = usePathname();
  const applySeq = useRef(0);
  const adminRef = useRef<BackendAdmin | null>(null);

  const resetTenantState = useCallback(() => {
    applySeq.current += 1;
    setActiveWorkspaceId(null);
    setWorkspaceContext(null);
    setWorkspace(null);
    setWorkspaceStatus('idle');
  }, []);

  const markUnauthenticated = useCallback(() => {
    clearAccessToken();
    clearTenantBrowserState();
    resetTenantState();
    adminRef.current = null;
    setBackendAdmin(null);
    setStatus('unauthenticated');
  }, [resetTenantState]);

  /** Single entry point that turns a backend admin + workspace state into UI state. Stale results are discarded. */
  const applySession = useCallback(async (admin: BackendAdmin, nextWorkspace: WorkspaceState | undefined, retriedMismatch = false): Promise<WorkspaceState | null> => {
    const seq = ++applySeq.current;
    adminRef.current = admin;
    setBackendAdmin(admin);
    setStatus('authenticated');
    const state = nextWorkspace ?? null;
    setWorkspace(state);
    const selected = state?.mode === 'selected' ? state.active_workspace : null;
    if (!selected || requiresPasswordChange(admin)) {
      setActiveWorkspaceId(null);
      setWorkspaceContext(null);
      setWorkspaceStatus('idle');
      return state;
    }
    // Switching clients: drop the previous client's state first, then verify the new one from the backend.
    if (getActiveWorkspaceId() !== selected.client.public_id.toLowerCase()) setWorkspaceContext(null);
    setActiveWorkspaceId(selected.client.public_id);
    setWorkspaceStatus('loading');
    try {
      const context = await getWorkspaceContext();
      if (seq !== applySeq.current) return state;
      if (context.client.public_id.toLowerCase() !== selected.client.public_id.toLowerCase()) throw new ApiClientError('Workspace verification failed', 409);
      setWorkspaceContext(context);
      setWorkspaceStatus('ready');
    } catch (error) {
      if (seq !== applySeq.current) return state;
      if (error instanceof ApiClientError && error.data?.code === WORKSPACE_CHANGED) return state;
      if (error instanceof ApiClientError && error.status === 409 && !retriedMismatch) {
        // Another tab changed the session's workspace: adopt the server's truth instead of acting on the stale one.
        const profile = await getCurrentAdmin().catch(() => null);
        if (profile) return applySession(profile.admin, profile.workspace, true);
      }
      setWorkspaceContext(null);
      setWorkspaceStatus('error');
    }
    return state;
  }, []);

  const route = useCallback((admin: BackendAdmin, state: WorkspaceState | null | undefined) => homeRouteFor({ passwordChangeRequired: requiresPasswordChange(admin), mode: state?.mode ?? null }), []);

  const refreshCurrentAdmin = useCallback(async () => {
    const profile = await getCurrentAdmin();
    await applySession(profile.admin, profile.workspace);
  }, [applySession]);

  const login = useCallback(async (email: string, password: string) => {
    const result = await loginRequest({ email, password });
    const state = await applySession(result.admin, result.workspace);
    return route(result.admin, state);
  }, [applySession, route]);

  const logout = useCallback(async () => {
    await logoutRequest().catch(() => undefined);
    startupAuthPromise = null;
    markUnauthenticated();
    broadcastLogout();
    router.replace('/login');
  }, [markUnauthenticated, router]);

  const completePasswordChange = useCallback(async (currentPassword: string, newPassword: string) => {
    const email = adminRef.current?.email;
    if (!email) throw new ApiClientError('Authentication is required', 401);
    await changeAdminPassword(currentPassword, newPassword);
    startupAuthPromise = null;
    // The backend ends every session on a password change; sign in again with the new password.
    return login(email, newPassword);
  }, [login]);

  const selectWorkspace = useCallback(async (clientPublicId: string) => {
    const admin = adminRef.current;
    if (!admin) throw new ApiClientError('Authentication is required', 401);
    // Nothing from the previous client may render or respond while the switch is in progress.
    applySeq.current += 1;
    setActiveWorkspaceId(null);
    setWorkspaceContext(null);
    setWorkspaceStatus('loading');
    try {
      const state = await selectWorkspaceRequest(clientPublicId);
      await applySession(admin, state);
    } catch (error) {
      await refreshCurrentAdmin().catch(() => undefined);
      throw error;
    }
  }, [applySession, refreshCurrentAdmin]);

  const leaveWorkspace = useCallback(async () => {
    const admin = adminRef.current;
    if (!admin) return;
    applySeq.current += 1;
    setActiveWorkspaceId(null);
    setWorkspaceContext(null);
    setWorkspaceStatus('loading');
    try {
      await applySession(admin, await clearWorkspace());
    } catch (error) {
      await refreshCurrentAdmin().catch(() => undefined);
      throw error;
    }
  }, [applySession, refreshCurrentAdmin]);

  useEffect(() => {
    setAuthFailureHandler(() => {
      markUnauthenticated();
      if (pathname !== '/login') router.replace('/login');
    });
    return () => setAuthFailureHandler(null);
  }, [markUnauthenticated, pathname, router]);

  useEffect(() => {
    setWorkspaceMismatchHandler(() => { void refreshCurrentAdmin().catch(() => undefined); });
    return () => setWorkspaceMismatchHandler(null);
  }, [refreshCurrentAdmin]);

  useEffect(() => {
    let active = true;
    async function bootstrap() {
      const startup = await getStartupAuthPromise();
      if (!active) return;
      if (startup.kind === 'restored') {
        await applySession(startup.admin, startup.workspace);
        return;
      }
      if (startup.kind === 'unavailable') {
        setStatus('unavailable');
        return;
      }
      markUnauthenticated();
    }
    bootstrap();
    return () => {
      active = false;
    };
  }, [applySession, markUnauthenticated]);

  const retrySession = useCallback(async () => {
    setStatus('loading');
    const startup = await getStartupAuthPromise();
    if (startup.kind === 'restored') await applySession(startup.admin, startup.workspace);
    else if (startup.kind === 'unavailable') setStatus('unavailable');
    else markUnauthenticated();
  }, [applySession, markUnauthenticated]);

  const admin = useMemo<AuthenticatedAdmin | null>(() => {
    if (!backendAdmin) return null;
    return {
      id: backendAdmin.id,
      name: backendAdmin.name,
      email: backendAdmin.email,
      role: effectiveRole(backendAdmin, workspaceContext),
      platformRole: backendAdmin.role,
      status: backendAdmin.status,
      passwordChangeRequired: requiresPasswordChange(backendAdmin),
      last_login_at: backendAdmin.last_login_at,
      created_at: backendAdmin.created_at
    };
  }, [backendAdmin, workspaceContext]);

  const capabilities = useMemo<readonly string[]>(() => workspaceContext?.capabilities ?? [], [workspaceContext]);
  const hasCapability = useCallback((capability: string) => capabilities.includes(capability), [capabilities]);
  const platformCapabilities = useMemo(() => platformCapabilitiesFor(backendAdmin?.role), [backendAdmin?.role]);
  const hasPlatformCapability = useCallback((capability: PlatformCapability) => platformCapabilities.includes(capability), [platformCapabilities]);

  const value = useMemo<AuthContextValue>(() => ({
    status, admin, workspace, workspaceContext, workspaceStatus, capabilities, passwordChangeRequired: Boolean(admin?.passwordChangeRequired),
    hasCapability, hasPlatformCapability, login, logout, refreshCurrentAdmin, retrySession, completePasswordChange, selectWorkspace, leaveWorkspace
  }), [admin, retrySession, capabilities, completePasswordChange, hasCapability, hasPlatformCapability, leaveWorkspace, login, logout, refreshCurrentAdmin, selectWorkspace, status, workspace, workspaceContext, workspaceStatus]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}
