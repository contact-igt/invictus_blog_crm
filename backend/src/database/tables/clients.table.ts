import { randomUUID } from 'node:crypto';
import { DataTypes, Model, type CreationOptional, type InferAttributes, type InferCreationAttributes, type Sequelize } from 'sequelize';
import { tableNames } from '../table-names.js';

export const clientStatuses = ['pending', 'active', 'inactive'] as const;
export type ClientStatus = (typeof clientStatuses)[number];

export class Client extends Model<InferAttributes<Client>, InferCreationAttributes<Client>> {
  declare id: CreationOptional<string>;
  declare publicId: CreationOptional<string>;
  declare clientName: string;
  declare clientSlug: string;
  declare publicHost: string | null;
  declare status: CreationOptional<ClientStatus>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;
}

export function initializeClientTable(sequelize: Sequelize): typeof Client {
  if (sequelize.models.Client) return sequelize.models.Client as typeof Client;
  Client.init({
    id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
    publicId: { type: DataTypes.CHAR(36), allowNull: false, unique: true, field: 'public_id', defaultValue: () => randomUUID() },
    clientName: { type: DataTypes.STRING(191), allowNull: false, field: 'client_name' },
    clientSlug: { type: DataTypes.STRING(191), allowNull: false, unique: true, field: 'client_slug' },
    publicHost: { type: DataTypes.STRING(253), allowNull: true, unique: true, field: 'public_host' },
    status: { type: DataTypes.ENUM(...clientStatuses), allowNull: false, defaultValue: 'pending' },
    createdAt: { type: DataTypes.DATE, allowNull: false, field: 'created_at' },
    updatedAt: { type: DataTypes.DATE, allowNull: false, field: 'updated_at' }
  }, {
    sequelize,
    modelName: 'Client',
    tableName: tableNames.CLIENTS,
    underscored: true,
    timestamps: true,
    hooks: {
      // The slug is the client's permanent storage folder and part of its public identity: it can be set once, never edited.
      beforeUpdate(client) {
        if (client.changed('clientSlug')) throw new Error('client_slug is immutable');
      },
      beforeBulkUpdate(options) {
        const fields = (options as unknown as { attributes?: Record<string, unknown> }).attributes;
        if (fields && ('clientSlug' in fields || 'client_slug' in fields)) throw new Error('client_slug is immutable');
      }
    }
  });
  return Client;
}
