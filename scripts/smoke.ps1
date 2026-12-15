$ErrorActionPreference = "Stop"
$base = "http://127.0.0.1:3001"
$paths = @("/", "/api/projects", "/api/models", "/api/memory")
$failed = 0

foreach ($p in $paths) {
  try {
    $r = Invoke-WebRequest -Uri ($base + $p) -UseBasicParsing -TimeoutSec 8
    Write-Output ("OK   {0} {1}" -f $r.StatusCode, $p)
  } catch {
    Write-Output ("FAIL {0} {1}" -f $p, $_.Exception.Message)
    $failed++
  }
}

if ($failed -gt 0) {
  Write-Output ("smoke failed: {0}" -f $failed)
  exit 1
}

Write-Output "smoke passed"
exit 0
