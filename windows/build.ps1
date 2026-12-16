# Build the tiny protocol click helper next to this script (Windows only).
# Uses the C# compiler that ships with .NET Framework 4.x on Windows 10/11.
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$source = Join-Path $root 'DSHFinishNotifyClick.cs'
$output = Join-Path $root 'DSHFinishNotifyClick.exe'
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $csc)) {
  $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
if (-not (Test-Path -LiteralPath $csc)) {
  throw 'The .NET Framework 4.x C# compiler (csc.exe) was not found.'
}

& $csc /nologo /target:winexe /optimize+ /platform:anycpu /debug- /r:System.dll "/out:$output" $source
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Output "built: $output"
