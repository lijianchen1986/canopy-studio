param(
  [Parameter(Mandatory = $true)]
  [string]$PrivateKey,
  [Parameter(Mandatory = $true)]
  [string]$UpdateUrl,
  [string]$Channel = "stable",
  [string]$MinimumVersion = "0.1.0",
  [string]$Notes = ""
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$package = Get-Content -Raw (Join-Path $root "package.json") | ConvertFrom-Json
$version = [string]$package.version
$publicKey = Join-Path $root "apps\desktop\update-public-key.pub"

if (-not (Test-Path -LiteralPath $PrivateKey)) {
  throw "Update signing key not found: $PrivateKey"
}
if (-not (Test-Path -LiteralPath $publicKey)) {
  throw "Update public key not found: $publicKey"
}

$env:CANOPY_STUDIO_BUILD_COMMIT = (git -C $root rev-parse HEAD).Trim()
$env:CANOPY_STUDIO_UPDATE_URL = $UpdateUrl
Push-Location $root
try {
  pnpm release:win
  if ($LASTEXITCODE -ne 0) {
    throw "Windows release build failed."
  }

  $output = Join-Path $root "dist\windows"
  $installer = Get-ChildItem -LiteralPath $output -Filter "Canopy-Studio-*-win-x64.exe" |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1
  if (-not $installer) {
    throw "Windows installer was not generated."
  }

  node scripts/canopy-studio-update.mjs sign `
    --installer $installer.FullName `
    --private-key $PrivateKey `
    --version $version `
    --channel $Channel `
    --minimum-version $MinimumVersion `
    --notes $Notes `
    --output $output
  if ($LASTEXITCODE -ne 0) {
    throw "Update manifest signing failed."
  }

  node scripts/canopy-studio-update.mjs verify `
    --manifest (Join-Path $output "latest.json") `
    --signature (Join-Path $output "latest.json.sig") `
    --public-key $publicKey `
    --installer-dir $output
  if ($LASTEXITCODE -ne 0) {
    throw "Update package verification failed."
  }

  Write-Host "Release $version is ready in $output"
} finally {
  Pop-Location
}
