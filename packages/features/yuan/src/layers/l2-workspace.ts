/* L2 全局工作空间 · 意识台
   只让最亮的 top-N 进入意识台；低于阈值的不硬凑（宁缺毋滥）。
   这里的输出就是「此刻被意识到的东西」。 */
import type { WorkspaceItem, YuanNode } from "../core/schema"

export interface IgniteOptions {
  capacity?: number
  threshold?: number
  now?: number
}

export function ignite(
  brightness: Record<string, number>,
  nodes: Record<string, YuanNode>,
  opts: IgniteOptions = {},
): WorkspaceItem[] {
  const capacity = Math.max(1, Math.min(12, opts.capacity ?? 7))
  const threshold = opts.threshold ?? 0.25
  const now = opts.now ?? Date.now()
  return Object.entries(brightness)
    .map(([id, b]) => ({ id, b }))
    .filter((x) => x.b >= threshold && !!nodes[x.id])
    .sort((a, b) => b.b - a.b)
    .slice(0, capacity)
    .map(({ id, b }) => {
      const n = nodes[id]
      return { id, kind: n.imprinted ? "imprint" : "memory", title: n.title, brightness: b, at: now }
    })
}
