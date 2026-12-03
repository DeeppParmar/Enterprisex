$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$dockerOk = $false
if (Get-Command docker -ErrorAction SilentlyContinue) {
  try { docker info *> $null; if ($LASTEXITCODE -eq 0) { $dockerOk = $true } } catch {}
}

if ($dockerOk) {
  docker compose up -d
  if ($LASTEXITCODE -ne 0) { exit 1 }
} else {
  & (Join-Path $PSScriptRoot "stop.ps1") | Out-Null

  $apiDist = Join-Path $root "api\dist\server.js"
  if (-not (Test-Path $apiDist)) {
    Push-Location (Join-Path $root "api")
    npm run build
    if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
    Pop-Location
  }

  $webBuild = Join-Path $root "web\.next\BUILD_ID"
  if (-not (Test-Path $webBuild)) {
    Push-Location (Join-Path $root "web")
    npm run build
    if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
    Pop-Location
  }

  Start-Process -FilePath "python" -ArgumentList "-m uvicorn app.main:app --host 127.0.0.1 --port 8000" -WorkingDirectory (Join-Path $root "py") -WindowStyle Minimized
  Start-Process -FilePath "node" -ArgumentList "dist/server.js" -WorkingDirectory (Join-Path $root "api") -WindowStyle Minimized
  Start-Process -FilePath "cmd.exe" -ArgumentList "/c npm run start" -WorkingDirectory (Join-Path $root "web") -WindowStyle Minimized
}

Write-Host "Waiting for EnterpriseX services..."
$healthy = $false
for ($i = 0; $i -lt 30; $i++) {
  try {
    $f = Invoke-RestMethod "http://127.0.0.1:8000/health" -TimeoutSec 2
    $a = Invoke-RestMethod "http://127.0.0.1:4000/health" -TimeoutSec 2
    $w = Invoke-RestMethod "http://127.0.0.1:3000/api/health" -TimeoutSec 2
    if ($f.status -eq "ok" -and $a.status -eq "ok" -and $w.status -eq "ok") { $healthy = $true; break }
  } catch {}
  Start-Sleep -Seconds 1
}

if ($healthy) { Write-Host "All services healthy!" } else { Write-Host "Warning: services still warming up." }
Write-Host ""
Write-Host "URLs:"
Write-Host "  Web UI:          http://localhost:3000"
Write-Host "  API OpenAPI:     http://localhost:4000/docs"
Write-Host "  Finance Service: http://localhost:8000/docs"
Write-Host ""
Write-Host "Demo Logins (Password: DemoPass123!):"
Write-Host "  admin@acme.local | fin1@acme.local | proc1@acme.local | wh1@acme.local | sales1@acme.local | mgr1@acme.local"
try { Start-Process "http://localhost:3000" } catch {}
