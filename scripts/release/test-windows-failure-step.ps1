# Forces one setup failure per step and checks the single "FAILURE_STEP: <step>" line Tagify Manager
# reads for its install statistics. Runs the real Main and failure handlers; only Windows, network and
# Spicetify calls are replaced. Run with: pwsh scripts/release/test-windows-failure-step.ps1
$ErrorActionPreference = 'Stop'
$scriptPath = Join-Path $PSScriptRoot '../install/Install-Tagify-Full.ps1'
$source = [IO.File]::ReadAllText($scriptPath)
$tokens = $null; $errors = $null
[void][System.Management.Automation.Language.Parser]::ParseInput($source, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw ($errors | Out-String) }
if ($source -notmatch '\r?\nMain\s*$') { throw 'Setup script no longer ends with its Main call' }
$definitions = $source -replace '\r?\nMain\s*$', "`n"
$root = Join-Path ([IO.Path]::GetTempPath()) ("tagify-failure-step-" + [guid]::NewGuid())
$failures = @()

function Check([bool]$ok, [string]$message) { if (-not $ok) { $script:failures += $message } }

function Invoke-Case {
    param([string]$Name, [scriptblock]$Arrange)

    $case = Join-Path $root $Name
    New-Item -ItemType Directory -Path (Join-Path $case 'Spotify') -Force | Out-Null
    $env:LOCALAPPDATA = $case; $env:USERPROFILE = $case; $env:APPDATA = $case
    Invoke-Expression $definitions
    $script:LOG_FILE = Join-Path $case 'setup.log'
    $real = @{ 'Get-SystemState' = ${function:Get-SystemState}; 'Download-TagifyRelease' = ${function:Download-TagifyRelease} }

    # Defaults: a normal account, GitHub reachable, Spicetify installed, Tagify not yet installed.
    function Initialize-Logging {}
    function Write-Log { param($Message, $ForegroundColor) }
    function Show-Notification {}
    function Cleanup-TempFiles {}
    function Start-Sleep {}
    function Get-ElevationState { @{ IsAdmin = $false } }
    function Invoke-RestMethod { [pscustomobject]@{ resources = [pscustomobject]@{ core = [pscustomobject]@{ remaining = 60; limit = 60; reset = 0 } } } }
    function Get-Process { }
    function Get-SystemState {
        Set-SetupStep 'state_check'
        @{ TagifyInstalled = $false; LatestTagifyVersion = '9.9.9'; TagifyDownloadUrl = 'https://example.invalid/tagify.zip'
            SpicetifyState = @{ IsInstalled = $true; NeedsUpdate = $false } }
    }
    function Invoke-Spicetify { param($Arguments) @{ Success = $true; Output = ''; Error = '' } }
    function Get-SpicetifyPath { 'spicetify' }
    $config = Join-Path $case 'config-xpui.ini'
    [IO.File]::WriteAllText($config, "custom_apps = tagify`n")
    function Get-SpicetifyConfigPath { $config }
    function Get-SpicetifyCustomAppsDirectory { Join-Path $case 'CustomApps' }
    function Download-TagifyRelease {
        param($DownloadUrl)
        Set-SetupStep 'tagify_download'
        $temp = Join-Path $case 'download'
        New-Item -ItemType Directory -Path (Join-Path $temp 'tagify') -Force | Out-Null
        [IO.File]::WriteAllText((Join-Path $temp 'tagify/extension.js'), "// tagify`n")
        return $temp
    }
    function Get-InstalledTagifyVersion { '9.9.9' }

    . $Arrange

    $lines = @(Main 6>&1 | ForEach-Object { "$_" } | Where-Object { $_ -like 'FAILURE_STEP:*' })
    return [pscustomobject]@{ Lines = $lines; ExitCode = $global:TAGIFY_INSTALL_EXIT_CODE }
}

