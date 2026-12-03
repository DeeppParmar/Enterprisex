$ErrorActionPreference = "Stop"
$dailyDir = Join-Path (Get-Location).Path "backups/daily"
$latest = Get-ChildItem $dailyDir -Filter "*.sql.enc" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $latest) { Write-Error "No backup found in backups/daily"; exit 1 }

Write-Host "Restoring $($latest.Name) into scratch database enterprisex_restore_check..."
docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d postgres -c "DROP DATABASE IF EXISTS enterprisex_restore_check;" -c "CREATE DATABASE enterprisex_restore_check;"'
if ($LASTEXITCODE -ne 0) { exit 1 }

$encContent = [System.IO.File]::ReadAllText($latest.FullName, [System.Text.Encoding]::ASCII)
$encContent | docker compose exec -T postgres sh -c 'openssl enc -d -aes-256-cbc -pbkdf2 -base64 -pass file:/run/secrets/encryption_key | psql -U "$POSTGRES_USER" -d enterprisex_restore_check -v ON_ERROR_STOP=1 >/dev/null'
if ($LASTEXITCODE -ne 0) { exit 1 }

Write-Host "Verifying row counts, trial balance, and stock valuation..."
$verifySql = @"
SELECT
  (SELECT COUNT(*) FROM journal_entries) AS journals,
  (SELECT COALESCE(SUM(debit - credit), 0) FROM journal_lines jl JOIN journal_entries je ON je.id = jl.journal_entry_id WHERE je.status = 'POSTED') AS tb_diff,
  (SELECT COALESCE(SUM(value), 0) FROM stock_balances) AS inv_val,
  (SELECT COALESCE(SUM(value), 0) FROM stock_movements) AS mov_val;
"@
$liveOut = ($verifySql | docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -t -A -F "|"') -join ""
$restOut = ($verifySql | docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d enterprisex_restore_check -t -A -F "|"') -join ""

Write-Host "Live:     $liveOut"
Write-Host "Restored: $restOut"
if ($liveOut -ne $restOut) { Write-Error "Restore verification mismatch!"; exit 1 }

docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d postgres -c "DROP DATABASE IF EXISTS enterprisex_restore_check;"' | Out-Null
Write-Host "Restore verification PASS."
