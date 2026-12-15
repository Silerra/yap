<#
.SYNOPSIS
  Builds and packages the Yap Windows x64 installer (NSIS + zip + latest.yml + blockmap).

.DESCRIPTION
  Runs a clean, reproducible Windows build without requiring administrator privileges:
    1. Verifies Node.js 22+ and locates MSVC (cl.exe) via vswhere if not already on PATH
    2. Installs dependencies with `npm ci` (unless -SkipInstall is passed)
    3. Runs TypeScript typecheck, builds the Electron app, and compiles windows/YapHelper.cpp
    4. Packages release/Yap-<version>-setup.exe, blockmap, zip, and latest.yml
    5. Prints artifact paths, byte sizes, and SHA-256 checksums

.PARAMETER SkipInstall
  Skip `npm ci` when dependencies are already installed.
#>
[CmdletBinding()]
param(
  [switch]$SkipInstall
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Invoke-Step {
  param(
    [Parameter(Mandatory = $true)][string]$Label,
    [Parameter(Mandatory = $true)][scriptblock]$Action
  )
  Write-Host "`n==> $Label" -ForegroundColor Cyan
  $global:LASTEXITCODE = 0
  & $Action
  if ($LASTEXITCODE -ne 0) {
    throw "Step failed ($Label) with exit code $LASTEXITCODE."
  }
}

function Ensure-NodeVersion {
  $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
  if (-not $nodeCmd) {
    throw 'Node.js 22 or newer is required, but `node` was not found on PATH.'
  }
  $versionText = (& node -p "process.versions.node").Trim()
  $major = [int]($versionText.Split('.')[0])
  if ($major -lt 22) {
    throw "Node.js 22+ is required (found v$versionText)."
  }
  Write-Host "Using Node.js v$versionText ($($nodeCmd.Source))"
}

function Import-MsvcEnvironment {
  $cl = Get-Command cl.exe -ErrorAction SilentlyContinue
  if ($cl) {
    Write-Host "Using cl.exe already on PATH ($($cl.Source))"
    return
  }

  $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
  if (-not (Test-Path -LiteralPath $vswhere)) {
    throw 'cl.exe not found on PATH and vswhere.exe was not found. Install Visual Studio Build Tools with the "Desktop development with C++" workload.'
  }

  $vsPath = (& $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath | Select-Object -First 1)
  if (-not $vsPath) {
    throw 'Visual Studio Build Tools with the C++ x64 workload (Microsoft.VisualStudio.Component.VC.Tools.x86.x64) was not found.'
  }
  $vsPath = $vsPath.Trim()

  $vcvars = Join-Path $vsPath 'VC\Auxiliary\Build\vcvars64.bat'
  if (-not (Test-Path -LiteralPath $vcvars)) {
    throw "Expected MSVC environment script at $vcvars, but it does not exist."
  }

  Write-Host "Importing MSVC x64 environment from $vcvars"
  $envLines = & cmd.exe /d /s /c "`"$vcvars`" >nul && set"
  if ($LASTEXITCODE -ne 0) {
    throw "Failed to initialize MSVC environment via $vcvars (exit code $LASTEXITCODE)."
  }

  foreach ($line in $envLines) {
    $idx = $line.IndexOf('=')
    if ($idx -gt 0) {
      $name = $line.Substring(0, $idx)
      $value = $line.Substring($idx + 1)
      [System.Environment]::SetEnvironmentVariable($name, $value, 'Process')
    }
  }

  $cl = Get-Command cl.exe -ErrorAction SilentlyContinue
  if (-not $cl) {
    throw 'MSVC environment was imported, but cl.exe is still not on PATH.'
  }
  Write-Host "Using cl.exe ($($cl.Source))"
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Push-Location $repoRoot
try {
  Ensure-NodeVersion
  Import-MsvcEnvironment

  $pkg = Get-Content -LiteralPath (Join-Path $repoRoot 'package.json') -Raw | ConvertFrom-Json
  $version = [string]$pkg.version
  if (-not $version) {
    throw 'Could not determine version from package.json.'
  }
  Write-Host "Building Yap v$version for Windows x64 in $repoRoot"

  if (-not $SkipInstall) {
    Invoke-Step 'Install dependencies (npm ci)' {
      & npm ci
    }
  } else {
    Write-Host "`n==> Skipping npm ci (-SkipInstall)" -ForegroundColor Yellow
  }

  Invoke-Step 'Typecheck' {
    & npm run typecheck
  }

  Invoke-Step 'Build Electron bundles' {
    & npm run build
  }

  Invoke-Step 'Compile Windows native helper (MSVC)' {
    & npm run build:native
  }

  $helperPath = Join-Path $repoRoot 'build\native\yap-helper.exe'
  if (-not (Test-Path -LiteralPath $helperPath)) {
    throw "Expected compiled helper at $helperPath, but it was not created."
  }

  $releaseDir = Join-Path $repoRoot 'release'
  if (Test-Path -LiteralPath $releaseDir) {
    Write-Host "`n==> Cleaning previous Windows build outputs in release/" -ForegroundColor Cyan
    $stalePatterns = @(
      'Yap-*-setup.exe',
      'Yap-*-setup.exe.blockmap',
      'Yap-*-win.zip',
      'latest.yml',
      'builder-debug.yml',
      'builder-effective-config.yaml'
    )
    foreach ($pattern in $stalePatterns) {
      Get-ChildItem -Path $releaseDir -Filter $pattern -File -ErrorAction SilentlyContinue | Remove-Item -Force
    }
    $unpackedDir = Join-Path $releaseDir 'win-unpacked'
    if (Test-Path -LiteralPath $unpackedDir) {
      Remove-Item -LiteralPath $unpackedDir -Recurse -Force
    }
  }

  Invoke-Step 'Package Windows NSIS installer and ZIP (electron-builder)' {
    & npx electron-builder --win --x64 --publish never
  }

  $expectedFiles = @(
    "Yap-$version-setup.exe",
    "Yap-$version-setup.exe.blockmap",
    "Yap-$version-win.zip",
    'latest.yml'
  )

  $resolvedArtifacts = @()
  foreach ($name in $expectedFiles) {
    $fullPath = Join-Path $releaseDir $name
    if (-not (Test-Path -LiteralPath $fullPath)) {
      throw "Expected Windows artifact missing: $fullPath"
    }
    $resolvedArtifacts += (Get-Item -LiteralPath $fullPath)
  }

  $latestYml = Get-Content -LiteralPath (Join-Path $releaseDir 'latest.yml') -Raw
  $expectedExe = "Yap-$version-setup.exe"
  if ($latestYml -notmatch [regex]::Escape($expectedExe)) {
    throw "release/latest.yml does not reference $expectedExe."
  }

  Write-Host "`n==> Windows artifacts (SHA-256)" -ForegroundColor Green
  foreach ($item in $resolvedArtifacts) {
    $hash = (Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    Write-Host ("{0}  {1}  ({2:N0} bytes)" -f $hash, $item.FullName, $item.Length)
  }
} finally {
  Pop-Location
}
