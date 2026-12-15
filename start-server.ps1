# Launch Yuan web server fully detached (DETACHED_PROCESS = no console inheritance),
# so closing any terminal/cmd window cannot kill it.
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$runner = Join-Path $here 'yuan-server-run.cmd'

if (Get-NetTCPConnection -LocalPort 3001 -State Listen -ErrorAction SilentlyContinue) {
    Write-Host "[Yuan] Server already running: http://localhost:3001"
    exit 0
}

$src = @'
using System;
using System.Runtime.InteropServices;
public static class YuanDetach {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct STARTUPINFO {
    public int cb; public string lpReserved; public string lpDesktop; public string lpTitle;
    public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
    public short wShowWindow, cbReserved2;
    public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
  }
  [StructLayout(LayoutKind.Sequential)]
  public struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool CreateProcess(string appName, string cmdLine, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string dir, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
}
'@
if (-not ('YuanDetach' -as [type])) { Add-Type -TypeDefinition $src -Language CSharp }

$si = New-Object YuanDetach+STARTUPINFO
$si.cb = [Runtime.InteropServices.Marshal]::SizeOf($si)
$pi = New-Object YuanDetach+PROCESS_INFORMATION
$DETACHED_PROCESS = 0x00000008
$cmdExe = Join-Path $env:WINDIR 'System32\cmd.exe'
$cmdline = '"' + $cmdExe + '" /c "' + $runner + '"'
$ok = [YuanDetach]::CreateProcess($cmdExe, $cmdline, [IntPtr]::Zero, [IntPtr]::Zero, $false, $DETACHED_PROCESS, [IntPtr]::Zero, $here, [ref]$si, [ref]$pi)
if (-not $ok) {
    $err = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
    Write-Host "[Yuan] ERROR: CreateProcess failed (win32=$err)"
    exit 1
}
Write-Host "[Yuan] Server launching detached (PID $($pi.dwProcessId)) -> http://localhost:3001"
