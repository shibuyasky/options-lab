# Read-only diagnostics. This does not open a login, print tokens or restart the connector.
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$branch = 'feat/astra-6-3-revamp'
$origin = 'https://options-lab-phase2-kevinmontoya459-5762.vercel.app'
git -C $repo status -sb
git -C $repo log -2 --oneline
git -C $repo ls-remote origin "refs/heads/$branch"
$listener = Get-NetTCPConnection -LocalPort 49176 -State Listen -ErrorAction SilentlyContinue
if (-not $listener) {
    Write-Output 'No listener. Start npm run quotes:local from the repository on the same PC as Chrome.'
    return
}
$listener | Select-Object LocalAddress, LocalPort, OwningProcess
if ($listener.LocalAddress -ne '127.0.0.1') { throw 'Unexpected bind address. Inspect the process before continuing.' }
$headers = @{Origin=$origin; 'Access-Control-Request-Method'='POST'; 'Access-Control-Request-Headers'='content-type,x-options-session'}
$response = Invoke-WebRequest -UseBasicParsing -Method Options -Uri 'http://localhost:49176/status' -Headers $headers -TimeoutSec 5
if ($response.StatusCode -ne 204 -or $response.Headers['Access-Control-Allow-Origin'] -notcontains $origin) {
    throw 'Local connector preflight failed.'
}
Write-Output 'Local connector preflight passed. Authorization still requires confirmation in the signed-in Preview tab.'
