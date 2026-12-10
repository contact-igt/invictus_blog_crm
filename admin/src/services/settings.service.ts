import { apiRequest, type ApiRequestOptions } from './api-client';
import type { ApiResponse } from '@/types/auth';

/** Mirrors the backend settings allowlist (GET/PATCH /settings). Media settings are asset ids; the client is never sent. */
export interface ContactInformation { email?: string; phone?: string; address?: string }

export interface ClientSettings {
  client_display_name: string | null;
  logo_media_id: string | null;
  favicon_media_id: string | null;
  primary_theme_colour: string | null;
  secondary_theme_colour: string | null;
  appearance: 'light' | 'dark' | 'system' | null;
  blog_display_title: string | null;
  blog_description: string | null;
  website_url: string | null;
  public_contact_information: ContactInformation | null;
  newsletter_sender_display_name: string | null;
  newsletter_reply_to_email: string | null;
}

export type SettingsPatch = { [K in keyof ClientSettings]?: ClientSettings[K] };
export interface SettingsResponse { settings: ClientSettings; public_keys: string[]; changed_keys?: string[] }

export async function getClientSettings(options: ApiRequestOptions = {}): Promise<SettingsResponse> {
  const response = await apiRequest<ApiResponse<SettingsResponse>>('/settings', { method: 'GET', ...options });
  return response.data;
}

export async function updateClientSettings(patch: SettingsPatch, options: ApiRequestOptions = {}): Promise<SettingsResponse> {
  const response = await apiRequest<ApiResponse<SettingsResponse>>('/settings', { method: 'PATCH', body: JSON.stringify(patch), ...options });
  return response.data;
}
