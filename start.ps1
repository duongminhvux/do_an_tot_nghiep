param([Parameter(ValueFromRemainingArguments=$true)][string[]]$LaunchArgs)
$ErrorActionPreference = 'Stop'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'Install Node.js LTS (22 or 24) and Docker Desktop, then run this script again.'
}
& node (Join-Path $PSScriptRoot 'scripts/docker-up.mjs') --init @LaunchArgs
exit $LASTEXITCODE
