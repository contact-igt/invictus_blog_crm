import type { Transaction } from 'sequelize';
import { env } from '../../config/environment.js';
import { Client } from '../../database/tables/clients.table.js';
import { SystemSetting } from '../../database/tables/system-settings.table.js';
import { ApiError } from '../../utils/api-error.js';
import { isMailConfigured } from '../../services/integrations/mail.service.js';
import type { EmailBrand } from './email-theme.js';

export const NEWSLETTER_SENDER_NOT_CONFIGURED = 'NEWSLETTER_SENDER_NOT_CONFIGURED';

/** Required tenant settings (system_settings, per client). There is no fallback to any other client or to platform defaults. */
export const requiredNewsletterSettingKeys = ['website_url'] as const;

/** Produces a nonempty sender name that meets the existing 100-character setting rules. */
export function senderNameFromCompany(name: string): string {
  return name.replace(/[<>\r\n"]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100).trim() || 'Client';
}

export interface NewsletterTenantConfig {
  clientId: string;
  clientPublicId: string;
  clientName: string;
  senderName: string;
  /** Shared SMTP mailbox (the platform owns the SMTP credentials); the display name and reply-to are tenant specific. */
  fromEmail: string;
  replyTo: string | null;
  websiteUrl: string;
  brand: EmailBrand;
}

export class NewsletterConfigError extends ApiError {
  constructor(message: string, readonly missing: string[] = []) {
    super(503, message, undefined, undefined, { code: NEWSLETTER_SENDER_NOT_CONFIGURED, missing });
  }
}

function httpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}

/**
 * Loads the verified newsletter identity of one client. Fails closed (503) when the client is not active, the
 * shared SMTP mailbox is missing, or a required tenant setting is absent/invalid. Never reads any other client's rows.
 */
export async function getNewsletterTenantConfig(clientId: string, transaction?: Transaction): Promise<NewsletterTenantConfig> {
  const client = await Client.findByPk(clientId, { transaction });
  if (!client || client.status !== 'active') throw new ApiError(404, 'Client was not found', undefined, undefined, { code: 'CLIENT_NOT_FOUND' });
  const rows = await SystemSetting.findAll({
    where: { clientId },
    attributes: ['settingKey', 'settingValue'],
    transaction
  });
  const settings = new Map(rows.map((row) => [String(row.settingKey), row.settingValue]));
  const senderName = senderNameFromCompany(client.clientName);
  const websiteUrl = httpUrl(settings.get('website_url'));
  const missing: string[] = [];
  if (!websiteUrl) missing.push('website_url');
  if (!isMailConfigured()) missing.push('smtp');
  if (missing.length > 0 || !websiteUrl) throw new NewsletterConfigError('Newsletter sender configuration is incomplete for this client', missing);

  let logoUrl: string | null = null;
  const logoMediaId = settings.get('logo_media_id');
  if (logoMediaId && /^\d+$/.test(logoMediaId)) {
    const { MediaAsset } = await import('../media/media.model.js');
    const logo = await MediaAsset.findOne({ where: { id: logoMediaId, clientId, status: 'active' }, attributes: ['originalUrl'], transaction });
    logoUrl = httpUrl(logo?.originalUrl ?? null);
  }
  const replyTo = settings.get('newsletter_reply_to_email')?.trim();
  return {
    clientId: String(client.id),
    clientPublicId: client.publicId,
    clientName: client.clientName,
    senderName,
    fromEmail: env.MAIL_FROM_EMAIL,
    replyTo: replyTo && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(replyTo) ? replyTo : null,
    websiteUrl,
    brand: { name: senderName, websiteUrl, logoUrl, primaryColour: settings.get('primary_theme_colour') ?? undefined, secondaryColour: settings.get('secondary_theme_colour') ?? undefined }
  };
}

export function senderAddress(config: NewsletterTenantConfig): { name: string; address: string } {
  return { name: config.senderName.replace(/["\r\n<>]/g, ' ').trim(), address: config.fromEmail };
}

export function senderMailOptions(config: NewsletterTenantConfig) {
  return { from: senderAddress(config), ...(config.replyTo ? { replyTo: config.replyTo } : {}) };
}

const BLOG_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Public article link for e-mails: {tenant website_url}/blog/{slug}.
 *
 * The client's own website is the public home of its articles and resolves the tenant itself, so no client identifier
 * belongs in the path. The base is always the website_url of the tenant that owns the campaign (never a global or default
 * site). website_url may carry a path prefix; any query/fragment on it is dropped. The slug must be plain kebab-case (what
 * the CRM stores) and is still percent-encoded. The CRM's internal public-preview route (/blog/{clientPublicId}/{slug} on
 * the admin app) is a different route and is not produced here.
 */
export function tenantBlogUrl(config: NewsletterTenantConfig, slug: string): string {
  const cleanSlug = typeof slug === 'string' ? slug.trim() : '';
  if (!BLOG_SLUG_PATTERN.test(cleanSlug)) throw new Error('Cannot build an article link: invalid blog slug');
  let base: URL;
  try {
    base = new URL(config.websiteUrl);
  } catch {
    throw new Error('Cannot build an article link: invalid website URL');
  }
  if (base.protocol !== 'https:' && base.protocol !== 'http:') throw new Error('Cannot build an article link: invalid website URL');
  const prefix = base.pathname.replace(/\/+$/, '');
  return `${base.origin}${prefix}/blog/${encodeURIComponent(cleanSlug)}`;
}

export function tenantLink(config: NewsletterTenantConfig, path: string, token: string): string {
  return `${config.websiteUrl}${path}?client_public_id=${encodeURIComponent(config.clientPublicId)}&token=${encodeURIComponent(token)}`;
}
