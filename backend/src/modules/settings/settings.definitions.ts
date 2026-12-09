import { z } from 'zod';

/**
 * Explicit allowlist of client settings that may be read or written through the settings API.
 * Nothing outside this list can be stored through the API, and only keys marked `isPublic` can ever be exposed publicly
 * (this must stay a subset of publicTenantSettingKeys in system-settings.table.ts).
 */
export const neutralBrandDefaults = {
  primary_theme_colour: '#1f2937',
  secondary_theme_colour: '#6b7280',
  appearance: 'light'
} as const;

const colour = z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'Use a 6-digit hex colour such as #1f2937').transform((v) => v.toLowerCase());
const mediaId = z.string().trim().regex(/^[1-9]\d{0,19}$/, 'Use a media asset id');
const noMarkup = (value: string) => !/[<>\r\n"]/.test(value);
const text = (max: number) => z.string().trim().min(1).max(max).refine(noMarkup, 'Must not contain markup, quotes or line breaks');
const httpUrl = z.string().trim().max(255).refine((value) => {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}, 'Use an http(s) URL without credentials, query string or fragment').transform((value) => new URL(value).toString().replace(/\/$/, ''));
const email = z.string().trim().toLowerCase().max(254).email();

const contactInformation = z.object({
  email: email.optional(),
  phone: z.string().trim().min(3).max(40).regex(/^[0-9+()\-.\s]+$/, 'Use digits and phone punctuation only').optional(),
  address: z.string().trim().min(1).max(300).refine((v) => !/[<>]/.test(v), 'Must not contain markup').optional()
}).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one contact field');

export type SettingKind = 'text' | 'media' | 'json';
export interface SettingDefinition {
  key: string;
  group: 'general' | 'branding' | 'blog' | 'newsletter';
  isPublic: boolean;
  kind: SettingKind;
  schema: z.ZodType<unknown>;
}

export const settingDefinitions: readonly SettingDefinition[] = [
  { key: 'client_display_name', group: 'general', isPublic: true, kind: 'text', schema: text(120) },
  { key: 'logo_media_id', group: 'branding', isPublic: true, kind: 'media', schema: mediaId },
  { key: 'favicon_media_id', group: 'branding', isPublic: true, kind: 'media', schema: mediaId },
  { key: 'primary_theme_colour', group: 'branding', isPublic: true, kind: 'text', schema: colour },
  { key: 'secondary_theme_colour', group: 'branding', isPublic: true, kind: 'text', schema: colour },
  { key: 'appearance', group: 'branding', isPublic: true, kind: 'text', schema: z.enum(['light', 'dark', 'system']) },
  { key: 'blog_display_title', group: 'blog', isPublic: true, kind: 'text', schema: text(150) },
  { key: 'blog_description', group: 'blog', isPublic: true, kind: 'text', schema: z.string().trim().min(1).max(500).refine((v) => !/[<>]/.test(v), 'Must not contain markup') },
  { key: 'website_url', group: 'general', isPublic: true, kind: 'text', schema: httpUrl },
  { key: 'public_contact_information', group: 'general', isPublic: true, kind: 'json', schema: contactInformation },
  { key: 'newsletter_sender_display_name', group: 'newsletter', isPublic: false, kind: 'text', schema: text(100) },
  { key: 'newsletter_reply_to_email', group: 'newsletter', isPublic: false, kind: 'text', schema: email }
];

export const settingDefinitionByKey = new Map(settingDefinitions.map((definition) => [definition.key, definition]));

/** PATCH body: any subset of allowlisted keys; null clears a setting. Unknown keys are rejected. */
export const updateSettingsSchema = z.object(
  Object.fromEntries(settingDefinitions.map((definition) => [definition.key, definition.schema.nullable().optional()]))
).strict().refine((value) => Object.keys(value).length > 0, 'At least one setting is required');

export type SettingsPatch = Record<string, unknown>;
