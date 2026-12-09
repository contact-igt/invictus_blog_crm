import { ApiClientError, apiRequest, type ApiRequestOptions } from './api-client';
import type { ApiResponse } from '@/types/auth';
import type { BlogDetail } from '@/types/blog';

// Public endpoints always address ONE client by its public UUID (/public/clients/:clientPublicId/...). There is no default
// client and no fallback: a missing or malformed identifier fails before any request is made.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function publicClientBase(clientPublicId: string): string {
  if (!UUID.test(clientPublicId)) throw new ApiClientError('A valid client public identifier is required', 400);
  return `/public/clients/${clientPublicId.toLowerCase()}`;
}

export async function getPublicBlogBySlug(clientPublicId: string, slug: string, options: ApiRequestOptions = {}): Promise<BlogDetail> {
  const response = await apiRequest<ApiResponse<BlogDetail>>(`${publicClientBase(clientPublicId)}/blogs/${encodeURIComponent(slug)}`, { method: 'GET', auth: false, ...options });
  return response.data;
}

export async function listPublicBlogs(clientPublicId: string, params: Record<string, unknown> = {}, options: ApiRequestOptions = {}): Promise<any> {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  });
  const queryString = search.toString();
  const response = await apiRequest<ApiResponse<any>>(`${publicClientBase(clientPublicId)}/blogs${queryString ? `?${queryString}` : ''}`, { method: 'GET', auth: false, ...options });
  return response.data;
}

/** Approved public projection only; private newsletter settings are never part of it. */
export interface PublicClientSettings {
  client_display_name: string | null; logo_url: string | null; favicon_url: string | null;
  primary_theme_colour: string; secondary_theme_colour: string; appearance: string;
  blog_display_title: string | null; blog_description: string | null; website_url: string | null;
  public_contact_information: { email?: string; phone?: string; address?: string } | null;
}

export async function getPublicClientSettings(clientPublicId: string, options: ApiRequestOptions = {}): Promise<PublicClientSettings> {
  const response = await apiRequest<ApiResponse<PublicClientSettings>>(`${publicClientBase(clientPublicId)}/settings`, { method: 'GET', auth: false, ...options });
  return response.data;
}

export async function submitPublicBlogFeedback(clientPublicId: string, slug: string, response: 'yes' | 'no', options: ApiRequestOptions = {}): Promise<void> {
  await apiRequest<ApiResponse<unknown>>(`${publicClientBase(clientPublicId)}/blogs/${encodeURIComponent(slug)}/feedback`, { method: 'POST', auth: false, body: JSON.stringify({ response }), ...options });
}

export async function subscribeToPublicNewsletter(clientPublicId: string, body: { email: string; consent: true; consent_version: string; source: string }, options: ApiRequestOptions = {}): Promise<void> {
  await apiRequest<ApiResponse<unknown>>(`${publicClientBase(clientPublicId)}/newsletter/subscribe`, { method: 'POST', auth: false, body: JSON.stringify(body), ...options });
}

export async function confirmPublicNewsletterAction(clientPublicId: string, action: 'verify' | 'unsubscribe' | 'resubscribe', token: string): Promise<void> {
  const endpoint = action === 'resubscribe' ? 'resubscribe/confirm' : action;
  await apiRequest<ApiResponse<unknown>>(`${publicClientBase(clientPublicId)}/newsletter/${endpoint}`, { method: 'POST', auth: false, body: JSON.stringify({ token }) });
}
