// 屏幕抓取：走常驻助手（helper.ps1），坐标契约与 winctl 的 capture.py 一致
import * as fs from "fs"
import * as os from "os"
import * as path from "path"
import { ask } from "./helper"

export interface Shot {
  ok: boolean
  path: string
  mime: string
  origin: [number, number]
  real: [number, number]
  sent: [number, number]
  scale: number
  grid: boolean
  gridStep: number
}

export interface CaptureOptions {
  full?: boolean
  x?: number
  y?: number
  width?: number
  height?: number
  maxWidth?: number
  quality?: number
  grid?: boolean
  gridStep?: number
}

function shotsDir(): string {
  const dir = path.join(os.tmpdir(), "yuan-computer")
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

// 清掉十分钟前的旧截图，避免临时目录越堆越大
function gc(dir: string) {
  try {
    const now = Date.now()
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith(".jpg")) continue
      const file = path.join(dir, name)
      const st = fs.statSync(file)
      if (now - st.mtimeMs > 10 * 60 * 1000) fs.rmSync(file, { force: true })
    }
  } catch {}
}

export async function capture(opts: CaptureOptions = {}): Promise<Shot> {
  const dir = shotsDir()
  gc(dir)
  const out = path.join(dir, `shot-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.jpg`)

  const region = Number(opts.width) > 0 && Number(opts.height) > 0
  const meta = await ask({
    cmd: "shot",
    out,
    full: opts.full === true || !region,
    x: Math.round(Number(opts.x) || 0),
    y: Math.round(Number(opts.y) || 0),
    width: Math.round(Number(opts.width) || 0),
    height: Math.round(Number(opts.height) || 0),
    maxWidth: Math.round(Number(opts.maxWidth) || 1400),
    quality: Math.round(Number(opts.quality) || 72),
    grid: opts.grid === true,
    gridStep: Math.round(Number(opts.gridStep) || 200),
  })

  if (!fs.existsSync(out)) throw new Error("截图失败：助手没有产出图片文件")

  return {
    ok: true,
    path: out,
    mime: "image/jpeg",
    origin: (meta?.origin as [number, number]) || [0, 0],
    real: (meta?.real as [number, number]) || [0, 0],
    sent: (meta?.sent as [number, number]) || [0, 0],
    scale: Number(meta?.scale) || 1,
    grid: !!opts.grid,
    gridStep: Number(meta?.gridStep) || 0,
  }
}
