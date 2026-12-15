param(
  [int]$X = 0,
  [int]$Y = 0,
  [int]$W = 0,
  [int]$H = 0,
  [int]$ScanY = -1,
  [int]$ScanX = -1,
  [switch]$Sel
)

# Detect table grid lines from screen pixels.
# WPS/Excel cells are not exposed via UIA, so we read the drawn grid:
#   - vertical lines along the row at ScanY  -> every column boundary (x)
#   - horizontal lines along the column ScanX -> every row boundary (y)
# Absolute screen coordinates are used in both input and output.
# ASCII only (PS 5.1 reads BOM-less UTF-8 as ANSI).

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Drawing

if (-not ('ScanDpi' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ScanDpi {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
}
'@
}
try { [void][ScanDpi]::SetProcessDpiAwarenessContext([IntPtr](-4)) } catch {}

if ($W -le 0 -or $H -le 0) {
  $X = [int][ScanDpi]::GetSystemMetrics(76)
  $Y = [int][ScanDpi]::GetSystemMetrics(77)
  $W = [int][ScanDpi]::GetSystemMetrics(78)
  $H = [int][ScanDpi]::GetSystemMetrics(79)
}
if ($W -le 0 -or $H -le 0) { '{"ok":false,"error":"bad rect"}'; exit }

$bmp = [System.Drawing.Bitmap]::new($W, $H, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($X, $Y, 0, 0, [System.Drawing.Size]::new($W, $H), [System.Drawing.CopyPixelOperation]::SourceCopy)
$g.Dispose()

$rect = [System.Drawing.Rectangle]::new(0, 0, $W, $H)
$data = $bmp.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
$stride = $data.Stride
$buf = New-Object byte[] ($stride * $H)
[System.Runtime.InteropServices.Marshal]::Copy($data.Scan0, $buf, 0, $buf.Length)
$bmp.UnlockBits($data)
$bmp.Dispose()

function Is-Line([byte[]]$b, [int]$st, [int]$x, [int]$y) {
  $i = $y * $st + $x * 3
  if ($i -lt 0 -or ($i + 2) -ge $b.Length) { return $false }
  $bb = $b[$i]; $gg = $b[$i + 1]; $rr = $b[$i + 2]
  # light grey grid line: not pure white, not dark content, channels close
  if ($rr -lt 253 -and $rr -gt 140 -and [Math]::Abs($rr - $gg) -lt 14 -and [Math]::Abs($gg - $bb) -lt 14) { return $true }
  return $false
}

function Scan-H([int]$rowAbs) {
  $y = $rowAbs - $Y
  if ($y -lt 0 -or $y -ge $H) { return @() }
  $xs = @()
  for ($x = 1; $x -lt ($W - 1); $x++) {
    if ((Is-Line $buf $stride $x $y) -and -not (Is-Line $buf $stride ($x - 1) $y)) { $xs += ($x + $X) }
  }
  return $xs
}

function Scan-V([int]$colAbs) {
  $x = $colAbs - $X
  if ($x -lt 0 -or $x -ge $W) { return @() }
  $ys = @()
  for ($y = 1; $y -lt ($H - 1); $y++) {
    if ((Is-Line $buf $stride $x $y) -and -not (Is-Line $buf $stride $x ($y - 1))) { $ys += ($y + $Y) }
  }
  return $ys
}

$xs = @()
$ys = @()

if ($ScanY -ge 0) {
  $xs = Scan-H $ScanY
  # too few lines at that row (maybe text) -> try a few nearby rows and keep the richest
  if ($xs.Count -lt 3) {
    foreach ($d in @(6, -6, 12, -12, 18, -18)) {
      $t = Scan-H ($ScanY + $d)
      if ($t.Count -gt $xs.Count) { $xs = $t }
    }
  }
}

if ($ScanX -ge 0) {
  $ys = Scan-V $ScanX
  if ($ys.Count -lt 3) {
    foreach ($d in @(6, -6, 12, -12, 18, -18)) {
      $t = Scan-V ($ScanX + $d)
      if ($t.Count -gt $ys.Count) { $ys = $t }
    }
  }
}

$out = [ordered]@{}
$out['ok'] = $true
$out['xs'] = @($xs)
$out['ys'] = @($ys)
$out | ConvertTo-Json -Compress -Depth 4
