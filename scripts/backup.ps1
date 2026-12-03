$ErrorActionPreference = "Stop"
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$dailyDir = Join-Path (Get-Location).Path "backups/daily"
$weeklyDir = Join-Path (Get-Location).Path "backups/weekly"
New-Item -ItemType Directory -Force -Path $dailyDir, $weeklyDir | Out-Null

$outFile = Join-Path $dailyDir "enterprisex-$stamp.sql.enc"
Write-Host "Creating encrypted backup: $outFile"
$encText = docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=plain --no-owner --no-acl | openssl enc -aes-256-cbc -pbkdf2 -salt -base64 -pass file:/run/secrets/encryption_key'
if ($LASTEXITCODE -ne 0) { exit 1 }
[System.IO.File]::WriteAllText($outFile, ($encText -join "`n"), [System.Text.Encoding]::ASCII)

if ((Get-Date).DayOfWeek -eq "Sunday") {
  Copy-Item $outFile (Join-Path $weeklyDir "enterprisex-weekly-$stamp.sql.enc")
}

Get-ChildItem $dailyDir -Filter "*.sql.enc" | Sort-Object LastWriteTime -Descending | Select-Object -Skip 7 | Remove-Item -Force
Get-ChildItem $weeklyDir -Filter "*.sql.enc" | Sort-Object LastWriteTime -Descending | Select-Object -Skip 4 | Remove-Item -Force
Write-Host "Backup complete. Retention enforced (7 daily, 4 weekly)."
