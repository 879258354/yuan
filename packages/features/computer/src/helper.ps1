param()

# Persistent desktop helper. Reads one JSON request per line from stdin,
# writes one JSON response per line to stdout.
#
# Why persistent: every fresh powershell.exe costs ~1.5s (process start +
# Add-Type compiles C# through CodeDom). Loading once drops a screenshot to
# roughly a tenth of that.
#
# Everything here is ASCII on purpose: PowerShell 5.1 decodes BOM-less UTF-8
# as ANSI, so non-ASCII comments can swallow newlines and break the parser.
# Incoming JSON is ASCII-escaped (\uXXXX) by the Bun side for the same reason.

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
try { [Console]::InputEncoding = [System.Text.Encoding]::UTF8 } catch {}

Add-Type -AssemblyName System.Drawing

# Fast pixel vision (compiled C#): find the sheet grid and the active cell.
# PowerShell per-pixel loops take 3s and miss; compiled LockBits takes ~20ms.
# Capture uses PrintWindow so it still works when the target window is covered.
if (-not ('YuanVision' -as [type])) {
  Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;

public static class YuanVision
{
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

    // Previous frame kept in memory so the next call can report what actually changed.
    static byte[] prevBuf = null;
    static int prevW = 0, prevH = 0;

    static int[] Peaks(int[] c, int thresh, int maxWidth)
    {
        var list = new List<int>();
        int s = -1;
        for (int k = 0; k <= c.Length; k++)
        {
            bool on = k < c.Length && c[k] >= thresh;
            if (on) { if (s < 0) s = k; }
            else if (s >= 0)
            {
                if (k - s <= maxWidth) list.Add((s + k - 1) / 2);
                s = -1;
            }
        }
        return list.ToArray();
    }

    static int[] BestGroup(int[] p, int maxGap)
    {
        int bestS = 0, bestL = 0, s = 0;
        for (int k = 1; k <= p.Length; k++)
        {
            if (k == p.Length || p[k] - p[k - 1] > maxGap)
            {
                int len = k - s;
                if (len > bestL) { bestL = len; bestS = s; }
                s = k;
            }
        }
        var res = new int[Math.Max(0, bestL)];
        if (bestL > 0) Array.Copy(p, bestS, res, 0, bestL);
        return res;
    }

    static byte[] Grab(IntPtr hwnd, int x0, int y0, int x1, int y1, out int w, out int h, out int stride)
    {
        w = x1 - x0; h = y1 - y0; stride = 0;
        var bmp = new Bitmap(w, h, PixelFormat.Format24bppRgb);
        try
        {
            if (hwnd != IntPtr.Zero)
            {
                using (var g = Graphics.FromImage(bmp))
                {
                    IntPtr hdc = g.GetHdc();
                    PrintWindow(hwnd, hdc, 2);
                    g.ReleaseHdc(hdc);
                }
            }
            else
            {
                using (var g = Graphics.FromImage(bmp))
                    g.CopyFromScreen(x0, y0, 0, 0, new Size(w, h), CopyPixelOperation.SourceCopy);
            }
            var rc = new Rectangle(0, 0, w, h);
            BitmapData bd = bmp.LockBits(rc, ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
            stride = bd.Stride;
            var buf = new byte[stride * h];
            Marshal.Copy(bd.Scan0, buf, 0, buf.Length);
            bmp.UnlockBits(bd);
            return buf;
        }
        finally { bmp.Dispose(); }
    }

    // Analyze a captured frame: light gray grid lines + green active-cell border.
    static string Analyze(byte[] buf, int stride, int w, int h, int ox, int oy)
    {
        int[] vc = new int[w];
        int[] hc = new int[h];
        int x, y, i;
        for (y = 0; y < h; y++)
        {
            int row = y * stride;
            for (x = 0; x < w; x++)
            {
                i = row + x * 3;
                int b = buf[i], g2 = buf[i + 1], r = buf[i + 2];
                int mx = Math.Max(r, Math.Max(g2, b));
                int mn = Math.Min(r, Math.Min(g2, b));
                // Grid lines in WPS/Excel are light blue-gray (e.g. 195,203,221),
                // not neutral gray. Keep anything light but clearly not white.
                if (mx <= 250 && mn >= 140 && (mx - mn) <= 45) { vc[x]++; hc[y]++; }
            }
        }

        int[] vp = Peaks(vc, (int)(h * 0.45), 8);
        int[] hp = Peaks(hc, (int)(w * 0.45), 8);
        int[] cols = BestGroup(vp, 700);
        int[] rows = BestGroup(hp, 170);

        // The row-number gutter is a wide light-gray band; its right edge is
        // column A's left edge (the gutter border merges with the band, so the
        // A/B boundary is the first detected line, not column A itself).
        int gut = -1, gutEnd = -1;
        {
            int runStart = -1;
            int vThresh = (int)(h * 0.45);
            for (int k = 0; k <= w; k++)
            {
                bool on = k < w && vc[k] >= vThresh;
                if (on) { if (runStart < 0) runStart = k; }
                else if (runStart >= 0)
                {
                    if (k - runStart > 12 && (gut < 0 || (k - runStart) > (gutEnd - gut)))
                    {
                        gut = runStart; gutEnd = k;
                    }
                    runStart = -1;
                }
            }
        }

        int x0 = cols.Length > 0 ? cols[0] + 3 : (int)(w * 0.06);
        int y0 = rows.Length > 0 ? rows[0] + 3 : (int)(h * 0.20);
        int ax0 = 999999, ay0 = 999999, ax1 = -1, ay1 = -1;
        for (y = y0; y < h; y++)
        {
            int row = y * stride;
            for (x = x0; x < w; x++)
            {
                i = row + x * 3;
                int b = buf[i], g2 = buf[i + 1], r = buf[i + 2];
                if (g2 > 110 && (g2 - r) > 40 && (g2 - b) > 40)
                {
                    if (x < ax0) ax0 = x;
                    if (x > ax1) ax1 = x;
                    if (y < ay0) ay0 = y;
                    if (y > ay1) ay1 = y;
                }
            }
        }

        var sb = new StringBuilder();
        sb.Append("{\"ok\":true,\"w\":").Append(w).Append(",\"h\":").Append(h);
        sb.Append(",\"ox\":").Append(ox).Append(",\"oy\":").Append(oy);
        sb.Append(",\"cols\":").Append(Arr(cols));
        sb.Append(",\"rows\":").Append(Arr(rows));
        sb.Append(",\"gutter\":").Append(gutEnd > 0 ? ox + gutEnd : -1);
        if (ax1 > ax0 && ay1 > ay0)
            sb.Append(",\"active\":[").Append(ox + ax0).Append(",").Append(oy + ay0).Append(",")
              .Append(ax1 - ax0 + 1).Append(",").Append(ay1 - ay0 + 1).Append("]");
        else
            sb.Append(",\"active\":null");
        sb.Append("}");
        return sb.ToString();
    }

    public static string ScanWindow(IntPtr hwnd)
    {
        RECT r;
        if (!GetWindowRect(hwnd, out r)) return "{\"ok\":false,\"error\":\"no rect\"}";
        int w = r.Right - r.Left, h = r.Bottom - r.Top;
        if (w < 40 || h < 40) return "{\"ok\":false,\"error\":\"bad rect\"}";
        int stride;
        byte[] buf = Grab(hwnd, r.Left, r.Top, r.Right, r.Bottom, out w, out h, out stride);
        return Analyze(buf, stride, w, h, r.Left, r.Top);
    }

    public static string ScanScreen(IntPtr hwnd)
    {
        RECT r;
        if (!GetWindowRect(hwnd, out r)) return "{\"ok\":false,\"error\":\"no rect\"}";
        int w = r.Right - r.Left, h = r.Bottom - r.Top;
        if (w < 40 || h < 40) return "{\"ok\":false,\"error\":\"bad rect\"}";
        int stride;
        byte[] buf = Grab(IntPtr.Zero, r.Left, r.Top, r.Right, r.Bottom, out w, out h, out stride);
        return Analyze(buf, stride, w, h, r.Left, r.Top);
    }

    // Screen capture over the window rect, compared with the previous frame.
    // Used as the closed-loop "did my action actually change anything?" check.
    public static string Diff(IntPtr hwnd)
    {
        RECT r;
        if (!GetWindowRect(hwnd, out r)) return "{\"ok\":false,\"error\":\"no rect\"}";
        int w = r.Right - r.Left, h = r.Bottom - r.Top;
        if (w < 40 || h < 40) return "{\"ok\":false,\"error\":\"bad rect\"}";
        int stride;
        byte[] cur = Grab(IntPtr.Zero, r.Left, r.Top, r.Right, r.Bottom, out w, out h, out stride);

        if (prevBuf == null || prevW != w || prevH != h || prevBuf.Length != cur.Length)
        {
            prevBuf = cur; prevW = w; prevH = h;
            return "{\"ok\":true,\"seed\":true}";
        }

        int x, y, i, cnt = 0, x0 = w, y0 = h, x1 = -1, y1 = -1;
        for (y = 0; y < h; y++)
        {
            int row = y * stride;
            for (x = 0; x < w; x++)
            {
                i = row + x * 3;
                int d1 = cur[i] - prevBuf[i]; if (d1 < 0) d1 = -d1;
                int d2 = cur[i + 1] - prevBuf[i + 1]; if (d2 < 0) d2 = -d2;
                int d3 = cur[i + 2] - prevBuf[i + 2]; if (d3 < 0) d3 = -d3;
                if (d1 > 24 || d2 > 24 || d3 > 24)
                {
                    cnt++;
                    if (x < x0) x0 = x; if (x > x1) x1 = x;
                    if (y < y0) y0 = y; if (y > y1) y1 = y;
                }
            }
        }

        prevBuf = cur; prevW = w; prevH = h;
        var sb = new StringBuilder("{\"ok\":true,\"pct\":");
        sb.Append(Math.Round(cnt * 10000.0 / (w * h)) / 100.0);
        if (x1 >= x0 && y1 >= y0)
            sb.Append(",\"changed\":[").Append(r.Left + x0).Append(",").Append(r.Top + y0).Append(",")
              .Append(x1 - x0 + 1).Append(",").Append(y1 - y0 + 1).Append("]");
        else
            sb.Append(",\"changed\":null");
        return sb.Append("}").ToString();
    }

    // Draw numbered boxes on a PrintWindow capture (Set-of-Mark grounding).
    // boxes = "x,y,w,h,label;x,y,w,h,label" in absolute screen coords, ASCII only.
    public static string Annotate(IntPtr hwnd, string boxes, string outPath)
    {
        RECT r;
        if (!GetWindowRect(hwnd, out r)) return "{\"ok\":false,\"error\":\"no rect\"}";
        int w = r.Right - r.Left, h = r.Bottom - r.Top;
        if (w < 40 || h < 40) return "{\"ok\":false,\"error\":\"bad rect\"}";

        using (var bmp = new Bitmap(w, h, PixelFormat.Format24bppRgb))
        {
            using (var g = Graphics.FromImage(bmp))
            {
                IntPtr hdc = g.GetHdc();
                PrintWindow(hwnd, hdc, 2);
                g.ReleaseHdc(hdc);
            }

            using (var g = Graphics.FromImage(bmp))
            {
                g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
                using (var font = new Font("Segoe UI", 13, FontStyle.Bold))
                using (var pen = new Pen(Color.FromArgb(255, 255, 140, 0), 2))
                using (var bg = new SolidBrush(Color.FromArgb(235, 200, 30, 30)))
                {
                    foreach (var part in boxes.Split(';'))
                    {
                        if (part.Trim().Length == 0) continue;
                        var f = part.Split(',');
                        if (f.Length < 5) continue;
                        int bx, by, bw, bh;
                        if (!int.TryParse(f[0], out bx)) continue;
                        if (!int.TryParse(f[1], out by)) continue;
                        if (!int.TryParse(f[2], out bw)) continue;
                        if (!int.TryParse(f[3], out bh)) continue;
                        if (bw < 4 || bh < 4) continue;
                        int px = bx - r.Left, py = by - r.Top;
                        g.DrawRectangle(pen, px, py, bw, bh);

                        string lbl = f[4];
                        var sz = g.MeasureString(lbl, font);
                        int ty = py - (int)sz.Height - 2;
                        if (ty < 0) ty = py + 2;
                        int tx = px;
                        if (tx + sz.Width + 6 > w) tx = w - (int)sz.Width - 6;
                        if (tx < 0) tx = 0;
                        g.FillRectangle(bg, tx, ty, sz.Width + 6, sz.Height + 2);
                        g.DrawString(lbl, font, Brushes.White, tx + 3, ty + 1);
                    }
                }
            }

            bmp.Save(outPath, ImageFormat.Png);
        }

        return "{\"ok\":true,\"path\":\"" + outPath.Replace("\\", "\\\\") + "\",\"w\":" + w + ",\"h\":" + h + "}";
    }

    static string Arr(int[] a)
    {
        var sb = new StringBuilder("[");
        for (int k = 0; k < a.Length; k++)
        {
            if (k > 0) sb.Append(",");
            sb.Append(a[k]);
        }
        return sb.Append("]").ToString();
    }

    // Long dark lines in a PrintWindow capture. Coordinates are window-local.
    // Grid lines (light gray) stay below the darkness threshold, so this only
    // reports real drawn borders. Returns "h|y|x0|x1;..." then "v|x|y0|y1;..."
    public static string DarkLines(IntPtr hwnd, int minLen)
    {
        RECT r;
        if (!GetWindowRect(hwnd, out r)) return "";
        int w = r.Right - r.Left, h = r.Bottom - r.Top;
        if (w < 40 || h < 40) return "";
        int stride;
        byte[] buf = Grab(hwnd, 0, 0, w, h, out w, out h, out stride);

        Func<int, int, double> lum = (x, y) =>
        {
            int i = y * stride + x * 3;
            return 0.299 * buf[i + 2] + 0.587 * buf[i + 1] + 0.114 * buf[i];
        };

        var hs = new List<string>();
        int curY = -10, curX0 = 0, curX1 = 0;
        for (int y = 0; y < h; y++)
        {
            int run = 0, best = 0, bs = 0, be = 0, s = 0;
            for (int x = 0; x < w; x++)
            {
                if (lum(x, y) < 165)
                {
                    if (run == 0) s = x;
                    run++;
                    if (run > best) { best = run; bs = s; be = x; }
                }
                else run = 0;
            }
            if (best >= minLen)
            {
                if (y <= curY + 2 && bs <= curX1 + 8 && be >= curX0 - 8)
                {
                    if (bs < curX0) curX0 = bs;
                    if (be > curX1) curX1 = be;
                    curY = y;
                }
                else
                {
                    if (curY >= 0) hs.Add(curY + "|" + curX0 + "|" + curX1);
                    curY = y; curX0 = bs; curX1 = be;
                }
            }
        }
        if (curY >= 0) hs.Add(curY + "|" + curX0 + "|" + curX1);

        var vs = new List<string>();
        int curX = -10, curY0 = 0, curY1 = 0;
        for (int x = 0; x < w; x++)
        {
            int run = 0, best = 0, bs = 0, be = 0, s = 0;
            for (int y = 0; y < h; y++)
            {
                if (lum(x, y) < 165)
                {
                    if (run == 0) s = y;
                    run++;
                    if (run > best) { best = run; bs = s; be = y; }
                }
                else run = 0;
            }
            if (best >= minLen)
            {
                if (x <= curX + 2 && bs <= curY1 + 8 && be >= curY0 - 8)
                {
                    if (bs < curY0) curY0 = bs;
                    if (be > curY1) curY1 = be;
                    curX = x;
                }
                else
                {
                    if (curX >= 0) vs.Add(curX + "|" + curY0 + "|" + curY1);
                    curX = x; curY0 = bs; curY1 = be;
                }
            }
        }
        if (curX >= 0) vs.Add(curX + "|" + curY0 + "|" + curY1);

        var sb = new StringBuilder();
        for (int k = 0; k < hs.Count; k++) { if (k > 0) sb.Append(";"); sb.Append("h|").Append(hs[k]); }
        for (int k = 0; k < vs.Count; k++) { if (sb.Length > 0) sb.Append(";"); sb.Append("v|").Append(vs[k]); }
        return sb.ToString();
    }

    // Largest near-white rectangle in the window (the document page).
    // Returns "x,y,w,h" in window-local coords, or "" when not found.
    public static string WhiteRect(IntPtr hwnd)
    {
        RECT r;
        if (!GetWindowRect(hwnd, out r)) return "";
        int w = r.Right - r.Left, h = r.Bottom - r.Top;
        if (w < 80 || h < 80) return "";
        int stride;
        byte[] buf = Grab(hwnd, 0, 0, w, h, out w, out h, out stride);

        int bx0 = int.MaxValue, by0 = int.MaxValue, bx1 = -1, by1 = -1;
        for (int y = 0; y < h; y++)
        {
            int run = 0, best = 0, bs = 0, s = 0;
            int row = y * stride;
            for (int x = 0; x < w; x++)
            {
                int i = row + x * 3;
                bool white = buf[i] > 235 && buf[i + 1] > 235 && buf[i + 2] > 235;
                if (white) { if (run == 0) s = x; run++; if (run > best) { best = run; bs = s; } }
                else run = 0;
            }
            if (best > w * 0.2)
            {
                if (bs < bx0) bx0 = bs;
                if (bs + best - 1 > bx1) bx1 = bs + best - 1;
                if (y < by0) by0 = y;
                if (y > by1) by1 = y;
            }
        }
        if (bx1 <= bx0 || by1 <= by0) return "";
        return bx0 + "," + by0 + "," + (bx1 - bx0 + 1) + "," + (by1 - by0 + 1);
    }

    // 1:1 crop of a screen rect from a PrintWindow capture, saved as PNG.
    public static string Crop(IntPtr hwnd, int x, int y, int cw, int ch, string outPath)
    {
        RECT r;
        if (!GetWindowRect(hwnd, out r)) return "{\"ok\":false,\"error\":\"no rect\"}";
        int w = r.Right - r.Left, h = r.Bottom - r.Top;
        if (w < 40 || h < 40) return "{\"ok\":false,\"error\":\"bad rect\"}";
        int lx = Math.Max(0, x - r.Left), ly = Math.Max(0, y - r.Top);
        if (lx >= w || ly >= h) return "{\"ok\":false,\"error\":\"outside\"}";
        cw = Math.Min(cw, w - lx); ch = Math.Min(ch, h - ly);
        if (cw < 8 || ch < 8) return "{\"ok\":false,\"error\":\"too small\"}";

        using (var full = new Bitmap(w, h, PixelFormat.Format24bppRgb))
        {
            using (var g = Graphics.FromImage(full))
            {
                IntPtr hdc = g.GetHdc();
                PrintWindow(hwnd, hdc, 2);
                g.ReleaseHdc(hdc);
            }
            using (var crop = new Bitmap(cw, ch, PixelFormat.Format24bppRgb))
            {
                using (var g = Graphics.FromImage(crop))
                    g.DrawImage(full, new Rectangle(0, 0, cw, ch), new Rectangle(lx, ly, cw, ch), GraphicsUnit.Pixel);
                crop.Save(outPath, ImageFormat.Png);
            }
        }
        return "{\"ok\":true,\"path\":\"" + outPath.Replace("\\", "\\\\") + "\",\"w\":" + cw + ",\"h\":" + ch + "}";
    }
}
'@
}

if (-not ('YuanNative' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class YuanNative {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, System.Text.StringBuilder buf, int max);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, System.Text.StringBuilder buf, int max);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, ref RECT r);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hWnd, uint flags);
}
'@
}
try { [void][YuanNative]::SetProcessDpiAwarenessContext([IntPtr](-4)) } catch {}

