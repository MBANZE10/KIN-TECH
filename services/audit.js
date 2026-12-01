const db = require('../config/db');

async function writeAudit({ connection = db, userId = null, action, entityType, entityId = null, details = {}, ip = null }) {
  await connection.execute(
    'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, ip_address) VALUES (?, ?, ?, ?, ?, ?)',
    [userId || null, action, entityType, entityId || null, JSON.stringify(details || {}), ip || null]
  );
}

module.exports = { writeAudit };
