import { DataTypes, Model, type CreationOptional, type InferAttributes, type InferCreationAttributes, type Sequelize } from 'sequelize';
import { tableNames } from '../table-names.js';

// Only these tenant settings may be exposed by a future public settings route.
export const publicTenantSettingKeys = new Set(['logo_media_id', 'favicon_media_id', 'primary_theme_colour', 'secondary_theme_colour', 'appearance', 'blog_display_title', 'blog_description', 'website_url', 'public_contact_information', 'newsletter_sender_display_name']);

export class SystemSetting extends Model<InferAttributes<SystemSetting>, InferCreationAttributes<SystemSetting>> {
  declare id: CreationOptional<string>;
  declare clientId: CreationOptional<string>;
  declare settingKey: string;
  declare settingValue: string | null;
  declare settingGroup: CreationOptional<string>;
  declare isPublic: CreationOptional<boolean>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;
}

export function initializeSystemSettingTable(sequelize: Sequelize): typeof SystemSetting {
  if (sequelize.models.SystemSetting) return sequelize.models.SystemSetting as typeof SystemSetting;
  SystemSetting.init({
    id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
    clientId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false, field: 'client_id' },
    settingKey: { type: DataTypes.STRING(120), allowNull: false, field: 'setting_key' },
    settingValue: { type: DataTypes.TEXT, allowNull: true, field: 'setting_value' },
    settingGroup: { type: DataTypes.STRING(50), allowNull: false, defaultValue: 'general', field: 'setting_group' },
    isPublic: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false, field: 'is_public' },
    createdAt: { type: DataTypes.DATE, allowNull: false, field: 'created_at' },
    updatedAt: { type: DataTypes.DATE, allowNull: false, field: 'updated_at' }
  }, { sequelize, modelName: 'SystemSetting', tableName: tableNames.SYSTEM_SETTINGS, underscored: true, timestamps: true });
  return SystemSetting;
}