$cases = [ordered]@{
    # Raw errors without Write-ErrorAndExit fall back to the step that was running.
    environment       = { function Test-Paths { throw 'path test failed' } }
    permissions       = { function Get-ElevationState { @{ IsAdmin = $true; Unavoidable = $false; AccountName = 'PC\a'; DesktopAccountName = 'PC\a' } } }
    github_access     = { function Invoke-RestMethod { throw [System.Net.WebException]::new('offline') } }
    spotify_check     = { Remove-Item -LiteralPath (Join-Path $case 'Spotify') -Recurse -Force }
    state_check       = {
        Set-Item Function:\Get-SystemState $real['Get-SystemState']
        function Get-InstalledTagifyVersion { throw 'unreadable state' }
    }
    spotify_stop      = { function Get-Process { throw 'process list unavailable' } }
    spicetify_install = {
        function Get-SystemState { @{ TagifyInstalled = $true; TagifyUpdateAvailable = $false; SpicetifyState = @{ IsInstalled = $false } } }
        function Get-LatestSpicetifyReleaseInfo { throw 'release lookup failed' }
    }
    tagify_download   = {
        Set-Item Function:\Download-TagifyRelease $real['Download-TagifyRelease']
        function Invoke-GitHubApi { throw 'release lookup failed' }
    }
    tagify_install    = {
        function Download-TagifyRelease { param($DownloadUrl) $temp = Join-Path $case 'empty'; New-Item -ItemType Directory -Path $temp -Force | Out-Null; $temp }
    }
    spicetify_config  = { function Get-SpicetifyConfigPath { $null } }
    apply             = { function Invoke-Spicetify { param($Arguments) @{ Success = $false; Output = 'error'; Error = 'patch failed' } } }
    verification      = { function Get-InstalledTagifyVersion { $null } }
}

try {
    foreach ($step in $cases.Keys) {
        $result = Invoke-Case $step $cases[$step]
        Check ($result.ExitCode -eq 1) "$step case did not fail setup"
        Check (($result.Lines -join '|') -ceq "FAILURE_STEP: $step") "$step case reported '$($result.Lines -join '|')'"
    }

    # A Spotify that needs reinstalling is reported where it is detected, during apply.
    $result = Invoke-Case 'spotify_reinstall' { function Invoke-Spicetify { param($Arguments) @{ Success = $false; Output = 'Spotify cannot be backed up at this state'; Error = '' } } }
    Check (($result.Lines -join '|') -ceq 'FAILURE_STEP: spotify_check') "Spotify reinstall reported '$($result.Lines -join '|')'"

    # The first failure wins: apply failing inside the Spicetify config step stays apply.
    $result = Invoke-Case 'nested_apply' {
        # The first apply succeeds; the Spicetify config is missing, and the apply it retries fails.
        function Get-SpicetifyConfigPath { $null }
        $script:spicetifyCalls = 0
        function Invoke-Spicetify { param($Arguments) $script:spicetifyCalls++; @{ Success = $script:spicetifyCalls -eq 1; Output = 'error'; Error = 'patch failed' } }
    }
    Check (($result.Lines -join '|') -ceq 'FAILURE_STEP: apply') "Nested apply reported '$($result.Lines -join '|')'"

    # A step name outside the fixed list never leaves the script.
    $result = Invoke-Case 'unlisted_step' { function Test-Paths { Write-ErrorAndExit 'C:\Users\someone\path' -Step 'C:\Users\someone' } }
    Check (($result.Lines -join '|') -ceq 'FAILURE_STEP: environment') "Unlisted step reported '$($result.Lines -join '|')'"

    $result = Invoke-Case 'success' {}
    Check ($result.ExitCode -eq 0 -and $result.Lines.Count -eq 0) "Successful setup reported '$($result.Lines -join '|')'"

    # Every Write-ErrorAndExit call names a step from the fixed list.
    $calls = [regex]::Matches($source, '(?m)^(?!\s*function).*Write-ErrorAndExit\b.*$')
    foreach ($call in $calls) {
        if ($call.Value -notmatch '-Step (\w+)' -or ($Matches[1] -cnotin @('environment', 'permissions', 'github_access', 'spotify_check', 'state_check', 'spotify_stop', 'spicetify_install', 'tagify_download', 'tagify_install', 'spicetify_config', 'apply', 'verification'))) {
            $script:failures += "Write-ErrorAndExit without a listed step: $($call.Value.Trim())"
        }
    }
}
finally {
    Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
}

if ($failures.Count) { throw ($failures -join "`n") }
"PASS: $($cases.Count) failure steps, nested failure, unlisted step, success and $($calls.Count) call sites"
