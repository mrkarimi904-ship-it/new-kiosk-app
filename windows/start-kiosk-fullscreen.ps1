<#
.SYNOPSIS
    Waits for DadbanGateKioskService (or offline server) to become healthy and launches the Kiosk UI in locked Fullscreen Mode.
    Compatible with Windows 7 / 8.1 / 10 / 11 and PowerShell 2.0 through 7+.
    Persists camera permission across launches and browser updates, and automatically falls back to Safe Compatibility Mode
    if Edge/Chrome exits unexpectedly on older Windows systems or legacy GPU drivers.
#>
param(
    [switch]$Watchdog,
    [switch]$SafeMode,
    [int]$DailyRestartHour = -1
)

$ErrorActionPreference = "SilentlyContinue"
$ScriptPath = $MyInvocation.MyCommand.Path
if (-not $ScriptPath) { $ScriptPath = $MyInvocation.MyCommand.Definition }
$WindowsDir = Split-Path -Parent $ScriptPath
$AppRoot = (Resolve-Path (Join-Path $WindowsDir "..")).Path
$ConfigPath = Join-Path $WindowsDir "kiosk-service.config.json"
$EnvPath = Join-Path $AppRoot ".env"
$LogsDir = Join-Path $WindowsDir "logs"
$LogFile = Join-Path $LogsDir "kiosk-launcher.log"

if (-not (Test-Path $LogsDir)) {
    New-Item -ItemType Directory -Force -Path $LogsDir | Out-Null
}
function Write-LauncherLog([string]$Message) {
    try {
        if (Test-Path $LogFile) {
            $fi = New-Object System.IO.FileInfo($LogFile)
            if ($fi.Length -gt (5 * 1024 * 1024)) {
                $backup = $LogFile + ".old"
                if (Test-Path $backup) { Remove-Item -Path $backup -Force -ErrorAction SilentlyContinue }
                Move-Item -Path $LogFile -Destination $backup -Force -ErrorAction SilentlyContinue
            }
        }
        $ts = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
        [System.IO.File]::AppendAllText($LogFile, "[$ts] $Message`r`n", [System.Text.Encoding]::UTF8)
    } catch {}
}

$Port = 3000
$EntryMode = "express"
$GateParam = ""

# Parse kiosk-service.config.json without requiring ConvertFrom-Json (PowerShell 2.0 safe)
if (Test-Path $ConfigPath) {
    try {
        $cfgText = [System.IO.File]::ReadAllText($ConfigPath, [System.Text.Encoding]::UTF8)
        if ($cfgText -match '"port"\s*:\s*(\d+)') {
            $Port = [int]$matches[1]
        }
        if ($cfgText -match '"entryMode"\s*:\s*"(branch|express)"') {
            $EntryMode = $matches[1].ToLower()
        }
        if ($cfgText -match '"gateNumber"\s*:\s*"([^"]+)"') {
            $GateParam = "&gate=" + [Uri]::EscapeDataString($matches[1].Trim())
        }
    } catch {}
}

