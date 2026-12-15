// 预置手绘方案：坐标全部是 0~1 归一化（左上 0,0，右下 1,1）。
// 只画左半边 + 中线，配合 mirror:true 自动补右半边。
// 目的：常见图形一条命令画完，不用模型临场编路径。

export type DrawPath = { points: Array<[number, number]>; close?: boolean }

/** 圆/椭圆采样，用于头部、瞳孔这类闭合曲线 */
function ellipse(cx: number, cy: number, rx: number, ry: number, n = 16): Array<[number, number]> {
  const pts: Array<[number, number]> = []
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2
    pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry])
  }
  return pts
}

/** 猫脸：头、耳、眼、瞳、鼻、嘴、胡须、腮线 */
export const CAT_FACE: DrawPath[] = [
  { points: ellipse(0.5, 0.5, 0.3, 0.28, 24), close: true },
  { points: [[0.27, 0.31], [0.2, 0.06], [0.45, 0.22]], close: true },
  { points: [[0.27, 0.31], [0.22, 0.14], [0.4, 0.24]] },
  { points: ellipse(0.37, 0.46, 0.075, 0.05, 14), close: true },
  { points: ellipse(0.37, 0.46, 0.022, 0.045, 10), close: true },
  { points: [[0.5, 0.545], [0.545, 0.585], [0.5, 0.6], [0.455, 0.585]], close: true },
  { points: [[0.5, 0.6], [0.47, 0.655], [0.42, 0.665]] },
  { points: [[0.36, 0.585], [0.12, 0.545], [0.04, 0.52]] },
  { points: [[0.36, 0.615], [0.1, 0.615], [0.03, 0.62]] },
  { points: [[0.36, 0.645], [0.13, 0.69], [0.06, 0.73]] },
  { points: [[0.32, 0.66], [0.18, 0.75], [0.12, 0.79]] },
]

export const DRAW_PLANS: Record<string, DrawPath[]> = {
  cat: CAT_FACE,
}
