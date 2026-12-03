$ErrorActionPreference = "Stop"
$root = (Get-Location).Path

$envFile = Join-Path $root ".env"
$envExample = Join-Path $root ".env.example"
if (-not (Test-Path $envFile)) {
  Copy-Item $envExample $envFile
  Write-Host "Created .env from .env.example"
}

New-Item -ItemType Directory -Force -Path (Join-Path $root "secrets"), (Join-Path $root "evidence"), (Join-Path $root "backups") | Out-Null

$secretNames = @(
  "pg_owner_password.txt",
  "pg_app_password.txt",
  "jwt_access_secret.txt",
  "jwt_refresh_secret.txt",
  "encryption_key.txt",
  "finance_service_token.txt",
  "webhook_secret.txt"
)
foreach ($name in $secretNames) {
  $path = Join-Path (Join-Path $root "secrets") $name
  if (-not (Test-Path $path)) {
    $bytes = New-Object byte[] 32
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $hex = -join ($bytes | ForEach-Object { $_.ToString("x2") })
    [System.IO.File]::WriteAllText($path, $hex)
    Write-Host "Generated secret: secrets/$name"
  }
}

$dockerOk = $false
if (Get-Command docker -ErrorAction SilentlyContinue) {
  try { docker info *> $null; if ($LASTEXITCODE -eq 0) { $dockerOk = $true } } catch {}
}

if ($dockerOk) {
  Write-Host "Docker Desktop detected. Starting Docker Compose stack..."
  docker compose up -d --build
  if ($LASTEXITCODE -ne 0) { exit 1 }
  $deadline = (Get-Date).AddMinutes(3)
  while ((Get-Date) -lt $deadline) {
    try {
      $r1 = Invoke-WebRequest -Uri "http://127.0.0.1:4000/ready" -UseBasicParsing -TimeoutSec 2
      $r2 = Invoke-WebRequest -Uri "http://127.0.0.1:3000/api/health" -UseBasicParsing -TimeoutSec 2
      if ($r1.StatusCode -eq 200 -and $r2.StatusCode -eq 200) { break }
    } catch {}
    Start-Sleep -Seconds 3
  }
  docker compose exec -T api node dist/db/migrate.js
  if ($LASTEXITCODE -ne 0) { exit 1 }
  docker compose exec -T api node dist/db/seed.js
  if ($LASTEXITCODE -ne 0) { exit 1 }
  Write-Host "Docker setup complete."
  exit 0
}

Write-Host "Docker not available; configuring local Windows runtime (Node + Python Uvicorn + PGlite)..."
$envRaw = Get-Content $envFile -Raw
$envRaw = $envRaw -replace 'DATABASE_URL=postgres://[^\r\n]+', 'DATABASE_URL=pglite://./.local-pglite'
$envRaw = $envRaw -replace 'FINANCE_SERVICE_URL=http://finance:8000', 'FINANCE_SERVICE_URL=http://127.0.0.1:8000'
[System.IO.File]::WriteAllText($envFile, $envRaw)

Push-Location (Join-Path $root "api")
if (-not (Test-Path "node_modules")) { npm install --no-audit --no-fund; if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 } }
npm run build
if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
node dist/db/migrate.js
if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
node dist/db/seed.js
if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
Pop-Location

Push-Location (Join-Path $root "web")
if (-not (Test-Path "node_modules")) { npm install --no-audit --no-fund; if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 } }
if (-not (Test-Path ".next/BUILD_ID")) {
  npm run build
  if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
}
Pop-Location

python -c "import fastapi, uvicorn, pydantic, httpx, pytest" 2>$null
if ($LASTEXITCODE -ne 0) {
  python -m pip install fastapi uvicorn pydantic httpx pytest pytest-cov
  if ($LASTEXITCODE -ne 0) { exit 1 }
}
Write-Host "Local setup complete."