$SM_XVIRTUALSCREEN = 76
$SM_YVIRTUALSCREEN = 77
$SM_CXVIRTUALSCREEN = 78
$SM_CYVIRTUALSCREEN = 79

function Get-VirtualScreen {
  return @{
    left   = [YuanNative]::GetSystemMetrics($SM_XVIRTUALSCREEN)
    top    = [YuanNative]::GetSystemMetrics($SM_YVIRTUALSCREEN)
    width  = [YuanNative]::GetSystemMetrics($SM_CXVIRTUALSCREEN)
    height = [YuanNative]::GetSystemMetrics($SM_CYVIRTUALSCREEN)
  }
}

function Invoke-Shot {
  param($req)

  $vs = Get-VirtualScreen
  $x = [int]$req.x; $y = [int]$req.y; $w = [int]$req.width; $h = [int]$req.height
  if ($req.full -or $w -le 0 -or $h -le 0) {
    $x = $vs.left; $y = $vs.top; $w = $vs.width; $h = $vs.height
  }

  $shot = [System.Drawing.Bitmap]::new($w, $h, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $g = [System.Drawing.Graphics]::FromImage($shot)
  $g.CopyFromScreen($x, $y, 0, 0, [System.Drawing.Size]::new($w, $h), [System.Drawing.CopyPixelOperation]::SourceCopy)
  $g.Dispose()

  $scale = 1.0
  $img = $shot
  $maxWidth = [int]$req.maxWidth
  if ($maxWidth -le 0) { $maxWidth = 1400 }

  if ($maxWidth -gt 0 -and $w -gt $maxWidth) {
    $scale = $maxWidth / $w
    $nw = $maxWidth
    $nh = [int][Math]::Max(1, [Math]::Round($h * $scale))
    $img = [System.Drawing.Bitmap]::new($nw, $nh)
    $g2 = [System.Drawing.Graphics]::FromImage($img)
    $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g2.DrawImage($shot, 0, 0, $nw, $nh)
    $g2.Dispose()
  }

  $gridStep = [int]$req.gridStep
  if ($gridStep -le 0) { $gridStep = 200 }
  $gridStep = [Math]::Max(20, $gridStep)

  if ($req.grid) {
    $dw = [System.Drawing.Graphics]::FromImage($img)
    $penV = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(90, 255, 0, 128), 1)
    $penH = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(90, 0, 160, 255), 1)
    $brush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(235, 255, 40, 150))
    $font = [System.Drawing.Font]::new('Consolas', 9, [System.Drawing.FontStyle]::Bold)

    # NOTE: PowerShell variables are case-insensitive. Origin is $x/$y, so the
    # loop counters must NOT be $x/$y or the loop never advances.
    $gx = [Math]::Ceiling($x / $gridStep) * $gridStep
    while ((($gx - $x) * $scale) -lt $img.Width) {
      $px = [int](($gx - $x) * $scale)
      $dw.DrawLine($penV, $px, 0, $px, $img.Height)
      $dw.DrawString([string]$gx, $font, $brush, [single]($px + 2), [single]2)
      $gx += $gridStep
    }

    $gy = [Math]::Ceiling($y / $gridStep) * $gridStep
    while ((($gy - $y) * $scale) -lt $img.Height) {
      $py = [int](($gy - $y) * $scale)
      $dw.DrawLine($penH, 0, $py, $img.Width, $py)
      $dw.DrawString([string]$gy, $font, $brush, [single]2, [single]($py + 1))
      $gy += $gridStep
    }

    $dw.Dispose(); $penV.Dispose(); $penH.Dispose(); $brush.Dispose(); $font.Dispose()
  }

  $quality = [int]$req.quality
  if ($quality -le 0) { $quality = 72 }

  $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() |
    Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
  $ep = [System.Drawing.Imaging.EncoderParameters]::new(1)
  $ep.Param[0] = [System.Drawing.Imaging.EncoderParameter]::new([System.Drawing.Imaging.Encoder]::Quality, [long]$quality)
  $img.Save([string]$req.out, $codec, $ep)
  $ep.Dispose()

  $meta = [ordered]@{
    ok       = $true
    path     = $req.out
    mime     = 'image/jpeg'
    origin   = @($x, $y)
    real     = @($w, $h)
    sent     = @($img.Width, $img.Height)
    scale    = [Math]::Round($scale, 4)
    grid     = [bool]$req.grid
    gridStep = $gridStep
  }

  if (-not [object]::ReferenceEquals($img, $shot)) { $img.Dispose() }
  $shot.Dispose()
  return $meta
}

