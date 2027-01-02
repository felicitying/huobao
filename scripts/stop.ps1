# Stop the Huobao Drama local services (backend 5679 + frontend 3013).
# Matches node / esbuild / nuxt processes whose command line references this
# project path, then walks the process tree to kill children as well, so other
# projects are not touched.
# Usage: double-click stop.cmd in the repo root, or run scripts\stop.ps1.

$ErrorActionPreference = 'Continue'

$Root = Split-Path -Parent $PSScriptRoot
$Markers = @('huobao/backend', 'huobao/frontend')
$Ports = 5679, 3013

function Test-Port($port) {
  return [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
}

# 1. Find processes whose command line references this project (normalize slashes).
$matched = New-Object 'System.Collections.Generic.HashSet[int]'
foreach ($pr in (Get-CimInstance Win32_Process -ErrorAction SilentlyContinue)) {
  $cmd = ([string]$pr.CommandLine).Replace('\', '/')
  if ([string]::IsNullOrEmpty($cmd)) { continue }
  foreach ($m in $Markers) {
    if ($cmd.Contains($m)) { [void]$matched.Add([int]$pr.ProcessId); break }
  }
}

# 2. Expand to the full child process tree.
$changed = $true
while ($changed) {
  $changed = $false
  foreach ($pr in (Get-CimInstance Win32_Process -ErrorAction SilentlyContinue)) {
    $pid_ = [int]$pr.ProcessId
    $ppid = [int]$pr.ParentProcessId
    if ($matched.Contains($ppid) -and -not $matched.Contains($pid_)) {
      [void]$matched.Add($pid_)
      $changed = $true
    }
  }
}

# 3. Kill children before parents (higher PIDs are usually leaves); ignore exited processes.
$stopped = 0
foreach ($pid_ in ($matched | Sort-Object -Descending)) {
  try {
    Stop-Process -Id $pid_ -Force -ErrorAction Stop
    $stopped++
  } catch { }
}

# 4. Wait for ports to be released (up to 15s).
$deadline = (Get-Date).AddSeconds(15)
foreach ($port in $Ports) {
  while ((Get-Date) -lt $deadline -and (Test-Port $port)) {
    Start-Sleep -Milliseconds 500
  }
}

Write-Host "Stopped project processes: $stopped"
foreach ($port in $Ports) {
  if (Test-Port $port) {
    Write-Warning "Port $port is still in use; a child process may have survived."
  } else {
    Write-Host "Port $port released."
  }
}
