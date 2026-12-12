# Runs the Options Lab verification suite against the disposable Neon branch gemini-test.
# Reads secrets from the gitignored .env.gemini and never prints them.
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo
$envFile = Join-Path $repo '.env.gemini'
if (-not (Test-Path $envFile)) { throw 'Missing .env.gemini. Ask Claude Code to recreate the gemini-test branch settings.' }
foreach ($line in Get-Content $envFile) {
    if ($line -match '^\s*([A-Z_]+)=(.*)$') { [Environment]::SetEnvironmentVariable($Matches[1], $Matches[2], 'Process') }
}
$endpoint = $env:NEON_TEST_ENDPOINT
if ($endpoint -notmatch '^ep-[a-z0-9-]+$') { throw 'NEON_TEST_ENDPOINT is missing or invalid.' }
foreach ($key in 'DATABASE_URL','APP_DATABASE_URL','AUTH_DATABASE_URL','AUDIT_APP_DATABASE_URL','AUDIT_AUTH_DATABASE_URL') {
    $hostName = ([Uri][Environment]::GetEnvironmentVariable($key)).Host
    if ($hostName.Split('.')[0] -notin @($endpoint, "$endpoint-pooler")) { throw "$key does not point at the gemini-test branch." }
}
$env:ENABLE_LIVE_TRADING = 'false'
$results = [ordered]@{}
function Invoke-Step($name, [scriptblock]$run) {
    Write-Output "`n=== $name ==="
    & $run
    $results[$name] = if ($LASTEXITCODE -eq 0) { 'PASS' } else { "FAIL (exit $LASTEXITCODE)" }
}
Invoke-Step 'typecheck' { npm run typecheck }
Invoke-Step 'unit tests' { npm test }
Invoke-Step 'build' { npm run build }
Invoke-Step 'migration rerun on gemini-test' { node scripts/migrate.mjs }
Invoke-Step 'Postgres RLS integration on gemini-test' { node --experimental-strip-types --test tests/integration/backend.test.ts }
Invoke-Step 'local browser audit' { npm run audit:site }
Write-Output "`n=== Summary ==="
$results.GetEnumerator() | ForEach-Object { Write-Output ("{0,-42} {1}" -f $_.Key, $_.Value) }
if ($results.Values -match 'FAIL') { exit 1 }