function Invoke-Windows {
  $list = @()
  foreach ($p in Get-Process) {
    if ($p.MainWindowHandle -eq 0) { continue }
    if (-not $p.MainWindowTitle) { continue }
    $sb = New-Object System.Text.StringBuilder 256
    $cls = ''
    try {
      [void][YuanNative]::GetClassName([IntPtr]$p.MainWindowHandle, $sb, 256)
      $cls = $sb.ToString()
    } catch {}
    $list += [ordered]@{
      hwnd  = [long]$p.MainWindowHandle
      pid   = [int]$p.Id
      title = [string]$p.MainWindowTitle
      exe   = [string]$p.ProcessName
      cls   = [string]$cls
    }
  }
  return @{ ok = $true; windows = $list }
}

function Invoke-ClipGet {
  $v = ''
  try { $v = Get-Clipboard -Raw } catch {}
  return @{ ok = $true; text = [string]$v }
}

function Invoke-ClipSet {
  param($req)
  Set-Clipboard -Value ([string]$req.text)
  return @{ ok = $true }
}

function Invoke-Launch {
  param($req)
  Start-Process ([string]$req.target)
  return @{ ok = $true }
}

# ---- UI Automation ----
# Reading the accessibility tree beats guessing pixels: exact coordinates,
# no image tokens, and it works when the window is partly covered.
if (-not ('YuanUia' -as [type])) {
  try { Add-Type -AssemblyName UIAutomationClient } catch {}
  try { Add-Type -AssemblyName UIAutomationTypes } catch {}
}

