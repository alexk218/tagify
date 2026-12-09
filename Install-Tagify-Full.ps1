<#
.SYNOPSIS
    Tagify Installer for Windows - Full installation of Spicetify & Tagify

.VERSION
    1.0.36

.DESCRIPTION
    Automates installation and updates for Spicetify CLI and Tagify custom app.
#>

$SCRIPT_VERSION = "1.0.37"

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

#region Variables
$REPO_OWNER = "alexk218"
$REPO_NAME = "tagify"
$script:LOG_DIR = ""
$script:LOG_FILE = ""
$script:USER_LOG = ""
$script:INSTALLATION_FAILED = $false
$script:INSTALLATION_ACTION = "Unknown"
$script:INSTALL_START_TIME = $null
# Coarse setup steps for Tagify Manager's install statistics (failure_step). A fixed list: never a
# path, user name or error text. On failure setup prints one "FAILURE_STEP: <step>" line, which the
# Manager reads like the "PROGRESS:" lines. Keep in sync with InstallerAnalytics.ScriptFailureSteps.
$script:FAILURE_STEPS = @('environment', 'permissions', 'github_access', 'spotify_check', 'state_check', 'spotify_stop', 'spicetify_install', 'tagify_download', 'tagify_install', 'spicetify_config', 'apply', 'verification')
# The step running now; used when something fails without naming its step.
$script:CURRENT_STEP = 'environment'
$script:FAILURE_STEP = $null
# GitHub's API allows 60 unsigned requests an hour per internet address. Each run reads the two
# release records once and reuses them; the rate-limit message is kept so later steps can show it.
$script:GITHUB_API_CACHE = @{}
$script:GITHUB_RATE_LIMIT_MESSAGE = $null
# Set when Windows runs every program as administrator (UAC off, built-in Administrator account).
$script:SPICETIFY_BYPASS_ADMIN = $false
$script:TAGIFY_RELEASE_URL = "https://api.github.com/repos/$REPO_OWNER/$REPO_NAME/releases/latest"
$script:SPICETIFY_RELEASE_URL = 'https://api.github.com/repos/spicetify/cli/releases/latest'
$spicetifyFolderPath = "$env:LOCALAPPDATA\spicetify"
$spicetifyOldFolderPath = "$HOME\spicetify-cli"
# Windows can give TEMP as an 8.3 short path such as C:\Users\HOMEPC~1\... when the user name has a space.
# Windows PowerShell's archive and wildcard commands fail on it ("An object at the specified path
# C:\Users\HOMEPC~1 does not exist"), so setup keeps its downloads in a full-length folder of its own.
$localAppData = [Environment]::GetFolderPath('LocalApplicationData')
if (-not $localAppData) { $localAppData = $env:LOCALAPPDATA }
$script:SETUP_TEMP = Join-Path $localAppData 'Tagify\Setup'

# Status code for C# host to read
$global:TAGIFY_INSTALL_EXIT_CODE = 0
$global:TAGIFY_INSTALL_ERROR_MESSAGE = ""

# Installer version - passed from C#
$INSTALLER_VERSION = if ($env:TAGIFY_INSTALLER_VERSION) { $env:TAGIFY_INSTALLER_VERSION } else { "Unknown" }
#endregion Variables

#region Logging
function Initialize-Logging {
    # Use centralized log directory
    $timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
    $script:LOG_DIR = "$env:LOCALAPPDATA\Tagify\Logs"
    $script:LOG_FILE = "$script:LOG_DIR\install_$timestamp.log"

    if (-not (Test-Path $script:LOG_DIR)) {
        New-Item -ItemType Directory -Path $script:LOG_DIR -Force | Out-Null
    }
    
    $script:INSTALL_START_TIME = Get-Date
    
    "==========================================" | Out-File -FilePath $script:LOG_FILE -Encoding UTF8
    "Tagify Installer Diagnostic Log" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    "==========================================" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    "" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    
    "Timestamp: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    "" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    
    "APPLICATION VERSIONS:" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    "  Installer Version: $INSTALLER_VERSION" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    "  Script Version: $SCRIPT_VERSION" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    "" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    
    "SYSTEM INFORMATION:" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    try {
        $os = Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue
        if ($os) {
            "  OS: $($os.Caption) (Build $($os.BuildNumber))" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
            "  OS Version: $($os.Version)" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
            
            # Calculate available disk space
            $systemDrive = $env:SystemDrive
            $disk = Get-PSDrive -Name $systemDrive.TrimEnd(':') -ErrorAction SilentlyContinue
            if ($disk) {
                $freeGB = [math]::Round($disk.Free / 1GB, 2)
                "  Available Disk Space: $freeGB GB" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
            }
        }
    }
    catch {
        "  OS: Unknown (Error: $_)" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    }
    
    "  PowerShell Version: $($PSVersionTable.PSVersion)" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    "  Architecture: $env:PROCESSOR_ARCHITECTURE" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    
    try {
        $currentUser = [Security.Principal.WindowsIdentity]::GetCurrent()
        $principal = New-Object Security.Principal.WindowsPrincipal($currentUser)
        $isAdmin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
        "  Running as Administrator: $isAdmin" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    }
    catch {
        "  User Context: Unknown" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    }
    "" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    
    "SPOTIFY INFORMATION:" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    try {
        $spotifyVersion = Get-SpotifyVersion
        "  Spotify Version: $spotifyVersion" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
        
        $spotifyPath = "$env:APPDATA\Spotify"
        if (Test-Path $spotifyPath) {
            "  Spotify Path: $spotifyPath" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
            "  Spotify Installed: Yes" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
        }
        else {
            "  Spotify Installed: No" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
        }
    }
    catch {
        "  Spotify Version: Error detecting ($_)" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    }
    "" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    
    "SPICETIFY INFORMATION:" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    try {
        $spicetifyExe = Get-SpicetifyPath
        if ($spicetifyExe) {
            $currentSpicetifyVersion = Get-SpicetifyVersion
            "  Current Version: $currentSpicetifyVersion" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
            "  Executable Path: $spicetifyExe" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
            
            $configPath = Get-SpicetifyConfigPath
            if ($configPath -and (Test-Path $configPath)) {
                "  Config Found: Yes ($configPath)" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
            }
            else {
                "  Config Found: No" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
            }
        }
        else {
            "  Current Version: Not installed" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
        }
        
        # Get latest available version
        try {
            $latestSpicetifyRelease = Get-LatestSpicetifyReleaseInfo -TimeoutSec 5
            $latestSpicetifyVersion = $latestSpicetifyRelease.Version
            "  Latest Version: $latestSpicetifyVersion" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
        }
        catch {
            "  Latest Version: Unable to fetch" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
        }
    }
    catch {
        "  Spicetify: Error detecting ($_)" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    }
    "" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    
    "TAGIFY INFORMATION:" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    try {
        $currentTagifyVersion = Get-InstalledTagifyVersion
        if ($currentTagifyVersion) {
            "  Current Version: $currentTagifyVersion" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
        }
        else {
            "  Current Version: Not installed" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
        }
        
        # Get latest available version
        $latestTagifyInfo = Get-LatestTagifyVersion
        if ($latestTagifyInfo.Success) {
            "  Latest Version: $($latestTagifyInfo.Version)" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
        }
        else {
            "  Latest Version: Unable to fetch" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
        }
    }
    catch {
        "  Tagify: Error detecting ($_)" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    }
    "" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    
    "NETWORK CONNECTIVITY:" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    try {
        $githubTest = Test-Connection -ComputerName "api.github.com" -Count 1 -Quiet -ErrorAction SilentlyContinue
        "  GitHub API: $(if ($githubTest) { 'Reachable' } else { 'Unreachable' })" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    }
    catch {
        "  GitHub API: Unknown" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    }
    "" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    
    "INSTALLATION HISTORY:" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    try {
        $existingLogs = Get-ChildItem $script:LOG_DIR -Filter "install_*.log" -ErrorAction SilentlyContinue | 
        Sort-Object CreationTime -Descending
        
        if ($existingLogs.Count -gt 0) {
            "  Previous Installations: $($existingLogs.Count) log file(s) found" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
            
            # Check for recent failures
            $recentLogs = $existingLogs | Select-Object -First 5
            $failureCount = 0
            foreach ($log in $recentLogs) {
                $content = Get-Content $log.FullName -Raw -ErrorAction SilentlyContinue
                if ($content -and $content -match "RESULT: FAILED") {
                    $failureCount++
                }
            }
            
            if ($failureCount -gt 0) {
                "  Recent Failures: $failureCount of last $($recentLogs.Count) attempts failed" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
            }
            else {
                "  Recent Failures: None" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
            }
        }
        else {
            "  Previous Installations: None (first installation)" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
        }
    }
    catch {
        "  Installation History: Unable to read" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    }
    "" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    
    "==========================================" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    "INSTALLATION LOG:" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    "==========================================" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    "" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
    
    Cleanup-OldLogs
}

function Cleanup-OldLogs {
    try {
        $maxLogs = 10
        $logs = Get-ChildItem $script:LOG_DIR -Filter "install_*.log" -ErrorAction SilentlyContinue | 
        Sort-Object CreationTime -Descending
        
        if ($logs.Count -gt $maxLogs) {
            $logsToRemove = $logs | Select-Object -Skip $maxLogs
            foreach ($log in $logsToRemove) {
                Remove-Item -Path $log.FullName -Force -ErrorAction SilentlyContinue
            }
            Write-Log "Cleaned up $($logsToRemove.Count) old log file(s)" -ForegroundColor DarkGray
        }
    }
    catch {
        # Silently fail - don't break installation over log cleanup
        Write-Log "Could not clean up old logs: $_" -ForegroundColor DarkGray
    }
}

