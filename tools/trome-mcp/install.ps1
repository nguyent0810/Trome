# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this file,
# You can obtain one at http://mozilla.org/MPL/2.0/.

# Registers trome-mcp with Claude Code:
#   claude mcp add --scope user trome -- <deno.exe> run -A <repo>\tools\trome-mcp\main.ts
# Usage: powershell -ExecutionPolicy Bypass -File tools\trome-mcp\install.ps1 [-Scope user|project|local] [-Force]

param(
  [ValidateSet("user", "project", "local")]
  [string]$Scope = "user",
  [string]$Deno = "",
  [switch]$Force
)

$ErrorActionPreference = "Stop"

if (-not $Deno) {
  $cmd = Get-Command deno -ErrorAction SilentlyContinue
  if ($cmd) {
    $Deno = $cmd.Source
  } else {
    $Deno = Join-Path $env:LOCALAPPDATA "Microsoft\WinGet\Packages\DenoLand.Deno_Microsoft.Winget.Source_8wekyb3d8bbwe\deno.exe"
  }
}
if (-not (Test-Path $Deno)) { throw "deno.exe not found ($Deno). Install Deno or pass -Deno <path>." }

$claude = Get-Command claude -ErrorAction SilentlyContinue
if (-not $claude) { throw "claude CLI not found in PATH." }

$main = Join-Path $PSScriptRoot "main.ts"

# Warm the Deno cache so the first Claude start is fast.
& $Deno cache --config (Join-Path $PSScriptRoot "deno.json") $main
if ($LASTEXITCODE -ne 0) { throw "deno cache failed." }

if ($Force) {
  & $claude.Source mcp remove --scope $Scope trome 2>$null | Out-Null
}

& $claude.Source mcp add --scope $Scope trome -- $Deno run -A $main
if ($LASTEXITCODE -ne 0) { throw "claude mcp add failed (already added? re-run with -Force)." }

Write-Host ""
Write-Host "Added MCP server 'trome' ($Scope scope)."
Write-Host "Optional, to skip approval prompts, add to ~/.claude/settings.json:"
Write-Host '  { "permissions": { "allow": ["mcp__trome"] } }'
Write-Host ""
Write-Host "Claude Desktop (Settings > Developer > Edit Config):"
$desktop = @{ mcpServers = @{ trome = @{ command = $Deno; args = @("run", "-A", $main) } } } | ConvertTo-Json -Depth 5
Write-Host $desktop
Write-Host ""
Write-Host "Then enable 'Claude dieu khien Trome' in about:hub#/trome."