function Get-UiaRoot {
  param($hwnd, $procId)
  $AE = [System.Windows.Automation.AutomationElement]
  if ($hwnd -and [int]$hwnd -ne 0) {
    $c = [System.Windows.Automation.PropertyCondition]::new($AE::NativeWindowHandleProperty, [int]$hwnd)
    $root = $AE::RootElement.FindFirst([System.Windows.Automation.TreeScope]::Children, $c)
    if ($root) { return $root }
  }
  # Fall back to the process root window when UIA cannot find it.
  if ($procId -and [int]$procId -ne 0) {
    $c2 = [System.Windows.Automation.PropertyCondition]::new($AE::ProcessIdProperty, [int]$procId)
    $root2 = $AE::RootElement.FindFirst([System.Windows.Automation.TreeScope]::Children, $c2)
    if ($root2) { return $root2 }
  }
  if (-not $hwnd -and -not $procId) { return $AE::RootElement }
  return $null
}

function ConvertTo-UiaRow {
  param($el)
  try {
    $cur = $el.Current
    if ($cur.IsOffscreen) { return $null }
    $t = [string]$cur.ControlType.ProgrammaticName -replace '^ControlType\.', ''
    $n = [string]$cur.Name
    $r = $cur.BoundingRectangle
    if ($r.Width -le 0 -or $r.Height -le 0) { return $null }
    $interactive = @('Button', 'Edit', 'MenuItem', 'ListItem', 'Hyperlink', 'CheckBox', 'RadioButton', 'TabItem', 'ComboBox', 'Slider', 'TreeItem', 'DataItem')
    if (-not $n -and ($interactive -notcontains $t)) { return $null }
    return [ordered]@{
      type    = $t
      name    = $n
      x       = [int]$r.X
      y       = [int]$r.Y
      w       = [int]$r.Width
      h       = [int]$r.Height
      aid     = [string]$cur.AutomationId
      enabled = [bool]$cur.IsEnabled
    }
  } catch {
    return $null
  }
}

function Invoke-UiaFind {
  param($req)
  $AE = [System.Windows.Automation.AutomationElement]
  $root = $null
  if ($req.desktop) {
    # Desktop level: menus and in-app dialogs are not separate windows here.
    $root = $AE::RootElement
  } else {
    $root = Get-UiaRoot $req.hwnd $req.pid
  }
  if (-not $root) { return @{ ok = $false; error = 'window not found' } }

  $name = [string]$req.name
  $type = [string]$req.type
  $max = [int]$req.max
  if ($max -le 0) { $max = 60 }

  # Exact-name lookup first: FindFirst is far cheaper than enumerating everything.
  if ($name -and -not $req.substring) {
    try {
      $c = [System.Windows.Automation.PropertyCondition]::new($AE::NameProperty, $name)
      $hit = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $c)
      if ($hit) {
        $row = ConvertTo-UiaRow $hit
        if ($row) {
          if (-not $type -or $row.type -eq $type) {
            return @{ ok = $true; elements = @($row); exact = $true }
          }
        }
      }
    } catch {}
  }

  $all = $null
  $out = New-Object System.Collections.ArrayList

  # Bounded breadth-first walk instead of FindAll(Descendants):
  # FindAll enumerates the whole tree even for virtualization-heavy apps
  # (Chrome/Electron), which costs 1.5s+ and returns nothing useful.
  # A node budget keeps a failed read fast (~200ms) and still finds controls.
  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
  if ($req.deep) { $walker = [System.Windows.Automation.TreeWalker]::RawViewWalker }
  $queue = New-Object System.Collections.Queue
  $queue.Enqueue($root)
  $visited = 0
  $budget = 400
  if ($req.subtree) { $budget = [int]$req.budget; if ($budget -le 0) { $budget = 400 } }
  if ($req.desktop) { $budget = 2500 }

  while ($queue.Count -gt 0 -and $visited -lt $budget) {
    if ($out.Count -ge $max) { break }
    $node = $queue.Dequeue()
    $visited++
    try {
      $child = $walker.GetFirstChild($node)
      while ($child) {
        $queue.Enqueue($child)
        $row = ConvertTo-UiaRow $child
        if ($row) {
          if (-not $type -or $row.type -eq $type) {
            if (-not $name -or ($row.name -like ('*' + $name + '*'))) {
              [void]$out.Add($row)
            }
          }
        }
        $child = $walker.GetNextSibling($child)
      }
    } catch {}
  }

  return @{ ok = $true; elements = @($out); exact = $false; visited = $visited }
}

function Invoke-Dialogs {
  $out = New-Object System.Collections.ArrayList
  foreach ($p in Get-Process) {
    try {
      if ($p.MainWindowHandle -eq 0) { continue }
      $sb = New-Object System.Text.StringBuilder 256
      $cls = ''
      try { [void][YuanNative]::GetClassName([IntPtr]$p.MainWindowHandle, $sb, 256); $cls = $sb.ToString() } catch {}
      if ($cls -ne '#32770') { continue }
      [void]$out.Add([ordered]@{
        hwnd  = [long]$p.MainWindowHandle
        title = [string]$p.MainWindowTitle
        pid   = [int]$p.Id
        exe   = [string]$p.ProcessName
      })
    } catch {}
  }
  return @{ ok = $true; dialogs = @($out) }
}