function Write-Log {
    param(
        [string]$Message, 
        [System.ConsoleColor]$ForegroundColor = [System.ConsoleColor]::White
    )

    $timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    $logMessage = "[$timestamp] $Message"
    Write-Host $logMessage -ForegroundColor $ForegroundColor
    $logMessage | Out-File -FilePath $LOG_FILE -Append -Encoding UTF8
}


function Set-SetupStep {
    param([string]$Step)
    if ($script:FAILURE_STEPS -contains $Step) { $script:CURRENT_STEP = $Step }
}

function Write-FailureStep {
    # One line per run, in the same form as PROGRESS; the step comes from the fixed list only.
    $step = if ($script:FAILURE_STEP) { $script:FAILURE_STEP } else { $script:CURRENT_STEP }
    if ($script:FAILURE_STEPS -cnotcontains $step) { $step = 'unknown' }
    Write-Information "FAILURE_STEP: $step" -InformationAction Continue
}

function Write-ErrorAndExit {
    param(
        [string]$Message,
        # One of $script:FAILURE_STEPS; anything else falls back to the step running now.
        [string]$Step
    )

    # Report the first, most specific failure once; outer handlers that catch the stop rethrow it.
    if (-not $script:INSTALLATION_FAILED) {
        $script:INSTALLATION_FAILED = $true
        $script:FAILURE_STEP = if ($script:FAILURE_STEPS -ccontains $Step) { $Step } else { $script:CURRENT_STEP }
        $global:TAGIFY_INSTALL_EXIT_CODE = 1
        $global:TAGIFY_INSTALL_ERROR_MESSAGE = $Message

        Write-Log "ERROR: $Message" -ForegroundColor Red
        Write-Log "==========================================" -ForegroundColor Red
        Write-Log "Operation failed! See error above." -ForegroundColor Red
        Write-Log "==========================================" -ForegroundColor Red

        Show-Notification "Tagify Installer - Error" "Error: $Message"
    }

    # Stop here: later steps must never report success after a failure. Main finalizes the log.
    throw $global:TAGIFY_INSTALL_ERROR_MESSAGE
}

function Show-Notification {
    param([string]$Title, [string]$Message)
    
    try {
        Add-Type -AssemblyName System.Windows.Forms
        $notification = New-Object System.Windows.Forms.NotifyIcon
        $notification.Icon = [System.Drawing.SystemIcons]::Information
        $notification.BalloonTipTitle = $Title
        $notification.BalloonTipText = $Message
        $notification.Visible = $true
        $notification.ShowBalloonTip(3000)
        Start-Sleep -Seconds 1
        $notification.Dispose()
    }
    catch {
        Write-Log "Could not show notification: $_"
    }
}

function Write-UserProgress {
    param([string]$Message)
    # Send to Information stream (captured by C#)
    Write-Information "PROGRESS: $Message" -InformationAction Continue
    
    # Also log to file
    Write-Log $Message -ForegroundColor Cyan
}

function Finalize-Log {
    param([int]$ExitCode = 0)
    
    Write-Log "Finalizing log file..." -ForegroundColor DarkMagenta
    
    # Calculate installation duration
    if ($script:INSTALL_START_TIME) {
        $duration = (Get-Date) - $script:INSTALL_START_TIME
        $durationText = "{0:mm}m {0:ss}s" -f $duration
    }
    else {
        $durationText = "Unknown"
    }
    
    try {
        "" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
        "==========================================" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
        "INSTALLATION SUMMARY:" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
        "==========================================" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
        
        if ($ExitCode -eq 0 -and -not $script:INSTALLATION_FAILED) {
            "RESULT: SUCCESS" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
            "Duration: $durationText" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
            "Completed: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
            "" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
            "Operation completed successfully." | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
            $global:TAGIFY_INSTALL_EXIT_CODE = 0
            $global:TAGIFY_INSTALL_ERROR_MESSAGE = ""
        }
        else {
            "RESULT: FAILED" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
            "Duration: $durationText" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
            "Failed at: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
            
            if ($global:TAGIFY_INSTALL_ERROR_MESSAGE) {
                "" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
                "Error: $global:TAGIFY_INSTALL_ERROR_MESSAGE" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
            }
            
            "" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
            "Operation FAILED. See errors above." | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
            $global:TAGIFY_INSTALL_EXIT_CODE = 1
            
            if ([string]::IsNullOrEmpty($global:TAGIFY_INSTALL_ERROR_MESSAGE)) {
                $global:TAGIFY_INSTALL_ERROR_MESSAGE = "Installation failed. Check log for details."
            }
        }
        
        "==========================================" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
        "Log file: $script:LOG_FILE" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
        "==========================================" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8
        
        Write-Log "Log file saved to: $script:LOG_FILE" -ForegroundColor Cyan
        Write-Log "Installation duration: $durationText" -ForegroundColor Cyan
    }
    catch {
        Write-Log "Could not finalize log: $_" -ForegroundColor Red
        $global:TAGIFY_INSTALL_EXIT_CODE = 1
        $global:TAGIFY_INSTALL_ERROR_MESSAGE = "Log file finalization failed: $_"
    }
}

function Cleanup-TempFiles {
    Write-Log "Cleaning up temporary files..." -ForegroundColor DarkMagenta
    # Earlier setups downloaded into TEMP, so clear leftovers there too. Leftovers never stop setup.
    foreach ($root in @($script:SETUP_TEMP, [System.IO.Path]::GetTempPath())) {
        try {
            if (-not (Test-Path -LiteralPath $root)) { continue }
            Get-ChildItem -LiteralPath $root -Force -ErrorAction SilentlyContinue |
                Where-Object { $_.Name -like 'tagify-download-*' -or $_.Name -like 'spicetify-install-*' -or $_.Name -like 'spicetify-download-*' } |
                ForEach-Object { Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }
        }
        catch {
            Write-Log "Some temporary files in $root could not be removed: $_"
        }
    }
    Write-Log "Cleanup complete"
}

# Expand-Archive resolves paths through PowerShell's provider, which fails on 8.3 short paths.
# .NET reads the same archive directly into an empty folder.
function Expand-ZipFile {
    param(
        [Parameter(Mandatory = $true)][string]$ZipPath,
        [Parameter(Mandatory = $true)][string]$Destination
    )
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [System.IO.Directory]::CreateDirectory($Destination) | Out-Null
    [System.IO.Compression.ZipFile]::ExtractToDirectory($ZipPath, $Destination)
}
#endregion Logging

#region GitHub API
function Get-GitHubRateLimitMessage {
    param([Nullable[long]]$ResetEpoch)

    $when = "in up to an hour"
    if ($ResetEpoch) {
        $reset = [DateTimeOffset]::FromUnixTimeSeconds([long]$ResetEpoch).LocalDateTime
        $minutes = [math]::Max(1, [math]::Ceiling(($reset - (Get-Date)).TotalMinutes))
        $when = "after $($reset.ToString('t')) (about $minutes minute$(if ($minutes -ne 1) { 's' }))"
    }

    # One line: Tagify Manager shows only the line that follows "ERROR:".
    return "GitHub, where Tagify downloads from, is temporarily limiting your internet connection, so setup can't continue right now (your internet itself is working). GitHub allows 60 checks an hour per internet address, and shared connections like work, school, VPNs or some mobile networks, or several tries in a row, can use them up. Try again $when, or switch connections (turn off your VPN or use your phone's hotspot) and try again right away."
}

function Get-HttpErrorDetails {
    param($ErrorRecord)

    # Windows PowerShell 5.1 gives an HttpWebResponse; PowerShell 7 an HttpResponseMessage.
    $details = @{ HasResponse = $false; StatusCode = 0; Remaining = $null; Reset = $null; Body = "" }
    $response = $null
    try { $response = $ErrorRecord.Exception.Response } catch { }
    if ($response) {
        $details.HasResponse = $true
        try { $details.StatusCode = [int]$response.StatusCode } catch { }
        foreach ($name in 'X-RateLimit-Remaining', 'X-RateLimit-Reset') {
            $value = $null
            try {
                if ($response.Headers -is [System.Net.WebHeaderCollection]) { $value = $response.Headers[$name] }
                else { $values = $null; if ($response.Headers.TryGetValues($name, [ref]$values)) { $value = @($values)[0] } }
            }
            catch { }
            if ($value -match '^\d+$') {
                if ($name -eq 'X-RateLimit-Remaining') { $details.Remaining = [long]$value } else { $details.Reset = [long]$value }
            }
        }
    }
    try { if ($ErrorRecord.ErrorDetails -and $ErrorRecord.ErrorDetails.Message) { $details.Body = [string]$ErrorRecord.ErrorDetails.Message } } catch { }
    return $details
}

function Test-GitHubRateLimited {
    param($Details)

    return ($Details.StatusCode -eq 429 -or
        ($Details.StatusCode -eq 403 -and ($Details.Remaining -eq 0 -or $Details.Body -match 'rate limit')))
}

function Invoke-GitHubApi {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$Uri,
        [int]$TimeoutSec = 15
    )

    if ($script:GITHUB_API_CACHE.ContainsKey($Uri)) {
        return $script:GITHUB_API_CACHE[$Uri]
    }
    try {
        $result = Invoke-RestMethod -Uri $Uri -TimeoutSec $TimeoutSec
    }
    catch {
        $details = Get-HttpErrorDetails $_
        if (Test-GitHubRateLimited $details) {
            $script:GITHUB_RATE_LIMIT_MESSAGE = Get-GitHubRateLimitMessage -ResetEpoch $details.Reset
            Write-Log "GitHub rate limit reached for $Uri (HTTP $($details.StatusCode), resets at epoch $($details.Reset))"
            throw $script:GITHUB_RATE_LIMIT_MESSAGE
        }
        throw
    }
    $script:GITHUB_API_CACHE[$Uri] = $result
    return $result
}

