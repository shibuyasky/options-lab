param([string]$M2mSecret)
$ErrorActionPreference = "Stop"
Set-Location "C:\Users\user\Projects\options-lab"

$Domain = "shibuyasky.us.auth0.com"
$M2mClientId = "17nYjCQnBg1men6F8kS7oKyZoAHkm8qL"
$FallbackSpaId = "5p1M7EJ0Vsdz6E7YOP74YErt70I8PlG2"
$ProdUrl = "https://options-lab-one.vercel.app"
$Audience = "https://options-lab-preview.api"
$Branch = "release/phases-3-to-10"

if ([string]::IsNullOrWhiteSpace($M2mSecret)) { throw "Pass -M2mSecret with your Auth0 M2M client secret." }

Write-Host "[1/5] Fixing OIDC auto-redirect behavior via Codex (gpt-6.1-sol)..." -ForegroundColor Cyan
$prompt = "Inspect public/ and src/ so Options Lab NEVER auto-redirects to /authorize on initial page load, refresh, or failed callback; only redirect when the user explicitly clicks Sign In or Connect Brokerage, and clear any stale pending login/redirect keys in localStorage or sessionStorage on load when no OAuth code or state parameter is present. Run npm run typecheck and npm test until both pass. Do NOT run git commit or git push."
$prev = $ErrorActionPreference
$ErrorActionPreference = "Continue"
$prompt | codex exec -m "gpt-6.1-sol" -c 'model_reasoning_effort="low"' -s workspace-write -c 'approval_policy="never"' -
$codexCode = $LASTEXITCODE
$ErrorActionPreference = $prev
if ($codexCode -ne 0) { throw "Codex failed with exit code $codexCode" }

npm run typecheck
if ($LASTEXITCODE -ne 0) { throw "npm run typecheck failed" }
npm test
if ($LASTEXITCODE -ne 0) { throw "npm test failed" }

Write-Host "[2/5] Configuring Auth0 SPA URLs, API Identifier, and Connections..." -ForegroundColor Cyan
$tokBody = @{ client_id = $M2mClientId; client_secret = $M2mSecret.Trim(); audience = "https://$Domain/api/v2/"; grant_type = "client_credentials" } | ConvertTo-Json
$tok = Invoke-RestMethod -Method Post -Uri "https://$Domain/oauth/token" -ContentType "application/json" -Body $tokBody
$hdr = @{ Authorization = "Bearer $($tok.access_token)" }

$clients = Invoke-RestMethod -Method Get -Uri "https://$Domain/api/v2/clients" -Headers $hdr
$spa = $clients | Where-Object { $_.name -eq "Options Lab Production Web" } | Select-Object -First 1
$SpaClientId = if ($spa -and $spa.client_id) { $spa.client_id } else { $FallbackSpaId }
Write-Host "  -> Target SPA Client ID: $SpaClientId" -ForegroundColor Green

$urlPatch = @{ callbacks = @($ProdUrl, "$ProdUrl/"); allowed_logout_urls = @($ProdUrl, "$ProdUrl/"); web_origins = @($ProdUrl); allowed_origins = @($ProdUrl) } | ConvertTo-Json
Invoke-RestMethod -Method Patch -Uri "https://$Domain/api/v2/clients/$SpaClientId" -Headers $hdr -ContentType "application/json" -Body $urlPatch | Out-Null
Write-Host "  -> Updated callback, logout, and origin URLs" -ForegroundColor Green

$apis = Invoke-RestMethod -Method Get -Uri "https://$Domain/api/v2/resource-servers" -Headers $hdr
if (-not ($apis | Where-Object { $_.identifier -eq $Audience })) {
  $apiBody = @{ name = "Options Lab API"; identifier = $Audience; signing_alg = "RS256" } | ConvertTo-Json
  Invoke-RestMethod -Method Post -Uri "https://$Domain/api/v2/resource-servers" -Headers $hdr -ContentType "application/json" -Body $apiBody | Out-Null
  Write-Host "  -> Created API Identifier: $Audience" -ForegroundColor Green
} else {
  Write-Host "  -> Verified API Identifier: $Audience" -ForegroundColor Green
}

$conns = Invoke-RestMethod -Method Get -Uri "https://$Domain/api/v2/connections" -Headers $hdr
foreach ($c in $conns) {
  try {
    $cBody = ConvertTo-Json -InputObject @(@{ client_id = $SpaClientId; status = $true }) -Compress
    Invoke-RestMethod -Method Patch -Uri "https://$Domain/api/v2/connections/$($c.id)/clients" -Headers $hdr -ContentType "application/json" -Body $cBody | Out-Null
    Write-Host "  -> Enabled connection: $($c.name)" -ForegroundColor Green
  } catch {
    Write-Host "  -> Note on connection $($c.name): $($_.Exception.Message)" -ForegroundColor Yellow
  }
}

Write-Host "[3/5] Syncing APP_ORIGIN and OIDC variables to Vercel Production..." -ForegroundColor Cyan
$prev = $ErrorActionPreference
$ErrorActionPreference = "Continue"
$envMap = @{
  "APP_ORIGIN" = $ProdUrl
  "OIDC_ISSUER" = "https://$Domain/"
  "OIDC_JWKS_URL" = "https://$Domain/.well-known/jwks.json"
  "OIDC_AUDIENCE" = $Audience
  "OIDC_CLIENT_ID" = $SpaClientId
}
foreach ($kv in $envMap.GetEnumerator()) {
  $tmp = [System.IO.Path]::GetTempFileName()
  [System.IO.File]::WriteAllText($tmp, $kv.Value)
  cmd /c "vercel env add $($kv.Key) --environment production --type secret --force --yes < `"$tmp`""
  Remove-Item $tmp -Force -ErrorAction SilentlyContinue
}

Write-Host "[4/5] Committing, pushing to $Branch, and deploying Vercel Production..." -ForegroundColor Cyan
git checkout $Branch
git add -A
git diff --cached --quiet
if ($LASTEXITCODE -ne 0) {
  git commit -m "fix(auth): prevent load-time login redirect and sync production OIDC"
  git push -u origin $Branch
}
vercel --prod --yes
$ErrorActionPreference = $prev

Write-Host "[5/5] Checking /api/health and opening $ProdUrl..." -ForegroundColor Cyan
curl.exe -s "$ProdUrl/api/health"
Write-Host ""
Start-Process $ProdUrl
