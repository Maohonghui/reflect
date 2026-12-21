<#
.SYNOPSIS
  Build Reflect, generate SHA256SUMS.txt, and publish the Windows installer
  (plus the Android APK when present) to GitHub Releases.

.DESCRIPTION
  Authentication is delegated to GitHub CLI (gh). When you have completed
  `gh auth login --web` once, the refreshable token is stored in Windows
  Credential Manager and reused by gh and git. This script never reads, prints,
  or stores a token or API key itself.

  The script connects directly by default. On a network where GitHub is only
  reachable through the Windows system proxy, pass -UseSystemProxy once.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\publish-release.ps1 -SkipBuild

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\publish-release.ps1 -Repo Maohonghui/reflect -Tag v1.1.0 -SkipBuild
#>
[CmdletBinding()]
param(
  [string]$Repo = 'Maohonghui/reflect',
  [string]$Tag = 'v1.1.0',
  [switch]$SkipBuild,
  [switch]$SkipRelease,
  [switch]$UseSystemProxy
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Find-Tool {
  param([string]$Name, [string[]]$Fallbacks)
  $command = Get-Command $Name -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($command) { return $command.Source }
  foreach ($candidate in $Fallbacks) {
    if (Test-Path $candidate) { return $candidate }
  }
  throw "Required tool not found: $Name"
}

$gh = Find-Tool 'gh' @('C:\Program Files\GitHub CLI\gh.exe')
$git = Find-Tool 'git' @('C:\Program Files\Git\cmd\git.exe')

# Direct connections are the default here: the local proxy intermittently
# resets GitHub OAuth/API requests. Opt in to the Windows proxy on networks
# where a direct connection is unavailable.
if ($UseSystemProxy -and -not $env:HTTPS_PROXY -and -not $env:https_proxy) {
  $internet = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings' -ErrorAction SilentlyContinue
  if ($internet -and $internet.ProxyEnable -eq 1 -and $internet.ProxyServer) {
    $proxy = "$($internet.ProxyServer)".Split(';')[0].Trim()
    if ($proxy -notmatch '^[a-z]+://') { $proxy = "http://$proxy" }
    $env:HTTPS_PROXY = $proxy
    $env:HTTP_PROXY = $proxy
    Write-Host "Using system proxy: $proxy"
  }
}

$ErrorActionPreference = 'Continue'
& $gh auth status --hostname github.com *> $null
$authExit = $LASTEXITCODE
$ErrorActionPreference = 'Stop'
if ($authExit -ne 0) {
  throw 'GitHub CLI is not logged in. Run: gh auth login --hostname github.com --git-protocol https --web --skip-ssh-key'
}

if (-not $SkipBuild) {
  Write-Host '[1/4] Type check'
  npm run typecheck
  if ($LASTEXITCODE -ne 0) { throw 'Type check failed.' }

  Write-Host '[2/4] Unit and service tests'
  npm test
  if ($LASTEXITCODE -ne 0) { throw 'Tests failed.' }

  Write-Host '[3/4] Build NSIS installer'
  npm run dist
  if ($LASTEXITCODE -ne 0) { throw 'Installer build failed.' }
} else {
  Write-Host '[1-3/4] Skipping build (using existing release artifacts)'
}

$exe = Get-ChildItem (Join-Path $root 'release') -Filter 'Reflect-Setup-*.exe' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $exe) { throw 'No Reflect-Setup-*.exe found in release/. Run without -SkipBuild first.' }
$apk = Get-ChildItem (Join-Path $root 'release') -Filter 'reflect-mobile-*.apk' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
$artifactNames = @("$Tag`: $($exe.Name)")
$checksumLines = @()
foreach ($artifact in @($exe, $apk)) {
  if (-not $artifact) { continue }
  $artifactHash = (Get-FileHash $artifact.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
  $checksumLines += "$artifactHash  $($artifact.Name)"
  $artifactNames += $artifact.FullName
  Write-Host "[4/4] SHA256 $artifactHash  $($artifact.Name)"
}
$checksumFile = Join-Path $root 'release\SHA256SUMS.txt'
$checksumLines | Set-Content $checksumFile -Encoding ascii

if ($SkipRelease) {
  Write-Host 'Release upload skipped (-SkipRelease).'
  exit 0
}

$notesFile = Join-Path $root "docs\releases\$Tag.md"
if (-not (Test-Path $notesFile)) {
  throw "Release notes not found: docs/releases/$Tag.md"
}

$uploadPaths = @($exe.FullName)
if ($apk) { $uploadPaths += $apk.FullName }
$uploadPaths += $checksumFile
Write-Host "Publishing $($exe.Name) $(if ($apk) { 'and ' + $apk.Name }) to $Repo@$Tag"
$ErrorActionPreference = 'Continue'
& $gh release view $Tag --repo $Repo *> $null
$releaseExists = ($LASTEXITCODE -eq 0)
$ErrorActionPreference = 'Stop'
if ($releaseExists) {
  & $gh release upload $Tag @uploadPaths --repo $Repo --clobber
  & $gh release edit $Tag --repo $Repo --title "Reflect $Tag" --notes-file $notesFile
} else {
  & $gh release create $Tag @uploadPaths --repo $Repo --title "Reflect $Tag" --notes-file $notesFile
}
if ($LASTEXITCODE -ne 0) { throw 'GitHub Release upload failed.' }

& $gh release view $Tag --repo $Repo --json url,assets --jq '{url: .url, assets: [.assets[].name]}'
if ($LASTEXITCODE -ne 0) { throw 'Release was published but could not be queried afterwards.' }
