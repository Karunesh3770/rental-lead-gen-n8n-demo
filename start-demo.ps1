# Starts the HavenStay lead automation demo on this computer.
#   1. Installs n8n into .n8n-runtime (first run only, takes a few minutes)
#   2. Imports both workflows and activates the demo one
#   3. Starts n8n and opens the demo page and the n8n editor
# Stop the demo with Ctrl+C in this window.
param(
  [int]$Port = 5678,
  [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$root    = $PSScriptRoot
$runtime = Join-Path $root '.n8n-runtime'
$data    = Join-Path $root '.n8n-data'
$bin     = Join-Path $runtime 'node_modules\n8n\bin\n8n'

function Say($msg) { Write-Host "==> $msg" -ForegroundColor Cyan }

# --- Node.js check and n8n version choice ---
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'Node.js is not installed. Install Node.js 22 LTS from https://nodejs.org and run this again.'
}
$nodeVersion = [version]((node -v).TrimStart('v'))
if ($nodeVersion -ge [version]'20.19.0' -and $nodeVersion.Major -le 24) { $pkg = 'n8n@1.123' }
elseif ($nodeVersion -ge [version]'18.17.0' -and $nodeVersion.Major -le 22) { $pkg = 'n8n@1.97.1' }
else { throw "Node.js $nodeVersion is not supported. Install Node.js 22 LTS from https://nodejs.org." }

# --- Install n8n locally (first run) ---
if (-not (Test-Path $bin)) {
  Say "Installing $pkg (first run only, this can take 5-10 minutes)..."
  New-Item -ItemType Directory -Force $runtime | Out-Null
  Push-Location $runtime
  try {
    if (-not (Test-Path 'package.json')) { npm init -y | Out-Null }
    npm install $pkg --no-audit --no-fund --loglevel=error
    if ($LASTEXITCODE -ne 0) { throw 'npm install failed.' }
  } finally { Pop-Location }
}

# --- n8n settings for this demo (kept inside this folder) ---
$env:N8N_USER_FOLDER                   = $data
$env:N8N_PORT                          = "$Port"
$env:N8N_DIAGNOSTICS_ENABLED           = 'false'
$env:N8N_PERSONALIZATION_ENABLED       = 'false'
$env:N8N_VERSION_NOTIFICATIONS_ENABLED = 'false'
$env:N8N_HIRING_BANNER_ENABLED         = 'false'
$env:N8N_RUNNERS_ENABLED               = 'false'
$env:N8N_BLOCK_ENV_ACCESS_IN_NODE      = 'true'

# --- Import workflows and activate the demo ---
$ErrorActionPreference = 'Continue'
Say 'Importing workflows...'
node $bin import:workflow --input="$root\workflows\demo-lead-gen.json" 2>$null | Out-Null
node $bin import:workflow --input="$root\workflows\production-lead-gen.json" 2>$null | Out-Null
node $bin update:workflow --id=HavenStayDemo001 --active=true 2>$null | Out-Null
$ErrorActionPreference = 'Stop'

# --- Start n8n ---
Say "Starting n8n on http://localhost:$Port ..."
$proc = Start-Process node -ArgumentList "`"$bin`"", 'start' -NoNewWindow -PassThru

$ready = $false
for ($i = 0; $i -lt 90; $i++) {
  Start-Sleep -Seconds 2
  if ($proc.HasExited) { throw 'n8n stopped while starting. Scroll up for its error.' }
  try {
    $r = Invoke-WebRequest "http://localhost:$Port/webhook/havenstay/leads" -UseBasicParsing -TimeoutSec 3
    if ($r.StatusCode -eq 200) { $ready = $true; break }
  } catch { }
}
if (-not $ready) { throw "The demo workflow did not answer on port $Port. Open http://localhost:$Port, check the workflow is active." }

Write-Host ''
Write-Host 'HavenStay demo is running.' -ForegroundColor Green
Write-Host "  Demo page:   $root\docs\index.html"
Write-Host "  n8n editor:  http://localhost:$Port  (first time: create a local owner account)"
if ($Port -ne 5678) { Write-Host "  On the demo page, open Settings and set the n8n address to http://localhost:$Port" }
Write-Host '  Stop:        press Ctrl+C in this window'
Write-Host ''

if (-not $NoBrowser) {
  Start-Process (Join-Path $root 'docs\index.html')
  Start-Process "http://localhost:$Port"
}

Wait-Process -Id $proc.Id
