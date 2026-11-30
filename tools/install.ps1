# Builds Lume and installs it in %LOCALAPPDATA%\Programs\Lume, with a Start menu shortcut.
# Usage (in the project folder): powershell -ExecutionPolicy Bypass -File ".\tools\install.ps1" [-NoStart]
# Safe to run again at any time: closes the open Lume, swaps the files and opens it again. The window position
# (%APPDATA%\Lume) and the WebView2 profile (%LOCALAPPDATA%\Lume) are never touched.
param([switch]$NoStart)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$project = Join-Path $root 'src\Lume\Lume.csproj'
$target = Join-Path $env:LOCALAPPDATA 'Programs\Lume'
$staging = Join-Path $env:TEMP 'lume-install'

Write-Host 'Compilando...'
if (Test-Path $staging) { Remove-Item $staging -Recurse -Force }
& dotnet publish $project -c Release -o $staging --nologo -v q
if ($LASTEXITCODE -ne 0) { throw 'A compilação falhou (veja as mensagens acima).' }
if (-not (Test-Path (Join-Path $staging 'ui\index.html'))) { throw 'A interface (ui) não foi junto na compilação.' }
Get-ChildItem $staging -Filter *.pdb | Remove-Item -Force

$open = Get-Process Lume -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$target*" }
if ($open) {
    Write-Host 'Fechando o Lume aberto...'
    foreach ($p in $open) { $p.CloseMainWindow() | Out-Null }
    foreach ($p in $open) { if (-not $p.WaitForExit(5000)) { $p.Kill() } }
}

Write-Host "Instalando em $target"
if (Test-Path $target) { Get-ChildItem $target -Force | Remove-Item -Recurse -Force }
New-Item -ItemType Directory -Force $target | Out-Null
Copy-Item (Join-Path $staging '*') $target -Recurse -Force
Remove-Item $staging -Recurse -Force

$exe = Join-Path $target 'Lume.exe'
$shortcut = Join-Path ([Environment]::GetFolderPath('Programs')) 'Lume.lnk'
$shell = New-Object -ComObject WScript.Shell
$lnk = $shell.CreateShortcut($shortcut)
$lnk.TargetPath = $exe
$lnk.WorkingDirectory = $target
$lnk.IconLocation = "$(Join-Path $target 'icon.ico'),0"
$lnk.Description = 'Mostra o que está tocando no PC, com capa, minutagem, espectro e luz ambiente'
$lnk.Save()
Write-Host "Atalho no Menu Iniciar: $shortcut"

if (-not $NoStart) {
    Start-Process $exe
    Write-Host 'Lume aberto.'
}
Write-Host 'Pronto.'
