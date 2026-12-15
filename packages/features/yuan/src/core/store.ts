/* 元 · 状态存取：唯一读写 state.json 的地方（原子写）。
   路径统一从 core/data/paths 取，且**每次调用时动态取**——
   这样数据目录变了（测试隔离 / 换盘）不用重启，也不会有模块在加载时把真实路径钉死。 */
import * as fs from "node:fs"
import { getDataPaths } from "../../../../core/data/src/paths"
import { defaultAwareness, defaultResources, emptyState, type YuanState } from "./schema"

export function stateDir(): string { return getDataPaths().yuan.root }
export function stateFile(): string { return getDataPaths().yuan.state }
export function thinkingLog(): string { return getDataPaths().yuan.thinkingLog }

export function loadState(): YuanState {
  try {
    const j = JSON.parse(fs.readFileSync(stateFile(), "utf-8"))
    return {
      ...emptyState(),
      ...j,
      nodes: j.nodes || {},
      edges: Array.isArray(j.edges) ? j.edges : [],
      memSynced: j.memSynced || {},
      resources: j.resources || defaultResources(),
      awareness: j.awareness || defaultAwareness(),
    }
  } catch {
    return emptyState()
  }
}

export function saveState(st: YuanState): void {
  try {
    fs.mkdirSync(stateDir(), { recursive: true })
    const tmp = stateFile() + ".tmp"
    fs.writeFileSync(tmp, JSON.stringify(st, null, 2) + "\n", "utf-8")
    fs.renameSync(tmp, stateFile())
  } catch {}
}
