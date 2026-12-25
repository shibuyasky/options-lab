<#
Starts the Options Lab Local Quotes connector each time you sign in to Windows. Optional: nothing in the project runs this.

  powershell -ExecutionPolicy Bypass -File scripts\install-local-quotes-autostart.ps1
  powershell -ExecutionPolicy Bypass -File scripts\install-local-quotes-autostart.ps1 -Remove

The task runs as you, without administrator rights, and stores no Robinhood token.
#>
param([switch]$Remove)
$ErrorActionPreference = 'Stop'
$task = 'Options Lab Local Quotes'

if ($Remove) {
    Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $task -Confirm:$false
    Write-Output "Removed '$task'."
    return
}

$repo = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node.exe).Source
if ([version](& $node -p 'process.versions.node') -lt [version]'22.18.0') { throw 'Node 22.18 or newer is required.' }
if (-not (Test-Path (Join-Path $repo 'node_modules'))) { throw "Run npm install in $repo first." }

$user = "$env:USERDOMAIN\$env:USERNAME"
$command = "& '" + $node.Replace("'", "''") + "' --experimental-strip-types scripts/robinhood-local.mjs; exit `$LASTEXITCODE"
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -WorkingDirectory $repo `
    -Argument "-NoProfile -WindowStyle Hidden -Command `"$command`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$trigger.Delay = 'PT30S' # The connector registers with Robinhood when it starts, so give the network time.
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $task -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
Write-Output "Registered '$task'. It starts 30 seconds after your next sign-in. Start it now with: Start-ScheduledTask -TaskName '$task'"