function Invoke-UiaFormula {
  param($req)
  $root = Get-UiaRoot $req.hwnd $req.pid
  if (-not $root) { return @{ ok = $false; error = 'window not found' } }

  $AE = [System.Windows.Automation.AutomationElement]
  $walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
  $queue = New-Object System.Collections.Queue
  $queue.Enqueue($root)
  $visited = 0
  $nb = $null
  $edits = @()

  $wantName = [string]$req.name
  if (-not $wantName) { $wantName = "NameBox" }
  while ($queue.Count -gt 0 -and $visited -lt 900) {
    $node = $queue.Dequeue()
    $visited++
    try {
      $child = $walker.GetFirstChild($node)
      while ($child) {
        $queue.Enqueue($child)
        try {
          $cur = $child.Current
          $ct = [string]$cur.ControlType.ProgrammaticName
          $nm = [string]$cur.Name
          if ($ct -eq 'ControlType.ComboBox' -and ($nm -eq $wantName -or $nm -eq 'Address')) { $nb = $child }
          elseif ($ct -eq 'ControlType.Edit') {
            $r = $cur.BoundingRectangle
            if ($r.Width -gt 40) {
              $edits += [pscustomobject]@{ el = $child; x = [int]$r.X; y = [int]$r.Y; w = [int]$r.Width; h = [int]$r.Height }
            }
          }
        } catch {}
        $child = $walker.GetNextSibling($child)
      }
    } catch {}
  }

  $addr = ''
  $nbx = 0; $nby = 0; $nbw = 0; $nbh = 0
  if ($nb) {
    try { $r = $nb.Current.BoundingRectangle; $nbx = [int]$r.X; $nby = [int]$r.Y; $nbw = [int]$r.Width; $nbh = [int]$r.Height } catch {}
    try {
      $p = $nb.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
      $addr = [string]$p.Current.Value
    } catch {}
  }

  $val = ''
  if ($nbx -gt 0) {
    $fb = $edits | Where-Object { $_.x -gt ($nbx + $nbw - 20) -and $_.y -gt ($nby - 30) -and $_.y -lt ($nby + 90) } | Sort-Object x | Select-Object -First 1
    if ($fb) {
      try {
        $p2 = $fb.el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
        $val = [string]$p2.Current.Value
      } catch {}
    }
  }

  return @{ ok = $true; addr = $addr; value = $val; nameBoxX = $nbx; nameBoxY = $nby; nameBoxW = $nbw; nameBoxH = $nbh }
}

function Invoke-SelRect {
  param($req)
  $hwnd = [int]$req.hwnd
  if (-not $hwnd) { $hwnd = [YuanNative]::GetForegroundWindow() }
  if (-not $hwnd) { return @{ ok = $false; error = 'no window' } }

  $r = New-Object YuanNative+RECT
  if (-not [YuanNative]::GetWindowRect([IntPtr]$hwnd, [ref]$r)) { return @{ ok = $false; error = 'no rect' } }
  $x0 = [int]$r.Left; $y0 = [int]$r.Top
  $w = [int]($r.Right - $r.Left); $h = [int]($r.Bottom - $r.Top)
  if ($w -le 0 -or $h -le 0) { return @{ ok = $false; error = 'bad rect' } }

  $bmp = [System.Drawing.Bitmap]::new($w, $h, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($x0, $y0, 0, 0, [System.Drawing.Size]::new($w, $h), [System.Drawing.CopyPixelOperation]::SourceCopy)
  $g.Dispose()
  $rect = [System.Drawing.Rectangle]::new(0, 0, $w, $h)
  $data = $bmp.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $stride = $data.Stride
  $buf = New-Object byte[] ($stride * $h)
  [System.Runtime.InteropServices.Marshal]::Copy($data.Scan0, $buf, 0, $buf.Length)
  $bmp.UnlockBits($data)
  $bmp.Dispose()

  function Is-Green([int]$sx, [int]$sy) {
    $i = $sy * $stride + $sx * 3
    if ($i -lt 0 -or ($i + 2) -ge $buf.Length) { return $false }
    $bb = $buf[$i]; $gg = $buf[$i+1]; $rr = $buf[$i+2]
    return ($gg -gt 110 -and ($gg - $rr) -gt 45 -and ($gg - $bb) -gt 45)
  }

  # Column header: the first cell in the header row, used to locate the sheet area.
  $colX = -1; $colW = 0
  for ($sy = 250; $sy -lt [Math]::Min(360, $h - 1); $sy += 2) {
    $runStart = -1; $bestStart = -1; $bestLen = 0; $cur = -1
    for ($sx = 40; $sx -lt $w; $sx += 1) {
      if (Is-Green $sx $sy) { if ($cur -lt 0) { $cur = $sx } }
      else { if ($cur -ge 0) { $len = $sx - $cur; if ($len -gt $bestLen) { $bestLen = $len; $bestStart = $cur }; $cur = -1 } }
    }
    if ($cur -ge 0) { $len = $w - $cur; if ($len -gt $bestLen) { $bestLen = $len; $bestStart = $cur } }
    if ($bestLen -gt 30 -and $bestLen -lt 900) { $colX = $bestStart; $colW = $bestLen; break }
  }

  # Row header: the first cell in the first column, used to locate the sheet area.
  $rowY = -1; $rowH = 0
  for ($sx = 20; $sx -lt [Math]::Min(120, $w - 1); $sx += 2) {
    $bestStartY = -1; $bestLenY = 0; $curY = -1
    for ($sy = 260; $sy -lt $h; $sy += 1) {
      if (Is-Green $sx $sy) { if ($curY -lt 0) { $curY = $sy } }
      else { if ($curY -ge 0) { $len = $sy - $curY; if ($len -gt $bestLenY) { $bestLenY = $len; $bestStartY = $curY }; $curY = -1 } }
    }
    if ($curY -ge 0) { $len = $h - $curY; if ($len -gt $bestLenY) { $bestLenY = $len; $bestStartY = $curY } }
    if ($bestLenY -gt 10 -and $bestLenY -lt 200) { $rowY = $bestStartY; $rowH = $bestLenY; break }
  }

  $out = [ordered]@{}
  $out['ok'] = $true
  if ($colX -ge 0 -and $colW -gt 0 -and $rowY -ge 0 -and $rowH -gt 0) {
    $out['rect'] = @(($x0 + $colX), ($y0 + $rowY), $colW, $rowH)
  } else {
    $out['rect'] = $null
    $out['hint'] = ('colX=' + $colX + ' colW=' + $colW + ' rowY=' + $rowY + ' rowH=' + $rowH)
  }
  return $out
}
function Invoke-UiaCell {
  param($req)
  $root = Get-UiaRoot $req.hwnd $req.pid
  if (-not $root) { return @{ ok = $false; error = 'window not found' } }
  $walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
  $queue = New-Object System.Collections.Queue
  $queue.Enqueue($root)
  $visited = 0
  while ($queue.Count -gt 0 -and $visited -lt 600) {
    $node = $queue.Dequeue()
    $visited++
    try {
      $child = $walker.GetFirstChild($node)
      while ($child) {
        $queue.Enqueue($child)
        try {
          $cur = $child.Current
          if ($cur.ControlType.ProgrammaticName -eq 'ControlType.Edit') {
            $val = ''
            try { $p = $child.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern); $val = [string]$p.Current.Value } catch {}
            if ($val -match '^[A-Z]{1,3}[0-9]{1,7}$') {
              return @{ ok = $true; addr = $val }
            }
          }
        } catch {}
        $child = $walker.GetNextSibling($child)
      }
    } catch {}
  }
  return @{ ok = $false; error = 'cell address box not found' }
}

