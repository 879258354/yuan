param()

# Screen corner status pill: "Yuan is doing X".
# Text is read from %TEMP%\yuan-overlay.txt as "<epochMs>|<text>"; empty text = hidden.
# The timestamp makes the pill self-expire even if the server dies mid-action.
# Click anywhere on the pill to dismiss it. No focus stealing, no click-through.
# ASCII only (PS 5.1 reads BOM-less UTF-8 as ANSI).

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

if (-not ('OvlForm' -as [type])) {
  Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;

public class OvlForm : Form
{
    public string Caption = "";
    public event EventHandler Dismiss;

    public OvlForm()
    {
        FormBorderStyle = FormBorderStyle.None;
        TopMost = true;
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        BackColor = Color.FromArgb(24, 26, 33);
        Opacity = 0.94;
        Width = 396;
        Height = 46;
        DoubleBuffered = true;
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer, true);
    }

    protected override bool ShowWithoutActivation { get { return true; } }

    protected override CreateParams CreateParams
    {
        get
        {
            CreateParams cp = base.CreateParams;
            cp.ExStyle |= 0x08000000; // WS_EX_NOACTIVATE
            cp.ExStyle |= 0x00000080; // WS_EX_TOOLWINDOW
            return cp;
        }
    }

    public void SetCaption(string s)
    {
        if (s == Caption) return;
        Caption = s ?? "";
        Invalidate();
    }

    protected override void OnClick(EventArgs e)
    {
        base.OnClick(e);
        if (Dismiss != null) Dismiss(this, e);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        Graphics g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;

        int w = Width, h = Height, r = 16;
        using (GraphicsPath path = new GraphicsPath())
        {
            path.AddArc(0, 0, r * 2, r * 2, 180, 90);
            path.AddArc(w - r * 2 - 1, 0, r * 2, r * 2, 270, 90);
            path.AddArc(w - r * 2 - 1, h - r * 2 - 1, r * 2, r * 2, 0, 90);
            path.AddArc(0, h - r * 2 - 1, r * 2, r * 2, 90, 90);
            path.CloseFigure();

            using (SolidBrush bg = new SolidBrush(Color.FromArgb(24, 26, 33)))
                g.FillPath(bg, path);
            using (Pen br = new Pen(Color.FromArgb(46, 255, 255, 255), 1))
                g.DrawPath(br, path);
        }

        // status dot
        using (SolidBrush dot = new SolidBrush(Color.FromArgb(56, 189, 248)))
            g.FillEllipse(dot, 16, h / 2 - 4, 8, 8);
        using (SolidBrush halo = new SolidBrush(Color.FromArgb(40, 56, 189, 248)))
            g.FillEllipse(halo, 13, h / 2 - 7, 14, 14);

        using (Font f = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Regular, GraphicsUnit.Point))
        using (SolidBrush tx = new SolidBrush(Color.FromArgb(232, 237, 245)))
        {
            RectangleF box = new RectangleF(34, 0, w - 76, h);
            StringFormat sf = new StringFormat();
            sf.LineAlignment = StringAlignment.Center;
            sf.Trimming = StringTrimming.EllipsisCharacter;
            sf.FormatFlags = StringFormatFlags.NoWrap;
            g.DrawString(Caption, f, tx, box, sf);
        }

        // dismiss hint
        using (Font fx = new Font("Segoe UI", 10f, FontStyle.Regular, GraphicsUnit.Point))
        using (SolidBrush xb = new SolidBrush(Color.FromArgb(120, 255, 255, 255)))
        {
            StringFormat sf2 = new StringFormat();
            sf2.Alignment = StringAlignment.Center;
            sf2.LineAlignment = StringAlignment.Center;
            g.DrawString("x", fx, xb, new RectangleF(w - 34, 0, 24, h), sf2);
        }
    }
}
'@
}

$stateFile = Join-Path $env:TEMP 'yuan-overlay.txt'
$TTL = 4500

$form = New-Object OvlForm
$area = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$form.Left = $area.Right - ($form.Width + 18)
$form.Top = $area.Bottom - ($form.Height + 18)

$form.add_Dismiss({
  try { [IO.File]::WriteAllText($stateFile, '', (New-Object System.Text.UTF8Encoding($false))) } catch {}
  $form.Hide()
})

$form.Show()

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 200
$timer.add_Tick({
  try {
    $raw = ''
    try {
      if (Test-Path $stateFile) { $raw = [IO.File]::ReadAllText($stateFile, [System.Text.Encoding]::UTF8) }
    } catch {}
    $raw = [string]$raw
    $ts = 0
    $text = $raw
    $i = $raw.IndexOf('|')
    if ($i -gt 0) {
      $head = $raw.Substring(0, $i)
      [int64]$parsed = 0
      if ([int64]::TryParse($head, [ref]$parsed)) { $ts = $parsed }
      $text = $raw.Substring($i + 1)
    } elseif ($raw.Length -gt 0) {
      try { $ts = ([DateTimeOffset](Get-Item $stateFile).LastWriteTimeUtc).ToUnixTimeMilliseconds() } catch { $ts = 0 }
    }
    $text = $text.Trim()

    $stale = ($ts -gt 0) -and ((([DateTimeOffset]::UtcNow).ToUnixTimeMilliseconds() - $ts) -gt $TTL)
    if ([string]::IsNullOrWhiteSpace($text) -or $stale) {
      if ($form.Visible) { $form.Hide() }
    } else {
      $form.SetCaption($text)
      if (-not $form.Visible) { $form.Show() }
    }
  } catch {
    try { $timer.Stop() } catch {}
  }
})
$timer.Start()

try {
  [System.Windows.Forms.Application]::Run($form)
} catch {
}
