import pg from 'pg';

export async function nextDocumentNumber(client: pg.PoolClient, orgId: string, docType: string): Promise<string> {
  const res = await client.query<{ prefix: string; val: string }>(
    `UPDATE document_sequences
     SET next_val = next_val + 1
     WHERE org_id = $1 AND doc_type = $2
     RETURNING prefix, (next_val - 1)::text AS val`,
    [orgId, docType]
  );
  if (res.rowCount === 0) {
    throw new Error(`Missing document sequence for ${docType}`);
  }
  const { prefix, val } = res.rows[0];
  return `${prefix}-${val.padStart(5, '0')}`;
}
