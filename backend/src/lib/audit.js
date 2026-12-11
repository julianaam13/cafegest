// Registo de auditoria: quem fez o quê e quando. O IP só é guardado nos eventos de início de sessão
// (login, falhado, bloqueado, recusado), que são os que interessam à segurança.
// Uma falha a auditar nunca deve derrubar o pedido, mas fica registada nos logs.

export function makeAudit(db, logger) {
  return async function audit(req, action, entity = null, entityId = null, detail = null) {
    try {
      const u = req.user;
      await db.query(
        'INSERT INTO audit_log (user_id, username, action, entity, entity_id, detail, ip) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [
          u?.id ?? null,
          u?.username ?? req.auditUsername ?? null,
          action,
          entity,
          entityId === null || entityId === undefined ? null : String(entityId),
          detail === null || detail === undefined ? null : String(detail).slice(0, 500),
          /^login/.test(action) ? (String(req.ip || '').slice(0, 64) || null) : null,
        ],
      );
    } catch (err) {
      logger.error('audit_failed', { action, error: err.message });
    }
  };
}
