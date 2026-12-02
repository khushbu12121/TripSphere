// Append-only audit trail for important state changes.
async function audit(db, { actorId = null, action, entityType, entityId = null, metadata = {}, requestId = null }) {
  await db.query(
    `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, metadata, request_id) VALUES ($1,$2,$3,$4,$5,$6)`,
    [actorId, action, entityType, entityId ? String(entityId) : null, metadata, requestId],
  );
}
module.exports = audit;
