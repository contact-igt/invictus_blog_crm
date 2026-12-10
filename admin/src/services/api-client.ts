import { clearAccessToken, getAccessToken, setAccessToken } from './auth-token';
import type { ApiResponse, AuthTokenResponse } from '@/types/auth';
import config from '@/lib/config';
import { getActiveWorkspaceId, getWorkspaceEpoch, getWorkspaceSignal } from './workspace-store';

const API_URL = config.api.base;
const TIMEOUT_MS = 8_000;
const REFRESH_TIMEOUT_MS = 20_000;

type AuthFailureHandler = () => void;
type WorkspaceMismatchHandler = (activeWorkspaceId: string | null) => void;

export const WORKSPACE_CHANGED = 'WORKSPACE_CHANGED';

export interface ApiRequestOptions extends RequestInit {
  auth?: boolean;
  retryOnUnauthorized?: boolean;
  skipRefresh?: boolean;
  timeoutMs?: number;
  /** Internal: whether the request is tenant scoped (X-Workspace-Id header + abort on workspace change). Derived from the path. */
  tenant?: boolean;
}

let refreshPromise: Promise<string> | null = null;
let authFailureHandler: AuthFailureHandler | null = null;
let workspaceMismatchHandler: WorkspaceMismatchHandler | null = null;
let refreshChannel: BroadcastChannel | null | undefined;
let remoteRefreshPromise: Promise<string> | null = null;
let resolveRemoteRefresh: ((token: string) => void) | null = null;
let rejectRemoteRefresh: (() => void) | null = null;

type AuthBroadcastMessage =
  | { type: 'refresh-started' }
  | { type: 'refresh-succeeded'; access_token: string }
  | { type: 'refresh-failed' }
  | { type: 'logout' };

export interface ApiFieldError {
  field?: string;
  message: string;
}

export interface ApiFileResponse {
  blob: Blob;
  contentType: string | null;
  contentDisposition: string | null;
}

export class ApiClientError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly requestId?: string,
    public readonly errors: ApiFieldError[] = [],
    public readonly data?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

export function setAuthFailureHandler(handler: AuthFailureHandler | null): void {
  authFailureHandler = handler;
}

export function setWorkspaceMismatchHandler(handler: WorkspaceMismatchHandler | null): void {
  workspaceMismatchHandler = handler;
}

/** Account-level routes never carry (or depend on) a workspace; everything else is tenant-scoped. */
export function isTenantPath(path: string): boolean {
  return !/^\/?(auth|platform|health|public)(\/|$|\?)/.test(path);
}

function getRefreshChannel(): BroadcastChannel | null {
  if (refreshChannel !== undefined) return refreshChannel;
  if (typeof BroadcastChannel === 'undefined') {
    refreshChannel = null;
    return refreshChannel;
  }
  refreshChannel = new BroadcastChannel('invictus-admin-auth');
  refreshChannel.onmessage = (event: MessageEvent<AuthBroadcastMessage>) => {
    const message = event.data;
    if (message.type === 'refresh-started' && !remoteRefreshPromise && !refreshPromise) {
      remoteRefreshPromise = new Promise<string>((resolve, reject) => {
        resolveRemoteRefresh = resolve;
        rejectRemoteRefresh = reject;
      });
      globalThis.setTimeout(() => {
        rejectRemoteRefresh?.();
        remoteRefreshPromise = null;
        resolveRemoteRefresh = null;
        rejectRemoteRefresh = null;
      }, TIMEOUT_MS);
      return;
    }
    if (message.type === 'refresh-succeeded') {
      setAccessToken(message.access_token);
      resolveRemoteRefresh?.(message.access_token);
      remoteRefreshPromise = null;
      resolveRemoteRefresh = null;
      rejectRemoteRefresh = null;
      return;
    }
    if (message.type === 'refresh-failed') {
      rejectRemoteRefresh?.();
      remoteRefreshPromise = null;
      resolveRemoteRefresh = null;
      rejectRemoteRefresh = null;
      return;
    }
    if (message.type === 'logout') {
      clearAccessToken();
      authFailureHandler?.();
    }
  };
  return refreshChannel;
}

function broadcastAuth(message: AuthBroadcastMessage): void {
  getRefreshChannel()?.postMessage(message);
}

export function broadcastLogout(): void {
  broadcastAuth({ type: 'logout' });
}

