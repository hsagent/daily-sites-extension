$ErrorActionPreference = 'Stop'
$taskRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$taskDist = Join-Path $taskRoot 'dist'
$taskPackage = Join-Path $taskDist 'DailySites'
$taskArchive = Join-Path $taskDist 'DailySites-Chrome.zip'
if (Test-Path -LiteralPath $taskPackage) {
  Remove-Item -LiteralPath $taskPackage -Recurse -Force
}
if (Test-Path -LiteralPath $taskArchive) {
  Remove-Item -LiteralPath $taskArchive -Force
}
New-Item -ItemType Directory -Path $taskPackage -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $taskPackage 'content') -Force | Out-Null
@('manifest.json', 'background.js', 'shared.js', 'popup.html', 'popup.css', 'popup.js', 'README.md') | ForEach-Object {
  Copy-Item -LiteralPath (Join-Path $taskRoot $_) -Destination $taskPackage -Force
}
Get-ChildItem -LiteralPath (Join-Path $taskRoot 'content') -File -Filter '*.js' | ForEach-Object {
  Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $taskPackage 'content') -Force
}
Compress-Archive -Path (Join-Path $taskPackage '*') -DestinationPath $taskArchive -Force
Write-Output "Unpacked extension: $taskPackage"
Write-Output "Chrome archive: $taskArchive"
