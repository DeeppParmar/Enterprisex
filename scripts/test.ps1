$ErrorActionPreference = "Continue"
$root = Split-Path -Parent $PSScriptRoot
New-Item -ItemType Directory -Force -Path (Join-Path $root "evidence\coverage") | Out-Null

$dockerOk = $false
if (Get-Command docker -ErrorAction SilentlyContinue) {
  try { docker info *> $null; if ($LASTEXITCODE -eq 0) { $dockerOk = $true } } catch {}
}

if ($dockerOk) {
  docker compose exec -T api npm test 2>&1 | Tee-Object -FilePath "evidence/api-tests.log"
  if ($LASTEXITCODE -ne 0) { exit 1 }
  docker compose exec -T finance pytest --cov=app 2>&1 | Tee-Object -FilePath "evidence/py-tests.log"
  if ($LASTEXITCODE -ne 0) { exit 1 }
  docker compose exec -T web npm test 2>&1 | Tee-Object -FilePath "evidence/web-tests.log"
  if ($LASTEXITCODE -ne 0) { exit 1 }
} else {
  Push-Location (Join-Path $root "api")
  npm test 2>&1 | Tee-Object -FilePath (Join-Path $root "evidence\api-tests.log")
  if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
  Pop-Location

  Push-Location (Join-Path $root "py")
  python -m pytest -v 2>&1 | Tee-Object -FilePath (Join-Path $root "evidence\py-tests.log")
  if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
  Pop-Location

  Push-Location (Join-Path $root "web")
  npm test 2>&1 | Tee-Object -FilePath (Join-Path $root "evidence\web-tests.log")
  if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
  Pop-Location
}

Write-Host "All test suites passed. Logs saved to evidence/."
