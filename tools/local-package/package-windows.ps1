# Build a Trome Windows installer locally.
#   powershell -ExecutionPolicy Bypass -File tools\local-package\package-windows.ps1
# Copies this checkout into the Floorp-Runtime tree (as CI does), then runs
# package-windows.sh inside MozillaBuild. Output: C:\trome-build\out
param(
  [string]$RuntimeDir = 'C:\trome-build\runtime',
  [string]$MozillaBuild = 'C:\mozilla-build'
)
$ErrorActionPreference = 'Stop'
$src = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$dst = Join-Path $RuntimeDir 'noraneko'

Write-Host "==> Sync $src -> $dst"
robocopy $src $dst /MIR /NFL /NDL /NJH /NJS /NP /R:1 /W:1 /XD _dist obj-artifact-build-output .claude __pycache__ node_modules | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy failed ($LASTEXITCODE)" }

$env:MOZILLABUILD = "$MozillaBuild\"
$env:SKIP_SYNC = '1'
function ConvertTo-MsysPath([string]$p) {
  $p = $p -replace '\\', '/'
  if ($p -match '^([A-Za-z]):(.*)$') { return '/' + $Matches[1].ToLower() + $Matches[2] }
  return $p
}
$env:RUNTIME_DIR = ConvertTo-MsysPath $RuntimeDir
$env:TROME_SRC = ConvertTo-MsysPath $src
$script = ConvertTo-MsysPath (Join-Path $PSScriptRoot 'package-windows.sh')
& "$MozillaBuild\msys2\usr\bin\bash.exe" -l -c "bash '$script'"
exit $LASTEXITCODE
