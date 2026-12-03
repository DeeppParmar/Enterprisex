# Data Retention & Backup Policy

| Data Class | Retention | Mechanism |
|---|---|---|
| General Ledger & Stock Movements | 7 years (immutable) | Append-only tables + DB triggers |
| Audit & Access Logs | 7 years (immutable) | `REVOKE UPDATE, DELETE` + triggers |
| Encrypted DB Backups (`backups/`) | 7 daily + 4 weekly | `pg_dump` + AES-256-CBC (`backup.bat`) |
| Idempotency Keys | 24 hours | `expires_at` TTL |
| Refresh Tokens | 7 days (revoked on logout/role change) | `refresh_tokens.expires_at` |
