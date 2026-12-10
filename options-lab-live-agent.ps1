param([string]$M2mSecret)
$ErrorActionPreference = "Stop"
Set-Location "C:\Users\user\Projects\options-lab"

$Domain = "shibuyasky.us.auth0.com"
$M2mClientId = "17nYjCQnBg1men6F8kS7oKyZoAHkm8qL"
$SpaClientId = "5p1M7EJ0Vsdz6E7YOP74YErt70I8PlG2"
$ProdUrl = "https://options-lab-one.vercel.app"
$Audience = "https://options-lab-preview.api"
$Branch = "release/phases-3-to-10"

Write-Host "[1/4] Enabling Auth0 login connections on $SpaClientId..." -ForegroundColor Cyan
$tok = Invoke-RestMethod -Method Post -Uri "https://$Domain/oauth/token" -ContentType "application/json" -Body (@{
  client_id = $M2mClientId; client_secret = $M2mSecret.Trim(); audience = "https://$Domain/api/v2/"; grant_type = "client_credentials"
} | ConvertTo-Json)
$hdr = @{ Authorization = "Bearer $($tok.access_token)" }

$conns = Invoke-RestMethod -Method Get -Uri "https://$Domain/api/v2/connections" -Headers $hdr
foreach ($c in $conns) {
  try {
    $payload = ConvertTo-Json -InputObject @(@{ client_id = $SpaClientId; status = $true }) -Compress
    Invoke-RestMethod -Method Patch -Uri "https://$Domain/api/v2/connections/$($c.id)/clients" -Headers $hdr -ContentType "application/json" -Body $payload | Out-Null
    Write-Host "  -> Enabled connection '$($c.name)'" -ForegroundColor Green
  } catch {
    Write-Host "  -> Skipped connection '$($c.name)' (already enabled or system-managed)" -ForegroundColor Yellow
  }
}

Write-Host "[2/4] Syncing OIDC & APP_ORIGIN to Vercel Production..." -ForegroundColor Cyan
$prev = $ErrorActionPreference
$ErrorActionPreference = "Continue"
@{
  "APP_ORIGIN" = $ProdUrl
  "OIDC_ISSUER" = "https://$Domain/"
  "OIDC_JWKS_URL" = "https://$Domain/.well-known/jwks.json"
  "OIDC_AUDIENCE" = $Audience
  "OIDC_CLIENT_ID" = $SpaClientId
}.GetEnumerator() | ForEach-Object {
  $tmp = [System.IO.Path]::GetTempFileName()
  [System.IO.File]::WriteAllText($tmp, $_.Value)
  cmd /c "vercel env add $($_.Key) --environment production --type secret --force --yes < `"$tmp`""
  Remove-Item $tmp -Force -ErrorAction SilentlyContinue
}

Write-Host "[3/4] Committing, pushing, and deploying to Vercel Production..." -ForegroundColor Cyan
git checkout $Branch
git add -A
git diff --cached --quiet
if ($LASTEXITCODE -ne 0) {
  git commit -m "fix(auth): eliminate login redirect loop and sync production OIDC config"
  git push -u origin $Branch
}
vercel --prod --yes
$ErrorActionPreference = $prev

Write-Host "[4/4] Verifying /api/health and launching $ProdUrl..." -ForegroundColor Cyan
curl.exe -s "$ProdUrl/api/health"
Write-Host ""
Start-Process $ProdUrl