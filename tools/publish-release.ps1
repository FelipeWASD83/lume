# Publishes the current Lume version as a GitHub release (the one the "Check for updates" button downloads).
# Publishing is the maintainer's call: run it by hand.
# Before: raise the version in version.json, src\Lume\Lume.csproj and CHANGELOG.md, commit and push.
# Needs gh logged in (gh auth login) with access to the repository.
#
# -BuildOnly <folder>: does not talk to GitHub and does not need the commit pushed. Builds lume-<version>.zip into that
# folder from the last commit (work not committed yet stays out): the same package a release carries, which the
# Desktop Glow setup installs.
param([string]$BuildOnly = '')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Invoke-Tool([string]$exe, [string[]]$arguments) {
    # In Windows PowerShell, with 'Stop', any stderr line becomes a fatal error even when the tool succeeded.
    $ErrorActionPreference = 'Continue'
    $output = & $exe @arguments 2>&1 | ForEach-Object { "$_" }
    return [pscustomobject]@{ code = $LASTEXITCODE; output = (($output -join "`n").Trim()) }
}

$info = Get-Content (Join-Path $root 'version.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$version = $info.version
$repo = $info.repository
$csproj = Get-Content (Join-Path $root 'src\Lume\Lume.csproj') -Raw -Encoding UTF8
if ($csproj -notmatch "<Version>$([regex]::Escape($version))</Version>") { throw "O Lume.csproj não está na versão $version. Acerte antes." }
$changelog = Get-Content (Join-Path $root 'CHANGELOG.md') -Raw -Encoding UTF8
if ($changelog -notmatch "## $([regex]::Escape($version)) ") { throw "O CHANGELOG.md não tem a seção da versão $version." }

if ($BuildOnly) {
    $out = [IO.Path]::GetFullPath($BuildOnly)
    New-Item -ItemType Directory -Force $out | Out-Null
    $source = Join-Path $out 'source'
    if (Test-Path $source) { Remove-Item $source -Recurse -Force }
    New-Item -ItemType Directory -Force $source | Out-Null
    # the last commit, nothing that only exists in the folder (the Windows tar: Git Bash's would come first in its PATH)
    $tar = Join-Path $out 'source.tar'
    $r = Invoke-Tool git @('archive', '--format=tar', '-o', $tar, 'HEAD')
    if ($r.code -ne 0) { throw "git archive failed: $($r.output)" }
    $r = Invoke-Tool "$env:SystemRoot\System32\tar.exe" @('-xf', $tar, '-C', $source)
    if ($r.code -ne 0) { throw "Could not unpack the exported commit: $($r.output)" }
    Remove-Item $tar -Force
    $committed = (Get-Content (Join-Path $source 'version.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
    if ($committed -ne $version) { throw "version.json says $version but the last commit says $committed. Commit the version first." }

    $app = Join-Path $out 'Lume'
    if (Test-Path $app) { Remove-Item $app -Recurse -Force }
    Write-Host "Lume ${version}: building from the last commit..."
    $r = Invoke-Tool dotnet @('publish', (Join-Path $source 'src\Lume\Lume.csproj'), '-c', 'Release', '-o', $app, '--nologo', '-v', 'q')
    if ($r.code -ne 0) { throw "The build failed: $($r.output)" }
    foreach ($f in 'Lume.exe', 'ui\index.html', 'version.json', 'icon.ico', 'tools\update.ps1') {
        if (-not (Test-Path (Join-Path $app $f))) { throw "The build left no $f." }
    }
    Get-ChildItem $app -Filter *.pdb | Remove-Item -Force

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = Join-Path $out "lume-$version.zip"
    if (Test-Path $zip) { Remove-Item $zip -Force }
    # entry by entry with forward slashes, the same names the release zip has
    $archive = [IO.Compression.ZipFile]::Open($zip, 'Create')
    try {
        $cut = (Resolve-Path $app).Path.TrimEnd('\').Length + 1
        foreach ($f in Get-ChildItem $app -Recurse -File) {
            $name = $f.FullName.Substring($cut).Replace('\', '/')
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $f.FullName, $name, [IO.Compression.CompressionLevel]::Optimal) | Out-Null
        }
    } finally { $archive.Dispose() }
    Remove-Item $source, $app -Recurse -Force
    Write-Host "Package: $zip"
    exit 0
}

if ((Invoke-Tool git @('status', '--porcelain')).output) { throw 'Há mudanças não commitadas. Commite antes de publicar.' }
$r = Invoke-Tool git @('fetch', '-q', 'origin')
if ($r.code -ne 0) { throw "Não deu para falar com o GitHub (git fetch): $($r.output)" }
$local = (Invoke-Tool git @('rev-parse', 'HEAD')).output
$r = Invoke-Tool git @('rev-parse', '@{u}')
if ($r.code -ne 0) { throw 'Este ramo não está ligado ao GitHub. Rode: git push -u origin main' }
if ($local -ne $r.output) { throw 'O commit atual ainda não foi enviado (git push) ou está atrás do GitHub.' }
if ((Invoke-Tool gh @('release', 'view', "v$version", '--repo', $repo)).code -eq 0) { throw "A release v$version já existe." }

# release notes: only this version's section of the CHANGELOG
$lines = $changelog -split "`r?`n"
$found = $lines | Where-Object { $_ -match "^## $([regex]::Escape($version)) " } | Select-Object -First 1
$start = [array]::IndexOf($lines, $found)
$notes = @()
for ($i = $start + 1; $i -lt $lines.Length; $i++) {
    if ($lines[$i] -match '^## ') { break }
    $notes += $lines[$i]
}

$tmp = Join-Path $env:TEMP "lume-release-$version"
if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
$app = Join-Path $tmp 'Lume'
New-Item -ItemType Directory -Force $app | Out-Null
$notesFile = Join-Path $tmp 'notes.md'
[IO.File]::WriteAllText($notesFile, (($notes -join "`n").Trim()), [Text.UTF8Encoding]::new($false))

Write-Host 'Compilando...'
$r = Invoke-Tool dotnet @('publish', 'src\Lume\Lume.csproj', '-c', 'Release', '-o', $app, '--nologo', '-v', 'q')
if ($r.code -ne 0) { throw "A compilação falhou: $($r.output)" }
if (-not (Test-Path (Join-Path $app 'ui\index.html'))) { throw 'A interface (ui) não foi junto na compilação.' }
if (-not (Test-Path (Join-Path $app 'Lume.exe'))) { throw 'Falta o Lume.exe na compilação.' }
Get-ChildItem $app -Filter *.pdb | Remove-Item -Force

# .NET's ZipFile writes forward slashes, as the zip format expects (Compress-Archive in 5.1 writes backslashes).
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = Join-Path $tmp "lume-$version.zip"
[System.IO.Compression.ZipFile]::CreateFromDirectory($app, $zip, [System.IO.Compression.CompressionLevel]::Optimal, $false)

Write-Host "Publicando v$version em $repo com $zip"
$r = Invoke-Tool gh @('release', 'create', "v$version", $zip, '--repo', $repo, '--title', "Lume $version", '--notes-file', $notesFile, '--target', $local)
if ($r.code -ne 0) { throw "O gh não criou a release: $($r.output)" }
Write-Host $r.output
Write-Host 'Pronto. O botão "Procurar atualização" já enxerga esta versão.'
