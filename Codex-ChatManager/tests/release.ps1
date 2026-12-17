$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$temp = Join-Path $root ('.sandbox\clean-' + [guid]::NewGuid().ToString('N'))
$market = Join-Path $temp 'market'
$previous = Join-Path $temp 'probe'
$env:CODEX_HOME = Join-Path $temp 'profile'
$env:HUB_TEST_HOME = $env:CODEX_HOME
$env:CODEX_HUB_DATA = Join-Path $temp 'hub'
$env:HUB_FILES_ONLY = '1'
$vsProfile = Join-Path $temp 'vscode-profile'
$extensions = Join-Path $temp 'extensions'
$version = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
$zip = Join-Path $root "dist\codex-hub-$version.zip"
$sampleDir = Join-Path $env:CODEX_HOME 'sessions'
$sample = Join-Path $sampleDir 'rollout-shared.jsonl'
New-Item -ItemType Directory -Force -Path $sampleDir | Out-Null
$lines = @(
  '{"type":"session_meta","payload":{"id":"shared","source":"cli","originator":"codex_cli_rs","cwd":"D:/Shared"}}'
  '{"type":"event_msg","timestamp":"2026-12-01T12:00:00Z","payload":{"type":"user_message","message":"GuideController.ts"}}'
)
[IO.File]::WriteAllLines($sample, $lines, [Text.UTF8Encoding]::new($false))
$initial = (Get-FileHash -LiteralPath $sample).Hash

function Assert-HubExitCode {

  if ($LASTEXITCODE -ne 0) {
    throw "Test process failed, code $LASTEXITCODE"
  }
}

function Install-HubSample {

  param([string] $Source)

  codex plugin marketplace add $Source --json
  Assert-HubExitCode
  codex plugin add codex-hub@codex-hub-local --json
  Assert-HubExitCode
}

function Uninstall-HubSample {

  if ($env:CODEX_HOME -ne (Join-Path $temp 'profile')) {
    throw 'Unexpected test home'
  }

  codex plugin remove codex-hub@codex-hub-local --json
  Assert-HubExitCode
  codex plugin marketplace remove codex-hub-local
  Assert-HubExitCode
}

Expand-Archive -LiteralPath $zip -DestinationPath $market
Set-Location -LiteralPath $root
Install-HubSample -Source $market
node tests/host.mjs
Assert-HubExitCode
$cache = Join-Path $env:CODEX_HOME "plugins\cache\codex-hub-local\codex-hub\$version"
$env:HUB_SERVER = Join-Path $cache 'runtime\server.cjs'
node tests/tools.mjs
Assert-HubExitCode
node tests/installed.mjs
Assert-HubExitCode
node $env:HUB_SERVER --check
Assert-HubExitCode
$backup = node $env:HUB_SERVER --backup | ConvertFrom-Json
Assert-HubExitCode
node $env:HUB_SERVER --restore $backup.name
Assert-HubExitCode
node $env:HUB_SERVER --repair-index
Assert-HubExitCode

$vsix = Join-Path $market "codex-hub-bridge-$version.vsix"
code --user-data-dir $vsProfile --extensions-dir $extensions --install-extension $vsix
Assert-HubExitCode
$installed = code --user-data-dir $vsProfile --extensions-dir $extensions --list-extensions --show-versions
Assert-HubExitCode
if ($installed -notcontains "codex-hub-local.codex-hub-bridge@$version") {
  throw 'Missing VS Code Bridge in the isolated profile'
}

code --user-data-dir $vsProfile --extensions-dir $extensions --uninstall-extension codex-hub-local.codex-hub-bridge
Assert-HubExitCode
Uninstall-HubSample

if ((Get-FileHash -LiteralPath $sample).Hash -ne $initial) {
  throw 'Synthetic source changed during the rollout'
}

if (Test-Path -LiteralPath $env:HUB_SERVER) {
  throw 'Unexpected plugin cache after uninstall'
}

$checkpoint = Join-Path $root 'dist\codex-hub-m0-0.1.0.zip'
if (Test-Path -LiteralPath $checkpoint) {
  Expand-Archive -LiteralPath $checkpoint -DestinationPath $previous
  Install-HubSample -Source $previous
  node tests/host.mjs
  Assert-HubExitCode
  Uninstall-HubSample
  Install-HubSample -Source $market
  node $env:HUB_SERVER --check
  Assert-HubExitCode
  Uninstall-HubSample
  Write-Output 'Rolled back to 0.1.0 and reinstalled the current version.'
}

if ((Get-FileHash -LiteralPath $sample).Hash -ne $initial) {
  throw 'Source mismatch after rollback'
}

Write-Output 'Verified fresh install, tools, migration, restore, repair, optional extension, uninstall and source preservation.'