# Confirms GitHub can be reached and that this connection has enough GitHub API requests left
# for setup. GitHub doesn't count /rate_limit requests against the limit.
function Test-GitHubAccess {
    [CmdletBinding()]
    param()

    $status = $null
    try {
        $status = Invoke-RestMethod -Uri 'https://api.github.com/rate_limit' -TimeoutSec 10
    }
    catch {
        $details = Get-HttpErrorDetails $_
        if (-not $details.HasResponse) {
            Write-Log "GitHub could not be reached: $_"
            Write-ErrorAndExit "Tagify setup couldn't reach GitHub (api.github.com), where Tagify downloads from. Check that you're connected to the internet. If you are, a firewall, antivirus, VPN or network filter may be blocking GitHub: allow github.com and api.github.com, or try another connection." -Step github_access
        }
        # GitHub answered, so the connection works; the release checks below report anything else.
        Write-Log "GitHub answered the connection check with HTTP $($details.StatusCode)"
        if (Test-GitHubRateLimited $details) {
            Write-ErrorAndExit (Get-GitHubRateLimitMessage -ResetEpoch $details.Reset) -Step github_access
        }
        return
    }

    $core = $status.resources.core
    Write-Log "Internet connection OK (GitHub API requests left this hour: $($core.remaining) of $($core.limit))"
    $needed = @($script:TAGIFY_RELEASE_URL, $script:SPICETIFY_RELEASE_URL | Where-Object { -not $script:GITHUB_API_CACHE.ContainsKey($_) }).Count
    if ($null -ne $core.remaining -and [long]$core.remaining -lt $needed) {
        Write-ErrorAndExit (Get-GitHubRateLimitMessage -ResetEpoch $core.reset) -Step github_access
    }
}
#endregion GitHub API

#region Prerequisites and Validation
function Test-Paths {
    Write-Log "=== DIAGNOSTIC TEST START ===" -ForegroundColor Cyan
    Write-Log "Testing basic path operations..."
    
    try {
        $testPath1 = "$env:LOCALAPPDATA\test"
        Write-Log "Test path 1: $testPath1"
        
        $testPath2 = Join-Path $env:USERPROFILE "test"
        Write-Log "Test path 2: $testPath2"
        
        $testPath3 = [System.IO.Path]::Combine($env:APPDATA, "test")
        Write-Log "Test path 3: $testPath3"
        
        Write-Log "All path tests passed" -ForegroundColor Green
    }
    catch {
        Write-Log "Path test FAILED: $_" -ForegroundColor Red
        Write-Log "This indicates environment variables are not accessible in PowerShell context"
        Write-Log "Environment configuration error: $_"
        Write-ErrorAndExit "Tagify setup couldn't find your Windows user folders. Restart your PC, then try again." -Step environment
    }
    Write-Log "=== DIAGNOSTIC TEST END ===" -ForegroundColor Cyan
}

function Get-ElevationState {
    <#
    .SYNOPSIS
        Says whether setup runs as administrator, and whether Windows leaves the person any other way to run it.
    .NOTES
        With User Account Control turned off, or on the built-in Administrator account (which Windows doesn't
        prompt for), every program the person opens runs as administrator, Spotify included. Telling them to
        open Tagify Manager "normally" can't work there, so setup runs Spicetify with --bypass-admin instead.
        Anywhere else, administrator rights came from "Run as administrator" (or a program that was), and
        Spicetify would patch Spotify from a different context than the one Spotify runs in.
    #>
    $state = @{
        IsAdmin            = $false
        Unavoidable        = $false
        Reason             = ''
        AccountName        = ''
        DesktopAccountName = ''
    }

    try {
        $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
        $principal = New-Object Security.Principal.WindowsPrincipal($identity)
        $state.IsAdmin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
        $state.AccountName = $identity.Name
    }
    catch {
        return $state
    }
    if (-not $state.IsAdmin) { return $state }

    $policy = $null
    try {
        $policy = Get-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System' -ErrorAction Stop
    }
    catch { }

    if ($policy -and ($policy.PSObject.Properties.Name -contains 'EnableLUA') -and [int]$policy.EnableLUA -eq 0) {
        $state.Unavoidable = $true
        $state.Reason = 'User Account Control is turned off, so every program runs as administrator'
    }
    elseif ($identity.User -and $identity.User.Value -match '-500$') {
        $filtered = $policy -and ($policy.PSObject.Properties.Name -contains 'FilterAdministratorToken') -and [int]$policy.FilterAdministratorToken -eq 1
        if (-not $filtered) {
            $state.Unavoidable = $true
            $state.Reason = "signed in to Windows' built-in Administrator account, where every program runs as administrator"
        }
    }

    # The account that owns the desktop (explorer.exe) is the one Spotify runs under.
    try {
        $explorer = Get-CimInstance -ClassName Win32_Process -Filter "Name = 'explorer.exe'" -ErrorAction Stop |
            Where-Object { $_.SessionId -eq (Get-Process -Id $PID).SessionId } |
            Select-Object -First 1
        if ($explorer) {
            $owner = Invoke-CimMethod -InputObject $explorer -MethodName GetOwner -ErrorAction Stop
            if ($owner -and $owner.User) {
                $state.DesktopAccountName = if ($owner.Domain) { "$($owner.Domain)\$($owner.User)" } else { $owner.User }
            }
        }
    }
    catch { }

    return $state
}

function Test-Elevation {
    $elevation = Get-ElevationState
    if (-not $elevation.IsAdmin) {
        Write-Log "Running as normal user (not Administrator)"
        return
    }

    Write-Log "Running as Administrator (account: $($elevation.AccountName); desktop account: $(if ($elevation.DesktopAccountName) { $elevation.DesktopAccountName } else { 'unknown' }))"

    # Tagify Manager shows only the line after "ERROR:", so each message below is one line.
    # Compare user names only: the domain part can be written differently for the same account.
    $runningUser = ($elevation.AccountName -split '\\')[-1]
    $desktopUser = ($elevation.DesktopAccountName -split '\\')[-1]
    if ($runningUser -and $desktopUser -and ($runningUser -ne $desktopUser)) {
        Write-ErrorAndExit "Tagify Manager is running as a different Windows account ($($elevation.AccountName)) than the one you're signed in to ($($elevation.DesktopAccountName)), so Tagify would be set up for the wrong account. Close Tagify Manager and open it again by double-clicking it, without 'Run as administrator' and without entering another account's password." -Step permissions
    }

    if ($elevation.Unavoidable) {
        Write-Log "Continuing as Administrator: $($elevation.Reason). Spotify runs as administrator here too, so Spicetify runs with --bypass-admin." -ForegroundColor Yellow
        $script:SPICETIFY_BYPASS_ADMIN = $true
        return
    }

    Write-ErrorAndExit "Tagify Manager was opened as administrator, and Spicetify can't set up Spotify that way. Close Tagify Manager and open it again by double-clicking it (not right-click > 'Run as administrator', and not from another program or installer that's running as administrator). If it keeps happening: right-click Tagify Manager > Properties > Compatibility, untick 'Run this program as an administrator', then click OK." -Step permissions
}

function Get-SpicetifyArguments {
    param([string[]]$Arguments)
    if ($script:SPICETIFY_BYPASS_ADMIN) { return @('--bypass-admin') + $Arguments }
    return $Arguments
}

function Test-Prerequisites {
    [CmdletBinding()]
    param()

    Write-Log "Checking prerequisites..." -ForegroundColor DarkMagenta

    # Check PowerShell version
    $PSMinVersion = [version]'5.1'
    if ($PSVersionTable.PSVersion -lt $PSMinVersion) {
        Write-ErrorAndExit "This PC needs a newer Windows PowerShell (5.1 or later, you have $($PSVersionTable.PSVersion)) before Tagify can be set up. Run Windows Update, then try again." -Step environment
    }
    Write-Log "PowerShell $($PSVersionTable.PSVersion) is compatible"
    
    Set-SetupStep 'permissions'
    Test-Elevation
    
    
    # Test internet connection
    Set-SetupStep 'github_access'
    Test-GitHubAccess

    # Check Spotify installation
    Set-SetupStep 'spotify_check'
    Write-Log "Verifying Spotify installation..."
    $spotifyPath = "$env:LOCALAPPDATA\Spotify"
    
    if (-not (Test-Path $spotifyPath)) {
        Write-Log "Spotify not found at: $spotifyPath"
        $storeSpotify = $null
        try { $storeSpotify = Get-AppxPackage -Name 'SpotifyAB.SpotifyMusic' -ErrorAction SilentlyContinue } catch { }
        if ($storeSpotify) {
            Write-ErrorAndExit "The Microsoft Store version of Spotify can't run Tagify. Uninstall it, download Spotify from spotify.com/download, open it and sign in, then try again. Your playlists and music come back as soon as you sign in." -Step spotify_check
        }
        Write-ErrorAndExit "Tagify works inside Spotify's desktop app. Download it from spotify.com/download, open it, sign in and leave it open for a minute, then try again." -Step spotify_check
    }
    
    Write-Log "Spotify found at: $spotifyPath"
    Write-Log "All prerequisites met"
}

