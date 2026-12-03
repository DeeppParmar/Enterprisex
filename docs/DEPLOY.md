# Deployment Guide (Plain Linux VM)

1. Provision Ubuntu 24.04 VM with Docker Engine + Compose v2. Open ports `80` and `443` only (Postgres and Redis are internal-only).
2. Clone repository and copy `.env.prod.example` to `.env`, setting `DOMAIN=your-domain.com`.
3. Create random 32-byte hex files in `secrets/` (`pg_owner_password.txt`, `pg_app_password.txt`, `jwt_access_secret.txt`, `jwt_refresh_secret.txt`, `encryption_key.txt`, `finance_service_token.txt`, `webhook_secret.txt`).
4. Run:
   ```bash
   docker compose -f docker-compose.prod.yml up -d --build
   docker compose -f docker-compose.prod.yml exec -T api node dist/db/migrate.js
   ```
5. Caddy automatically obtains TLS certificates for `app.$DOMAIN` and `api.$DOMAIN`.
6. Schedule `backup.bat` / `scripts/backup.ps1` daily and verify monthly with `restore.bat`.

## Vercel Frontend Deployment (`web/`)
1. In Vercel, click **Add New → Project** and import `https://github.com/DeeppParmar/Enterprisex.git` (root `vercel.json` automatically builds `web/`).
2. Optional Environment Variable: `NEXT_PUBLIC_API_URL` = your live API URL (if connecting to a hosted API).
3. Click **Deploy**. On the API (`api`), set `WEB_ORIGIN=https://<your-vercel-project>.vercel.app`.
