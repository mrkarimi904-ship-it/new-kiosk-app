#Requires -RunAsAdministrator
<#
.SYNOPSIS
    Builds Dadban Gate Kiosk and installs it as an automatic Windows Service (DadbanGateKioskService).
#>
param(
    [string]$ServiceName = "DadbanGateKioskService",
    [switch]$SkipNpmInstall
)

$ErrorActionPreference = "Stop"

$WindowsDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppRoot = (Resolve-Path (Join-Path $WindowsDir "..")).Path
$BinDir = Join-Path $WindowsDir "bin"
$LogsDir = Join-Path $WindowsDir "logs"
$ConfigPath = Join-Path $WindowsDir "kiosk-service.config.json"
$ExampleConfigPath = Join-Path $WindowsDir "kiosk-service.config.example.json"

New-Item -ItemType Directory -Force -Path $BinDir, $LogsDir | Out-Null

# 1. Verify Node.js & npm
$NodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
if (-not $NodeCmd) {
    throw "Node.js (node.exe) was not found in PATH. Please install Node.js 20+ LTS first."
}
$NodePath = $NodeCmd.Source
Write-Host "[1/6] Node.js found: $NodePath" -ForegroundColor Cyan

# 2. Ensure .env exists (seeded from .env.example) and read runtime settings
$EnvPath = Join-Path $AppRoot ".env"
$EnvExamplePath = Join-Path $AppRoot ".env.example"
if (-not (Test-Path $EnvPath)) {
    if (Test-Path $EnvExamplePath) {
        Copy-Item -Path $EnvExamplePath -Destination $EnvPath
        Write-Host "[2/6] Created .env from .env.example at $EnvPath" -ForegroundColor Yellow
    } else {
        [System.IO.File]::WriteAllText($EnvPath, "PORT=3000`r`nGATE_NUMBER=1`r`nEXECUTION_MODE=`"live`"`r`n", [System.Text.Encoding]::UTF8)
        Write-Host "[2/6] Created default .env at $EnvPath" -ForegroundColor Yellow
    }
} else {
    Write-Host "[2/6] Using existing .env: $EnvPath" -ForegroundColor Cyan
}

$Port = 3000
$EnvGate = ""
$EnvExecMode = ""
$EnvOldCfg = ""
foreach ($line in (Get-Content $EnvPath -Encoding UTF8)) {
    $trim = $line.Trim()
    if (-not $trim -or $trim.StartsWith("#")) { continue }
    if ($trim -match '^PORT\s*=\s*"?(\d+)"?\s*(?:#.*)?$') {
        $Port = [int]$matches[1]
    }
    if ($trim -match '^(?:GATE_NUMBER|DADBAN_GATE_NUMBER|VITE_GATE_NUMBER)\s*=\s*"?([^"#\r\n]+?)"?\s*(?:#.*)?$') {
        if (-not $EnvGate) { $EnvGate = $matches[1].Trim() }
    }
    if ($trim -match '^(?:EXECUTION_MODE|DADBAN_EXECUTION_MODE)\s*=\s*"?([^"#\r\n]+?)"?\s*(?:#.*)?$') {
        if (-not $EnvExecMode) { $EnvExecMode = $matches[1].Trim() }
    }
    if ($trim -match '^(?:OLD_APP_CONFIG_PATH|APP_CONFIG_PATH|DADBAN_LEGACY_APP_CONFIG)\s*=\s*"?([^"#\r\n]+?)"?\s*(?:#.*)?$') {
        if (-not $EnvOldCfg) { $EnvOldCfg = $matches[1].Trim() }
    }
}

# Optional fallback to kiosk-service.config.json only if user manually created one
if (Test-Path $ConfigPath) {
    try {
        $cfgJson = Get-Content $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($cfgJson.port -and $Port -eq 3000) { $Port = [int]$cfgJson.port }
    } catch {}
}

Write-Host "[2/6] Runtime from .env -> Port: $Port | Gate: $(if ($EnvGate) { $EnvGate } else { '1' }) | Mode: $(if ($EnvExecMode) { $EnvExecMode } else { 'auto' })" -ForegroundColor Cyan

if ($EnvOldCfg -and (Test-Path $EnvOldCfg)) {
    Write-Host "[2/6] Optional legacy App.config also found at: $EnvOldCfg" -ForegroundColor Green
}

# 3. Install dependencies & build (or use prebuilt offline bundle when no internet/node_modules)
$DistIndex = Join-Path $AppRoot "dist\index.html"
$KioskDistIndex = Join-Path $AppRoot "windows\kiosk-dist\index.html"
$DistServer = Join-Path $AppRoot "dist-server\server.mjs"
$NodeModulesDir = Join-Path $AppRoot "node_modules"
$HasPrebuilt = (Test-Path $DistServer) -and ((Test-Path $DistIndex) -or (Test-Path $KioskDistIndex) -or $true)

Push-Location $AppRoot
try {
    $NeedBuild = $true
    if ($SkipNpmInstall -and $HasPrebuilt) {
        $NeedBuild = $false
        Write-Host "[3/6] SkipNpmInstall enabled -> using prebuilt dist/ and dist-server/server.mjs." -ForegroundColor Cyan
    } elseif ($HasPrebuilt -and -not (Test-Path $NodeModulesDir)) {
        Write-Host "[3/6] Offline prebuilt bundle detected (dist + dist-server/server.mjs, no node_modules). Skipping npm install." -ForegroundColor Green
        $NeedBuild = $false
    }

    if ($NeedBuild) {
        if (-not $SkipNpmInstall) {
            Write-Host "[3/6] Installing/verifying npm dependencies..." -ForegroundColor Cyan
            & npm.cmd install
            if ($LASTEXITCODE -ne 0) {
                if ($HasPrebuilt) {
                    Write-Warning "npm install failed (offline network?), falling back to prebuilt dist/ and dist-server/server.mjs."
                    $NeedBuild = $false
                } else {
                    throw "npm install failed and no prebuilt dist/ + dist-server/server.mjs was found."
                }
            }
        }
    }

    if ($NeedBuild) {
        Write-Host "[4/6] Building production frontend & standalone server bundle (npm run build:win)..." -ForegroundColor Cyan
        & npm.cmd run build:win
        if ($LASTEXITCODE -ne 0) {
            if ($HasPrebuilt) {
                Write-Warning "npm run build:win failed; continuing with existing prebuilt dist/ and dist-server/server.mjs."
            } else {
                throw "npm run build:win failed."
            }
        }
    } else {
        Write-Host "[4/6] Using prebuilt offline bundle (no internet required)." -ForegroundColor Green
    }
} finally {
    Pop-Location
}

# 4. Compile native .NET Windows Service host wrapper (requires zero external downloads)
$CscCandidates = @(
    "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe",
    "$env:WINDIR\Microsoft.NET\Framework\v4.0.30319\csc.exe"
)
$CscExe = $CscCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $CscExe) {
    throw ".NET Framework 4.x csc.exe not found. Install NSSM or enable .NET Framework 4.x."
}

$CsSource = Join-Path $WindowsDir "DadbanServiceHost.cs"
$HostExe = Join-Path $BinDir "DadbanGateServiceHost.exe"
$TargetTxt = Join-Path $BinDir "service-target.txt"

Write-Host "[5/6] Compiling Windows Service host wrapper..." -ForegroundColor Cyan
& $CscExe /nologo /optimize /target:exe "/out:$HostExe" /reference:System.ServiceProcess.dll $CsSource
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $HostExe)) {
    throw "Failed to compile DadbanServiceHost.cs"
}

[System.IO.File]::WriteAllLines($TargetTxt, @($NodePath, $AppRoot), [System.Text.Encoding]::UTF8)

# 5. Stop & recreate service cleanly
$Existing = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($Existing) {
    Write-Host "Stopping and removing previous $ServiceName..." -ForegroundColor Yellow
    if ($Existing.Status -ne "Stopped") {
        Stop-Service -Name $ServiceName -Force -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 2
    }
    & sc.exe delete $ServiceName | Out-Null
    Start-Sleep -Seconds 2
}

Write-Host "[6/6] Registering and starting Windows Service '$ServiceName'..." -ForegroundColor Cyan
New-Service `
    -Name $ServiceName `
    -BinaryPathName "`"$HostExe`"" `
    -DisplayName "Dadban Gate Kiosk Server" `
    -Description "Dadban Biometric Gate & Kiosk Web Application Server (Port $Port)" `
    -StartupType Automatic | Out-Null

# Auto-restart on service failure
& sc.exe failure $ServiceName reset= 86400 actions= restart/5000/restart/10000/restart/30000 | Out-Null

# Ensure Windows Print Spooler is also running & Automatic
Set-Service -Name "Spooler" -StartupType Automatic -ErrorAction SilentlyContinue
Start-Service -Name "Spooler" -ErrorAction SilentlyContinue

Start-Service -Name $ServiceName

# 6. Verify /healthz
$HealthUrl = "http://127.0.0.1:$Port/healthz"
$Ready = $false
for ($i = 0; $i -lt 25; $i++) {
    try {
        $resp = Invoke-RestMethod -Uri $HealthUrl -UseBasicParsing -TimeoutSec 2
        if ($resp.ok -eq $true) {
            $Ready = $true
            break
        }
    } catch {
        Start-Sleep -Milliseconds 500
    }
}

if ($Ready) {
    Write-Host "SUCCESS: '$ServiceName' is running and healthy at http://127.0.0.1:$Port" -ForegroundColor Green
} else {
    Write-Warning "Service started, but $HealthUrl did not respond within 12s. Check logs in $LogsDir"
}
