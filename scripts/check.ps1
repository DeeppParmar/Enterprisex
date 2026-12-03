param([string]$Mode = "")
$ErrorActionPreference = "Continue"
$root = Split-Path -Parent $PSScriptRoot
$results = @()

function Add-Check($Name, $Ok, $Detail = "") {
  $script:results += [PSCustomObject]@{ Check = $Name; Status = $(if ($Ok) { "PASS" } else { "FAIL" }); Detail = $Detail }
}

$tracked = git ls-files .env secrets/ 2>$null
Add-Check ".env and secrets untracked" ([string]::IsNullOrWhiteSpace($tracked)) $tracked

$reqFiles = @(
  "docs/openapi.yaml", "docs/enterprisex.postman_collection.json",
  "docs/diagrams.md", "docs/ACCESS.md", "docs/LIMITATIONS.md",
  "docs/TRADEOFFS.md", "docs/MANUAL_STEPS.md", "docs/INCIDENT-001.md",
  "docs/HOTFIX.md", "docs/DEPLOY.md", ".github/CODEOWNERS",
  ".github/workflows/ci.yml", ".github/workflows/deploy.yml",
  "docker-compose.yml", "docker-compose.prod.yml", "PROGRESS.md"
)
$missing = $reqFiles | Where-Object { -not (Test-Path (Join-Path $root $_)) }
Add-Check "Required files exist" ($missing.Count -eq 0) ($missing -join ", ")

$prodText = Get-Content (Join-Path $root "docker-compose.prod.yml") -Raw -ErrorAction SilentlyContinue
Add-Check "Prod compose publishes no DB/Redis port" ($prodText -and ($prodText -notmatch "5432:5432") -and ($prodText -notmatch "6379:6379")) ""

$healthOk = $true
foreach ($url in @("http://127.0.0.1:4000/health", "http://127.0.0.1:4000/ready", "http://127.0.0.1:3000/api/health", "http://127.0.0.1:8000/ready")) {
  try { $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 3; if ($r.StatusCode -ne 200) { $healthOk = $false } } catch { $healthOk = $false }
}
Add-Check "/health + /ready OK on web, api, finance" $healthOk ""

& (Join-Path $root "scripts\test.ps1") *> (Join-Path $root "evidence\check-tests.log")
Add-Check "All test suites (api, py, web)" ($LASTEXITCODE -eq 0) "See evidence/check-tests.log"

& (Join-Path $root "scripts\demo.ps1") *> (Join-Path $root "evidence\check-capstone.log")
Add-Check "Capstone P2P suite" ($LASTEXITCODE -eq 0) "See evidence/check-capstone.log"

$results | Format-Table -AutoSize
$failed = ($results | Where-Object { $_.Status -eq "FAIL" }).Count
if ($failed -gt 0) { exit 1 }
