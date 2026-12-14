$ErrorActionPreference = 'Stop'
$env:ELECTRON_RUN_AS_NODE = '1'
$env:HARNESS_DIR = Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness'
$runtime = Join-Path $env:HARNESS_DIR 'DeepSeek Harness.exe'
& $runtime --expose-internals (Join-Path $PSScriptRoot 'native.mjs') | Out-Host
exit $LASTEXITCODE
