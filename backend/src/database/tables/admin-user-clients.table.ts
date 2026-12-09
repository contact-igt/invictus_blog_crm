import { DataTypes, Model, type CreationOptional, type InferAttributes, type InferCreationAttributes, type Sequelize } from 'sequelize';
import { tableNames } from '../table-names.js';

export const clientMembershipRoles = ['client_admin', 'editor', 'author', 'viewer'] as const;
export type ClientMembershipRole = (typeof clientMembershipRoles)[number];

export class AdminUserClient extends Model<InferAttributes<AdminUserClient>, InferCreationAttributes<AdminUserClient>> {
  declare adminUserId: string;
  declare clientId: string;
  declare role: ClientMembershipRole;
  declare status: CreationOptional<'active' | 'inactive'>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;
}

export function initializeAdminUserClientTable(sequelize: Sequelize): typeof AdminUserClient {
  if (sequelize.models.AdminUserClient) return sequelize.models.AdminUserClient as typeof AdminUserClient;
  AdminUserClient.init({
    adminUserId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false, primaryKey: true, field: 'admin_user_id' },
    clientId: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false, primaryKey: true, field: 'client_id' },
    role: { type: DataTypes.ENUM(...clientMembershipRoles), allowNull: false },
    status: { type: DataTypes.ENUM('active', 'inactive'), allowNull: false, defaultValue: 'active' },
    createdAt: { type: DataTypes.DATE, allowNull: false, field: 'created_at' },
    updatedAt: { type: DataTypes.DATE, allowNull: false, field: 'updated_at' }
  }, { sequelize, modelName: 'AdminUserClient', tableName: tableNames.ADMIN_USER_CLIENTS, underscored: true, timestamps: true });
  return AdminUserClient;
}
