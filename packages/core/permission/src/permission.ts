export type Effect = "allow" | "ask" | "deny"

export interface Rule {
  tool: string
  pattern?: string
  effect: Effect
}

export interface PermissionRequest {
  tool: string
  pattern?: string
  input?: Record<string, any>
  sessionID?: string
}

export type AskHandler = (request: PermissionRequest) => Promise<boolean>

export interface PermissionOptions {
  rules?: Rule[]
  ask?: AskHandler
  defaultEffect?: Effect
}

function toRegExp(pattern: string): RegExp {
  let out = "^"
  for (const ch of pattern) {
    if (ch === "*") out += ".*"
    else if (ch === "?") out += "."
    else out += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&")
  }
  return new RegExp(`${out}$`)
}

function matches(value: string, pattern?: string): boolean {
  if (!pattern) return true
  if (toRegExp(pattern).test(value)) return true
  const base = value.split(/[\\/]/).pop() || value
  return toRegExp(pattern).test(base)
}

export class PermissionManager {
  private rules: Rule[]
  private ask?: AskHandler
  private defaultEffect: Effect

  constructor(options: PermissionOptions = {}) {
    this.rules = options.rules || []
    this.ask = options.ask
    this.defaultEffect = options.defaultEffect || "ask"
  }

  check(request: PermissionRequest): Effect {
    let effect: Effect = this.defaultEffect
    for (const rule of this.rules) {
      if (!matches(request.tool, rule.tool)) continue
      if (!matches(request.pattern || "", rule.pattern)) continue
      effect = rule.effect
    }
    return effect
  }

  async authorize(request: PermissionRequest): Promise<{ allowed: boolean; effect: Effect }> {
    const effect = this.check(request)
    if (effect === "allow") return { allowed: true, effect }
    if (effect === "deny") return { allowed: false, effect }
    if (!this.ask) return { allowed: false, effect }
    const approved = await this.ask(request)
    return { allowed: approved, effect }
  }

  /**
   * 敏感操作（如读取项目外文件）用：规则里明确 deny 就直接拒，
   * 否则跳过 allow 默认值/allow 规则，一律问一次。没有 ask 处理器时按拒绝处理。
   */
  async authorizeAsk(request: PermissionRequest): Promise<{ allowed: boolean; effect: Effect }> {
    const effect = this.check(request)
    if (effect === "deny") return { allowed: false, effect }
    if (!this.ask) return { allowed: false, effect: "ask" }
    const approved = await this.ask(request)
    return { allowed: approved, effect: "ask" }
  }
}