# Parse .env line by line (PowerShell 2.0 safe)
if (Test-Path $EnvPath) {
    try {
        $envLines = [System.IO.File]::ReadAllLines($EnvPath, [System.Text.Encoding]::UTF8)
        foreach ($line in $envLines) {
            if (-not $line) { continue }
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
    } catch {}
}

$Hash = if ($EntryMode -eq "branch") { "#kiosk-branch" } else { "#kiosk-express" }
# Always use 127.0.0.1 instead of localhost so IPv6 ::1 resolution issues on older Windows never block startup
$TargetUrl = "http://127.0.0.1:$Port/?kiosk=1&fullscreen=1$GateParam$Hash"
$HealthUrl = "http://127.0.0.1:$Port/healthz"

$OsMajor = 10
try {
    $OsMajor = [int][System.Environment]::OSVersion.Version.Major
} catch {}
$IsLegacyWindows = ($OsMajor -lt 10)

Write-LauncherLog "Starting launcher (OS major=$OsMajor, port=$Port, safeMode=$SafeMode, url=$TargetUrl)"

# Fast TCP + HTTP readiness check (zero Invoke-RestMethod / IE First-Launch dependency on Windows 7)
$ServerReady = $false
$Deadline = (Get-Date).AddSeconds(45)
while ((Get-Date) -lt $Deadline) {
    try {
        $wc = New-Object System.Net.WebClient
        $healthBody = $wc.DownloadString($HealthUrl)
        $wc.Dispose()
        if ($healthBody -and $healthBody -match '"ok"\s*:\s*true') {
            $ServerReady = $true
            break
        }
    } catch {}

    try {
        $tcp = New-Object System.Net.Sockets.TcpClient
        $iar = $tcp.BeginConnect("127.0.0.1", $Port, $null, $null)
        $connected = $iar.AsyncWaitHandle.WaitOne(500, $false)
        if ($connected -and $tcp.Connected) {
            $tcp.EndConnect($iar)
            $tcp.Close()
            $ServerReady = $true
            break
        }
        $tcp.Close()
    } catch {}
    Start-Sleep -Milliseconds 400
}

if ($ServerReady) {
    Write-LauncherLog "Server is ready on 127.0.0.1:$Port."
} else {
    Write-LauncherLog "Warning: timed out waiting for 127.0.0.1:$Port; attempting to open browser anyway."
}

# Register Chromium/Edge enterprise camera allowlist policy for local kiosk origins
# HKCU requires NO administrator rights; HKLM is attempted best-effort when running elevated.
function Register-CameraAllowPolicies([int]$KioskPort) {
    $policySubKeys = @(
        "SOFTWARE\Policies\Microsoft\Edge\VideoCaptureAllowedUrls",
        "SOFTWARE\Policies\Google\Chrome\VideoCaptureAllowedUrls",
        "SOFTWARE\Policies\BraveSoftware\Brave\VideoCaptureAllowedUrls",
        "SOFTWARE\Policies\Vivaldi\VideoCaptureAllowedUrls"
    )
    $allowedOrigins = @(
        "http://127.0.0.1:$KioskPort",
        "http://localhost:$KioskPort",
        "http://127.0.0.1:*",
        "http://localhost:*"
    )

    foreach ($hive in @("HKCU:", "HKLM:")) {
        foreach ($subKey in $policySubKeys) {
            $fullKey = "$hive\$subKey"
            try {
                if (-not (Test-Path $fullKey)) {
                    New-Item -Path $fullKey -Force -ErrorAction Stop | Out-Null
                }
                for ($i = 0; $i -lt $allowedOrigins.Count; $i++) {
                    $name = [string]($i + 1)
                    $val = $allowedOrigins[$i]
                    Set-ItemProperty -Path $fullKey -Name $name -Value $val -Type String -Force -ErrorAction Stop | Out-Null
                }
                if ($hive -eq "HKCU:") {
                    Write-LauncherLog "Camera allow policy registered: $fullKey"
                }
            } catch {
                # Expected when non-admin cannot write HKLM; HKCU policy still applies
            }
        }
    }
}

# Locate Edge, Chrome, Chromium, Brave, Vivaldi, or Firefox across 64-bit, 32-bit, and per-user paths
$pf = $env:ProgramFiles
$pf86 = ${env:ProgramFiles(x86)}
$localApp = $env:LOCALAPPDATA

$BrowserCandidates = @()
foreach ($root in @($pf86, $pf, $localApp)) {
    if (-not $root) { continue }
    $BrowserCandidates += @(
        (Join-Path $root "Microsoft\Edge\Application\msedge.exe"),
        (Join-Path $root "Google\Chrome\Application\chrome.exe"),
        (Join-Path $root "Chromium\Application\chrome.exe"),
        (Join-Path $root "BraveSoftware\Brave-Browser\Application\brave.exe"),
        (Join-Path $root "Vivaldi\Application\vivaldi.exe"),
        (Join-Path $root "Mozilla Firefox\firefox.exe")
    )
}

# Also query Windows App Paths registry for custom browser install locations
foreach ($appName in @("msedge.exe", "chrome.exe", "brave.exe", "firefox.exe")) {
    foreach ($hive in @("HKLM:", "HKCU:")) {
        try {
            $regPath = "$hive\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\$appName"
            if (Test-Path $regPath) {
                $item = Get-ItemProperty -Path $regPath -ErrorAction SilentlyContinue
                $exeVal = $item.'(default)'
                if ($exeVal) {
                    $BrowserCandidates += $exeVal.Trim('"')
                }
            }
        } catch {}
    }
}

$BrowserExe = $null
foreach ($cand in $BrowserCandidates) {
    if ($cand -and (Test-Path $cand)) {
        $BrowserExe = $cand
        break
    }
}

if (-not $BrowserExe) {
    Write-LauncherLog "No supported Chromium/Firefox executable found; falling back to Windows default browser."
    Start-Process -FilePath $TargetUrl
    exit 0
}

$ExeLower = $BrowserExe.ToLower()
$IsEdge = $ExeLower.EndsWith("msedge.exe")
$IsFirefox = $ExeLower.EndsWith("firefox.exe")
$BrowserTag = if ($IsEdge) { "edge" } elseif ($IsFirefox) { "firefox" } elseif ($ExeLower.Contains("brave")) { "brave" } elseif ($ExeLower.Contains("vivaldi")) { "vivaldi" } else { "chrome" }

$CurrentMajorNum = 0
$BrowserVersion = "unknown"
try {
    $fileVer = (Get-Item $BrowserExe).VersionInfo.FileVersion
    if ($fileVer) {
        $BrowserVersion = $fileVer
        if ($fileVer -match '^(\d+)') {
            $CurrentMajorNum = [int]$matches[1]
        }
    }
} catch {}

# Stable profile directory so browser updates NEVER wipe camera permissions or localStorage.
# Only switch to a versioned folder if this profile was previously used by a NEWER major version
# (prevents "Your profile can't be used" when copied to an older Windows/Edge PC).
$BaseProfileRoot = if ($env:LOCALAPPDATA) {
    Join-Path $env:LOCALAPPDATA "DadbanGateKiosk"
} elseif ($env:APPDATA) {
    Join-Path $env:APPDATA "DadbanGateKiosk"
} else {
    Join-Path $env:TEMP "DadbanGateKiosk"
}

$ProfileDir = Join-Path $BaseProfileRoot "profile-$BrowserTag"
$MajorFile = Join-Path $ProfileDir ".browser-major"

if (-not $IsFirefox) {
    Register-CameraAllowPolicies -KioskPort $Port

    if ((Test-Path $MajorFile) -and ($CurrentMajorNum -gt 0)) {
        try {
            $savedText = ([System.IO.File]::ReadAllText($MajorFile, [System.Text.Encoding]::UTF8)).Trim()
            $savedMajor = 0
            if ([int]::TryParse($savedText, [ref]$savedMajor)) {
                if ($savedMajor -gt $CurrentMajorNum) {
                    Write-LauncherLog "Detected downgrade (saved major $savedMajor > current $CurrentMajorNum); using versioned profile to avoid profile incompatibility."
                    $ProfileDir = Join-Path $BaseProfileRoot "profile-$BrowserTag-v$CurrentMajorNum"
                    $MajorFile = Join-Path $ProfileDir ".browser-major"
                }
            }
        } catch {}
    }

    if (-not (Test-Path $ProfileDir)) {
        New-Item -ItemType Directory -Force -Path $ProfileDir | Out-Null
    }
    if ($CurrentMajorNum -gt 0) {
        try {
            [System.IO.File]::WriteAllText($MajorFile, [string]$CurrentMajorNum, [System.Text.Encoding]::ASCII)
        } catch {}
    }
}

function Get-ProfileBrowserProcessIds([string]$ProfilePath) {
    $ids = @()
    if (-not $ProfilePath) { return $ids }
    $needle = $ProfilePath.ToLower()
    try {
        $procs = Get-WmiObject Win32_Process -Filter "Name='msedge.exe' OR Name='chrome.exe' OR Name='brave.exe' OR Name='vivaldi.exe'" -ErrorAction SilentlyContinue
        foreach ($proc in $procs) {
            $cmd = [string]$proc.CommandLine
            if ($cmd -and $cmd.ToLower().Contains($needle)) {
                $ids += [int]$proc.ProcessId
            }
        }
    } catch {}
    return $ids
}

function Clear-StaleProfileLocks([string]$ProfilePath) {
    foreach ($lockName in @("SingletonLock", "SingletonCookie", "SingletonSocket")) {
        $lockPath = Join-Path $ProfilePath $lockName
        if (Test-Path $lockPath) {
            try { Remove-Item -Path $lockPath -Force -ErrorAction SilentlyContinue } catch {}
        }
    }
}

# Pre-seed Default\Preferences so Chromium/Edge remembers camera = ALLOW for local kiosk origins
# even on fresh machines or where group policy is ignored. PowerShell 2.0 compatible (.NET JavaScriptSerializer).
function Seed-CameraPreferences([string]$ProfilePath, [int]$KioskPort) {
    try {
        $defaultDir = Join-Path $ProfilePath "Default"
        if (-not (Test-Path $defaultDir)) {
            New-Item -ItemType Directory -Force -Path $defaultDir | Out-Null
        }
        $prefsPath = Join-Path $defaultDir "Preferences"
        $utf8NoBom = New-Object System.Text.UTF8Encoding($false)

        Add-Type -AssemblyName System.Web.Extensions -ErrorAction Stop
        $serializer = New-Object System.Web.Script.Serialization.JavaScriptSerializer
        $serializer.MaxJsonLength = 67108864

        $root = $null
        if (Test-Path $prefsPath) {
            try {
                $raw = [System.IO.File]::ReadAllText($prefsPath, [System.Text.Encoding]::UTF8)
                if ($raw -and $raw.Trim().Length -gt 0) {
                    $parsed = $serializer.DeserializeObject($raw)
                    if ($parsed -is [System.Collections.IDictionary]) {
                        $root = $parsed
                    }
                }
            } catch {
                try {
                    Copy-Item -Path $prefsPath -Destination ($prefsPath + ".bak") -Force -ErrorAction SilentlyContinue
                } catch {}
            }
        }

        if ($null -eq $root) {
            $root = New-Object 'System.Collections.Generic.Dictionary[string,object]'
        }

        function Ensure-ChildDict([System.Collections.IDictionary]$Parent, [string]$Key) {
            if ($Parent.Contains($Key) -and ($Parent[$Key] -is [System.Collections.IDictionary])) {
                return $Parent[$Key]
            }
            $child = New-Object 'System.Collections.Generic.Dictionary[string,object]'
            $Parent[$Key] = $child
            return $child
        }

        $profileNode = Ensure-ChildDict -Parent $root -Key "profile"
        $contentSettings = Ensure-ChildDict -Parent $profileNode -Key "content_settings"
        $exceptions = Ensure-ChildDict -Parent $contentSettings -Key "exceptions"
        $mediaCam = Ensure-ChildDict -Parent $exceptions -Key "media_stream_camera"

        $patterns = @(
            "http://127.0.0.1:$KioskPort,*",
            "http://localhost:$KioskPort,*",
            "http://127.0.0.1:*,*",
            "http://localhost:*,*"
        )
        foreach ($pattern in $patterns) {
            $entry = New-Object 'System.Collections.Generic.Dictionary[string,object]'
            $entry["last_modified"] = "13350000000000000"
            $entry["setting"] = 1
            $mediaCam[$pattern] = $entry
        }

        $jsonOut = $serializer.Serialize($root)
        [System.IO.File]::WriteAllText($prefsPath, $jsonOut, $utf8NoBom)
        Write-LauncherLog "Camera ALLOW permission seeded in $prefsPath"
    } catch {
        # Fallback minimal JSON if System.Web.Extensions is unavailable on stripped OS images
        try {
            $defaultDir = Join-Path $ProfilePath "Default"
            if (-not (Test-Path $defaultDir)) {
                New-Item -ItemType Directory -Force -Path $defaultDir | Out-Null
            }
            $prefsPath = Join-Path $defaultDir "Preferences"
            if (-not (Test-Path $prefsPath)) {
                $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
                $minimalJson = '{"profile":{"content_settings":{"exceptions":{"media_stream_camera":{"http://127.0.0.1:' + $KioskPort + ',*":{"last_modified":"13350000000000000","setting":1},"http://localhost:' + $KioskPort + ',*":{"last_modified":"13350000000000000","setting":1},"http://127.0.0.1:*,*":{"last_modified":"13350000000000000","setting":1},"http://localhost:*,*":{"last_modified":"13350000000000000","setting":1}}}}}}'
                [System.IO.File]::WriteAllText($prefsPath, $minimalJson, $utf8NoBom)
                Write-LauncherLog "Minimal camera ALLOW Preferences created."
            }
        } catch {}
    }
}

function Build-BrowserArgs([bool]$UseSafeCompat) {
    if ($IsFirefox) {
        return @("-kiosk", "`"$TargetUrl`"")
    }

    $common = @(
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-infobars",
        "--disable-session-crashed-bubble",
        "--disable-features=TranslateUI,RendererCodeIntegrity",
        "--overscroll-history-navigation=0",
        "--autoplay-policy=no-user-gesture-required",
        "--disable-background-mode",
        "--disable-component-update",
        "--disable-sync",
        "--user-data-dir=`"$ProfileDir`""
    )

    if ($UseSafeCompat) {
        return @(
            "--app=`"$TargetUrl`"",
            "--start-fullscreen",
            "--disable-gpu",
            "--disable-gpu-compositing",
            "--disable-direct-composition",
            "--disable-gpu-sandbox"
        ) + $common
    }

    $primary = @("--kiosk", "`"$TargetUrl`"") + $common
    if ($IsEdge) {
        $primary += "--edge-kiosk-type=fullscreen"
    }
    return $primary
}

function Prepare-ProfileState {
    if ($IsFirefox) { return }
    $runningIds = @(Get-ProfileBrowserProcessIds -ProfilePath $ProfileDir)
    if ($runningIds.Count -eq 0) {
        Clear-StaleProfileLocks -ProfilePath $ProfileDir
        Seed-CameraPreferences -ProfilePath $ProfileDir -KioskPort $Port
    } else {
        Write-LauncherLog "Browser already running with profile (PIDs: $($runningIds -join ',')); keeping live Preferences untouched."
    }
}

function Start-KioskBrowserWithFallback {
    Prepare-ProfileState

    $startSafe = ($SafeMode -or $IsLegacyWindows)
    if ($startSafe) {
        $safeArgs = Build-BrowserArgs -UseSafeCompat $true
        Write-LauncherLog "Launching $BrowserTag ($BrowserVersion) in Safe Compatibility Mode (profile: $ProfileDir)"
        return Start-Process -FilePath $BrowserExe -ArgumentList $safeArgs -PassThru
    }

    $primaryArgs = Build-BrowserArgs -UseSafeCompat $false
    Write-LauncherLog "Launching $BrowserTag ($BrowserVersion) in Kiosk Fullscreen Mode (profile: $ProfileDir)"
    $proc = Start-Process -FilePath $BrowserExe -ArgumentList $primaryArgs -PassThru

    # Detect immediate crash / silent exit caused by legacy GPU drivers or incompatible --edge-kiosk-type flag
    Start-Sleep -Milliseconds 3500
    if ($proc -and $proc.HasExited) {
        $runningIds = @()
        if (-not $IsFirefox) {
            $runningIds = @(Get-ProfileBrowserProcessIds -ProfilePath $ProfileDir)
        }
        $exitCode = $null
        try { $exitCode = $proc.ExitCode } catch {}
        if (($exitCode -ne 0) -or ($runningIds.Count -eq 0)) {
            Write-LauncherLog "Primary kiosk launch exited early (exitCode=$exitCode, activeProfileProcs=$($runningIds.Count)). Retrying in Safe Compatibility Mode..."
            if (-not $IsFirefox) {
                Clear-StaleProfileLocks -ProfilePath $ProfileDir
            }
            $safeArgs = Build-BrowserArgs -UseSafeCompat $true
            $proc = Start-Process -FilePath $BrowserExe -ArgumentList $safeArgs -PassThru
        }
    }

    return $proc
}

if ($Watchdog) {
    $backoffSec = 2
    $lastDailyRestartDate = ""
    while ($true) {
        $startedAt = Get-Date
        $p = Start-KioskBrowserWithFallback
        if ($p) {
            while (-not $p.HasExited) {
                if (($DailyRestartHour -ge 0) -and ($DailyRestartHour -le 23)) {
                    $now = Get-Date
                    $todayKey = $now.ToString("yyyy-MM-dd")
                    if (($now.Hour -eq $DailyRestartHour) -and ($now.Minute -lt 5) -and ($lastDailyRestartDate -ne $todayKey)) {
                        $lastDailyRestartDate = $todayKey
                        Write-LauncherLog "Scheduled daily browser recycle at hour $DailyRestartHour..."
                        try { $p.CloseMainWindow() | Out-Null } catch {}
                        Start-Sleep -Seconds 3
                        if (-not $p.HasExited) {
                            try { $p.Kill() } catch {}
                        }
                        break
                    }
                }
                Start-Sleep -Seconds 5
            }
        }
        $runSeconds = ((Get-Date) - $startedAt).TotalSeconds
        if ($runSeconds -lt 10) {
            Write-LauncherLog "Browser exited quickly (${runSeconds}s); waiting ${backoffSec}s before restart."
            Start-Sleep -Seconds $backoffSec
            $backoffSec = [Math]::Min(30, $backoffSec * 2)
        } else {
            $backoffSec = 2
            Start-Sleep -Seconds 2
        }
    }
} else {
    Start-KioskBrowserWithFallback | Out-Null
}
