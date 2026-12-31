# Intended only for an ephemeral GitHub-hosted Windows runner.
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows' -or !$env:RUNNER_TEMP) {
  throw 'Run this check on a GitHub-hosted Windows runner.'
}
$version = (Get-Content -Raw -LiteralPath 'package.json' | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+(-(alpha|beta)\.\d+)?$') { throw 'Unexpected version' }
$expected = @{setup = $env:EXPECTED_SETUP; portable = $env:EXPECTED_PORTABLE}
$sums = Get-Content -LiteralPath 'release/SHA256SUMS.txt'
foreach ($kind in @('setup','portable')) {
  $name = "MicMore-$version-x64-$kind.exe"
  $file = (Resolve-Path -LiteralPath (Join-Path 'release' $name)).Path
  $actual = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($expected[$kind] -notmatch '^[a-fA-F0-9]{64}$' -or $actual -ne $expected[$kind] -or "$actual  $name" -notin $sums) {
    throw "Unexpected checksum for $kind"
  }
  if ($kind -eq 'setup') { $setup = $file }
  Write-Output "PASS $kind SHA-256 $actual"
}

$installDir = Join-Path $env:RUNNER_TEMP ("micmore-install-" + [Guid]::NewGuid().ToString('N'))
$app = Join-Path $installDir 'MicMore.exe'
$uninstaller = Join-Path $installDir 'Uninstall MicMore.exe'
$install = Start-Process -FilePath $setup -ArgumentList '/S','/currentuser',"/D=$installDir" -WindowStyle Hidden -Wait -PassThru
if ($install.ExitCode -ne 0 -or !(Test-Path -LiteralPath $app) -or !(Test-Path -LiteralPath $uninstaller)) {
  throw "Installation failed with code $($install.ExitCode)"
}
Write-Output 'PASS clean per-user install'
try {
  node scripts/windows-package-smoke.cjs $app
  if ($LASTEXITCODE) { throw 'Installed application failed to start' }
} finally {
  $remove = Start-Process -FilePath $uninstaller -ArgumentList '/S' -WindowStyle Hidden -Wait -PassThru
  if ($remove.ExitCode -ne 0 -or (Test-Path -LiteralPath $app)) { throw 'Uninstall failed' }
  Write-Output 'PASS uninstall'
}
