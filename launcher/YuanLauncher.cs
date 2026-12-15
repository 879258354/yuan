// Yuan.exe —— 元的 Windows 桌面启动器
//
// 双击后的流程：
//   1. 检查 3001 是否已经在跑
//   2. 没跑就静默拉起 Bun 服务（不弹任何控制台窗口）
//   3. 等 HTTP 真正能返回 200
//   4. 用 Chrome / Edge 的 --app 模式开一个没有地址栏的独立窗口
//   5. 启动器自己立刻退出，不驻留
//
// 关窗口之后：页面每 5 秒会 POST /api/alive；服务端 60 秒收不到心跳就自己退出。
// 所以不需要启动器一直挂在后台盯着。
//
// 常用参数：
//   Yuan.exe            启动（默认）
//   Yuan.exe stop       停掉 3001 上的服务
//   Yuan.exe restart    先停再启
//
// 编译：launcher\build.bat（用 Windows 自带的 .NET Framework csc）

using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

static class YuanLauncher
{
    const int DefaultPort = 3001;

    static int Port = DefaultPort;
    static string BaseDir;
    static string LogFile;
    static string Url { get { return "http://127.0.0.1:" + Port + "/"; } }

    [STAThread]
    static int Main(string[] args)
    {
        BaseDir = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
        LogFile = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "yuan", "launcher.log");
        try { Directory.CreateDirectory(Path.GetDirectoryName(LogFile)); } catch { }

        string cmd = args.Length > 0 ? args[0].ToLowerInvariant() : "";

        if (cmd == "stop") { StopServer(); return 0; }
        if (cmd == "restart") { StopServer(); Thread.Sleep(1200); }

