# Screenshots of the real Lume window (WebView2, off screen, never focused) plus the frame rate the page measured.
# Each shot goes to .test\<name>.png with a .json beside it (fps, and for "live" what Windows reports is playing).
# Usage (in the project folder):
#   powershell -ExecutionPolicy Bypass -File .\tools\capture.ps1            # every demo state + live
#   powershell -ExecutionPolicy Bypass -File .\tools\capture.ps1 -Only live
param([string]$Only = '', [switch]$NoBuild)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$out = Join-Path $root '.test'
New-Item -ItemType Directory -Force $out | Out-Null
# Test data stays out of %APPDATA%: the WebView2 profile and the config go here.
$env:LUME_HOME = Join-Path $out 'home'

if (-not $NoBuild) {
    & dotnet build (Join-Path $root 'src\Lume\Lume.csproj') -c Debug --nologo -v q
    if ($LASTEXITCODE -ne 0) { throw 'Build failed.' }
}
$exe = Get-ChildItem (Join-Path $root 'src\Lume\bin\Debug') -Recurse -Filter Lume.exe | Select-Object -First 1
if (-not $exe) { throw 'Lume.exe not found; build first.' }

$shots = @(
    @{ name = 'demo-portrait'; size = '460x760'; demo = '1' },
    @{ name = 'demo-wide-video'; size = '3440x1400'; demo = 'wide' },
    @{ name = 'demo-tall'; size = '1080x1860'; demo = '1' },
    @{ name = 'demo-landscape'; size = '980x560'; demo = '1' },
    @{ name = 'demo-app'; size = '460x760'; demo = 'app' },
    @{ name = 'demo-idle'; size = '460x760'; demo = 'idle' },
    @{ name = 'live'; size = '460x760'; demo = $null }
)
$failed = 0
foreach ($s in $shots) {
    if ($Only -and $s.name -ne $Only) { continue }
    $png = Join-Path $out "$($s.name).png"
    $argList = @('--capture', $png, '--size', $s.size, '--wait', '5')
    if ($s.demo) { $argList += @('--demo', $s.demo) }
    # Windows PowerShell joins the list without quotes, and this folder has a space in its path.
    $quoted = $argList | ForEach-Object { '"' + $_ + '"' }
    $p = Start-Process $exe.FullName -ArgumentList $quoted -PassThru -Wait
    $report = Join-Path $out "$($s.name).json"
    $fps = if (Test-Path $report) { (Get-Content $report -Raw | ConvertFrom-Json).stats.medianFps } else { $null }
    if ($p.ExitCode -ne 0) { $failed++ }
    '{0,-18} exit {1}  median fps {2}' -f $s.name, $p.ExitCode, $(if ($fps) { [math]::Round($fps) } else { '?' })
}
if ($failed) { exit 1 }
