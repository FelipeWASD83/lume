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
    @{ name = 'demo-change'; size = '460x760'; demo = 'change'; wait = '2.3' },
    @{ name = 'demo-settings'; size = '460x900'; demo = 'panel-settings' },
    @{ name = 'demo-history'; size = '460x760'; demo = 'panel-history' },
    @{ name = 'demo-queue'; size = '1280x760'; demo = 'panel-queue' },
    @{ name = 'live'; size = '460x760'; demo = $null },
    # The library bridge: a stand-in player served as open.spotify.com (tests\fake-player), then Lume's "next"
    # button; it must end on the stand-in's second track.
    @{ name = 'bridge'; size = '460x760'; demo = $null; expect = 'Segunda faixa';
       extra = @('--library', 'spotify', '--library-url', 'https://open.spotify.com/index.html',
                 '--fake-library', (Join-Path $root 'tests\fake-player'), '--act', 'next') },
    # Lume's play/pause on the same stand-in, which also runs a muted loop: it must end paused.
    @{ name = 'bridge-pause'; size = '460x760'; demo = $null; expectPaused = $true;
       extra = @('--library', 'spotify', '--library-url', 'https://open.spotify.com/index.html',
                 '--fake-library', (Join-Path $root 'tests\fake-player'), '--act', 'toggle') },
    # Apple's player keeps one clock across tracks: after "next" the stand-in MusicKit (tests\fake-musickit) must
    # report the second track with a position near zero, not the element's running clock.
    @{ name = 'bridge-musickit'; size = '460x760'; demo = $null; expectApple = 'Segunda';
       extra = @('--library', 'apple', '--library-url', 'https://music.apple.com/index.html',
                 '--fake-library', (Join-Path $root 'tests\fake-musickit'), '--act', 'next') },
    # A library tab must sit over the page in the real window (they are separate native windows); the composed
    # window goes to .test\library-order.window.png.
    @{ name = 'library-order'; size = '460x760'; demo = $null; expectTabOnTop = $true;
       extra = @('--library', 'apple') }
)
$failed = 0
foreach ($s in $shots) {
    if ($Only -and $s.name -ne $Only) { continue }
    $png = Join-Path $out "$($s.name).png"
    $argList = @('--capture', $png, '--size', $s.size, '--wait', $(if ($s.wait) { $s.wait } else { '5' }))
    if ($s.demo) { $argList += @('--demo', $s.demo) }
    if ($s.extra) { $argList += $s.extra }
    # Windows PowerShell joins the list without quotes, and this folder has a space in its path.
    $quoted = $argList | ForEach-Object { '"' + $_ + '"' }
    $p = Start-Process $exe.FullName -ArgumentList $quoted -PassThru -Wait
    $report = Join-Path $out "$($s.name).json"
    $fps = if (Test-Path $report) { (Get-Content $report -Raw | ConvertFrom-Json).stats.medianFps } else { $null }
    if ($p.ExitCode -ne 0) { $failed++ }
    $check = ''
    if ($s.expect) {
        # what the tab itself reports: something else playing on the PC may own the screen meanwhile
        $title = if (Test-Path $report) { (Get-Content $report -Raw -Encoding UTF8 | ConvertFrom-Json).embedded.spotify.title } else { $null }
        if ($title -eq $s.expect) { $check = '  bridge ok' } else { $check = "  BRIDGE FAILED (title: $title)"; $failed++ }
    }
    if ($s.expectTabOnTop) {
        $kids = if (Test-Path $report) { @((Get-Content $report -Raw -Encoding UTF8 | ConvertFrom-Json).children) } else { @() }
        # the tab is the shorter window (it starts below the 44 px bar); it has to come first, which is the top
        $h = $kids | ForEach-Object { [int](($_.rect -split 'x')[-1]) }
        if ($kids.Count -ge 2 -and $h[0] -lt $h[1]) { $check = '  tab on top' } else { $check = '  TAB HIDDEN BEHIND THE PAGE'; $failed++ }
    }
    if ($s.expectApple) {
        $st = if (Test-Path $report) { (Get-Content $report -Raw -Encoding UTF8 | ConvertFrom-Json).embedded.apple } else { $null }
        if ($st -and $st.title -eq $s.expectApple -and $st.position -lt 4) { $check = "  musickit ok (pos $([math]::Round($st.position, 1)))" }
        else { $check = "  MUSICKIT FAILED (title: $($st.title), pos: $($st.position))"; $failed++ }
    }
    if ($s.expectPaused) {
        $st = if (Test-Path $report) { (Get-Content $report -Raw -Encoding UTF8 | ConvertFrom-Json).embedded.spotify } else { $null }
        if ($st -and $st.playing -eq $false) { $check = '  pause ok' } else { $check = "  PAUSE FAILED (playing: $($st.playing))"; $failed++ }
    }
    '{0,-18} exit {1}  median fps {2}{3}' -f $s.name, $p.ExitCode, $(if ($fps) { [math]::Round($fps) } else { '?' }), $check
}
if ($failed) { exit 1 }
