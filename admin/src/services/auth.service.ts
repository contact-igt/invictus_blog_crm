import { apiRequest, type ApiRequestOptions } from './api-client';
import { clearAccessToken, setAccessToken } from './auth-token';
import type { ApiResponse, AuthMeResponse, AuthTokenResponse, WorkspaceContext, WorkspaceState, WorkspaceSummary } from '@/types/auth';

export interface LoginCredentials {
  email: string;
  password: string;
}

function jsonOptions(method: string, body?: unknown, options: ApiRequestOptions = {}): ApiRequestOptions {
  return {
    method,
    body: body ? JSON.stringify(body) : undefined,
    ...options
  };
}

export async function loginAdmin(email: string, password: string): Promise<AuthTokenResponse> {
  const response = await apiRequest<ApiResponse<AuthTokenResponse>>('/auth/login', jsonOptions('POST', { email, password }, {
    auth: false,
    retryOnUnauthorized: false
  }));
  setAccessToken(response.data.access_token);
  return response.data;
}

export async function refreshAdminSession(): Promise<AuthTokenResponse> {
  const response = await apiRequest<ApiResponse<AuthTokenResponse>>('/auth/refresh', jsonOptions('POST', undefined, {
    auth: false,
    skipRefresh: true,
    retryOnUnauthorized: false
  }));
  setAccessToken(response.data.access_token);
  return response.data;
}

export async function getCurrentAdmin(): Promise<AuthMeResponse> {
  const response = await apiRequest<ApiResponse<AuthMeResponse>>('/auth/me');
  return response.data;
}

export async function logoutAdmin(): Promise<void> {
  try {
    await apiRequest<ApiResponse<{ logged_out: true }>>('/auth/logout', jsonOptions('POST', undefined, {
      auth: false,
      retryOnUnauthorized: false
    }));
  } finally {
    clearAccessToken();
  }
}

/** The backend revokes every session after a password change, so the caller must sign in again with the new password. */
export async function changeAdminPassword(currentPassword: string, newPassword: string): Promise<void> {
  await apiRequest<ApiResponse<{ password_changed: true }>>('/auth/change-password', jsonOptions('PATCH', { current_password: currentPassword, new_password: newPassword }, {
    retryOnUnauthorized: false
  }));
  clearAccessToken();
}

export async function listWorkspaces(): Promise<WorkspaceSummary[]> {
  const response = await apiRequest<ApiResponse<{ workspaces: WorkspaceSummary[] }>>('/auth/workspaces');
  return response.data.workspaces;
}

export async function selectWorkspace(clientPublicId: string): Promise<WorkspaceState> {
  const response = await apiRequest<ApiResponse<{ workspace: WorkspaceState }>>('/auth/workspace/select', jsonOptions('POST', { client_public_id: clientPublicId }));
  return response.data.workspace;
}

export async function clearWorkspace(): Promise<WorkspaceState> {
  const response = await apiRequest<ApiResponse<{ workspace: WorkspaceState }>>('/auth/workspace', jsonOptions('DELETE'));
  return response.data.workspace;
}

/** Verified workspace context and effective capabilities. The backend remains the authority; this only drives visibility. */
export async function getWorkspaceContext(): Promise<WorkspaceContext> {
  const response = await apiRequest<ApiResponse<WorkspaceContext>>('/workspace/context');
  return response.data;
}

export const login = ({ email, password }: LoginCredentials) => loginAdmin(email, password);
export const refreshSession = refreshAdminSession;
export const logout = logoutAdmin;