function Test-SpicetifyState {
    [CmdletBinding()]
    param()
    
    $state = @{
        IsInstalled        = $false
        IsPatched          = $true
        HasBackup          = $true
        NeedsUpdate        = $false
        SpotifyVersion     = $null
        SpicetifyVersion   = $null
        ConfigExists       = $false
        BackupVersionMatch = $true
        ErrorDetails       = @()
        StatusOutput       = ""
    }
    
    try {
        # Check if Spicetify is installed
        $spicetifyExe = Get-SpicetifyPath
        if (-not $spicetifyExe) {
            # Spicetify not found, return uninstalled state
            $state.IsInstalled = $false
            $state.ErrorDetails += "Spicetify not found"
            return $state
        }
        
        $state.IsInstalled = $true
        $state.SpicetifyVersion = Get-SpicetifyVersion
        Write-Log "Spicetify version: $($state.SpicetifyVersion)"

        $configFile = Get-SpicetifyConfigPath
        if (Test-Path $configFile) {
            $state.ConfigExists = $true
        }

        # Check if Spicetify needs update
        try {
            $latestRelease = Get-LatestSpicetifyReleaseInfo -TimeoutSec 10
            $latestVersion = $latestRelease.Version
            $currentVersion = $state.SpicetifyVersion -replace 'spicetify version ', '' -replace 'v', ''
            
            if ([version]$latestVersion -gt [version]$currentVersion) {
                if (Test-SpicetifyPackageManaged $spicetifyExe) {
                    Write-Log "Spicetify $currentVersion is managed by a package manager; using it as installed (latest is $latestVersion)."
                }
                else {
                    $state.NeedsUpdate = $true
                    Write-Log "Spicetify update available: $currentVersion -> $latestVersion"
                }
            }
        }
        catch {
            Write-Log "Could not check for Spicetify updates: $_"
        }
    }
    catch {
        $state.ErrorDetails += "Spicetify not found or not functional: $_"
    }
    
    return $state
}
#endregion Prerequisites and Validation

#region Version Management
function Get-SpotifyVersion {
    try {
        # Method 1: Check Spotify.exe file version
        $spotifyExePath = "$env:APPDATA\Spotify\Spotify.exe"
        
        if (Test-Path $spotifyExePath) {
            $versionInfo = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($spotifyExePath)
            if ($versionInfo.FileVersion) {
                return $versionInfo.FileVersion
            }
        }
        
        # Method 2: Check prefs file
        $prefsPath = "$env:APPDATA\Spotify\prefs"
        if (Test-Path $prefsPath) {
            $prefs = Get-Content $prefsPath -Raw
            if ($prefs -match 'app\.last-launched-version="([\d.]+)') {
                # $matches[0] = entire match => app.last-launched-version="1.2.3.456"
                # $matches[1] = 1st capture group => 1.2.3.456
                return $matches[1]
            }
        }
        
        return "Unknown"
    }
    catch {
        return "Error: $_"
    }
}

function Get-LatestSpicetifyReleaseInfo {
    [CmdletBinding()]
    param(
        [int]$TimeoutSec = 15
    )

    $latestRelease = Invoke-GitHubApi -Uri $script:SPICETIFY_RELEASE_URL -TimeoutSec $TimeoutSec
    return @{
        Version = $latestRelease.tag_name -replace '^v', ''
        Body    = [string]$latestRelease.body
        Raw     = $latestRelease
    }
}

function Get-InstalledTagifyVersion {
    $tagifyPath = Join-Path (Get-SpicetifyCustomAppsDirectory) 'tagify'
    $packagePath = "$tagifyPath\package.json"

    if (Test-Path $packagePath) {
        try {
            $package = Get-Content $packagePath -Raw | ConvertFrom-Json
            return $package.version
        }
        catch {
            Write-Log "Could not read Tagify package.json: $_"
            return $null
        }
    }
    
    # Fallback: check if directory exists but no version info
    if (Test-Path $tagifyPath) {
        $fileCount = (Get-ChildItem $tagifyPath -File -ErrorAction SilentlyContinue).Count
        if ($fileCount -gt 0) {
            return "Unknown"
        }
    }
    
    return $null
}

function Get-LatestTagifyVersion {
    [CmdletBinding()]
    param()

    try {
        $latestRelease = Invoke-GitHubApi -Uri $script:TAGIFY_RELEASE_URL -TimeoutSec 15
        
        $version = $latestRelease.tag_name -replace 'v', ''
        $downloadUrl = $null
        
        # Find the main zip asset (exclude source code)
        $mainAsset = $latestRelease.assets | Where-Object { 
            $_.name -like "tagify*.zip" -and $_.name -notlike "*source*" 
        } | Select-Object -First 1
        
        if ($mainAsset) {
            $downloadUrl = $mainAsset.browser_download_url
        }
        else {
            # Fallback URL
            throw "A verified Tagify download is unavailable. Try again later."
        }
        
        return @{
            Version      = $version
            DownloadUrl  = $downloadUrl
            ReleaseNotes = $latestRelease.body
            Success      = $true
        }
    }
    catch {
        Write-Log "Could not check for latest Tagify version: $_"
        return @{
            Version      = "Unknown"
            DownloadUrl  = $null
            ReleaseNotes = ""
            Success      = $false
        }
    }
}

function Test-TagifyUpdateAvailable {
    param(
        [string]$CurrentVersion,
        [string]$LatestVersion
    )
    
    if (-not $CurrentVersion -or $CurrentVersion -eq "Unknown") {
        return $true  # No version installed, treat as update available
    }
    
    if (-not $LatestVersion -or $LatestVersion -eq "Unknown") {
        return $false  # Can't determine latest, assume no update
    }
    
    try {
        $current = $CurrentVersion.Trim().TrimStart('v')
        $latest = $LatestVersion.Trim().TrimStart('v')
        if ($latest.Contains('-')) { return $false }
        $installedPrerelease = $current.Contains('-')
        $installed = [version]($current.Split('+')[0].Split('-')[0])
        $available = [version]($latest.Split('+')[0])
        return ($available -gt $installed) -or (($available -eq $installed) -and $installedPrerelease)
    }
    catch {
        Write-Log "Could not compare versions: Current=$CurrentVersion, Latest=$LatestVersion"
        return $false
    }
}
#endregion Version Management

#region Spicetify Detection
function Get-SpicetifyPath {
    # Tagify Manager passes the copy it found, so setup and the Manager always agree.
    if ($env:TAGIFY_SPICETIFY_PATH -and (Test-Path -LiteralPath $env:TAGIFY_SPICETIFY_PATH)) {
        return $env:TAGIFY_SPICETIFY_PATH
    }

    # Spicetify can come from its PowerShell installer (current and older folders), Scoop, winget or Chocolatey.
    $paths = @("$env:LOCALAPPDATA\spicetify\spicetify.exe")
    $pathDirectories = (@($env:PATH, [Environment]::GetEnvironmentVariable('PATH', 'User'), [Environment]::GetEnvironmentVariable('PATH', 'Machine')) -join ';') -split ';'
    foreach ($directory in $pathDirectories) {
        if ($directory) {
            try { $paths += Join-Path $directory.Trim().Trim('"') 'spicetify.exe' } catch { }
        }
    }
    $scoop = if ($env:SCOOP) { $env:SCOOP } else { "$env:USERPROFILE\scoop" }
    $paths += @(
        "$env:USERPROFILE\spicetify-cli\spicetify.exe",
        "$env:USERPROFILE\.spicetify\spicetify.exe",
        "$scoop\shims\spicetify.exe",
        "$scoop\apps\spicetify-cli\current\spicetify.exe",
        "$env:APPDATA\spicetify\spicetify.exe",
        "$env:LOCALAPPDATA\Microsoft\WinGet\Links\spicetify.exe",
        "$env:ProgramData\chocolatey\bin\spicetify.exe"
    )

    foreach ($p in $paths) {
        if ($p -and (Test-Path -LiteralPath $p)) {
            return $p
        }
    }

    return $null
}

# Scoop, winget and Chocolatey keep their own copy up to date; replacing it would leave two copies.
function Test-SpicetifyPackageManaged {
    param([string]$Path)

    if ($env:TAGIFY_SPICETIFY_MANAGER) { return $true }
    return [bool]($Path -match '\\scoop\\|\\WinGet\\|\\chocolatey\\')
}

# Custom apps live beside the Spicetify config in use, which isn't always the standard folder.
function Get-SpicetifyCustomAppsDirectory {
    $configFile = Get-SpicetifyConfigPath
    if ($configFile) {
        return Join-Path (Split-Path -Parent $configFile) 'CustomApps'
    }
    return "$env:APPDATA\spicetify\CustomApps"
}

function Get-SpicetifyVersion {
    try {
        $spicetifyExe = Get-SpicetifyPath
        if (-not $spicetifyExe) {
            return $null
        }
    
        $versionOutput = & $spicetifyExe @(Get-SpicetifyArguments @('-v')) 2>&1
        return ($versionOutput | Out-String).Trim()
    }
    catch {
        return $null
    }
}

function Get-SpicetifyConfigPath {
    try {
        $spicetifyExe = Get-SpicetifyPath
        if (-not $spicetifyExe) {
            return $null
        }
        
        $configPath = & $spicetifyExe @(Get-SpicetifyArguments @('-c')) 2>&1
        $exitCode = $LASTEXITCODE
        
        if ($exitCode -eq 0 -and $configPath -and (Test-Path $configPath)) {
            return $configPath.Trim()
        }
        
        return $null
    }
    catch {
        Write-Log "Could not get Spicetify config path: $_"
        return $null
    }
}
#endregion Spicetify Detection