        // 单实例：正在启动时又双击一次，直接退出，不要互相打架。
        bool created;
        using (var mutex = new Mutex(true, "YuanLauncher.SingleInstance." + Port, out created))
        {
            if (!created)
            {
                // 已经有一个启动器在跑：如果服务已就绪，说明是重复双击，直接把窗口叫出来。
                if (HttpOk(600)) BringToFront();
                return 0;
            }

            if (!PortListening()) StartServer();

            if (!WaitHttp(45000))
            {
                Log("服务 45 秒内没有就绪，放弃");
                Say("元没能启动。\n\n日志：" + LogFile);
                return 1;
            }

            if (Environment.GetEnvironmentVariable("YUAN_NO_BROWSER") == "1") return 0;

            StartBrowser();
            return 0;
        }
    }

    // ---------------- 服务 ----------------

    static string FindBun()
    {
        string local = Path.Combine(BaseDir, "bun.exe");
        if (File.Exists(local)) return local;

        string home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        string user = Path.Combine(home, ".bun", "bin", "bun.exe");
        if (File.Exists(user)) return user;

        foreach (string dir in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'))
        {
            try
            {
                if (dir.Trim().Length == 0) continue;
                string p = Path.Combine(dir.Trim(), "bun.exe");
                if (File.Exists(p)) return p;
            }
            catch { }
        }
        return null;
    }

    static void StartServer()
    {
        string bun = FindBun();
        if (bun == null)
        {
            Say("没找到 bun.exe。\n\n把它放到 Yuan.exe 旁边，或先安装 Bun：https://bun.sh");
            Environment.Exit(1);
            return;
        }

        string tuiDir = Path.Combine(BaseDir, "packages", "tui");
        if (!File.Exists(Path.Combine(tuiDir, "server.ts")))
        {
            Say("没找到 packages\\tui\\server.ts。\n\nYuan.exe 要放在项目根目录。");
            Environment.Exit(1);
            return;
        }

        try
        {
            var psi = new ProcessStartInfo();
            psi.FileName = bun;
            psi.Arguments = "run --cwd \"" + tuiDir + "\" server.ts";
            psi.WorkingDirectory = BaseDir;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            psi.StandardOutputEncoding = Encoding.UTF8;
            psi.StandardErrorEncoding = Encoding.UTF8;
            psi.EnvironmentVariables["YUAN_IDLE_EXIT"] = "60000";
            psi.EnvironmentVariables["PORT"] = Port.ToString();

            var p = new Process();
            p.StartInfo = psi;
            p.OutputDataReceived += delegate(object s, DataReceivedEventArgs e) { Log(e.Data); };
            p.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e) { Log(e.Data); };
            p.Start();
            p.BeginOutputReadLine();
            p.BeginErrorReadLine();
            Log("服务进程已启动 pid=" + p.Id + " port=" + Port);
        }
        catch (Exception ex)
        {
            Log("启动失败: " + ex);
            Say("启动服务失败：\n" + ex.Message + "\n\n日志：" + LogFile);
            Environment.Exit(1);
        }
    }

    static void StopServer()
    {
        try
        {
            var psi = new ProcessStartInfo("cmd.exe",
                "/c for /f \"tokens=5\" %p in ('netstat -ano ^| findstr \":" + Port + "\" ^| findstr LISTENING') do taskkill /f /pid %p");
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.WindowStyle = ProcessWindowStyle.Hidden;
            Process p = Process.Start(psi);
            if (p != null) p.WaitForExit(6000);
        }
        catch (Exception ex) { Log("stop 失败: " + ex.Message); }
    }

    // ---------------- 就绪检测 ----------------

    static bool PortListening()
    {
        try
        {
            using (var c = new TcpClient())
            {
                IAsyncResult ar = c.BeginConnect("127.0.0.1", Port, null, null);
                if (!ar.AsyncWaitHandle.WaitOne(400)) return false;
                c.EndConnect(ar);
                return true;
            }
        }
        catch { return false; }
    }

    static bool HttpOk(int timeoutMs)
    {
        try
        {
            var req = (HttpWebRequest)WebRequest.Create(Url);
            req.Timeout = timeoutMs;
            req.ReadWriteTimeout = timeoutMs;
            req.Proxy = null;
            using (var resp = (HttpWebResponse)req.GetResponse())
                return (int)resp.StatusCode >= 200 && (int)resp.StatusCode < 500;
        }
        catch { return false; }
    }

    static bool WaitHttp(int timeoutMs)
    {
        int waited = 0;
        while (waited < timeoutMs)
        {
            if (HttpOk(1200)) return true;
            Thread.Sleep(300);
            waited += 300;
        }
        return false;
    }

    // ---------------- 浏览器 ----------------

    static void StartBrowser()
    {
        string edge = FirstExisting(
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Microsoft\Edge\Application\msedge.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Microsoft\Edge\Application\msedge.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Microsoft\Edge\Application\msedge.exe"));

        string chrome = FirstExisting(
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Google\Chrome\Application\chrome.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Google\Chrome\Application\chrome.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Google\Chrome\Application\chrome.exe"));

        string exe = chrome ?? edge;
        if (exe == null)
        {
            try { Process.Start(Url); } catch { }
            return;
        }

        // 独立的 profile，保证这个窗口是独立进程，也不会污染日常浏览器。
        string profile = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "yuan", "app-profile");
        try { Directory.CreateDirectory(profile); } catch { }

        // 窗口按屏幕工作区自适应，保证不会有一部分跑到屏幕外面。
        int winW = 1440, winH = 920, winX = 40, winY = 40;
        try
        {
            var wa = Screen.PrimaryScreen.WorkingArea;
            winW = Math.Min(1440, Math.Max(880, wa.Width - 60));
            winH = Math.Min(920, Math.Max(620, wa.Height - 40));
            winX = wa.X + Math.Max(0, (wa.Width - winW) / 2);
            winY = wa.Y + Math.Max(0, (wa.Height - winH) / 2);
        }
        catch { }

        // 绝对不要加 --force-device-scale-factor：会把 175% 缩放压成 1，整个界面发糊。
        string args =
            "--app=" + Url +
            " --user-data-dir=\"" + profile + "\"" +
            " --window-size=" + winW + "," + winH +
            " --window-position=" + winX + "," + winY +
            " --no-first-run --no-default-browser-check --disable-background-mode" +
            " --enable-gpu-rasterization --enable-zero-copy --ignore-gpu-blocklist" +
            " --enable-features=CanvasOopRasterization" +
            " --remote-debugging-port=9223";

        try
        {
            var psi = new ProcessStartInfo(exe, args);
            psi.UseShellExecute = false;
            Process.Start(psi);
            Log("窗口已打开");
        }
        catch (Exception ex)
        {
            Log("浏览器启动失败: " + ex.Message);
            try { Process.Start(Url); } catch { }
        }
    }

    static void BringToFront()
    {
        // 重复双击：把已有的“元”窗口切到前台。
        try
        {
            foreach (Process p in Process.GetProcessesByName("chrome"))
                if (p.MainWindowTitle == "元") { Native.SetForegroundWindow(p.MainWindowHandle); return; }
            foreach (Process p in Process.GetProcessesByName("msedge"))
                if (p.MainWindowTitle == "元") { Native.SetForegroundWindow(p.MainWindowHandle); return; }
        }
        catch { }
    }

    static class Native
    {
        [System.Runtime.InteropServices.DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr hWnd);
    }

    static string FirstExisting(params string[] paths)
    {
        foreach (string p in paths)
        {
            try { if (File.Exists(p)) return p; } catch { }
        }
        return null;
    }

    // ---------------- 杂项 ----------------

    static void Log(string line)
    {
        if (string.IsNullOrEmpty(line)) return;
        try
        {
            lock (typeof(YuanLauncher))
            {
                var fi = new FileInfo(LogFile);
                if (fi.Exists && fi.Length > 2 * 1024 * 1024) File.Delete(LogFile);
                File.AppendAllText(LogFile,
                    DateTime.Now.ToString("MM-dd HH:mm:ss") + " " + line + Environment.NewLine,
                    new UTF8Encoding(false));
            }
        }
        catch { }
    }

    static void Say(string text)
    {
        try { MessageBox.Show(text, "元", MessageBoxButtons.OK, MessageBoxIcon.Warning); }
        catch { }
    }
}
