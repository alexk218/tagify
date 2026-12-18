# Regression tests for Install-Tagify-Full.ps1 that run anywhere PowerShell 7 runs (pwsh on macOS/Linux too).
# They load the script's functions without running Main, and fake downloads, so nothing touches the network.
# Run with: pwsh scripts/release/test-windows-spicetify-update.ps1
$ErrorActionPreference = 'Stop'
$scriptPath = Join-Path $PSScriptRoot '../install/Install-Tagify-Full.ps1'
$failures = 0
function Check([bool]$condition, [string]$name) {
    if ($condition) { Write-Host "PASS $name" } else { Write-Host "FAIL $name"; $script:failures++ }
}

# Define every top-level function of the setup script in this scope, but none of its statements (Main stays unrun).
$ast = [System.Management.Automation.Language.Parser]::ParseFile($scriptPath, [ref]$null, [ref]$null)
foreach ($fn in $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Parent -eq $ast.EndBlock }, $true)) {
    . ([scriptblock]::Create($fn.Extent.Text))
}

$root = Join-Path ([System.IO.Path]::GetTempPath()) "tagify-setup-test-$PID"
try {
    # Windows folders the script reads, inside a throwaway folder.
    $env:LOCALAPPDATA = Join-Path $root 'Local'
    $env:APPDATA = Join-Path $root 'Roaming'
    $env:USERPROFILE = Join-Path $root 'Profile'
    $env:PROCESSOR_ARCHITECTURE = 'AMD64'
    New-Item -ItemType Directory -Force -Path $env:LOCALAPPDATA, $env:APPDATA, $env:USERPROFILE | Out-Null
    $spicetifyFolderPath = Join-Path $env:LOCALAPPDATA 'spicetify'
    $spicetifyOldFolderPath = Join-Path $env:USERPROFILE 'spicetify-cli'
    $script:SETUP_TEMP = Join-Path $env:LOCALAPPDATA 'Tagify\Setup'
    $script:CURRENT_STEP = 'environment'
    $script:FAILURE_STEPS = @('spicetify_install')
    function Write-Log { }
    function Write-UserProgress { }
    function Get-LatestSpicetifyReleaseInfo { @{ Version = '2.46.7' } }
    function Invoke-WebRequest { param($Uri, $OutFile, [switch]$UseBasicParsing) Set-Content -LiteralPath $OutFile -Value 'zip' }
    function Expand-ZipFile { param($ZipPath, $Destination)
        New-Item -ItemType Directory -Force -Path $Destination | Out-Null
        Set-Content -LiteralPath (Join-Path $Destination 'spicetify.exe') -Value 'new'
    }

    # 2026-12: Windows installs failed on the first try when an older Spicetify lived outside the standard
    # folder (an older installer's %USERPROFILE%\.spicetify, spicetify-cli or %APPDATA%\spicetify, or anywhere on PATH).
    # The Manager passes that copy in TAGIFY_SPICETIFY_PATH; setup installed the latest Spicetify into
    # %LOCALAPPDATA%\spicetify but kept running the old copy for the rest of setup, so applying Tagify failed.
    # A second try worked because the Manager then found the new copy first.
    $legacy = Join-Path $env:USERPROFILE '.spicetify'
    New-Item -ItemType Directory -Force -Path $legacy | Out-Null
    $legacyExe = Join-Path $legacy 'spicetify.exe'
    Set-Content -LiteralPath $legacyExe -Value 'old'
    $env:TAGIFY_SPICETIFY_PATH = $legacyExe
    $env:TAGIFY_SPICETIFY_MANAGER = $null
    Check ((Get-SpicetifyPath) -eq $legacyExe) 'Before updating, setup uses the Spicetify the Manager found'

    $savedUserPath = [Environment]::GetEnvironmentVariable('PATH', 'User')
    try { Install-SpicetifyCore } finally {
        # Install-SpicetifyCore saves the user PATH; on Windows put it back so the test leaves no trace.
        if ($IsWindows) { [Environment]::SetEnvironmentVariable('PATH', $savedUserPath, 'User') }
    }
    $installed = Join-Path $spicetifyFolderPath 'spicetify.exe'
    Check ((Get-SpicetifyPath) -eq $installed) 'After installing the latest Spicetify, the rest of setup uses that new copy'
    Check ((Get-Content -LiteralPath (Get-SpicetifyPath) -Raw).Trim() -eq 'new') 'The copy setup runs is the one it just installed'
    Check ($env:PATH.Split(';')[0] -eq $spicetifyFolderPath) 'The new Spicetify folder comes first on this run''s PATH'

    # A package manager's copy is never replaced, so setup keeps using it.
    $scoopExe = Join-Path $env:USERPROFILE 'scoop\apps\spicetify-cli\current\spicetify.exe'
    New-Item -ItemType Directory -Force -Path (Split-Path $scoopExe) | Out-Null
    Set-Content -LiteralPath $scoopExe -Value 'scoop'
    $env:TAGIFY_SPICETIFY_PATH = $scoopExe
    $env:TAGIFY_SPICETIFY_MANAGER = 'Scoop'
    Check ((Get-SpicetifyPath) -eq $scoopExe) 'A package-managed Spicetify passed by the Manager is used as is'
}
finally {
    Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
    $env:TAGIFY_SPICETIFY_PATH = $null
    $env:TAGIFY_SPICETIFY_MANAGER = $null
}

if ($failures -gt 0) { Write-Host "$failures check(s) failed"; exit 1 }
Write-Host 'All checks passed'
