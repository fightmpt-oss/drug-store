param(
  [string]$AppDir = $PSScriptRoot,
  [switch]$Silent
)

$ErrorActionPreference = 'SilentlyContinue'
if (-not $AppDir) { $AppDir = Split-Path -Parent $MyInvocation.MyCommand.Path }
$AppDir = $AppDir.TrimEnd('\')

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
$isAdmin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  if (-not $Silent) {
    Write-Host "[ERROR] Please run as Administrator (or double-click 4-FIX-FIREWALL-LAN.bat)." -ForegroundColor Red
  }
  exit 1
}

# 1. Read appPort from backend\config.json (default 5050)
$port = 5050
$cfgPath = Join-Path $AppDir "backend\config.json"
if (-not (Test-Path $cfgPath)) { $cfgPath = Join-Path $AppDir "config.json" }
if (Test-Path $cfgPath) {
  try {
    $cfg = Get-Content $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($cfg.appPort -and [int]$cfg.appPort -gt 0) {
      $port = [int]$cfg.appPort
    }
  } catch {}
}

$bundledNode = Join-Path $AppDir "bin\node.exe"
$sysNodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
$nodeTargets = @()
if (Test-Path $bundledNode) { $nodeTargets += $bundledNode }
if ($sysNodeCmd -and $sysNodeCmd.Source) { $nodeTargets += $sysNodeCmd.Source }

$removedBlocks = 0

# 2. Remove existing Inbound Block rules for node.exe (inside app dir / system) & target port
try {
  $blockRules = Get-NetFirewallRule -Direction Inbound -Action Block -ErrorAction SilentlyContinue
  foreach ($rule in $blockRules) {
    $shouldRemove = $false

    $appFilter = $rule | Get-NetFirewallApplicationFilter -ErrorAction SilentlyContinue
    if ($appFilter -and $appFilter.Program) {
      $prog = [string]$appFilter.Program
      if ($nodeTargets -contains $prog -or $prog -like "*Drug Store*node.exe" -or $prog -like "*JHCIS-DrugStore*node.exe") {
        $shouldRemove = $true
      }
    }

    if (-not $shouldRemove) {
      $portFilter = $rule | Get-NetFirewallPortFilter -ErrorAction SilentlyContinue
      if ($portFilter -and ($portFilter.LocalPort -contains "$port")) {
        $shouldRemove = $true
      }
    }

    if ($shouldRemove) {
      Remove-NetFirewallRule -Name $rule.Name -ErrorAction SilentlyContinue
      $removedBlocks++
    }
  }
} catch {}

# 3. Clean up old JHCIS Drug Store rules before re-creating
Get-NetFirewallRule -DisplayName "JHCIS Drug Store*" -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue

# 4. Allow TCP Port (All Profiles: Domain, Private, Public)
$portRuleName = "JHCIS Drug Store - LAN Port $port"
New-NetFirewallRule `
  -DisplayName $portRuleName `
  -Direction Inbound `
  -Protocol TCP `
  -LocalPort $port `
  -Action Allow `
  -Profile Any `
  -Description "Allow LAN computers & smartphones on Wi-Fi to access JHCIS Drug Store on port $port" | Out-Null

# 5. Allow bundled node.exe (All Profiles) so Windows Security Alert does not block LAN traffic
$nodeAllowed = $false
if (Test-Path $bundledNode) {
  New-NetFirewallRule `
    -DisplayName "JHCIS Drug Store - Node Engine" `
    -Direction Inbound `
    -Program $bundledNode `
    -Action Allow `
    -Profile Any `
    -Description "Allow JHCIS Drug Store bundled Node.js server to accept LAN connections" | Out-Null
  $nodeAllowed = $true
} elseif ($sysNodeCmd -and $sysNodeCmd.Source) {
  New-NetFirewallRule `
    -DisplayName "JHCIS Drug Store - Node Engine" `
    -Direction Inbound `
    -Program $sysNodeCmd.Source `
    -Action Allow `
    -Profile Any `
    -Description "Allow Node.js server to accept LAN connections" | Out-Null
  $nodeAllowed = $true
}

if (-not $Silent) {
  Write-Host "========================================================================" -ForegroundColor Cyan
  Write-Host " Windows Firewall Configured for JHCIS Drug Store (LAN / Mobile Wi-Fi)" -ForegroundColor Green
  Write-Host "========================================================================" -ForegroundColor Cyan
  Write-Host " - Removed Inbound Block rules : $removedBlocks"
  Write-Host " - Allowed TCP Port            : $port (Domain / Private / Public)"
  Write-Host " - Allowed Node.js Program     : $nodeAllowed"
  Write-Host ""
  Write-Host " URLs for Client PCs & Smartphones on the same Wi-Fi:" -ForegroundColor Yellow
  try {
    $ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
      Where-Object { $_.IPAddress -ne '127.0.0.1' -and $_.IPAddress -notlike '169.254.*' -and $_.PrefixOrigin -ne 'WellKnown' } |
      Select-Object -ExpandProperty IPAddress -Unique
    foreach ($ip in $ips) {
      Write-Host "   -> http://${ip}:${port}/" -ForegroundColor White
    }
  } catch {}
  Write-Host "========================================================================" -ForegroundColor Cyan
}
exit 0
