<#
.SYNOPSIS
    Registers Dadban Gate Fullscreen Kiosk to launch automatically at Windows Startup (Logon).
#>
param(
    [switch]$AllUsers,
    [switch]$UseWatchdog,
    [int]$DailyRestartHour = -1
)

$ErrorActionPreference = "Stop"

$WindowsDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$StartScript = Join-Path $WindowsDir "start-kiosk-fullscreen.ps1"
if (-not (Test-Path $StartScript)) {
    throw "Cannot find $StartScript"
}

$StartupFolder = if ($AllUsers) {
    "$env:ProgramData\Microsoft\Windows\Start Menu\Programs\Startup"
} else {
    "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Startup"
}

New-Item -ItemType Directory -Force -Path $StartupFolder | Out-Null

$ExtraFlags = ""
if ($UseWatchdog) { $ExtraFlags += " -Watchdog" }
if (($DailyRestartHour -ge 0) -and ($DailyRestartHour -le 23)) { $ExtraFlags += " -DailyRestartHour $DailyRestartHour" }
$VbsPath = Join-Path $StartupFolder "DadbanGateKioskStartup.vbs"

# VBScript launches PowerShell silently (-WindowStyle Hidden) so no terminal flashes on boot
$VbsContent = @"
Set shell = CreateObject("WScript.Shell")
cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""$StartScript""$ExtraFlags"
shell.Run cmd, 0, False
"@

[System.IO.File]::WriteAllText($VbsPath, $VbsContent, [System.Text.Encoding]::ASCII)
Write-Host "Startup fullscreen launcher installed: $VbsPath" -ForegroundColor Green

# Also register Task Scheduler AtLogOn entry for higher reliability when shell takes focus
$TaskName = "DadbanGateKioskFullscreen"
$PsArgs = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$StartScript`"$ExtraFlags"
try {
    $Action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument $PsArgs
    $Trigger = New-ScheduledTaskTrigger -AtLogOn
    $Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 0)
    Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Force | Out-Null
    Write-Host "Scheduled Task '$TaskName' registered (Trigger: AtLogOn)." -ForegroundColor Green
} catch {
    Write-Warning "Scheduled Task registration skipped (Startup folder VBS is still active): $_"
}
