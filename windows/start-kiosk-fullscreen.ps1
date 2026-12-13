<#
.SYNOPSIS
    Waits for DadbanGateKioskService to become healthy and launches the Kiosk UI in locked Fullscreen Mode.
#>
param(
    [switch]$Watchdog
)

$ErrorActionPreference = "SilentlyContinue"
$WindowsDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppRoot = (Resolve-Path (Join-Path $WindowsDir "..")).Path
$ConfigPath = Join-Path $WindowsDir "kiosk-service.config.json"
$EnvPath = Join-Path $AppRoot ".env"
$ProfileDir = Join-Path $WindowsDir "kiosk-profile"

$Port = 3000
$EntryMode = "express"
$GateParam = ""

if (Test-Path $ConfigPath) {
    try {
        $cfg = Get-Content $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($cfg.port) { $Port = [int]$cfg.port }
        if ($cfg.entryMode -eq "branch") { $EntryMode = "branch" }
    } catch {}
}

if (Test-Path $EnvPath) {
    foreach ($line in (Get-Content $EnvPath -Encoding UTF8)) {
        $trim = $line.Trim()
        if (-not $trim -or $trim.StartsWith("#")) { continue }
        if ($trim -match '^PORT\s*=\s*"?(\d+)"?\s*(?:#.*)?$') { $Port = [int]$matches[1] }
        if ($trim -match '^(?:GATE_NUMBER|DADBAN_GATE_NUMBER|VITE_GATE_NUMBER)\s*=\s*"?([^"#\r\n]+?)"?\s*(?:#.*)?$') {
            $GateParam = "&gate=" + [Uri]::EscapeDataString($matches[1].Trim())
        }
        if ($trim -match '^(?:ENTRY_MODE|DADBAN_ENTRY_MODE)\s*=\s*"?(branch|express)"?\s*(?:#.*)?$') {
            $EntryMode = $matches[1].Trim().ToLower()
        }
    }
}

$Hash = if ($EntryMode -eq "branch") { "#kiosk-branch" } else { "#kiosk-express" }
$TargetUrl = "http://127.0.0.1:$Port/?kiosk=1&fullscreen=1$GateParam$Hash"
$HealthUrl = "http://127.0.0.1:$Port/healthz"

# Wait up to 45 seconds for the Windows Service after system boot
$Deadline = (Get-Date).AddSeconds(45)
while ((Get-Date) -lt $Deadline) {
    try {
        $resp = Invoke-RestMethod -Uri $HealthUrl -TimeoutSec 2
        if ($resp.ok -eq $true) { break }
    } catch {}
    Start-Sleep -Milliseconds 500
}

# Locate Microsoft Edge (preferred on Windows 10/11) or Google Chrome
$BrowserCandidates = @(
    "$env:ProgramFiles(x86)\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "$env:ProgramFiles(x86)\Google\Chrome\Application\chrome.exe"
)
$BrowserExe = $BrowserCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $BrowserExe) {
    Write-Error "Microsoft Edge or Google Chrome not found."
    exit 1
}

New-Item -ItemType Directory -Force -Path $ProfileDir | Out-Null

$IsEdge = $BrowserExe -like "*msedge.exe"
$ArgsList = @(
    "--kiosk", $TargetUrl,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-infobars",
    "--disable-session-crashed-bubble",
    "--disable-features=TranslateUI",
    "--overscroll-history-navigation=0",
    "--autoplay-policy=no-user-gesture-required",
    "--user-data-dir=`"$ProfileDir`""
)
if ($IsEdge) {
    $ArgsList += "--edge-kiosk-type=fullscreen"
}

function Start-KioskBrowser {
    $proc = Start-Process -FilePath $BrowserExe -ArgumentList $ArgsList -PassThru
    return $proc
}

if ($Watchdog) {
    while ($true) {
        $p = Start-KioskBrowser
        if ($p) { $p.WaitForExit() }
        Start-Sleep -Seconds 2
    }
} else {
    Start-KioskBrowser | Out-Null
}