#region System Analysis
function Get-SystemState {
    Set-SetupStep 'state_check'
    Write-Log "==========================================" -ForegroundColor Cyan
    Write-Log "ANALYZING SYSTEM STATE" -ForegroundColor Cyan
    Write-Log "==========================================" -ForegroundColor Cyan
    
    # Get current versions
    $currentTagify = Get-InstalledTagifyVersion
    $latestTagifyInfo = Get-LatestTagifyVersion
    if (-not $latestTagifyInfo.Success -and $script:GITHUB_RATE_LIMIT_MESSAGE) {
        Write-ErrorAndExit $script:GITHUB_RATE_LIMIT_MESSAGE -Step github_access
    }
    $spicetifyState = Test-SpicetifyState
    
    $systemState = @{
        TagifyInstalled       = $currentTagify -ne $null
        TagifyVersion         = $currentTagify
        LatestTagifyVersion   = $latestTagifyInfo.Version
        TagifyUpdateAvailable = Test-TagifyUpdateAvailable -CurrentVersion $currentTagify -LatestVersion $latestTagifyInfo.Version
        TagifyDownloadUrl     = $latestTagifyInfo.DownloadUrl
        SpicetifyState        = $spicetifyState
    }
    
    Write-Log "Current State Analysis:"
    Write-Log "- Tagify Installed: $($systemState.TagifyInstalled) (v$($currentTagify))" -ForegroundColor $(if ($systemState.TagifyInstalled) { 'Green' } else { 'Red' })
    Write-Log "- Latest Tagify: v$($latestTagifyInfo.Version)"
    Write-Log "- Tagify Update Available: $($systemState.TagifyUpdateAvailable)" -ForegroundColor $(if ($systemState.TagifyUpdateAvailable) { 'Yellow' } else { 'Green' })
    Write-Log "- Spicetify Installed: $($spicetifyState.IsInstalled)" -ForegroundColor $(if ($spicetifyState.IsInstalled) { 'Green' } else { 'Red' })

    return $systemState
}
#endregion System Analysis

#region Operation Planning & Execution
function Get-RequiredOperations {
    param([hashtable]$SystemState)
    
    Write-Log "Getting required operations..." -ForegroundColor DarkMagenta
    
    $operations = @()
    
    # Spicetify operations
    if (-not $SystemState.SpicetifyState.IsInstalled) {
        $operations += @{
            Type        = "InstallSpicetify"
            Description = "Install Spicetify"
            Priority    = 1
        }
    }
    elseif ($SystemState.SpicetifyState.NeedsUpdate) {
        $operations += @{
            Type        = "UpdateSpicetify" 
            Description = "Update Spicetify to latest version"
            Priority    = 2
        }
    }
    
    # apply spicetify before Tagify installation
    if ($SystemState.SpicetifyState.IsInstalled -or 
        ($operations | Where-Object { $_.Type -in @("InstallSpicetify", "UpdateSpicetify") })) {
        $operations += @{
            Type        = "ApplySpicetify"
            Description = "Initialize Spicetify configuration"
            Priority    = 3
        }
    }
    
    # Tagify operations
    if (-not $SystemState.TagifyInstalled) {
        $operations += @{
            Type              = "InstallTagify"
            Description       = "Install Tagify v$($SystemState.LatestTagifyVersion)"
            TagifyDownloadUrl = $SystemState.TagifyDownloadUrl
            Priority          = 4
        }
    }
    elseif ($SystemState.TagifyUpdateAvailable) {
        $operations += @{
            Type              = "UpdateTagify"
            Description       = "Update Tagify v$($SystemState.TagifyVersion) -> v$($SystemState.LatestTagifyVersion)"
            TagifyDownloadUrl = $SystemState.TagifyDownloadUrl
            Priority          = 5
        }
    }

    # sort by priority (cast to int - otherwise treats as string - big pain in ass)
    return $operations | Sort-Object { [int]$_.Priority }
}

function Execute-Operations {
    param([array]$Operations)

    $spicetifyWasUpdated = $false
    
    foreach ($operation in $Operations) {
        Write-Log "Executing: $($operation.Description)" -ForegroundColor DarkMagenta
        
        switch ($operation.Type) {
            "InstallSpicetify" {
                Install-SpicetifyCore 
            }
            "UpdateSpicetify" {
                # We don't run 'spicetify update' - we always do a fresh install from their Releases
                Install-SpicetifyCore
                $spicetifyWasUpdated = $true 
            }
            "ApplySpicetify" { 
                Apply-SpicetifyConfiguration -ForceRestore $spicetifyWasUpdated
                $appliedSpicetify = $true  # don't appply again (in Main) # todo remove this ? if we're always applying at the end
            }
            "InstallTagify" { Install-Tagify -DownloadUrl $operation.TagifyDownloadUrl }
            "UpdateTagify" { Install-Tagify -DownloadUrl $operation.TagifyDownloadUrl }
        }
        
        Write-Log "Completed: $($operation.Description)"
    }

    return @{ AppliedSpicetify = $appliedSpicetify }
}
#endregion Operation Planning & Execution

#region Spicetify Installation
function Move-OldSpicetifyFolder {
    if (Test-Path -Path $spicetifyOldFolderPath) {
        Write-Log 'Moving old spicetify folder...' -ForegroundColor DarkMagenta
        if (-not (Test-Path $spicetifyFolderPath)) {
            New-Item -ItemType Directory -Path $spicetifyFolderPath -Force | Out-Null
        }
        Copy-Item -Path "$spicetifyOldFolderPath\*" -Destination $spicetifyFolderPath -Recurse -Force
        Remove-Item -Path $spicetifyOldFolderPath -Recurse -Force
        Write-Log "Old spicetify folder moved"
    }
}

function Install-SpicetifyCore {
    [CmdletBinding()]
    param()
    Set-SetupStep 'spicetify_install'

    Write-UserProgress "Downloading Spicetify..."
    Write-Log 'Installing/updating Spicetify...' -ForegroundColor DarkMagenta
    
    # Architecture detection
    if ($env:PROCESSOR_ARCHITECTURE -eq 'AMD64') {
        $architecture = 'x64'
    }
    elseif ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') {
        $architecture = 'arm64'
    }
    else {
        $architecture = 'x32'
    }
    
    try {
        Write-Log 'Fetching latest Spicetify version...'
        $latestRelease = Get-LatestSpicetifyReleaseInfo
        $targetVersion = $latestRelease.Version
        Write-UserProgress "Downloading Spicetify v$targetVersion..."
        Write-Log "Latest Spicetify version: v$targetVersion"
        
        [System.IO.Directory]::CreateDirectory($script:SETUP_TEMP) | Out-Null
        $archivePath = Join-Path $script:SETUP_TEMP "spicetify-download-$PID.zip"
        
        Write-Log "Downloading Spicetify v$targetVersion..."
        $downloadUrl = "https://github.com/spicetify/cli/releases/download/v$targetVersion/spicetify-$targetVersion-windows-$architecture.zip"
        Invoke-WebRequest -Uri $downloadUrl -OutFile $archivePath -UseBasicParsing
        Write-Log "Downloaded Spicetify"
        
        Write-UserProgress "Extracting Spicetify..."
        Write-Log 'Extracting Spicetify...'
        if (Test-Path -LiteralPath $spicetifyFolderPath) {
            Remove-Item -LiteralPath $spicetifyFolderPath -Recurse -Force
        }
        Expand-ZipFile -ZipPath $archivePath -Destination $spicetifyFolderPath
        Write-Log "Extracted Spicetify"
        
        # Add to PATH
        Write-UserProgress "Configuring Spicetify..."
        Write-Log 'Adding Spicetify to PATH...'
        $user = [EnvironmentVariableTarget]::User
        $path = [Environment]::GetEnvironmentVariable('PATH', $user)
        $path = $path -replace "$([regex]::Escape($spicetifyOldFolderPath))\\*;*", ''
        if ($path -notlike "*$spicetifyFolderPath*") {
            $path = "$path;$spicetifyFolderPath"
        }
        [Environment]::SetEnvironmentVariable('PATH', $path, $user)
        # The rest of setup must run the copy just installed. An older copy elsewhere (an older installer's
        # folder, or the one the Manager passed in TAGIFY_SPICETIFY_PATH) would otherwise keep being used,
        # and applying Tagify with it failed until a second try. Keep the rest of this run's PATH (it holds
        # the system folders too); the user PATH alone is only what Windows adds to it.
        $env:PATH = "$spicetifyFolderPath;$env:PATH"
        $env:TAGIFY_SPICETIFY_PATH = Join-Path $spicetifyFolderPath 'spicetify.exe'
        Write-Log "Added to PATH"
        
        Remove-Item -LiteralPath $archivePath -Force -ErrorAction 'SilentlyContinue'
        Write-UserProgress "Spicetify installed successfully"
        Write-Log 'Spicetify installation completed'
    }
    catch {
        if ($script:GITHUB_RATE_LIMIT_MESSAGE) { Write-ErrorAndExit $script:GITHUB_RATE_LIMIT_MESSAGE -Step spicetify_install }
        Write-Log "Failed to install Spicetify: $_"
        Write-ErrorAndExit "Spicetify couldn't be downloaded. Check your internet, and turn off any VPN or firewall that blocks GitHub, then try again." -Step spicetify_install
    }
}

