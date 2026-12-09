'use strict';

// media_assets.uploaded_by always held an admin_users.id but was never constrained. Add the missing foreign key.
// Nothing is renumbered or rewritten: the migration refuses to run if any existing row already points at a missing user.
const CONSTRAINT = 'fk_media_assets_uploaded_by_admin';

module.exports = {
  async up(queryInterface) {
    const [[orphans]] = await queryInterface.sequelize.query(
      'SELECT COUNT(*) AS total FROM media_assets m LEFT JOIN admin_users u ON u.id = m.uploaded_by WHERE m.uploaded_by IS NOT NULL AND u.id IS NULL'
    );
    if (Number(orphans.total) > 0) {
      throw new Error(`Refusing to add ${CONSTRAINT}: ${orphans.total} media_assets rows reference a missing admin user. Review them manually; no data was changed.`);
    }
    await queryInterface.addConstraint('media_assets', {
      fields: ['uploaded_by'], type: 'foreign key', name: CONSTRAINT,
      references: { table: 'admin_users', field: 'id' }, onDelete: 'SET NULL', onUpdate: 'CASCADE'
    });
  },

  async down(queryInterface) {
    await queryInterface.removeConstraint('media_assets', CONSTRAINT);
  }
};
