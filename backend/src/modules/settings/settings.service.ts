import { sequelize } from '../../config/database.js';
import { Client } from '../../database/tables/clients.table.js';
import { MediaAsset } from '../../database/tables/media-assets.table.js';
import { SystemSetting, publicTenantSettingKeys } from '../../database/tables/system-settings.table.js';
import { ApiError } from '../../utils/api-error.js';
import { writeAuthAuditLog } from '../admin/auth/auth-audit.service.js';
import type { TenantActor } from '../admin/tenant/tenant-actor.js';
import { neutralBrandDefaults, settingDefinitionByKey, settingDefinitions, type SettingsPatch } from './settings.definitions.js';

export interface SettingsRequestContext { requestId?: string; ip?: string; userAgent?: string }

function parseStored(key: string, raw: string | null | undefined): unknown {
  if (raw === null || raw === undefined || raw === '') return null;
  const definition = settingDefinitionByKey.get(key);
  if (definition?.kind === 'json') {
    try {
      const parsed = definition.schema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }
  const parsed = definition?.schema.safeParse(raw);
  return parsed?.success ? parsed.data : null;
}

async function loadRaw(clientId: string): Promise<Map<string, string | null>> {
  const rows = await SystemSetting.findAll({ where: { clientId }, attributes: ['settingKey', 'settingValue'] });
  return new Map(rows.map((row) => [String(row.settingKey), row.settingValue]));
}

/** Active, same-client image assets only. Never resolves another client's media. */
async function activeClientMedia(clientId: string, id: string | null) {
  if (!id || !/^\d+$/.test(id)) return null;
  const asset = await MediaAsset.findOne({ where: { id, clientId, status: 'active' }, attributes: ['id', 'originalUrl', 'mimeType'] });
  if (!asset || !String(asset.mimeType).toLowerCase().startsWith('image/')) return null;
  return asset;
}

function safeHttpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

export async function getClientSettings(clientId: string) {
  const raw = await loadRaw(clientId);
  const settings: Record<string, unknown> = {};
  for (const definition of settingDefinitions) settings[definition.key] = parseStored(definition.key, raw.get(definition.key));
  return { settings, public_keys: settingDefinitions.filter((d) => d.isPublic).map((d) => d.key) };
}

export async function updateClientSettings(actor: TenantActor, patch: SettingsPatch, context: SettingsRequestContext = {}) {
  if (actor.role !== 'client_admin' && actor.role !== 'super_admin') throw new ApiError(403, 'Only Client Admins and Super Admins can change client settings');
  const clientId = actor.clientId;
  // Ownership of referenced media is verified against the trusted workspace before anything is written.
  for (const field of ['logo_media_id', 'favicon_media_id'] as const) {
    const value = patch[field];
    if (typeof value === 'string' && !(await activeClientMedia(clientId, value))) {
      throw new ApiError(422, 'Validation failed', [{ field, message: 'Choose an active image from this client\'s media library' }]);
    }
  }
  const changed: string[] = [];
  await sequelize.transaction(async (transaction) => {
    for (const [key, value] of Object.entries(patch)) {
      const definition = settingDefinitionByKey.get(key);
      if (!definition || value === undefined) continue;
      const existing = await SystemSetting.findOne({ where: { clientId, settingKey: key }, transaction });
      if (value === null) {
        if (existing) { await existing.destroy({ transaction }); changed.push(key); }
        continue;
      }
      const stored = definition.kind === 'json' ? JSON.stringify(value) : String(value);
      if (existing) {
        if (existing.settingValue !== stored || existing.isPublic !== definition.isPublic) {
          await existing.update({ settingValue: stored, settingGroup: definition.group, isPublic: definition.isPublic }, { transaction });
          changed.push(key);
        }
      } else {
        await SystemSetting.create({ clientId, settingKey: key, settingValue: stored, settingGroup: definition.group, isPublic: definition.isPublic }, { transaction });
        changed.push(key);
      }
    }
    if (changed.length > 0) {
      await writeAuthAuditLog({
        action: 'CLIENT_SETTINGS_UPDATED', adminUserId: actor.id, clientId, entityType: 'client', entityId: clientId,
        requestId: context.requestId, ip: context.ip, userAgent: context.userAgent, metadata: { changed_keys: changed }
      }, transaction);
    }
  });
  return { ...(await getClientSettings(clientId)), changed_keys: changed };
}

/** Public projection: only approved public keys, resolved media URLs and platform-neutral defaults. Never reads credentials or private keys. */
export async function getPublicClientSettings(clientId: string) {
  const client = await Client.findByPk(clientId, { attributes: ['id', 'status', 'clientName'] });
  if (!client || client.status !== 'active') throw new ApiError(404, 'Client was not found', undefined, undefined, { code: 'CLIENT_NOT_FOUND' });
  const rows = await SystemSetting.findAll({ where: { clientId, isPublic: true }, attributes: ['settingKey', 'settingValue'] });
  const raw = new Map(rows.filter((row) => publicTenantSettingKeys.has(String(row.settingKey))).map((row) => [String(row.settingKey), row.settingValue]));
  const get = (key: string) => parseStored(key, raw.get(key));
  const logo = await activeClientMedia(clientId, (get('logo_media_id') as string | null));
  return {
    client_display_name: client.clientName,
    logo_url: safeHttpUrl(logo?.originalUrl),
    favicon_url: safeHttpUrl(logo?.originalUrl),
    primary_theme_colour: (get('primary_theme_colour') as string | null) ?? neutralBrandDefaults.primary_theme_colour,
    secondary_theme_colour: (get('secondary_theme_colour') as string | null) ?? neutralBrandDefaults.secondary_theme_colour,
    appearance: (get('appearance') as string | null) ?? neutralBrandDefaults.appearance,
    blog_display_title: `${client.clientName} Blog`,
    blog_description: get('blog_description') as string | null,
    website_url: get('website_url') as string | null,
    public_contact_information: get('public_contact_information') as Record<string, string> | null
  };
}