function Install-Spicetify {
    [CmdletBinding()]
    param()

    Write-Log "Checking Spicetify installation..." -ForegroundColor DarkMagenta
    
    $spicetifyExe = Get-SpicetifyPath
    
    if ($spicetifyExe) {
        # Spicetify is installed, check if it's working properly
        Write-Log "Spicetify executable found at: $spicetifyExe"
        $version = Get-SpicetifyVersion
        $spicetifyState = Test-SpicetifyState
        
        if ($spicetifyState.IsInstalled -and -not $spicetifyState.NeedsUpdate -and $spicetifyState.BackupVersionMatch) {
            Write-Log "Spicetify already installed and working (version: $version)"
            return
        }
        else {
            Write-Log "Spicetify found but needs update or repair, proceeding with installation..."
        }
    }
    else {
        Write-Log "Spicetify not found, installing..."
    }
    
    Write-UserProgress "Installing Spicetify..."
    Write-Log "Installing Spicetify..."
    Show-Notification "Tagify Installer" "Installing Spicetify..."
    
    # Create directory if needed
    if (-not (Test-Path $spicetifyFolderPath)) {
        New-Item -ItemType Directory -Path $spicetifyFolderPath -Force | Out-Null
    }
    
    Move-OldSpicetifyFolder
    Install-SpicetifyCore
    
    # Verify installation
    Write-UserProgress "Verifying Spicetify installation..."
    Write-Log "Verifying Spicetify installation..."
    Start-Sleep -Seconds 2
    
    $spicetifyExe = Get-SpicetifyPath
    if (-not $spicetifyExe) {
        Write-Log "Spicetify installation verification failed: executable not found after installation"
        Write-ErrorAndExit "Spicetify didn't finish installing. An antivirus app may have removed it. Choose Try again, or ask on Discord and we'll help." -Step spicetify_install
    }
    
    $installedVersion = Get-SpicetifyVersion
    if (-not $installedVersion) {
        Write-Log "Spicetify installation verification failed: could not get version"
        Write-ErrorAndExit "Spicetify didn't start after it was installed. An antivirus app may be blocking it. Choose Try again, or ask on Discord and we'll help." -Step spicetify_install
    }
    
    Write-Log "Spicetify verified: $installedVersion"
}
#endregion Spicetify Installation

#region Tagify Installation
function Install-CommunityRecoveryBootstrap {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [string]$TagifyDir
    )

    $stateDir = "$env:LOCALAPPDATA\Tagify"
    $keyFile = Join-Path $stateDir "install-recovery-key"
    if (-not (Test-Path $stateDir)) {
        New-Item -ItemType Directory -Path $stateDir -Force | Out-Null
    }

    $recoveryKey = $null
    if (Test-Path $keyFile) {
        $candidate = (Get-Content -Path $keyFile -Raw).Trim()
        if ($candidate -match '^tgfy_install_[A-Za-z0-9_-]{43}$') {
            $recoveryKey = $candidate
        }
    }
    if (-not $recoveryKey) {
        $bytes = New-Object byte[] 32
        $generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
        try { $generator.GetBytes($bytes) } finally { $generator.Dispose() }
        $encoded = [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
        $recoveryKey = "tgfy_install_$encoded"
        [IO.File]::WriteAllText($keyFile, "$recoveryKey`n", (New-Object Text.UTF8Encoding($false)))
    }

    $extensionPath = Join-Path $TagifyDir "extension.js"
    if (-not (Test-Path $extensionPath)) {
        Write-Log "Tagify extension.js is missing; automatic Community reconnection could not be installed"
        Write-ErrorAndExit "The Tagify download is incomplete. Choose Try again, or ask on Discord and we'll help." -Step tagify_install
    }
    $source = [IO.File]::ReadAllText($extensionPath)
    $bootstrap = "globalThis.__tagifyInstallRecoveryKey=`"$recoveryKey`";`n"
    [IO.File]::WriteAllText($extensionPath, $bootstrap + $source, (New-Object Text.UTF8Encoding($false)))
    Write-Log "Automatic Community reconnection is ready"
}

# Tagify Manager passes a seven-day offer that links its setup statistics to the app's first week.
# Optional: anything unexpected leaves the app's default bridge in place and setup continues.
function Install-ManagerAnalyticsOffer {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [string]$TagifyDir
    )

    $offer = $env:TAGIFY_INSTALLER_ANALYTICS_OFFER
    if (-not $offer) { return }
    try {
        $disabled = '\{"enabled":false,"schemaVersion":2\}'
        $enabled = '\{"enabled":true,"expiresAt":"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z","installationId":"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}","schemaVersion":2\}'
        if ($offer -cnotmatch "\A(?:$disabled|$enabled)\z") {
            Write-Log "Optional setup statistics link unavailable; installation continues."
            return
        }
        $target = Join-Path $TagifyDir 'productAnalyticsBridge.js'
        $item = Get-Item -LiteralPath $target -Force -ErrorAction Stop
        if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            Write-Log "Optional setup statistics link unavailable; installation continues."
            return
        }
        $manifest = [IO.File]::ReadAllText((Join-Path $TagifyDir 'manifest.json')) | ConvertFrom-Json -ErrorAction Stop
        if (@($manifest.subfiles_extension) -cnotcontains 'productAnalyticsBridge.js') {
            Write-Log "Optional setup statistics link unavailable; installation continues."
            return
        }
        [IO.File]::WriteAllText($target, "window.__tagifyInstallerAnalyticsV1 = $offer;`n", (New-Object Text.UTF8Encoding($false)))
        Write-Log "Optional setup statistics link prepared"
    }
    catch {
        Write-Log "Optional setup statistics link unavailable; installation continues."
    }
}

function Download-TagifyRelease {
    [CmdletBinding()]
    param([string]$DownloadUrl)
    Set-SetupStep 'tagify_download'
    
    Write-UserProgress "Downloading Tagify..."
    Write-Log "Downloading Tagify..." -ForegroundColor DarkMagenta
    Show-Notification "Tagify Installer" "Downloading Tagify..."
    
    $tempDir = Join-Path $script:SETUP_TEMP "tagify-download-$PID"
    if (Test-Path -LiteralPath $tempDir) {
        Remove-Item -LiteralPath $tempDir -Recurse -Force
    }
    [System.IO.Directory]::CreateDirectory($tempDir) | Out-Null
    
    $zipPath = Join-Path $tempDir "tagify.zip"
    
    try {
        $release = Invoke-GitHubApi -Uri $script:TAGIFY_RELEASE_URL -TimeoutSec 15
        $asset = $release.assets | Where-Object { $_.browser_download_url -eq $DownloadUrl -and $_.name -eq "tagify-$($release.tag_name).zip" } | Select-Object -First 1
        if (-not $asset -or $asset.digest -notmatch '^sha256:[a-fA-F0-9]{64}$' -or $DownloadUrl -ne "https://github.com/$REPO_OWNER/$REPO_NAME/releases/download/$($release.tag_name)/$($asset.name)") { throw "The Tagify download could not be verified. Check again before installing." }
        Write-Log "Download URL: $DownloadUrl"
        Invoke-WebRequest -Uri $DownloadUrl -OutFile $zipPath -UseBasicParsing
        
        if (-not (Test-Path -LiteralPath $zipPath) -or (Get-Item -LiteralPath $zipPath).Length -eq 0) {
            Write-Log "Downloaded file is missing or empty"
            Write-ErrorAndExit "Tagify couldn't download. Check your internet, and turn off any VPN or firewall that blocks GitHub, then try again." -Step tagify_download
        }
        
        if ((Get-Item -LiteralPath $zipPath).Length -ne $asset.size -or (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash -ne $asset.digest.Substring(7)) { throw "The download did not pass verification. Try again." }
        $fileSize = [math]::Round((Get-Item -LiteralPath $zipPath).Length / 1MB, 2)
        Write-Log "Downloaded tagify.zip ($fileSize MB)"
        
        Write-UserProgress "Extracting Tagify..."
        Write-Log "Extracting archive..."
        Expand-ZipFile -ZipPath $zipPath -Destination $tempDir
        Remove-Item -LiteralPath $zipPath -Force
        Write-Log "Archive extracted"

        return $tempDir;
    }
    catch {
        Remove-Item -LiteralPath $tempDir -Recurse -Force -ErrorAction SilentlyContinue
        if ($script:GITHUB_RATE_LIMIT_MESSAGE) { Write-ErrorAndExit $script:GITHUB_RATE_LIMIT_MESSAGE -Step tagify_download }
        Write-Log "Failed to download Tagify: $_"
        Write-ErrorAndExit "Tagify couldn't download. Check your internet, and turn off any VPN or firewall that blocks GitHub, then try again." -Step tagify_download
    }
}

function Install-TagifyFiles {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [string]$TempDir
    )
    Set-SetupStep 'tagify_install'

    Write-UserProgress "Installing Tagify files..."
    Write-Log "Installing Tagify files..." -ForegroundColor DarkMagenta
    
    $customAppsDir = Get-SpicetifyCustomAppsDirectory
    $tagifyDir = "$customAppsDir\tagify"
    
    # Create CustomApps directory
    New-Item -ItemType Directory -Path $customAppsDir -Force | Out-Null
    
    # Remove old installation
    if (Test-Path $tagifyDir) {
        Write-Log "Removing previous Tagify installation..."
        Remove-Item -Path $tagifyDir -Recurse -Force
    }
    
    # Find and move extracted files
    $extractedFolder = Get-ChildItem -LiteralPath $TempDir -Directory | Where-Object { $_.Name -eq "tagify" } | Select-Object -First 1
    
    if ($extractedFolder) {
        Move-Item -LiteralPath $extractedFolder.FullName -Destination $tagifyDir -Force
    }
    else {
        # Try any directory (excluding __MACOSX)
        $extractedFolder = Get-ChildItem -LiteralPath $TempDir -Directory | Where-Object { $_.Name -ne "__MACOSX" } | Select-Object -First 1
        
        if ($extractedFolder) {
            Move-Item -LiteralPath $extractedFolder.FullName -Destination $tagifyDir -Force
        }
        else {
            # Copy files directly
            $files = Get-ChildItem -LiteralPath $TempDir -File -Recurse | Where-Object { $_.FullName -notlike "*__MACOSX*" }
            if ($files.Count -gt 0) {
                New-Item -ItemType Directory -Path $tagifyDir -Force | Out-Null
                Get-ChildItem -LiteralPath $TempDir | Copy-Item -Destination $tagifyDir -Recurse -Force
            }
            else {
                Write-Log "No files found in downloaded archive"
                Write-ErrorAndExit "The Tagify download is incomplete. Choose Try again, or ask on Discord and we'll help." -Step tagify_install
            }
        }
    }
    
    # Cleanup temp
    Remove-Item -LiteralPath $TempDir -Recurse -Force -ErrorAction SilentlyContinue
    
    # Verify installation
    if (-not (Test-Path $tagifyDir)) {
        Write-Log "Tagify directory not found after installation"
        Write-ErrorAndExit "Tagify's files couldn't be saved. An antivirus app may have removed them. Choose Try again, or ask on Discord and we'll help." -Step tagify_install
    }
    
    $installedFileCount = (Get-ChildItem $tagifyDir -File -Recurse).Count
    if ($installedFileCount -eq 0) {
        Write-Log "Tagify directory is empty after installation"
        Write-ErrorAndExit "Tagify's files couldn't be saved. An antivirus app may have removed them. Choose Try again, or ask on Discord and we'll help." -Step tagify_install
    }

    Install-CommunityRecoveryBootstrap -TagifyDir $tagifyDir
    Install-ManagerAnalyticsOffer -TagifyDir $tagifyDir

    Write-Log "Tagify files installed: $installedFileCount files"
    return $tagifyDir
}

