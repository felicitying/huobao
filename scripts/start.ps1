# Start the Huobao Drama local services: backend 5679 (system Node 24) + frontend 3013 (Nuxt).
# Services run hidden in the background; logs are written to the logs/ folder.
# Usage: double-click start.cmd in the repo root, or run scripts\start.ps1.

$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $PSScriptRoot
$BackendDir = Join-Path $Root 'backend'
$FrontendDir = Join-Path $Root 'frontend'
$LogDir = Join-Path $Root 'logs'
$BackendPort = 5679
$FrontendPort = 3013

# Backend better-sqlite3 native module is compiled against system Node 24,
# so it must be placed at the front of PATH.
$Node24 = 'C:\Program Files\nodejs'
if (-not (Test-Path (Join-Path $Node24 'node.exe'))) {
  Write-Warning "Node 24 not found at $Node24; the backend may fail on the native module version."
}

# Use the system PowerShell by full path so child processes launch even if PATH
# lacks System32.
$Shell = 'C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe'
if (-not (Test-Path $Shell)) { $Shell = 'powershell.exe' }

function Test-Port($port) {
  return [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
}

function Start-Service($Name, $WorkDir, $Cmd, $OutLog, $ErrLog) {
  Remove-Item $OutLog, $ErrLog -ErrorAction SilentlyContinue
  Start-Process -FilePath $Shell -ArgumentList @('-NoProfile', '-Command', $Cmd) `
    -WorkingDirectory $WorkDir -WindowStyle Hidden `
    -RedirectStandardOutput $OutLog -RedirectStandardError $ErrLog
  Write-Host "Starting $Name (logs: $OutLog)..."
}

New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

$backendRunning = Test-Port $BackendPort
$frontendRunning = Test-Port $FrontendPort

if (-not $backendRunning) {
  $backendCmd = "`$env:Path = '$Node24;' + `$env:Path; Set-Location '$BackendDir'; npm run dev"
  Start-Service 'backend' $BackendDir $backendCmd `
    (Join-Path $LogDir 'backend.log') (Join-Path $LogDir 'backend.err')
} else {
  Write-Host "Backend already running ($BackendPort), skipped."
}

if (-not $frontendRunning) {
  $frontendCmd = "Set-Location '$FrontendDir'; npm run dev"
  Start-Service 'frontend' $FrontendDir $frontendCmd `
    (Join-Path $LogDir 'frontend.log') (Join-Path $LogDir 'frontend.err')
} else {
  Write-Host "Frontend already running ($FrontendPort), skipped."
}

# Wait for ports to come up (up to 40s).
$deadline = (Get-Date).AddSeconds(40)
while ((Get-Date) -lt $deadline) {
  Start-Sleep -Seconds 1
  if (($backendRunning -or (Test-Port $BackendPort)) -and ($frontendRunning -or (Test-Port $FrontendPort))) { break }
}

Write-Host ""
Write-Host "Frontend: http://127.0.0.1:$FrontendPort/"
Write-Host "Backend API: http://127.0.0.1:$BackendPort/"
if (-not ((Test-Port $BackendPort) -and (Test-Port $FrontendPort))) {
  Write-Warning "Some ports are not ready yet; check logs in the $LogDir folder."
}
