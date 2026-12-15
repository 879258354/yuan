// 屏幕角落的"正在操作"小浮窗。
// Bun 只负责把文字写进临时文件，浮窗进程每 250ms 读一次——比 IPC 简单可靠。
import * as fs from "fs"
import * as os from "os"
import * as path from "path"

const PS1 = path.join(import.meta.dir, "overlay.ps1")
const FILE = path.join(os.tmpdir(), "yuan-overlay.txt")

let proc: any = null
let hideTimer: any = null

function write(text: string) {
  try {
    // 带时间戳：服务端中途死掉时，浮窗自己也会过期，不会永远挂着
    fs.writeFileSync(FILE, `${Date.now()}|${text}`, "utf8")
  } catch {}
}

function ensure() {
  if (proc) return
  try {
    proc = Bun.spawn({
      cmd: ["powershell.exe", "-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File", PS1],
      stdio: ["ignore", "ignore", "ignore"],
      windowsHide: true,
    })
    proc.unref?.()
    proc.exited?.then(() => {
      proc = null
    })
  } catch {
    proc = null
  }
}

/** 显示/更新浮窗文字；4 秒没有新动作自动隐藏 */
export function overlayShow(text: string) {
  ensure()
  write(String(text || "").slice(0, 60))
  if (hideTimer) clearTimeout(hideTimer)
  hideTimer = setTimeout(() => {
    write("")
    hideTimer = null
  }, 4000)
  hideTimer.unref?.()
}

export function overlayHide() {
  if (hideTimer) {
    clearTimeout(hideTimer)
    hideTimer = null
  }
  write("")
}