function Set-SpicetifyTagifyConfiguration {
    Set-SetupStep 'spicetify_config'
    Write-UserProgress "Configuring Tagify..."
    Write-Log "Configuring Spicetify for Tagify..." -ForegroundColor DarkMagenta
    
    try {
        $spicetifyExe = Get-SpicetifyPath
        $configFile = Get-SpicetifyConfigPath

        # If no config file exists, initialize Spicetify first
        if (-not $configFile) {
            Write-Log "No Spicetify config found, applying Spicetify configuration..."
            Apply-SpicetifyConfiguration
    
            # Get config path again after initialization
            $configFile = Get-SpicetifyConfigPath
            if (-not $configFile) {
                Write-Log "Spicetify config still not found after initialization."
                Write-ErrorAndExit "Spicetify's settings couldn't be created. Choose Try again, or ask on Discord and we'll help." -Step spicetify_config
            }
        }
        
        # Check if Tagify is already configured
        if (Test-Path $configFile) {
            $configContent = Get-Content $configFile -Raw
            if ($configContent -match "custom_apps.*tagify") {
                Write-Log "Tagify already in config"
                return
            }
        }
        
        # Add Tagify to custom apps
        & $spicetifyExe @(Get-SpicetifyArguments @('config', 'custom_apps', 'tagify')) 2>&1 | ForEach-Object { Write-Log $_ }
        Write-Log "Tagify added to Spicetify config"
    }
    catch {
        Write-Log "Failed to configure Spicetify for Tagify: $_"
        Write-ErrorAndExit "Tagify couldn't be added to Spicetify's settings. Choose Try again, or ask on Discord and we'll help." -Step spicetify_config
    }
}

function Install-Tagify {
    [CmdletBinding()]
    param([string]$DownloadUrl)
    
    Write-UserProgress "Installing Tagify..."
    Write-Log "==========================================" -ForegroundColor Magenta
    Write-Log "INSTALLING TAGIFY" -ForegroundColor Magenta
    Write-Log "==========================================" -ForegroundColor Magenta
    
    $tempDir = Download-TagifyRelease -DownloadUrl $DownloadUrl
    $tagifyDir = Install-TagifyFiles -TempDir $tempDir
    Set-SpicetifyTagifyConfiguration
    
    Write-UserProgress "Tagify installed successfully"
    Write-Log "Tagify installation completed at: $tagifyDir"
}
#endregion Tagify Installation

#region System Control
function Stop-SpotifyProcess {
    Set-SetupStep 'spotify_stop'
    Write-UserProgress "Closing Spotify for a moment. Anything playing will stop."
    Write-Log "Managing Spotify process..." -ForegroundColor DarkMagenta
    
    $spotifyProcesses = Get-Process -Name "Spotify" -ErrorAction SilentlyContinue
    
    if ($spotifyProcesses) {
        Write-Log "Stopping Spotify ($($spotifyProcesses.Count)) processes..."
        Show-Notification "Tagify Installer" "Closing Spotify for a moment while Tagify is added."
        
        $spotifyProcesses | Stop-Process -Force -ErrorAction SilentlyContinue
        
        # Wait for termination
        $count = 0
        while ((Get-Process -Name "Spotify" -ErrorAction SilentlyContinue) -and $count -lt 20) {
            Start-Sleep -Milliseconds 500
            $count++
        }
        
        # Force kill if still running
        Get-Process -Name "Spotify" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
        
        Write-Log "Spotify stopped"
    }
    else {
        Write-Log "Spotify is not running"
    }
}

function Invoke-Spicetify {
    <#
    .SYNOPSIS
        Safely invokes spicetify.exe and captures output without throwing RemoteException
    .PARAMETER Arguments
        Arguments to pass to spicetify.exe
    .RETURNS
        Hashtable with ExitCode, Output, and Error properties
    #>
    param(
        [Parameter(Mandatory = $true)]
        [string]$Arguments
    )
    
    $spicetifyExe = Get-SpicetifyPath
    if (-not $spicetifyExe) {
        return @{
            ExitCode = 1
            Output   = ""
            Error    = "Spicetify executable not found"
            Success  = $false
        }
    }
    
    if ($script:SPICETIFY_BYPASS_ADMIN) { $Arguments = "--bypass-admin $Arguments" }
    Write-Log "Running: spicetify $Arguments"
    
    try {
        # Use Start-Process for cleaner output capture
        $tempOutput = [System.IO.Path]::GetTempFileName()
        $tempError = [System.IO.Path]::GetTempFileName()
        
        $processInfo = New-Object System.Diagnostics.ProcessStartInfo
        $processInfo.FileName = $spicetifyExe
        $processInfo.Arguments = $Arguments
        $processInfo.RedirectStandardOutput = $true
        $processInfo.RedirectStandardError = $true
        $processInfo.UseShellExecute = $false
        $processInfo.CreateNoWindow = $true
        $processInfo.WorkingDirectory = Split-Path $spicetifyExe -Parent
        
        $process = New-Object System.Diagnostics.Process
        $process.StartInfo = $processInfo
        
        # Capture output asynchronously to avoid deadlocks
        $outputBuilder = New-Object System.Text.StringBuilder
        $errorBuilder = New-Object System.Text.StringBuilder
        
        $outputEvent = Register-ObjectEvent -InputObject $process -EventName OutputDataReceived -Action {
            if ($EventArgs.Data) {
                $Event.MessageData.AppendLine($EventArgs.Data) | Out-Null
            }
        } -MessageData $outputBuilder
        
        $errorEvent = Register-ObjectEvent -InputObject $process -EventName ErrorDataReceived -Action {
            if ($EventArgs.Data) {
                $Event.MessageData.AppendLine($EventArgs.Data) | Out-Null
            }
        } -MessageData $errorBuilder
        
        $process.Start() | Out-Null
        $process.BeginOutputReadLine()
        $process.BeginErrorReadLine()
        
        # Wait with timeout (2 minutes should be plenty for spicetify)
        $completed = $process.WaitForExit(120000)
        
        # Clean up event handlers
        Unregister-Event -SourceIdentifier $outputEvent.Name -ErrorAction SilentlyContinue
        Unregister-Event -SourceIdentifier $errorEvent.Name -ErrorAction SilentlyContinue
        
        if (-not $completed) {
            $process.Kill()
            return @{
                ExitCode = -1
                Output   = $outputBuilder.ToString()
                Error    = "Process timed out after 2 minutes"
                Success  = $false
            }
        }
        
        $exitCode = $process.ExitCode
        $output = $outputBuilder.ToString()
        $errorOutput = $errorBuilder.ToString()
        
        # Log output for debugging
        if ($output) {
            Write-Log "Spicetify output: $($output.Substring(0, [Math]::Min(200, $output.Length)))..."
        }
        if ($errorOutput) {
            Write-Log "Spicetify stderr: $($errorOutput.Substring(0, [Math]::Min(200, $errorOutput.Length)))..."
        }
        
        return @{
            ExitCode = $exitCode
            Output   = $output
            Error    = $errorOutput
            Success  = ($exitCode -eq 0)
        }
    }
    catch {
        Write-Log "Exception running spicetify: $_" -ForegroundColor Red
        return @{
            ExitCode = -1
            Output   = ""
            Error    = $_.Exception.Message
            Success  = $false
        }
    }
    finally {
        # Cleanup temp files
        Remove-Item $tempOutput -Force -ErrorAction SilentlyContinue
        Remove-Item $tempError -Force -ErrorAction SilentlyContinue
    }
}

# Spicetify cannot back up Spotify once another tool or an earlier setup changed its app files
# without a backup. Every repair attempt fails the same way until Spotify is reinstalled.
function Assert-SpotifyCanBeBackedUp {
    param([string]$SpicetifyOutput)

    if ($SpicetifyOutput -match 'cannot be backed up at this state' -or $SpicetifyOutput -match 'Reinstall Spotify and try again') {
        Write-Log "Spotify cannot be backed up at this state."
        Write-ErrorAndExit "Spotify needs a fresh install before Tagify can be added. Download Spotify from spotify.com/download, install it over this copy, then try again. Your music and playlists stay in your account." -Step spotify_check
    }
}

function Stop-ApplyFailed {
    param([string]$Detail)
    # The raw Spicetify output stays in the log; people see what happened and what to do.
    Write-Log "Spicetify apply failed: $Detail"
    Write-ErrorAndExit "Tagify couldn't be added to this version of Spotify. Choose Try again. If it still fails, Spotify may have just updated: ask on Discord and we'll help." -Step apply
}

