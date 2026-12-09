import { apiRequest, type ApiRequestOptions } from './api-client';
import type { ApiResponse } from '@/types/auth';
import type {
  ClientMembership, ClientStatus, ClientSummary, ListQuery, MembershipRole, MembershipStatus, PlatformClient, PlatformPagination,
  PlatformUser, TemporaryCredential, UserMembership, UserStatus
} from '@/types/platform';

// Every call here targets /platform/*, which the API client treats as account-level: no X-Workspace-Id, and it is not
// cancelled by workspace switches. Callers pass an AbortSignal so a closed page cancels its own requests.
type Opts = Pick<ApiRequestOptions, 'signal'>;

function qs(query: ListQuery): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== '') params.set(key, String(value));
  const text = params.toString();
  return text ? `?${text}` : '';
}
const json = (method: string, body?: unknown, options: Opts = {}): ApiRequestOptions => ({ method, body: body === undefined ? undefined : JSON.stringify(body), ...options });
const data = async <T>(promise: Promise<ApiResponse<T>>) => (await promise).data;

export interface CreateClientInput { client_name: string; client_slug?: string; public_host?: string | null; website_url?: string; initial_status: 'pending' | 'active'; administrator?: { name: string; email: string; role?: MembershipRole } & ({ password_method: 'automatic' } | { password_method: 'manual'; password: string }) }
export interface UpdateClientInput { client_name?: string; public_host?: string | null }
export interface CreateUserInput { name: string; email: string; password?: string; memberships: Array<{ client_public_id: string; role: MembershipRole }> }
export interface UpdateUserInput { name?: string; email?: string }

export const platformApi = {
  listClients: (query: ListQuery, o: Opts = {}) => data(apiRequest<ApiResponse<{ clients: PlatformClient[]; pagination: PlatformPagination }>>(`/platform/clients${qs(query)}`, o)),
  getClient: (id: string, o: Opts = {}) => data(apiRequest<ApiResponse<{ client: PlatformClient }>>(`/platform/clients/${id}`, o)),
  getClientSummary: (id: string, o: Opts = {}) => data(apiRequest<ApiResponse<{ client: PlatformClient; summary: ClientSummary }>>(`/platform/clients/${id}/summary`, o)),
  listClientMemberships: (id: string, o: Opts = {}) => data(apiRequest<ApiResponse<{ client: Pick<PlatformClient, 'public_id' | 'client_name' | 'status'>; memberships: ClientMembership[] }>>(`/platform/clients/${id}/memberships`, o)),
  createClient: (input: CreateClientInput) => data(apiRequest<ApiResponse<{ client: PlatformClient; administrator?: { name: string; email: string; role: MembershipRole; temporary_password?: string } }>>('/platform/clients', json('POST', input))),
  updateClient: (id: string, input: UpdateClientInput) => data(apiRequest<ApiResponse<{ client: PlatformClient }>>(`/platform/clients/${id}`, json('PATCH', input))),
  setClientStatus: (id: string, target: Exclude<ClientStatus, 'pending'>) => data(apiRequest<ApiResponse<{ client: PlatformClient }>>(`/platform/clients/${id}/${target === 'active' ? 'activate' : 'deactivate'}`, json('POST'))),

  listUsers: (query: ListQuery, o: Opts = {}) => data(apiRequest<ApiResponse<{ users: PlatformUser[]; pagination: PlatformPagination }>>(`/platform/users${qs(query)}`, o)),
  getUser: (id: string, o: Opts = {}) => data(apiRequest<ApiResponse<{ user: PlatformUser; memberships: UserMembership[] }>>(`/platform/users/${id}`, o)),
  createUser: (input: CreateUserInput) => data(apiRequest<ApiResponse<{ user: PlatformUser; memberships: UserMembership[]; temporary_password?: string; temporary_password_notice?: string }>>('/platform/users', json('POST', input))),
  updateUser: (id: string, input: UpdateUserInput) => data(apiRequest<ApiResponse<{ user: PlatformUser }>>(`/platform/users/${id}`, json('PATCH', input))),
  setUserStatus: (id: string, target: Exclude<UserStatus, 'blocked'>) => data(apiRequest<ApiResponse<{ user: PlatformUser }>>(`/platform/users/${id}/${target === 'active' ? 'activate' : 'deactivate'}`, json('POST'))),
  recoverPassword: (id: string) => data(apiRequest<ApiResponse<TemporaryCredential>>(`/platform/users/${id}/password-recovery`, json('POST'))),
  assignMembership: (userId: string, input: { client_public_id: string; role: MembershipRole }) => data(apiRequest<ApiResponse<{ membership: UserMembership }>>(`/platform/users/${userId}/memberships`, json('POST', input))),
  updateMembership: (userId: string, clientPublicId: string, input: { role?: MembershipRole; status?: MembershipStatus }) => data(apiRequest<ApiResponse<{ membership: UserMembership }>>(`/platform/users/${userId}/memberships/${clientPublicId}`, json('PATCH', input))),
  revokeMembership: (userId: string, clientPublicId: string) => data(apiRequest<ApiResponse<unknown>>(`/platform/users/${userId}/memberships/${clientPublicId}`, json('DELETE')))
};
