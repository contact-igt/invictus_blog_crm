'use strict';

/*
 * Forward-only migration for the Invictus database whose tenant-owned tables hold no rows.
 * The inventory guard requires the exact 14 historical application tables plus the
 * migration metadata table. Do not apply it to a populated legacy Pixel Eye database: tenant ownership
 * cannot be inferred safely from legacy records.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    // MySQL DDL implicitly commits. Each statement is deliberately idempotent only
    // through migration history; if one fails, stop and inspect the exact partially
    // applied schema before retrying rather than assuming a rollback occurred.
    {
      const { assertPreTenantInventory } = require('../migration-guards.cjs');
      // sequelize-cli uses its default metadata table name (no migrationStorageTableName override is configured).
      assertPreTenantInventory(await queryInterface.showAllTables());

      // New NOT NULL client_id columns cannot be backfilled safely: tenant ownership cannot be inferred.
      for (const table of ['system_settings', 'media_assets', 'blogs', 'blog_versions', 'blog_feedback', 'custom_templates', 'custom_template_versions', 'newsletter_subscribers', 'newsletter_campaigns', 'newsletter_deliveries']) {
        const [[{ total }]] = await queryInterface.sequelize.query(`SELECT COUNT(*) AS total FROM \`${table}\``);
        if (Number(total) > 0) throw new Error(`Refusing multi-tenant migration: ${table} already contains ${total} row(s)`);
      }

      await queryInterface.createTable('clients', {
        id: { type: Sequelize.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true, allowNull: false },
        // UUID() is supported by MySQL 5.7+; the application generates immutable IDs.
        public_id: { type: Sequelize.CHAR(36), allowNull: false, unique: true },
        client_name: { type: Sequelize.STRING(191), allowNull: false },
        client_slug: { type: Sequelize.STRING(191), allowNull: false, unique: true },
        public_host: { type: Sequelize.STRING(253), allowNull: true, unique: true },
        status: { type: Sequelize.ENUM('pending', 'active', 'inactive'), allowNull: false, defaultValue: 'pending' },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
        updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') }
      }, { charset: 'utf8mb4', collate: 'utf8mb4_unicode_ci' });
      await queryInterface.addIndex('clients', ['public_id'], { name: 'ux_clients_public_id', unique: true });
      await queryInterface.addIndex('clients', ['client_slug'], { name: 'ux_clients_client_slug', unique: true });
      await queryInterface.addIndex('clients', ['public_host'], { name: 'ux_clients_public_host', unique: true });
      await queryInterface.addIndex('clients', ['status'], { name: 'idx_clients_status' });

      await queryInterface.createTable('admin_user_clients', {
        admin_user_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: false },
        client_id: { type: Sequelize.BIGINT.UNSIGNED, allowNull: false },
        role: { type: Sequelize.ENUM('client_admin', 'editor', 'author', 'viewer'), allowNull: false },
        status: { type: Sequelize.ENUM('active', 'inactive'), allowNull: false, defaultValue: 'active' },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
        updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP') }
      }, { charset: 'utf8mb4', collate: 'utf8mb4_unicode_ci' });
      await queryInterface.addConstraint('admin_user_clients', { fields: ['admin_user_id'], type: 'foreign key', name: 'fk_admin_user_clients_admin_user', references: { table: 'admin_users', field: 'id' }, onUpdate: 'CASCADE', onDelete: 'CASCADE' });
      await queryInterface.addConstraint('admin_user_clients', { fields: ['client_id'], type: 'foreign key', name: 'fk_admin_user_clients_client', references: { table: 'clients', field: 'id' }, onUpdate: 'CASCADE', onDelete: 'CASCADE' });
      await queryInterface.addIndex('admin_user_clients', ['admin_user_id', 'client_id'], { name: 'ux_admin_user_clients_membership', unique: true });
      await queryInterface.addIndex('admin_user_clients', ['client_id', 'status', 'role'], { name: 'idx_admin_user_clients_client_access' });

      // Existing media_assets.client_id was an upload idempotency value, not a tenant key.
      await queryInterface.removeIndex('media_assets', 'ux_media_assets_uploader_client_id');
      await queryInterface.renameColumn('media_assets', 'client_id', 'upload_idempotency_key');
      await queryInterface.addColumn('media_assets', 'client_id', { type: Sequelize.BIGINT.UNSIGNED, allowNull: false, after: 'id' });

      const tenantTables = [
        ['system_settings', 'id'], ['blogs', 'id'], ['blog_versions', 'id'], ['blog_feedback', 'id'],
        ['custom_templates', 'id'], ['custom_template_versions', 'id'], ['newsletter_subscribers', 'id'],
        ['newsletter_campaigns', 'id'], ['newsletter_deliveries', 'id']
      ];
      for (const [table] of tenantTables) {
        await queryInterface.addColumn(table, 'client_id', { type: Sequelize.BIGINT.UNSIGNED, allowNull: false, after: 'id' });
      }
      // Sessions and audit activity can legitimately describe a platform-only Super Admin event.
      for (const table of ['admin_sessions', 'audit_logs']) {
        await queryInterface.addColumn(table, 'client_id', { type: Sequelize.BIGINT.UNSIGNED, allowNull: true, after: 'id' });
      }
      for (const table of ['admin_sessions', 'audit_logs', 'media_assets', ...tenantTables.map(([table]) => table)]) {
        await queryInterface.addConstraint(table, { fields: ['client_id'], type: 'foreign key', name: `fk_${table}_client`, references: { table: 'clients', field: 'id' }, onUpdate: 'CASCADE', onDelete: table === 'admin_sessions' || table === 'audit_logs' ? 'SET NULL' : 'RESTRICT' });
        await queryInterface.addIndex(table, ['client_id'], { name: `idx_${table}_client_id` });
      }

      await queryInterface.addIndex('media_assets', ['client_id', 'uploaded_by', 'upload_idempotency_key'], { name: 'ux_media_assets_client_uploader_idempotency', unique: true });
      // Remove only the actual single-column unique indexes. MariaDB may name
      // inline UNIQUE constraints differently from explicitly named indexes.
      for (const [table, column, requiredIndex] of [
        ['blogs', 'slug', 'idx_blogs_slug'],
        ['newsletter_subscribers', 'normalized_email', 'idx_newsletter_subscribers_normalized_email'],
        ['system_settings', 'setting_key', null]
      ]) {
        const indexes = await queryInterface.showIndex(table);
        const matching = indexes.filter((index) => index.unique && index.fields.length === 1 && index.fields[0].attribute === column);
        if (!matching.length || (requiredIndex && !matching.some((index) => index.name === requiredIndex))) {
          throw new Error(`Expected unique index on ${table}.${column} is missing or incompatible`);
        }
        for (const index of matching) await queryInterface.removeIndex(table, index.name);
      }
      await queryInterface.addIndex('blogs', ['client_id', 'slug'], { name: 'ux_blogs_client_slug', unique: true });
      await queryInterface.addIndex('custom_templates', ['client_id', 'name'], { name: 'ux_custom_templates_client_name', unique: true });
      await queryInterface.addIndex('newsletter_subscribers', ['client_id', 'normalized_email'], { name: 'ux_newsletter_subscribers_client_email', unique: true });
      await queryInterface.addIndex('system_settings', ['client_id', 'setting_key'], { name: 'ux_system_settings_client_key', unique: true });
      await queryInterface.addIndex('blog_versions', ['client_id', 'blog_id'], { name: 'idx_blog_versions_client_blog' });
      await queryInterface.addIndex('blog_feedback', ['client_id', 'blog_id'], { name: 'idx_blog_feedback_client_blog' });
      await queryInterface.addIndex('newsletter_campaigns', ['client_id', 'blog_id'], { name: 'idx_newsletter_campaigns_client_blog' });
      await queryInterface.addIndex('newsletter_deliveries', ['client_id', 'campaign_id', 'subscriber_id'], { name: 'idx_newsletter_deliveries_client_links' });

      // Parent keys are explicitly unique for MariaDB composite foreign keys.
      for (const [table, fields, name] of [
        ['media_assets', ['client_id', 'id'], 'ux_media_client_id'],
        ['blogs', ['client_id', 'id'], 'ux_blogs_client_id'],
        ['blog_versions', ['client_id', 'blog_id', 'id'], 'ux_blog_versions_client_blog_id'],
        ['custom_templates', ['client_id', 'id'], 'ux_templates_client_id'],
        ['custom_template_versions', ['client_id', 'custom_template_id', 'id'], 'ux_template_versions_parent_id'],
        ['newsletter_campaigns', ['client_id', 'id'], 'ux_campaigns_client_id'],
        ['newsletter_subscribers', ['client_id', 'id'], 'ux_subscribers_client_id'],
        ['blog_versions', ['blog_id', 'version_number'], 'ux_blog_versions_number']
      ]) await queryInterface.addIndex(table, fields, { name, unique: true });

      // Required parent references can safely cascade with their existing FK.
      for (const [name, table, columns, parent, parentColumns] of [
        ['fk_bv_tenant_blog', 'blog_versions', ['client_id', 'blog_id'], 'blogs', ['client_id', 'id']],
        ['fk_feedback_tenant_version', 'blog_feedback', ['client_id', 'blog_id', 'blog_version_id'], 'blog_versions', ['client_id', 'blog_id', 'id']],
        ['fk_template_version_tenant', 'custom_template_versions', ['client_id', 'custom_template_id'], 'custom_templates', ['client_id', 'id']],
        ['fk_campaign_tenant_version', 'newsletter_campaigns', ['client_id', 'blog_id', 'blog_version_id'], 'blog_versions', ['client_id', 'blog_id', 'id']],
        ['fk_delivery_tenant_campaign', 'newsletter_deliveries', ['client_id', 'campaign_id'], 'newsletter_campaigns', ['client_id', 'id']],
        ['fk_delivery_tenant_subscriber', 'newsletter_deliveries', ['client_id', 'subscriber_id'], 'newsletter_subscribers', ['client_id', 'id']]
      ]) {
        const quote = (items) => items.map((item) => `\`${item}\``).join(', ');
        await queryInterface.sequelize.query(`ALTER TABLE \`${table}\` ADD CONSTRAINT \`${name}\` FOREIGN KEY (${quote(columns)}) REFERENCES \`${parent}\` (${quote(parentColumns)}) ON UPDATE CASCADE ON DELETE CASCADE`);
      }

      // Nullable references retain their original single-column SET NULL FK.
      // A composite SET NULL FK would incorrectly null the required client_id.
      // Row triggers validate ownership on writes while allowing those cascades.
      const guards = {
        blogs: [
          ["NEW.featured_media_id IS NOT NULL", "media_assets", "id = NEW.featured_media_id AND client_id = NEW.client_id", 'featured media'],
          ["NEW.current_draft_version_id IS NOT NULL", "blog_versions", "id = NEW.current_draft_version_id AND blog_id = NEW.id AND client_id = NEW.client_id", 'draft version'],
          ["NEW.current_published_version_id IS NOT NULL", "blog_versions", "id = NEW.current_published_version_id AND blog_id = NEW.id AND client_id = NEW.client_id", 'published version']
        ],
        blog_versions: [
          ["NEW.featured_media_id IS NOT NULL", "media_assets", "id = NEW.featured_media_id AND client_id = NEW.client_id", 'version media'],
          ["NEW.custom_template_id IS NOT NULL", "custom_templates", "id = NEW.custom_template_id AND client_id = NEW.client_id", 'template'],
          ["NEW.custom_template_version_id IS NOT NULL", "custom_template_versions", "id = NEW.custom_template_version_id AND custom_template_id = NEW.custom_template_id AND client_id = NEW.client_id", 'template version']
        ],
        custom_templates: [
          ["NEW.current_version_id IS NOT NULL", "custom_template_versions", "id = NEW.current_version_id AND custom_template_id = NEW.id AND client_id = NEW.client_id", 'current template version']
        ]
      };
      for (const [table, checks] of Object.entries(guards)) {
        for (const [event, suffix] of [['INSERT', 'bi'], ['UPDATE', 'bu']]) {
          let body = checks.map(([condition, parent, where, label]) => `IF ${condition} AND NOT EXISTS (SELECT 1 FROM \`${parent}\` WHERE ${where}) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Invalid tenant or parent for ${label}'; END IF;`).join(' ');
          if (event === 'UPDATE') {
            body = `IF NOT (OLD.client_id <=> NEW.client_id) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Tenant ownership cannot be changed'; END IF; ` + body;
            if (table === 'blog_versions') body = `IF NOT (OLD.blog_id <=> NEW.blog_id) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Blog version parent cannot be changed'; END IF; ` + body;
          }
          await queryInterface.sequelize.query(`CREATE TRIGGER \`trg_${table}_${suffix}_tenant\` BEFORE ${event} ON \`${table}\` FOR EACH ROW BEGIN ${body} END`);
        }
      }
      for (const table of ['media_assets', 'custom_template_versions', 'newsletter_campaigns', 'newsletter_subscribers', 'system_settings', 'blog_feedback', 'newsletter_deliveries']) {
        const parentGuard = table === 'custom_template_versions' ? "IF NOT (OLD.custom_template_id <=> NEW.custom_template_id) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Template version parent cannot be changed'; END IF;" : '';
        await queryInterface.sequelize.query(`CREATE TRIGGER \`trg_${table}_bu_tenant\` BEFORE UPDATE ON \`${table}\` FOR EACH ROW BEGIN IF NOT (OLD.client_id <=> NEW.client_id) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Tenant ownership cannot be changed'; END IF; ${parentGuard} END`);
      }
    }
  },
  async down(queryInterface) {
    // A populated tenant database must be restored from backup rather than down-migrated.
    throw new Error('Multi-tenant foundation is intentionally not reversible; restore a verified backup instead.');
  }
};
