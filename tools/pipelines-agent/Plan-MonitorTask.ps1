param(
    [Parameter(Mandatory = $true)][string]$PythonExe,
    [Parameter(Mandatory = $true)][string]$SourceRoot,
    [Parameter(Mandatory = $true)][string]$LogPath,
    [Parameter(Mandatory = $true)][string]$Tenant,
    [Parameter(Mandatory = $true)][string]$StatePath,
    [Parameter(Mandatory = $true)][string]$OutputPath,
    [Parameter(Mandatory = $true)][string]$LockPath,
    [Parameter(Mandatory = $true)][string]$StatusPath,
    [ValidateRange(1, 60)][int]$EveryMinutes = 5,
    [switch]$Send
)

# Dry run only. Never calls Register-ScheduledTask, schtasks or Start-Process.
$ErrorActionPreference = 'Stop'
if ($Tenant -cnotmatch '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$') { throw 'Invalid tenant.' }
$python = (Resolve-Path -LiteralPath $PythonExe).Path
$source = (Resolve-Path -LiteralPath $SourceRoot).Path.TrimEnd('\')
$log = (Resolve-Path -LiteralPath $LogPath).Path
$script = Join-Path $PSScriptRoot 'scheduled_monitor.py'
if (-not (Test-Path -LiteralPath $script -PathType Leaf)) { throw 'Wrapper is missing.' }
if (-not (Test-Path -LiteralPath $python -PathType Leaf)) { throw 'Python executable is missing.' }
if (-not (Test-Path -LiteralPath $log -PathType Leaf)) { throw 'Log file is missing.' }
$logs = [System.IO.Path]::GetFullPath((Join-Path $source 'logs')).TrimEnd('\')
$logAbsolute = [System.IO.Path]::GetFullPath($log)
if (-not $logAbsolute.StartsWith($logs + '\', [System.StringComparison]::OrdinalIgnoreCase)) {
    throw 'Log must stay under source logs.'
}
$paths = @($StatePath, $OutputPath, $LockPath, $StatusPath) | ForEach-Object {
    [System.IO.Path]::GetFullPath($_)
}
foreach ($path in $paths) {
    if ($path.StartsWith($source + '\', [System.StringComparison]::OrdinalIgnoreCase) -or
        [string]::Equals($path, $source, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw 'Task state/output must stay outside source checkout.'
    }
}
if (($paths | Select-Object -Unique).Count -ne 4) { throw 'Task state/output paths must be distinct.' }
$arguments = @($script, '--source-root', $source, '--log', $log, '--tenant', $Tenant,
    '--state', $paths[0], '--out', $paths[1], '--lock', $paths[2], '--status', $paths[3])
if ($Send) { $arguments += '--send' }
@{
    dryRun = $true
    actionExecutable = $python
    actionArguments = $arguments
    triggerEveryMinutes = $EveryMinutes
    multipleInstances = 'IgnoreNew'
    executionTimeLimitMinutes = 2
    credentials = 'Inherited from a preconfigured, protected task account environment; none stored by this planner'
} | ConvertTo-Json -Depth 4
