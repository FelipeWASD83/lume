# Swaps the Lume files for the new version. Called by the app itself (Updater.cs) after downloading and verifying
# the package; nobody needs to run this by hand.
# Waits for the app to close, keeps the current folder in -Previous, copies the new one in, starts the app and waits
# for its sign of life (the -Marker file). If the sign does not come in 25 s, closes the new one and puts the
# previous version back. The installed folder is only emptied once -Previous is a complete copy of it.

param(
    [Parameter(Mandatory)][int]$ProcessId,
    [Parameter(Mandatory)][string]$Installed,
    [Parameter(Mandatory)][string]$New,
    [Parameter(Mandatory)][string]$Previous,
    [Parameter(Mandatory)][string]$Marker,
    [Parameter(Mandatory)][string]$Version
)
$ErrorActionPreference = 'Stop'
$log = Join-Path (Split-Path -Parent $Marker) 'update.log'
function Write-Note($t) { Add-Content -Path $log -Value ("{0:yyyy-MM-dd HH:mm:ss}  {1}" -f (Get-Date), $t) -Encoding UTF8 }

function Copy-Contents($from, $to) {
    New-Item -ItemType Directory -Force -Path $to | Out-Null
    Get-ChildItem -LiteralPath $from -Force | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $to -Recurse -Force }
}

function Stop-Lume {
    Get-Process Lume -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe } | ForEach-Object {
        try { $_.Kill(); $_.WaitForExit(5000) | Out-Null } catch {}
    }
}

# Puts -Previous back into the installed folder, retrying around files that are still locked for a moment.
function Restore-Previous {
    $ErrorActionPreference = 'Continue'
    for ($try = 1; $try -le 5; $try++) {
        try {
            Get-ChildItem -LiteralPath $Installed -Force -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
            Copy-Contents $Previous $Installed
            Write-Note "previous version restored (try $try)"
            return $true
        }
        catch {
            Write-Note "restore try $try failed: $($_.Exception.Message)"
            Start-Sleep -Milliseconds 800
        }
    }
    return $false
}

$exe = Join-Path $Installed 'Lume.exe'
Write-Note "start: $Version in $Installed"

$p = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
if ($p -and -not $p.WaitForExit(30000)) {
    Write-Note 'the old Lume did not close in 30 s; stopping it'
    try { $p.Kill(); $p.WaitForExit(5000) | Out-Null } catch {}
}
Start-Sleep -Milliseconds 400

$stage = 'backup'
try {
    if (Test-Path -LiteralPath $Previous) { Remove-Item -LiteralPath $Previous -Recurse -Force }
    Copy-Contents $Installed $Previous
    $stage = 'swap'
    Get-ChildItem -LiteralPath $Installed -Force | Remove-Item -Recurse -Force
    Copy-Contents $New $Installed
    Write-Note 'files swapped'
}
catch {
    Write-Note "update failed during $stage`: $($_.Exception.Message)"
    # During the backup the installed folder was not touched yet; only after it is there anything to undo.
    if ($stage -eq 'swap') { Restore-Previous | Out-Null }
    Start-Process -FilePath $exe -ArgumentList '--update-failed'
    exit 1
}

if (Test-Path -LiteralPath $Marker) { Remove-Item -LiteralPath $Marker -Force }
$started = Start-Process -FilePath $exe -ArgumentList '--post-update', "`"$Marker`"" -PassThru
$deadline = (Get-Date).AddSeconds(25)
while ((Get-Date) -lt $deadline -and -not (Test-Path -LiteralPath $Marker)) { Start-Sleep -Milliseconds 500 }

if (Test-Path -LiteralPath $Marker) {
    Write-Note "version $Version started"
    Remove-Item -LiteralPath $New -Recurse -Force -ErrorAction SilentlyContinue
    exit 0
}

Write-Note "version $Version gave no sign of life; going back to the previous one"
try { if (-not $started.HasExited) { $started.Kill(); $started.WaitForExit(5000) | Out-Null } } catch {}
Stop-Lume
Start-Sleep -Milliseconds 500
if (Restore-Previous) { Start-Process -FilePath $exe -ArgumentList '--update-failed' }
exit 1
