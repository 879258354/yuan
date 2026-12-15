# Yuan（元）

Yuan 是一个本地优先的 AI Agent 工作台：一个 Web 界面 + 完整 agent 运行时，把大模型、工具、记忆、自动化装在一起。

- **运行在本地**：数据全部存在本机数据目录，不上传。
- **网页操作**：浏览器打开即可用（桌面 + 手机同一局域网）。
- **可扩展**：插件系统、MCP 工具接入、Skills 目录，都是放个文件夹即生效。

## 功能

| 模块 | 说明 |
|---|---|
| Agent 循环 | 多轮任务执行，长任务不截断；上下文超长自动压缩重试 |
| 多模型 | OpenAI / Anthropic / Ollama 等提供商，可配置多个接口端点切换 |
| 会话 | 会话管理、快照、子代理（并发执行、结果汇总） |
| 知识库 / 书架 | 页面、书籍阅读（EPUB/PDF）、检索 |
| 记忆 | CORE/SOUL/USER/MEMORY 分层长期记忆 + 定期整理 |
| 定时任务 | 云定时（服务内）+ 系统定时（Windows 计划任务）：SSH / 本机命令 / HTTP |
| 网盘同步 | 阿里云盘 / 夸克 / 百度扫码登录，自动双向同步，冲突留档 |
| 电脑控制 | Win32 自动化：截图、点击、键盘、表格排版（含自检打分）、批量执行 |
| 浏览器 | 内置浏览器面板（playwright-core），WebSocket 驱动 |
| 插件 | 目录热插拔：工具 / 页面 / 徽章，改动即生效 |
| MCP | stdio 服务器接入，工具自动进 agent；内置商店一键安装 |
| Skills | `skills/<名称>/SKILL.md`，模型按需读取 |
| 协作 | Issues / Review / Wiki / Todo / Spec |

## 快速开始

需要 [Bun](https://bun.sh)（开发运行均用它，无需 node/npm）。

```sh
bun install
bun run server        # 启动 Web 服务，浏览器打开 http://localhost:3001
# 或
bun run dev           # TUI 终端界面
```

Windows 也可以直接双击 `start-yuan.bat`（自动找 bun、起服务、用 Edge/Chrome 开成应用窗口，关窗口即停服务）。

首次使用在 设置 → 通用 里配置模型接口（API Key / Base URL / 模型名）。

### 数据目录

默认取第一个存在的：`YUAN_DATA_DIR` 环境变量 → `.yuan-config.json` 的 `dataDir` → `<项目根>/data`。

```text
knowledge/   页面、书籍、记忆、学习日志
sessions/    会话、快照
yuan/        内核状态、规则
projects/ issues/ subagents/ tasks/ schedules/
```

### 运行限制（默认全部放开）

| 环境变量 | 默认 | 说明 |
|---|---|---|
| `YUAN_MAX_TURNS` | `0`（不限） | 单任务最多轮数；`>0` 封顶 |
| `YUAN_MAX_CONTEXT_CHARS` | `0`（不压缩） | 历史超过多少字符主动压缩 |
| `YUAN_MAX_TOOL_OUTPUT_CHARS` | `0`（不截断） | 单条工具结果最大字符数 |
| `YUAN_IDLE_LIMIT_MS` | `900000` | 连续无进展多久判卡死中断，`0` 永不中断 |

## 测试

```sh
bun test packages/core packages/features packages/extensions
```

## 目录结构

```text
packages/core/*          agent loop、llm、tools、session、permission、snapshot、server
packages/features/*      issues、review、wiki、books、memory、skills、browser、
                         todo、spec、computer（电脑控制）、sync（网盘同步）、scheduler、yuan
packages/extensions/*    plugins（插件系统）、mcp、acp
packages/tui             HTTP + WebSocket 服务（3001 网页 / 3002 终端 / 3003 浏览器）
skills/                  内置技能（excel-operate、website-developer 等）
plugins/                 插件示例
```

## 插件

在 `plugins/<名称>/` 放一个 `index.ts` 即可，热插拔、不用重启：

```ts
export default {
  async activate(ctx) {
    ctx.tools.register({
      name: "hello",
      description: "打招呼",
      parameters: { type: "object", properties: {}, required: [] },
      async execute() { return "你好" },
    })
  },
}
```

详见 [AGENTS.md](AGENTS.md)。