function Invoke-UiaFocused {
  try {
    $el = [System.Windows.Automation.AutomationElement]::FocusedElement
    if (-not $el) { return @{ ok = $true; focused = $null } }
    $cur = $el.Current
    $r = $cur.BoundingRectangle
    return @{
      ok = $true
      focused = [ordered]@{
        type    = ([string]$cur.ControlType.ProgrammaticName -replace '^ControlType\.', '')
        name    = [string]$cur.Name
        aid     = [string]$cur.AutomationId
        enabled = [bool]$cur.IsEnabled
        x       = [int]$r.X
        y       = [int]$r.Y
        w       = [int]$r.Width
        h       = [int]$r.Height
      }
    }
  } catch {
    return @{ ok = $false; error = $_.Exception.Message }
  }
}

function Invoke-UiaInvoke {
  param($req)
  $AE = [System.Windows.Automation.AutomationElement]
  if ($req.desktop) {
    $root = $AE::RootElement
  } else {
    $root = Get-UiaRoot $req.hwnd $req.pid
  }
  if (-not $root) { return @{ ok = $false; error = 'window not found' } }
  $name = [string]$req.name
  if (-not $name) { return @{ ok = $false; error = 'name required' } }

  $c = [System.Windows.Automation.PropertyCondition]::new($AE::NameProperty, $name)
  $hit = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $c)

  # Exact name match fails when the same label sits on a different control (e.g. a CheckBox), so retry loosely.
  if (-not $hit) {
    $walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
    $queue = New-Object System.Collections.Queue
    $queue.Enqueue($root)
    $visited = 0
    while ($queue.Count -gt 0 -and $visited -lt 600 -and -not $hit) {
      $node = $queue.Dequeue()
      $visited++
      try {
        $child = $walker.GetFirstChild($node)
        while ($child) {
          $queue.Enqueue($child)
          try {
            $cur = $child.Current
            $nm = [string]$cur.Name
            if ($nm -eq $name -or $nm -like ($name + '*')) { $hit = $child; break }
          } catch {}
          $child = $walker.GetNextSibling($child)
        }
      } catch {}
    }
  }
  if (-not $hit) { return @{ ok = $false; error = ('element not found: ' + $name) } }

  try {
    $p = $hit.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
    $p.Invoke()
    return @{ ok = $true; via = 'invoke' }
  } catch {}

  try {
    $r = $hit.Current.BoundingRectangle
    if ($r.Width -le 0 -or $r.Height -le 0) { return @{ ok = $false; error = 'element has no bounds' } }
    return @{ ok = $true; via = 'rect'; x = [int]($r.X + $r.Width / 2); y = [int]($r.Y + $r.Height / 2) }
  } catch {
    return @{ ok = $false; error = 'cannot read bounds' }
  }
}

function Invoke-Grid {
  param($req)
  $hwnd = [int]$req.hwnd
  if (-not $hwnd) { $hwnd = [YuanNative]::GetForegroundWindow() }
  if (-not $hwnd) { return @{ ok = $false; error = 'no window' } }
  $mode = [string]$req.mode
  if ($mode -eq 'window') {
    $json = [YuanVision]::ScanWindow([IntPtr]$hwnd)
  } else {
    $json = [YuanVision]::ScanScreen([IntPtr]$hwnd)
  }
  return ($json | ConvertFrom-Json)
}

function Invoke-FgWin {
  $h = [YuanNative]::GetForegroundWindow()
  if (-not $h) { return @{ ok = $false; error = 'no foreground' } }
  $tb = New-Object System.Text.StringBuilder 512
  [void][YuanNative]::GetWindowText($h, $tb, 512)
  $cb = New-Object System.Text.StringBuilder 256
  [void][YuanNative]::GetClassName($h, $cb, 256)
  $r = New-Object YuanNative+RECT
  [void][YuanNative]::GetWindowRect($h, [ref]$r)
  return @{
    ok = $true
    hwnd = [int]$h
    title = $tb.ToString()
    cls = $cb.ToString()
    x = [int]$r.Left
    y = [int]$r.Top
    w = [int]($r.Right - $r.Left)
    h = [int]($r.Bottom - $r.Top)
  }
}

function ColLetter {
  param([int]$n)
  $s = ''
  $x = $n
  while ($x -gt 0) {
    $r = ($x - 1) % 26
    $s = [char](65 + $r) + $s
    $x = [math]::Floor(($x - 1) / 26)
  }
  return $s
}

function Map-LineStyle {
  param($ls, $wt)
  if ($null -eq $ls) { return 'none' }
  $n = [int]$ls
  if ($n -eq -4142 -or $n -eq 0) { return 'none' }
  if ($n -eq -4119) { return 'double' }
  if ($n -eq -4118) { return 'dotted' }
  if ($n -eq -4115 -or $n -eq 4 -or $n -eq 5) { return 'dashed' }
  if ($n -eq 1) {
    if ($wt -eq -4138) { return 'medium' }
    if ($wt -eq 4) { return 'thick' }
    return 'thin'
  }
  return 'thin'
}

function Map-Align {
  param($a)
  $n = 0
  try { $n = [int]$a } catch { return 'left' }
  if ($n -eq -4131) { return 'left' }
  if ($n -eq -4108) { return 'center' }
  if ($n -eq -4152) { return 'right' }
  return 'left'
}

function BgrToHex {
  param($c)
  if ($null -eq $c) { return $null }
  $n = 0
  try { $n = [int]$c } catch { return $null }
  if ($n -eq 16777215 -or $n -lt 0) { return $null }
  $r = $n -band 255
  $g = ($n -shr 8) -band 255
  $b = ($n -shr 16) -band 255
  return ('#{0:X2}{1:X2}{2:X2}' -f $r, $g, $b)
}

function Read-Edge {
  param($cell, $idx)
  try {
    $ls = $cell.Borders.Item($idx).LineStyle
    if ($null -eq $ls) { return 'none' }
    $n = [int]$ls
    if ($n -eq -4142 -or $n -eq 0) { return 'none' }
    $wt = 0
    try { $wt = $cell.Borders.Item($idx).Weight } catch {}
    return (Map-LineStyle $n $wt)
  } catch { return 'none' }
}

function StyleToOle {
  param($s)
  switch ([string]$s) {
    'thin'   { return @{ ls = 1; wt = 2 } }
    'medium' { return @{ ls = 1; wt = -4138 } }
    'thick'  { return @{ ls = 1; wt = 4 } }
    'double' { return @{ ls = -4119; wt = 2 } }
    'dashed' { return @{ ls = -4115; wt = 2 } }
    'dotted' { return @{ ls = -4118; wt = 2 } }
    default  { return @{ ls = -4142; wt = 2 } }
  }
}

function AlignToOle {
  param($h)
  switch ([string]$h) {
    'center' { return -4108 }
    'right'  { return -4152 }
    default  { return -4131 }
  }
}

function HexToBgr {
  param($hex)
  if (-not $hex) { return 16777215 }
  $h = ([string]$hex).TrimStart('#')
  if ($h.Length -ne 6) { return 16777215 }
  try {
    $r = [Convert]::ToInt32($h.Substring(0,2),16)
    $g = [Convert]::ToInt32($h.Substring(2,2),16)
    $b = [Convert]::ToInt32($h.Substring(4,2),16)
    return ($b * 65536 + $g * 256 + $r)
  } catch { return 16777215 }
}

function Apply-Edge {
  param($rng, $idx, $st)
  $rng.Borders.Item($idx).LineStyle = $st.ls
  if ($st.ls -eq 1) { $rng.Borders.Item($idx).Weight = $st.wt }
}

