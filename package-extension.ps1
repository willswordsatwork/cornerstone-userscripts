# Packages the Chrome extension for sharing.
#
# The extension is this folder: background.js loads the userscripts as they are, so there is
# one copy of the code for both a userscript manager (Violentmonkey, Tampermonkey) and Chrome. This script copies only the files the
# extension needs into dist\ and zips them, so you can send the zip to another administrator.
#
# Run it from any folder:
#   powershell -ExecutionPolicy Bypass -File .\package-extension.ps1

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$manifest = Get-Content (Join-Path $root 'manifest.json') -Raw | ConvertFrom-Json
$version = $manifest.version

# 1. FILES the extension needs: the manifest, the background worker and settings page, every
#    userscript scripts.json lists (background.js registers them), and the icons
$files = @('manifest.json', 'scripts.json', $manifest.background.service_worker, $manifest.action.default_popup, 'settings.js', 'settings.css')
$scripts = Get-Content (Join-Path $root 'scripts.json') -Raw -Encoding UTF8 | ConvertFrom-Json
foreach ($s in $scripts) { $files += $s.files }
foreach ($p in $manifest.icons.PSObject.Properties) { $files += $p.Value }
$files = $files | Select-Object -Unique
foreach ($f in $files) {
    if (-not (Test-Path (Join-Path $root $f))) { throw "manifest.json names $f, but the file is missing." }
}

# 2. STAGE them in dist\csod-report-settings-extension (kept unzipped too, for Load unpacked)
$dist = Join-Path $root 'dist'
$stage = Join-Path $dist 'csod-report-settings-extension'
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Force $stage | Out-Null
foreach ($f in $files) {
    $target = Join-Path $stage $f
    New-Item -ItemType Directory -Force (Split-Path $target) | Out-Null
    Copy-Item (Join-Path $root $f) $target
}

# 3. ZIP
$zip = Join-Path $dist "csod-report-settings-extension-$version.zip"
if (Test-Path $zip) { Remove-Item $zip -Force }
# Built entry by entry: Compress-Archive in Windows PowerShell 5.1 writes "icons\icon16.png" with a
# backslash, which other unzip tools and the Chrome Web Store reject. Zip paths must use "/".
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$archive = [System.IO.Compression.ZipFile]::Open($zip, 'Create')
try {
    foreach ($f in $files) {
        [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, (Join-Path $stage $f), ($f -replace '\\', '/'))
    }
} finally { $archive.Dispose() }
Write-Output "Packaged version $version ($($files.Count) files):"
Write-Output "  Folder: $stage"
Write-Output "  Zip:    $zip"
