import pg from 'pg';

export interface AuditParams {
  orgId: string;
  actorId: string | null;
  actorRole: string | null;
  action: string;
  entityType: string;
  entityId: string;
  beforeState?: unknown;
  afterState?: unknown;
  requestId: string;
}

export async function writeAuditLog(client: pg.PoolClient, p: AuditParams): Promise<void> {
  await client.query(
    `INSERT INTO audit_log (org_id, actor_id, actor_role, action, entity_type, entity_id, before_state, after_state, request_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      p.orgId,
      p.actorId,
      p.actorRole,
      p.action,
      p.entityType,
      p.entityId,
      p.beforeState ? JSON.stringify(p.beforeState) : null,
      p.afterState ? JSON.stringify(p.afterState) : null,
      p.requestId,
    ]
  );
}

export interface AccessLogParams {
  orgId: string;
  actorId: string;
  actorRole: string;
  eventType: string;
  entityType: string;
  entityId?: string | null;
  fieldsAccessed?: string[];
  requestId: string;
}

export async function writeAuditAccessLog(client: pg.PoolClient, p: AccessLogParams): Promise<void> {
  await client.query(
    `INSERT INTO audit_access_log (org_id, actor_id, actor_role, event_type, entity_type, entity_id, fields_accessed, request_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      p.orgId,
      p.actorId,
      p.actorRole,
      p.eventType,
      p.entityType,
      p.entityId ?? null,
      p.fieldsAccessed ?? [],
      p.requestId,
    ]
  );
}