function Invoke-WinRect {
  param($req)
  $h = [int]$req.hwnd
  if ($h -le 0) { return @{ ok = $false; error = 'no hwnd' } }
  $r = New-Object YuanNative+RECT
  if (-not [YuanNative]::GetWindowRect([IntPtr]$h, [ref]$r)) { return @{ ok = $false; error = 'bad hwnd' } }
  return @{ ok = $true; x = [int]$r.Left; y = [int]$r.Top; w = [int]($r.Right - $r.Left); h = [int]($r.Bottom - $r.Top) }
}

function Invoke-DarkLines {
  param($req)
  $h = [int]$req.hwnd
  if ($h -le 0) { return @{ ok = $false; error = 'no hwnd' } }
  $min = 80
  if ($req.min) { $min = [int]$req.min }
  try {
    $raw = [YuanVision]::DarkLines([IntPtr]$h, $min)
  } catch { return @{ ok = $false; error = $_.Exception.Message } }
  $hs = New-Object 'System.Collections.Generic.List[object]'
  $vs = New-Object 'System.Collections.Generic.List[object]'
  foreach ($part in ([string]$raw).Split(';')) {
    if (-not $part) { continue }
    $f = $part.Split('|')
    if ($f.Length -lt 4) { continue }
    if ($f[0] -eq 'h') { $hs.Add(@{ at = [int]$f[1]; from = [int]$f[2]; to = [int]$f[3] }) }
    else { $vs.Add(@{ at = [int]$f[1]; from = [int]$f[2]; to = [int]$f[3] }) }
  }
  return @{ ok = $true; h = $hs; v = $vs }
}

function Invoke-WhiteRect {
  param($req)
  $h = [int]$req.hwnd
  if ($h -le 0) { return @{ ok = $false; error = 'no hwnd' } }
  try {
    $raw = [YuanVision]::WhiteRect([IntPtr]$h)
  } catch { return @{ ok = $false; error = $_.Exception.Message } }
  if (-not $raw) { return @{ ok = $false; error = 'no page found' } }
  $f = ([string]$raw).Split(',')
  if ($f.Length -lt 4) { return @{ ok = $false; error = 'bad rect' } }
  return @{ ok = $true; x = [int]$f[0]; y = [int]$f[1]; w = [int]$f[2]; h = [int]$f[3] }
}

function Invoke-Crop {
  param($req)
  $h = [int]$req.hwnd
  if ($h -le 0) { return @{ ok = $false; error = 'no hwnd' } }
  try {
    $raw = [YuanVision]::Crop([IntPtr]$h, [int]$req.x, [int]$req.y, [int]$req.w, [int]$req.h, [string]$req.out)
  } catch { return @{ ok = $false; error = $_.Exception.Message } }
  try { return ($raw | ConvertFrom-Json) } catch { return @{ ok = $false; error = 'bad json' } }
}

function Invoke-SheetFormat {
  param($req)
  $ops = $req.ops
  if (-not $ops) { return @{ ok = $false; error = 'no ops' } }
  try {
    $et = [Runtime.InteropServices.Marshal]::GetActiveObject('KET.Application')
  } catch {
    return @{ ok = $false; error = 'WPS is not running' }
  }
  # Bind to the workbook we mean. With several tabs open the COM "active"
  # workbook and the visible tab can be different documents.
  if ($req.book) { try { $et.Workbooks.Item([string]$req.book).Activate() } catch {} }
  $ws = $null
  try { $ws = $et.ActiveSheet } catch {}
  if (-not $ws) { return @{ ok = $false; error = 'no active sheet' } }

  $done = 0
  $errs = @()
  foreach ($op in $ops) {
    $k = ''
    try {
      $k = [string]$op.op
      switch ($k) {
        'clearBorders' {
          # WPS: Range.Borders.LineStyle = xlNone poisons later border writes
          # (properties read back fine, nothing is ever painted). Clear per edge.
          $rng = $ws.Range([string]$op.range)
          for ($k = 7; $k -le 12; $k++) { $rng.Borders.Item($k).LineStyle = -4142 }
        }
        'border' {
          $rng = $ws.Range([string]$op.range)
          $st = StyleToOle $op.style
          $e = [string]$op.edge
          if ($e -eq 'out') {
            Apply-Edge $rng 7 $st
            Apply-Edge $rng 8 $st
            Apply-Edge $rng 9 $st
            Apply-Edge $rng 10 $st
          } elseif ($e -eq 'top') { Apply-Edge $rng 8 $st }
          elseif ($e -eq 'bottom') { Apply-Edge $rng 9 $st }
          elseif ($e -eq 'left') { Apply-Edge $rng 7 $st }
          elseif ($e -eq 'right') { Apply-Edge $rng 10 $st }
          elseif ($e -eq 'insideH') { Apply-Edge $rng 12 $st }
          elseif ($e -eq 'insideV') { Apply-Edge $rng 11 $st }
        }
        'bold' {
          $ws.Range([string]$op.range).Font.Bold = ($op.on -eq $true)
        }
        'align' {
          $ws.Range([string]$op.range).HorizontalAlignment = (AlignToOle $op.h)
        }
        'format' {
          $ws.Range([string]$op.range).NumberFormat = [string]$op.code
        }
        'fill' {
          if ($null -eq $op.color -or [string]$op.color -eq '') {
            $ws.Range([string]$op.range).Interior.Pattern = -4142
          } else {
            $c = HexToBgr $op.color
            $ws.Range([string]$op.range).Interior.Color = $c
          }
        }
        'colWidth' {
          $ws.Columns.Item([int]$op.col).ColumnWidth = [double]$op.w
        }
        'rowHeight' {
          $from = [int]$op.from
          $to = [int]$op.to
          $ws.Rows.Item(($from.ToString() + ':' + $to.ToString())).RowHeight = [double]$op.h
        }
        'select' {
          $ws.Range([string]$op.range).Select()
        }
        'closeBook' {
          $n = [string]$op.name
          if ($n) {
            try {
              $et.DisplayAlerts = $false
              $et.Workbooks.Item($n).Close($false)
            } catch {
            } finally {
              try { $et.DisplayAlerts = $true } catch {}
            }
          }
        }
        default { $errs += ('unknown op: ' + $k) }
      }
      $done++
    } catch {
      $errs += ($k + ': ' + $_.Exception.Message)
    }
  }
  return @{ ok = $true; done = $done; errors = $errs }
}

function Invoke-SheetEnsure {
  param($req)
  $et = $null
  try { $et = [Runtime.InteropServices.Marshal]::GetActiveObject('KET.Application') } catch {}
  if (-not $et) {
    try { $et = New-Object -ComObject KET.Application } catch {
      return @{ ok = $false; error = 'cannot start WPS/Excel COM' }
    }
  }
  try { $et.Visible = $true } catch {}

  $cnt = 0
  try { $cnt = [int]$et.Workbooks.Count } catch {}

  $needNew = ($req.new -eq $true)
  if ($needNew -and $cnt -gt 0) {
    # Reuse the current document when it is completely blank (avoid piling up workbooks).
    try {
      $ur = $et.ActiveSheet.UsedRange
      $blank = ([int]$ur.Rows.Count -le 1) -and ([int]$ur.Columns.Count -le 1) -and ([string]$ur.Cells.Item(1,1).Text -eq '')
      if ($blank) { $needNew = $false }
    } catch {}
  }

  $created = $false
  if ($needNew -or $cnt -eq 0) {
    $et.Workbooks.Add() | Out-Null
    $created = $true
  }

  $wb = $null; $ws = $null; $w = $null
  try { $wb = $et.ActiveWorkbook } catch {}
  # A fresh workbook is a new tab; activate it explicitly or the visible tab
  # and the COM "active" workbook can drift apart (format one, look at another).
  if ($created -and $wb) { try { $wb.Activate() } catch {} }
  try { $ws = $et.ActiveSheet } catch {}
  try { $w = $et.ActiveWindow } catch {}
  $h = 0
  try { $h = [int]$w.Hwnd } catch {}
  if ($h -le 0) {
    try { $w.Activate() } catch {}
    Start-Sleep -Milliseconds 120
    try { $h = [int]$et.ActiveWindow.Hwnd } catch {}
  }
  # COM Hwnd often points at a child window; UI actions and captures need the top-level window.
  if ($h -gt 0) {
    try {
      $root = [YuanNative]::GetAncestor([IntPtr]$h, 2)
      if ($root -ne [IntPtr]::Zero) { $h = [int]$root }
    } catch {}
  }

  $title = ''
  try { $title = [string]$wb.Name } catch {}
  $sheet = ''
  try { $sheet = [string]$ws.Name } catch {}

  return @{ ok = $true; hwnd = $h; title = $title; book = $title; sheet = $sheet; created = $created }
}

