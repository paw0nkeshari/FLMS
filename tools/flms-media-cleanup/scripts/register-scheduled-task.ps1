<#
.SYNOPSIS
Registers a Windows Task Scheduler job for FLMS rejected-lead media retention cleanup.
Defaults to SAFE DRY-RUN mode until Owner explicitly unlocks production execution.
#>
param(
    [string]$CliDirectory = "C:\FLMS-Tools\tools\flms-media-cleanup",
    [string]$StorageConfigFile = "C:\FLMS-Secrets\flms-media-cleanup-storage.json",
    [string]$RunTime = "02:30",
    [switch]$ExecuteMode
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $CliDirectory)) {
    throw "CLI directory not found: $CliDirectory"
}

$modeFlag = if ($ExecuteMode) { "--execute" } else { "--dry-run" }
$nodeExe = (Get-Command node -ErrorAction Stop).Source

$commandArgs = "/c set `"FLMS_STORAGE_CONFIG_FILE=$StorageConfigFile`" && `"$nodeExe`" `"$CliDirectory\src\index.js`" $modeFlag"
$action = New-ScheduledTaskAction -Execute "cmd.exe" -Argument $commandArgs -WorkingDirectory $CliDirectory
$trigger = New-ScheduledTaskTrigger -Daily -At $RunTime
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -DontStopOnIdleEnd -ExecutionTimeLimit (New-TimeSpan -Hours 1)
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited

Register-ScheduledTask `
    -TaskName "FLMS-RejectedLead-MediaCleanup" `
    -Description "Scheduled FLMS 30-day rejected-lead media retention job ($modeFlag)" `
    -Action $action `
    -Trigger $trigger `
    -Settings $settings `
    -Principal $principal `
    -Force

Write-Host "Registered scheduled task 'FLMS-RejectedLead-MediaCleanup' in $modeFlag mode at $RunTime daily."
