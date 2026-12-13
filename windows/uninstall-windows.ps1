#Requires -RunAsAdministrator
<#
.SYNOPSIS
    Removes the DadbanGateKioskService Windows Service and Windows Startup fullscreen entries.
#>
param(
    [string]$ServiceName = "DadbanGateKioskService"
)

$ErrorActionPreference = "SilentlyContinue"

$svc = Get-Service -Name $ServiceName
if ($svc) {
    if ($svc.Status -ne "Stopped") {
        Stop-Service -Name $ServiceName -Force
        Start-Sleep -Seconds 2
    }
    & sc.exe delete $ServiceName | Out-Null
    Write-Host "Removed Windows Service: $ServiceName" -ForegroundColor Yellow
}

Unregister-ScheduledTask -TaskName "DadbanGateKioskFullscreen" -Confirm:$false

$StartupPaths = @(
    "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Startup\DadbanGateKioskStartup.vbs",
    "$env:ProgramData\Microsoft\Windows\Start Menu\Programs\Startup\DadbanGateKioskStartup.vbs"
)
foreach ($p in $StartupPaths) {
    if (Test-Path $p) {
        Remove-Item -Path $p -Force
        Write-Host "Removed Startup entry: $p" -ForegroundColor Yellow
    }
}

Write-Host "Uninstall complete." -ForegroundColor Green