function Invoke-SheetState {
  param($req)
  try {
    $et = [Runtime.InteropServices.Marshal]::GetActiveObject('KET.Application')
  } catch {
    return @{ ok = $false; error = 'WPS is not running (KET.Application not found)' }
  }
  if ($req.book) { try { $et.Workbooks.Item([string]$req.book).Activate() } catch {} }
  try {
    $ws = $et.ActiveSheet
    if (-not $ws) { return @{ ok = $false; error = 'no active sheet' } }

    $addr = [string]$req.range
    if (-not $addr) {
      $ur = $ws.UsedRange
      if (-not $ur) { return @{ ok = $false; error = 'empty sheet' } }
      $u0r = [int]$ur.Row
      $u0c = [int]$ur.Column
      $unr = [int]$ur.Rows.Count
      $unc = [int]$ur.Columns.Count
      $addr = ((ColLetter $u0c) + $u0r) + ':' + ((ColLetter ($u0c + $unc - 1)) + ($u0r + $unr - 1))
    }

    $range = $ws.Range($addr)
    $nr = [int]$range.Rows.Count
    $nc = [int]$range.Columns.Count
    if ($nr * $nc -gt 400) { return @{ ok = $false; error = ('range too big: ' + $nr + 'x' + $nc + ' (max 400 cells)') } }
    $startR = [int]$range.Row
    $startC = [int]$range.Column

    $cells = @{}
    for ($i = 0; $i -lt $nr; $i++) {
      $r = $startR + $i
      for ($j = 0; $j -lt $nc; $j++) {
        $c = $startC + $j
        $cell = $ws.Cells.Item($r, $c)
        $a = (ColLetter $c) + $r

        $v = ''
        try { $v = [string]$cell.Text } catch {}
        if ($v -eq '') {
          try { $t = $cell.Value2; if ($null -ne $t) { $v = [string]$t } } catch {}
        }
        $bold = $false
        try { $fb = $cell.Font.Bold; if ($fb -eq -1 -or $fb -eq $true) { $bold = $true } } catch {}
        $fsz = 11
        try { $fsz = [double]$cell.Font.Size } catch {}
        $hal = 'left'
        try { $hal = Map-Align $cell.HorizontalAlignment } catch {}
        $fmt = ''
        try { $fmt = [string]$cell.NumberFormat } catch {}
        $fill = $null
        try { $fill = BgrToHex $cell.Interior.Color } catch {}

        $cells[$a] = @{
          addr = $a
          value = $v
          bold = $bold
          fontSize = $fsz
          hAlign = $hal
          numberFormat = $fmt
          fill = $fill
          edges = @{
            top = Read-Edge $cell 8
            right = Read-Edge $cell 10
            bottom = Read-Edge $cell 9
            left = Read-Edge $cell 7
          }
        }
      }
    }

    $colWidths = @()
    for ($k = 0; $k -lt $nc; $k++) {
      $w = 0.0
      try { $w = [double]$ws.Columns.Item($startC + $k).ColumnWidth } catch {}
      $colWidths += [math]::Round($w, 2)
    }
    $rowHeights = @()
    for ($k = 0; $k -lt $nr; $k++) {
      $h = 0.0
      try { $h = [double]$ws.Rows.Item($startR + $k).RowHeight } catch {}
      $rowHeights += [math]::Round($h, 2)
    }

    $sheetName = ''
    try { $sheetName = [string]$ws.Name } catch {}

    return @{
      ok = $true
      sheet = $sheetName
      range = $addr
      rows = $nr
      cols = $nc
      cells = $cells
      colWidths = $colWidths
      rowHeights = $rowHeights
    }
  } catch {
    return @{ ok = $false; error = ('sheetstate failed: ' + $_.Exception.Message) }
  }
}

function Invoke-VFrame {
  param($req)
  $hwnd = [int]$req.hwnd
  if (-not $hwnd) { $hwnd = [YuanNative]::GetForegroundWindow() }
  if (-not $hwnd) { return @{ ok = $false; error = 'no window' } }
  return ([YuanVision]::Diff([IntPtr]$hwnd) | ConvertFrom-Json)
}

function Invoke-Annotate {
  param($req)
  $hwnd = [int]$req.hwnd
  if (-not $hwnd) { $hwnd = [YuanNative]::GetForegroundWindow() }
  if (-not $hwnd) { return @{ ok = $false; error = 'no window' } }
  $boxes = [string]$req.boxes
  $out = [string]$req.path
  if (-not $out) { return @{ ok = $false; error = 'no path' } }
  return ([YuanVision]::Annotate([IntPtr]$hwnd, $boxes, $out) | ConvertFrom-Json)
}

function Invoke-Request {
  param($req)
  switch ([string]$req.cmd) {
    'ping'    { return @{ ok = $true; pong = $true } }
    'screen'  { return @{ ok = $true; screen = (Get-VirtualScreen) } }
    'shot'    { return Invoke-Shot $req }
    'windows' { return Invoke-Windows }
    'clipget' { return Invoke-ClipGet }
    'clipset' { return Invoke-ClipSet $req }
    'launch'  { return Invoke-Launch $req }
    'uiafind' { return Invoke-UiaFind $req }
    'uiainvoke' { return Invoke-UiaInvoke $req }
    'uiafocused' { return Invoke-UiaFocused }
    'dialogs' { return Invoke-Dialogs }
    'uiacell' { return Invoke-UiaCell $req }
    'uiaformula' { return Invoke-UiaFormula $req }
    'selrect' { return Invoke-SelRect $req }
    'grid'    { return Invoke-Grid $req }
    'vframe'  { return Invoke-VFrame $req }
    'sheetstate' { return Invoke-SheetState $req }
    'sheetensure' { return Invoke-SheetEnsure $req }
    'sheetformat' { return Invoke-SheetFormat $req }
    'darklines' { return Invoke-DarkLines $req }
    'winrect' { return Invoke-WinRect $req }
    'crop' { return Invoke-Crop $req }
    'whiterect' { return Invoke-WhiteRect $req }
    'fgwin'   { return Invoke-FgWin }
    'vdiff'   { return Invoke-VFrame $req }
    'annotate' { return Invoke-Annotate $req }
    default   { return @{ ok = $false; error = ('unknown cmd: ' + [string]$req.cmd) } }
  }
}

# Announce readiness so the parent knows the helper is hot.
@{ ok = $true; ready = $true } | ConvertTo-Json -Compress
[Console]::Out.Flush()

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if ($line.Trim() -eq '') { continue }

  $res = $null
  try {
    $req = $line | ConvertFrom-Json
    $res = Invoke-Request $req
  } catch {
    $res = @{ ok = $false; error = $_.Exception.Message }
  }

  try {
    $res | ConvertTo-Json -Compress -Depth 8
  } catch {
    @{ ok = $false; error = 'serialize failed' } | ConvertTo-Json -Compress
  }
  [Console]::Out.Flush()
}

