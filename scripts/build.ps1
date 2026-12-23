# Builds dist\AICH-FLOW-Setup-x.x.exe. Copies Node, ffmpeg and AutoHotkey from this PC into runtime\ first.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$runtime = Join-Path $root 'runtime'
New-Item -ItemType Directory -Force $runtime | Out-Null

function Find-Program($name, $places) {
    $found = Get-Command $name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source
    # winget puts small links on PATH; the real program is in the package folder, so look there first
    $real = Get-ChildItem $places -ErrorAction SilentlyContinue | Where-Object Length -gt 100KB | Select-Object -First 1 -ExpandProperty FullName
    if ($real) { return $real }
    if ($found -and (Get-Item $found).Length -gt 100KB) { return $found }
    throw "$name was not found. See 'Build it yourself' in README.md."
}

$programs = [ordered]@{
    'node.exe'         = @("$env:ProgramFiles\nodejs\node.exe")
    'ffmpeg.exe'       = @("$env:LOCALAPPDATA\Microsoft\WinGet\Packages\Gyan.FFmpeg*\*\bin\ffmpeg.exe")
    'AutoHotkey64.exe' = @("$env:LOCALAPPDATA\Programs\AutoHotkey\v2\AutoHotkey64.exe", "$env:ProgramFiles\AutoHotkey\v2\AutoHotkey64.exe")
}
foreach ($p in $programs.Keys) {
    $to = Join-Path $runtime $p
    if (-not (Test-Path $to)) { Copy-Item (Find-Program $p $programs[$p]) $to; Write-Host "copied $p" }
}

$iscc = @("$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe", "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) { throw 'Inno Setup 6 was not found. Install it: winget install JRSoftware.InnoSetup' }
& $iscc /Q (Join-Path $root 'installer\AICH-FLOW.iss')
if ($LASTEXITCODE) { throw "Build failed ($LASTEXITCODE)" }
Get-ChildItem (Join-Path $root 'dist') -Filter *.exe | ForEach-Object { Write-Host "built $($_.FullName)" }