export function resetApiClientCoordinationForTests(): void {
  workspaceMismatchHandler = null;
  refreshPromise = null;
  remoteRefreshPromise = null;
  resolveRemoteRefresh = null;
  rejectRemoteRefresh = null;
  refreshChannel?.close();
  refreshChannel = undefined;
  authFailureHandler = null;
}

export function buildApiUrl(path: string, baseUrl: string | undefined = API_URL): string {
  if (!baseUrl) {
    throw new ApiClientError('The backend API URL is not configured');
  }
  try {
    const parsed = new URL(baseUrl);
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Unsupported protocol');
    const base = parsed.toString().replace(/\/+$/, '');
    let relativePath = path.replace(/^\/+/, '');
    if (parsed.pathname.replace(/\/+$/, '').endsWith('/api/v1')) {
      relativePath = relativePath.replace(/^api\/v1(?:\/|$)/, '');
    }
    return `${base}/${relativePath}`;
  } catch {
    throw new ApiClientError('The backend API URL is invalid');
  }
}

function buildHeaders(init: ApiRequestOptions): Headers {
  const headers = new Headers(init.headers);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');
  if (!(init.body instanceof FormData) && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');

  const workspaceId = getActiveWorkspaceId();
  if (workspaceId && init.tenant !== false && !headers.has('X-Workspace-Id')) headers.set('X-Workspace-Id', workspaceId);

  const token = getAccessToken();
  if (init.auth !== false && token && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);
  return headers;
}

async function parsePayload(response: Response): Promise<Record<string, unknown> | null> {
  return response.json().catch(() => null) as Promise<Record<string, unknown> | null>;
}

async function performRequest(path: string, init: ApiRequestOptions): Promise<Response> {
  init = { ...init, tenant: init.tenant ?? isTenantPath(path) };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? TIMEOUT_MS);
  const abortFromCaller = () => controller.abort();
  init.signal?.addEventListener('abort', abortFromCaller, { once: true });
  const workspaceSignal = init.tenant === false ? null : getWorkspaceSignal();
  workspaceSignal?.addEventListener('abort', abortFromCaller, { once: true });

  try {
    const { auth: _auth, retryOnUnauthorized: _retry, skipRefresh: _skip, timeoutMs: _timeout, tenant: _tenant, ...requestInit } = init;
    return await fetch(buildApiUrl(path), {
      ...requestInit,
      cache: init.cache ?? 'no-store',
      headers: buildHeaders(init),
      credentials: 'include',
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
    init.signal?.removeEventListener('abort', abortFromCaller);
    workspaceSignal?.removeEventListener('abort', abortFromCaller);
  }
}

function normalizeFetchError(error: unknown): never {
  if (error instanceof ApiClientError) throw error;
  if (error instanceof DOMException && error.name === 'AbortError') throw new ApiClientError('The API request timed out');
  throw new ApiClientError('Unable to connect to the backend API');
}

async function refreshAccessToken(): Promise<string> {
  if (remoteRefreshPromise) return remoteRefreshPromise;
  if (!refreshPromise) {
    broadcastAuth({ type: 'refresh-started' });
    refreshPromise = (async () => {
      try {
        const response = await performRequest('/auth/refresh', {
          method: 'POST',
          auth: false,
          skipRefresh: true,
          retryOnUnauthorized: false,
          // A refresh that is aborted client-side may still rotate the token on the server, so give it more room than a normal call.
          timeoutMs: REFRESH_TIMEOUT_MS,
        });
        const payload = (await parsePayload(response)) as ApiResponse<AuthTokenResponse> | null;
        if (!response.ok || !payload?.data?.access_token) {
          throw new ApiClientError(payload?.message ?? 'Authentication refresh failed', response.status);
        }
        setAccessToken(payload.data.access_token);
        // Other tabs waiting on this refresh (see 'refresh-started') are released with the result instead of timing out.
        broadcastAuth({ type: 'refresh-succeeded', access_token: payload.data.access_token });
        return payload.data.access_token;
      } catch (error) {
        broadcastAuth({ type: 'refresh-failed' });
        throw error;
      }
    })().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

/**
 * Restores an access token from the HttpOnly refresh cookie (page load / reopened browser). Shares the single in-flight
 * refresh with every other caller in this tab and with other tabs. Network, timeout and server failures reject with an
 * ApiClientError that has no auth status, so callers can tell them apart from a genuinely rejected session (401/403).
 */
export async function restoreAccessToken(): Promise<string> {
  try {
    return await refreshAccessToken();
  } catch (error) {
    return normalizeFetchError(error);
  }
}

function shouldTryRefresh(path: string, init: ApiRequestOptions, retried: boolean): boolean {
  return responseCanRefresh(path, init) && !retried;
}

function responseCanRefresh(path: string, init: ApiRequestOptions): boolean {
  return init.auth !== false && init.retryOnUnauthorized !== false && !init.skipRefresh && !path.startsWith('/auth/login') && !path.startsWith('/auth/refresh');
}

function staleWorkspaceError(): ApiClientError {
  return new ApiClientError('The workspace changed while this request was running', 0, undefined, [], { code: WORKSPACE_CHANGED });
}

async function performRequestWithRefresh(path: string, init: ApiRequestOptions = {}, retried = false): Promise<Response> {
  const scoped: ApiRequestOptions = { ...init, tenant: init.tenant ?? isTenantPath(path) };
  const startEpoch = getWorkspaceEpoch();
  let response: Response;
  try {
    response = await performRequest(path, scoped);
  } catch (error) {
    if (scoped.tenant && getWorkspaceEpoch() !== startEpoch) throw staleWorkspaceError();
    throw error;
  }
  // A response that belongs to a previous workspace is never handed to the caller.
  if (scoped.tenant && getWorkspaceEpoch() !== startEpoch) throw staleWorkspaceError();

  if (response.status === 409) {
    const payload = await response.clone().json().catch(() => null) as { data?: { code?: string; active_workspace?: string } } | null;
    if (payload?.data?.code === 'WORKSPACE_MISMATCH') workspaceMismatchHandler?.(payload.data.active_workspace ?? null);
  }

  if (response.status === 401 && shouldTryRefresh(path, init, retried)) {
    try {
      await refreshAccessToken();
      return performRequestWithRefresh(path, scoped, true);
    } catch (refreshError) {
      clearAccessToken();
      authFailureHandler?.();
      if (refreshError instanceof ApiClientError) throw refreshError;
      throw new ApiClientError('Authentication refresh failed', 401);
    }
  }

  return response;
}

async function throwApiError(response: Response): Promise<never> {
  const payload = await parsePayload(response);
  throw new ApiClientError(
    typeof payload?.message === 'string' ? payload.message : 'The API request failed',
    response.status,
    typeof payload?.request_id === 'string' ? payload.request_id : response.headers.get('x-request-id') ?? undefined,
    Array.isArray(payload?.errors) ? (payload.errors as ApiFieldError[]) : [],
    payload?.data && typeof payload.data === 'object' ? (payload.data as Record<string, unknown>) : undefined,
  );
}

export async function apiRequest<T>(path: string, init: ApiRequestOptions = {}): Promise<T> {
  try {
    const response = await performRequestWithRefresh(path, init);
    const payload = await parsePayload(response);

    if (!response.ok) {
      throw new ApiClientError(
        typeof payload?.message === 'string' ? payload.message : 'The API request failed',
        response.status,
        typeof payload?.request_id === 'string' ? payload.request_id : response.headers.get('x-request-id') ?? undefined,
        Array.isArray(payload?.errors) ? (payload.errors as ApiFieldError[]) : [],
        payload?.data && typeof payload.data === 'object' ? (payload.data as Record<string, unknown>) : undefined,
      );
    }

    return payload as T;
  } catch (error) {
    normalizeFetchError(error);
  }
}

export async function apiRequestBlob(path: string, init: ApiRequestOptions = {}): Promise<Blob> {
  try {
    const response = await performRequestWithRefresh(path, init);
    if (!response.ok) {
      await throwApiError(response);
    }
    return response.blob();
  } catch (error) {
    normalizeFetchError(error);
  }
}

export async function apiRequestFile(path: string, init: ApiRequestOptions = {}): Promise<ApiFileResponse> {
  try {
    const response = await performRequestWithRefresh(path, init);
    if (!response.ok) {
      await throwApiError(response);
    }

    return {
      blob: await response.blob(),
      contentType: response.headers.get('content-type'),
      contentDisposition: response.headers.get('content-disposition'),
    };
  } catch (error) {
    normalizeFetchError(error);
  }
}
