// 元一轮的「卡死」判定：按连续多久没进展算，不按总时长。
// 大项目要连续派十几步、每步几分钟，按总时长砍会把正在干活的元拦腰打断
// （2026-11-16 实测：审源码派到第 4 步被 30 分钟总上限砍了）。
// 纯函数放这里，方便单测；server.ts 只负责定时器和中断动作。

/** 把「多少毫秒没进展」说成人话：不到一分钟就说秒（不然会显示「0 分钟」）。 */
export function idleText(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0 秒"
  return ms >= 60000 ? `${Math.round(ms / 60000)} 分钟` : `${Math.max(1, Math.round(ms / 1000))} 秒`
}

/**
 * 该不该判卡死：距离上一次事件已经连续 idleLimit 没有任何进展。
 * idleLimit <= 0 表示不限（永不判卡死）。
 */
export function shouldAbortIdle(lastEventAt: number, idleLimit: number, now: number): boolean {
  if (!(idleLimit > 0)) return false
  return now - lastEventAt >= idleLimit
}

/**
 * 这条事件算不算「真进展」（该不该给卡死兜底续命）。
 * 心跳/连通/阶段/权限这类保活事件不算——尤其 SSE 每 15s 发一次 heartbeat，
 * 算进去的话兜底永远不会触发（2026-11-16 实测）。
 * status 只有文字真的变了才算（和前端看门狗同一套判定）。
 */
export function isProgressEvent(type: string, prevStatusMsg: string, nextStatusMsg: string): boolean {
  if (type === "status") return !!nextStatusMsg && nextStatusMsg !== prevStatusMsg
  if (type === "heartbeat" || type === "connected" || type === "phase" || type === "permission" || type === "permission_resolved") return false
  return true
}
