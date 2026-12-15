param(
  [Parameter(Mandatory = $false)][string]$OutFile,
  [string]$Title = "选择文件夹",
  [switch]$CompileOnly
)

# 文件夹选择器：直接调用 Windows 的 IFileOpenDialog + FOS_PICKFOLDERS，
# 也就是「打开文件」对话框的选文件夹模式——外观、地址栏、侧边栏、搜索
# 全部与浏览器上传附件时弹出的系统对话框一致，不再自绘窗口。
#
# 关键点：
#   1. 必须 -STA 启动 PowerShell（server.ts 已带 -STA），否则 COM 对话框不出
#   2. owner 传当前前台窗口，避免后台服务拉起的对话框落到别的窗口后面
#   3. 只接受文件系统路径（FOS_FORCEFILESYSTEM），虚拟位置（网络邻居等）不可选
#   4. 选中结果写入 $OutFile；取消则不写文件，由调用方判定为 cancelled

$src = @'
using System;
using System.Runtime.InteropServices;

public static class YuanFolderPicker {
  [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")]
  internal class FileOpenDialogRCW { }

  [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  internal interface IFileDialog {
    [PreserveSig] int Show(IntPtr parent);
    void SetFileTypes(uint cFileTypes, IntPtr rgFilterSpec);
    void SetFileTypeIndex(uint iFileType);
    void GetFileTypeIndex(out uint piFileType);
    void Advise(IntPtr pfde, out uint pdwCookie);
    void Unadvise(uint dwCookie);
    void SetOptions(uint fos);
    void GetOptions(out uint pfos);
    void SetDefaultFolder(IShellItem psi);
    void SetFolder(IShellItem psi);
    void GetFolder(out IShellItem ppsi);
    void GetCurrentSelection(out IShellItem ppsi);
    void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
    void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
    void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
    void GetResult(out IShellItem ppsi);
    void AddPlace(IShellItem psi, int fdap);
    void SetDefaultExtension([MarshalAs(UnmanagedType.LPWStr)] string pszDefaultExtension);
    void Close(int hr);
    void SetClientGuid(ref Guid guid);
    void ClearClientData();
    void SetFilter(IntPtr pFilter);
  }

  [ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  internal interface IShellItem {
    void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
    void GetParent(out IShellItem ppsi);
    void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
    void GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
    void Compare(IShellItem psi, uint hint, out int piOrder);
  }

  const uint FOS_PICKFOLDERS     = 0x00000020;
  const uint FOS_FORCEFILESYSTEM = 0x00000040;
  const uint FOS_PATHMUSTEXIST   = 0x00000800;
  const uint FOS_NOCHANGEDIR     = 0x00000008;
  const uint SIGDN_FILESYSPATH   = 0x80058000;

  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("ole32.dll")] static extern int CoInitializeEx(IntPtr pvReserved, uint dwCoInit);

  public static string Pick(string title) {
    try { SetProcessDPIAware(); } catch { }
    // 0x2 = COINIT_APARTMENTTHREADED；已初始化时返回 S_FALSE/RPC_E_CHANGED_MODE，忽略即可
    CoInitializeEx(IntPtr.Zero, 2);

    IFileDialog dlg = (IFileDialog)new FileOpenDialogRCW();
    uint opts;
    dlg.GetOptions(out opts);
    dlg.SetOptions(opts | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST | FOS_NOCHANGEDIR);
    if (!string.IsNullOrEmpty(title)) dlg.SetTitle(title);
    dlg.SetOkButtonLabel("选择文件夹");

    int hr = dlg.Show(GetForegroundWindow());
    if (hr != 0) return null;              // 取消 / 出错

    IShellItem item;
    dlg.GetResult(out item);
    if (item == null) return null;

    string path;
    item.GetDisplayName(SIGDN_FILESYSPATH, out path);
    return path;
  }
}
'@

Add-Type -TypeDefinition $src -Language CSharp

if ($CompileOnly) {
  if ([YuanFolderPicker] -ne $null) { Write-Output "COMPILE_OK" }
  exit 0
}

if ([string]::IsNullOrWhiteSpace($OutFile)) { throw "缺少 -OutFile 参数" }

$chosen = [YuanFolderPicker]::Pick($Title)
if (-not [string]::IsNullOrWhiteSpace($chosen)) {
  [System.IO.File]::WriteAllText($OutFile, $chosen, (New-Object System.Text.UTF8Encoding($false)))
}