function Apply-SpicetifyConfiguration {
    param(
        [Parameter(Mandatory = $false)]
        [bool]$ForceRestore = $false
    )
    Set-SetupStep 'apply'
    
    Write-UserProgress "Adding Tagify to Spotify..."
    Write-Log "Applying Spicetify patches..." -ForegroundColor Cyan
    
    # If this is after a Spicetify update, always do full 'spicetify restore backup apply'
    if ($ForceRestore) {
        Write-UserProgress "Adding Tagify to this Spotify version..."
        Write-Log "Running: spicetify restore backup apply (post-update)"
        
        $result = Invoke-Spicetify -Arguments "restore backup apply"
        
        if (-not $result.Success) {
            Assert-SpotifyCanBeBackedUp "$($result.Output)`n$($result.Error)"
            # Check if it's a "no backup" error which we can work around
            if ($result.Error -match "no backup" -or $result.Output -match "no backup") {
                Write-Log "No backup found, running backup apply instead..." -ForegroundColor Yellow
                $result = Invoke-Spicetify -Arguments "backup apply"
            }
            
            if (-not $result.Success) {
                Assert-SpotifyCanBeBackedUp "$($result.Output)`n$($result.Error)"
                Stop-ApplyFailed "restore backup apply: $($result.Error)"
            }
        }
        
        Write-UserProgress "Tagify is added to Spotify"
        Write-Log "Spicetify restore backup apply successful"
        return
    }
    
    # Try simple apply first
    $result = Invoke-Spicetify -Arguments "apply"
    
    if ($result.Success) {
        Write-UserProgress "Tagify is added to Spotify"
        Write-Log "Spicetify apply successful"
        return
    }
    
    # Combine output and error for pattern matching
    $combinedOutput = "$($result.Output)`n$($result.Error)"
    Assert-SpotifyCanBeBackedUp $combinedOutput
    
    # Check for the specific error about outdated preprocessed data
    if ($combinedOutput -match 'Preprocessed\s+Spotify\s+data\s+is\s+outdated' -or 
        $combinedOutput -match 'Please run\s+"spicetify\s+restore\s+backup\s+apply"' -or
        $combinedOutput -match 'spotify is outdated') {
        
        Write-UserProgress "Adding Tagify to this Spotify version..."
        Write-Log "Preprocessed data is outdated (detected from error message)" -ForegroundColor Yellow
        
        $result = Invoke-Spicetify -Arguments "restore backup apply"
        
        if (-not $result.Success) {
            Stop-ApplyFailed "restore backup apply: $($result.Error)"
        }
        
        Write-UserProgress "Tagify is added to Spotify"
        Write-Log "Spicetify restore backup apply successful"
        return
    }
    
    # Check for backup-related errors
    if ($combinedOutput -match 'backup' -or $combinedOutput -match 'Backup') {
        Write-UserProgress "Fixing Spicetify's settings and trying again..."
        Write-Log "Apply failed with backup-related error, attempting: spicetify backup apply" -ForegroundColor Yellow
        
        $result = Invoke-Spicetify -Arguments "backup apply"
        
        if (-not $result.Success) {
            Assert-SpotifyCanBeBackedUp "$($result.Output)`n$($result.Error)"
            Stop-ApplyFailed "backup apply: $($result.Error)"
        }
        
        Write-UserProgress "Spicetify's settings are fixed"
        Write-Log "Spicetify backup apply successful"
        return
    }
    
    # Generic fallback for other apply failures - try backup apply
    Write-UserProgress "Fixing Spicetify's settings and trying again..."
    Write-Log "Apply failed with error: $($result.Error)" -ForegroundColor Yellow
    Write-Log "Attempting fallback: spicetify backup apply"
    
    $result = Invoke-Spicetify -Arguments "backup apply"
    
    if (-not $result.Success) {
        Assert-SpotifyCanBeBackedUp "$($result.Output)`n$($result.Error)"
        # Last resort - try just 'apply' one more time after a small delay
        Start-Sleep -Seconds 2
        $result = Invoke-Spicetify -Arguments "apply"
        
        if (-not $result.Success) {
            Stop-ApplyFailed "after multiple attempts: $($result.Error)"
        }
    }
    
    Write-UserProgress "Tagify is added to Spotify"
    Write-Log "Spicetify apply successful (after fallback)"
}
#endregion System Control

#region Verification
function Test-FinalInstallation {
    Set-SetupStep 'verification'
    Write-UserProgress "Verifying installation..."
    Write-Log "==========================================" -ForegroundColor Magenta
    Write-Log "VERIFYING INSTALLATION" -ForegroundColor Magenta
    Write-Log "==========================================" -ForegroundColor Magenta
    
    # Check Tagify installation
    $tagifyVersion = Get-InstalledTagifyVersion
    if ($tagifyVersion) {
        Write-Log "Tagify v$tagifyVersion installed"
    }
    else {
        Write-Log "Tagify verification failed"
        return $false
    }

    # Check config
    $configFile = Get-SpicetifyConfigPath
    if (Test-Path $configFile) {
        $configContent = Get-Content $configFile -Raw
        if ($configContent -match "tagify") {
            Write-Log "Tagify found in Spicetify config"
        }
        else {
            Write-Log "Tagify not found in config"
        }
    }
    
    Write-UserProgress "Installation verified successfully"
    return $true
}
#endregion Verification

#region Main
function Main {
    [CmdletBinding()]
    param()

    Initialize-Logging

    Write-UserProgress "Starting Tagify installer..."
    Write-Log "Starting Tagify Installer..." -ForegroundColor DarkMagenta
    
    try {
        Test-Paths

        Write-UserProgress "Checking system requirements..."
        Test-Prerequisites
        
        Write-UserProgress "Analyzing installation state..."
        $systemState = Get-SystemState
        
        # Get required actions
        $requiredOperations = Get-RequiredOperations -SystemState $systemState
        Write-Log "Operations after sorting:"
        foreach ($op in $requiredOperations) {
            Write-Log "  Priority: $($op.Priority) - $($op.Description)"
        }

        if ($requiredOperations.Count -eq 0) {
            $script:INSTALLATION_ACTION = "None - System up to date"
            Write-Log "Installation Action: $script:INSTALLATION_ACTION" -ForegroundColor Cyan
            Write-UserProgress "Installation Action: $script:INSTALLATION_ACTION" -ForegroundColor Cyan
            Finalize-Log 0
            return
        }
        else {
            $actionDescriptions = ($requiredOperations | ForEach-Object { $_.Description }) -join ", "
            $script:INSTALLATION_ACTION = $actionDescriptions
            Write-Log "Installation Action: $script:INSTALLATION_ACTION" -ForegroundColor Cyan
            Write-UserProgress "Installation Action: $script:INSTALLATION_ACTION"
        }
        "" | Out-File -FilePath $script:LOG_FILE -Append -Encoding UTF8

        Write-UserProgress "Preparing to install components..."
        Write-Log "Planning to execute $($requiredOperations.Count) operations:" -ForegroundColor Yellow
        foreach ($op in $requiredOperations) {
            Write-Log " - $($op.Description)" -ForegroundColor Yellow
        }

        Write-UserProgress "Closing Spotify for a moment..."
        Stop-SpotifyProcess

        # Execute actions
        Write-UserProgress "Installing components..."
        $executionResult = Execute-Operations -Operations $requiredOperations -SystemState $systemState
        
        # Apply Spicetify patches - only if not already applied
        # if (-not $executionResult.AppliedSpicetify) {
        #     Apply-SpicetifyConfiguration
        # }

        Write-UserProgress "Adding Tagify to Spotify..."
        Apply-SpicetifyConfiguration
        
        # Final verification
        Write-UserProgress "Verifying installation..."
        $verificationPassed = Test-FinalInstallation
        if (-not $verificationPassed) {
            Write-Log "Installation verification failed. Tagify may not be properly installed."
            Write-ErrorAndExit "Setup finished, but Tagify didn't show up in Spotify. Choose Try again, or ask on Discord and we'll help." -Step verification
        }

        # Build completion summary from what was actually executed
        $completedActions = if ($requiredOperations.Count -gt 0) {
            ($requiredOperations | ForEach-Object { $_.Description }) -join ", "
        }
        else {
            "No changes needed"
        }

        Write-Log "==========================================" -ForegroundColor Green
        Write-Log "OPERATION COMPLETED SUCCESSFULLY!" -ForegroundColor Green
        Write-Log "Actions Performed: $completedActions" -ForegroundColor Green
        Write-Log "Tagify Version: v$($systemState.LatestTagifyVersion)" -ForegroundColor Green
        Write-Log "==========================================" -ForegroundColor Green

        $successMessage = if ($requiredOperations.Count -gt 0) {
            "Installation completed! Restart Spotify to see changes."
        }
        else {
            "System is already up to date! Restart Spotify if changes haven't been applied."
        }
        
        Write-UserProgress "Installation completed successfully!"
        Show-Notification "Tagify Installer - Success" $successMessage
        Finalize-Log 0
    }
    catch {
        Write-Log "Operation failed: $_"
        if (-not $script:INSTALLATION_FAILED) { $global:TAGIFY_INSTALL_ERROR_MESSAGE = "$_" }
        Write-Log "==========================================" -ForegroundColor Red
        Write-Log "TROUBLESHOOTING INFO:" -ForegroundColor Red
        Write-Log "- Log file: $script:USER_LOG" -ForegroundColor Red
        Write-Log "==========================================" -ForegroundColor Red
        
        Write-FailureStep
        Write-UserProgress "Installation failed"
        Finalize-Log 1
    }
    finally {
        Cleanup-TempFiles
    }
}
#endregion Main

Main
