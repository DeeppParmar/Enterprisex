$ErrorActionPreference = "Continue"

$dockerOk = $false
if (Get-Command docker -ErrorAction SilentlyContinue) {
  try { docker info *> $null; if ($LASTEXITCODE -eq 0) { $dockerOk = $true } } catch {}
}

if ($dockerOk) {
  docker compose down
} else {
  foreach ($port in @(3000, 4000, 8000)) {
    $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
    foreach ($c in $conns) {
      Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue
    }
  }
  Write-Host "Stopped local services on ports 3000, 4000, 8000."
}
