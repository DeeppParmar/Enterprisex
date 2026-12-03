$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$dockerOk = $false
if (Get-Command docker -ErrorAction SilentlyContinue) {
  try { docker info *> $null; if ($LASTEXITCODE -eq 0) { $dockerOk = $true } } catch {}
}
if ($dockerOk) {
  docker compose exec -T api node dist/scripts/incident-sim.js
  exit $LASTEXITCODE
} else {
  Push-Location (Join-Path $root "api")
  node dist/scripts/incident-sim.js
  $code = $LASTEXITCODE
  Pop-Location
  exit $code
}
