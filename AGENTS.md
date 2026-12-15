# 元 开发档案

## 项目速览

- 运行时：Bun（`bun run --cwd packages/tui server.ts`）
- 服务：`packages/tui/server.ts`（HTTP + 两个 WebSocket：3002 终端、3003 内置浏览器）
- 前端：`packages/tui/web/index.html`（单文件，内联 JS/CSS）+ `web/js/*`
- 功能包：
  - `packages/core/*`：agent loop、llm、tools、session、permission、snapshot、server
  - `packages/features/*`：issues、review、wiki、books、memory、skills、browser、todo、spec…
  - `packages/extensions/*`：plugins（插件系统）、mcp
- 数据：统一数据目录（默认 `E:\yuan-data`，可在设置→通用里改；优先级 `YUAN_DATA_DIR` 环境变量 > `.yuan-config.json` 的 `dataDir` > `<项目根>/data`）
  - `knowledge/`：pages、books、memory、learning-log.jsonl、assets、audit、空间目录（如 yuan-memory）
  - `sessions/`：kernel、snapshots、legacy/chats、legacy/sessions、memory-cursors.json
  - `yuan/`：state.json、graph.json、thinking.log、rules/
  - `projects/`、`issues/`、`subagents/`、`tasks/`
  - 路径统一从 `packages/core/data/src/paths.ts` 的 `getDataPaths()` 取，禁止各模块自己拼路径
- 应用内（不随数据目录走）：`skills/`、`plugins/`、`.yuan/`（内核配置 / 权限 / 代理注册表）

## 常用命令

```sh
bun run server        # 启动 Web 服务（3001）
bun run dev           # TUI
bun test packages/core packages/features packages/extensions packages/tui
```

## 运行限制（默认全部放开）

agent 默认不限制轮数、不主动压缩上下文、不截断工具输出，长任务能一口气做完。

| 环境变量 | 默认 | 说明 |
|---|---|---|
| `YUAN_MAX_TURNS` | `0`（不限） | 单个任务最多几轮模型调用；`>0` 才封顶，到底时会禁用工具要求模型用正文收尾 |
| `YUAN_MAX_CONTEXT_CHARS` | `0`（不压缩） | 历史超过多少字符时主动压缩；`>0` 生效 |
| `YUAN_MAX_TOOL_OUTPUT_CHARS` | `0`（不截断） | 单条工具结果回灌给模型的最大字符数；`>0` 生效 |
| `YUAN_IDLE_LIMIT_MS` | `900000`（15 分钟） | 连续多久没有任何进展才判卡死中断；有进展就一直续，`0` = 永不中断 |

渠道真报「上下文超长」时，`loop` 会自动压缩历史后重试（最多 3 次），不会直接停任务。

## 插件系统

插件是 元 自己的扩展机制，代码在 `packages/extensions/plugins/src/index.ts`，示例在 `plugins/hello/`。

### 目录结构

```
plugins/<名称>/
  plugin.json      # 可选，元信息
  index.ts         # 入口（也支持 index.js / plugin.ts 等）
```

`plugin.json`：

```json
{
  "name": "hello",
  "version": "1.0.0",
  "description": "一句话说明",
  "author": "yuan",
  "entry": "index.ts"
}
```

`entry` 可省略，按 `index.ts` → `index.js` → `index.mjs` → `plugin.ts` → `plugin.js` 查找。

### 入口写法

```ts
export default {
  async activate(ctx) {
    // 注册工具（模型可调用）
    ctx.tools.register({
      name: "hello",
      description: "工具说明，模型据此判断何时调用",
      parameters: {
        type: "object",
        properties: { name: { type: "string", description: "称呼" } },
        required: [],
      },
      async execute(args) {
        return `你好，${args.name || "朋友"}`
      },
    })

    // 订阅事件（可选）
    ctx.events.onAny((event) => {
      if (event.name === "session:created") ctx.log("新会话", event.data?.session?.id)
    })
  },
  async deactivate() {},
}
```

也支持默认导出函数：`export default async function activate(ctx) { ... }`。

### ctx 能力

| 字段 | 说明 |
|---|---|
| `ctx.name` | 插件名 |
| `ctx.dataDir` | 插件目录，可读写自有文件 |
| `ctx.tools.register(tool)` | 注册工具；同名重复注册会覆盖 |
| `ctx.pages.register(page)` | 注册页面，挂进顶栏 / 左栏 / ⌘K（`page = { id, title, entry, icon?, description?, position? }`，`entry` 可以是相对插件目录的 `.html` 或 `.js`） |
| `ctx.events.onAny(fn)` | 订阅所有事件，返回取消函数 |
| `ctx.events.emit(name, data)` | 发布事件 |
| `ctx.storage.get(key, fallback)` / `.set(key, value)` | 插件私有持久化（写在插件目录） |
| `ctx.log(...args)` | 带 `[Plugin:名称]` 前缀的日志 |

工具 `execute(args, ctx)` 返回字符串，直接作为工具结果给模型。工具名不要与内置工具冲突（read/write/patch/bash/grep/glob/task/browser/skill 等）。

### 页面挂载（插件 → 页面）

插件可以把自己的前端页面挂进「元」的页面系统。装好后**立刻**出现在三个地方：

- 顶栏右侧的图标按钮
- 左栏「插件」分组（和知识库 / 书架 / 任务并列）
- ⌘K 命令面板

声明方式（两种都行，可混用）：

```json
// plugin.json
{
  "ui": { "pages": [{ "id": "growth", "title": "成长记录", "entry": "web/index.js", "icon": "growth", "description": "一句话说明" }] }
}
```

```ts
// 或在 activate 里
ctx.pages.register({ id: "growth", title: "成长记录", entry: "web/index.js", icon: "growth" })
```

`icon` 可选：内置名（`usage` / `growth` / `chat` / `tool` / `book` / `cloud`）、完整 `<svg>` 字符串、图片 URL；不填用默认网格图标。

**两种页面写法：**

1. **`.html` 独立页面（最省事）**：`entry: "page.html"`。前端用 iframe 嵌进来，页面里直接 `fetch('/api/plugins/<插件>/call', ...)` 调自己的工具。主界面会把 `?theme=dark|light` 传进去，页面按需适配。
2. **`.js` 模块（可和宿主深度交互）**：`entry: "web/index.js"`，把 `{ mount }` 挂到 `window.YUAN_PLUGIN_UI['<插件名>:<页面id>']`：

```js
window.YUAN_PLUGIN_UI = window.YUAN_PLUGIN_UI || {}
window.YUAN_PLUGIN_UI["growth-game:growth"] = {
  mount(el, ctx) {
    // ctx.call(tool, args)        → 调用本插件的工具（同一个实现）
    // ctx.storage.read()/.set(k,v) → 读写本插件 storage
    // ctx.reload() / ctx.navigate(id) / ctx.toast(msg)
    el.innerHTML = "..."
  },
}
```

服务端配套端点：`GET /api/plugins/ui`（页面清单，请求时先补载新插件）、`GET /plugin-assets/<插件>/<文件>`（页面静态资源，带目录穿越保护）、`POST /api/plugins/<插件>/call`（调工具）、`GET/POST /api/plugins/<插件>/storage`（读写 storage）。参考实现见 `plugins/growth-game/`。

### 插件 UI 约束（强制）

插件是「元」的一部分，不是外挂网页。**能内联就直接显示，不能内联才给按钮入口**，不允许默认占一整页。

1. **先想内联**：一个数字、一句状态、一个进度，就在页面声明里加 `badge`，直接显示在输入框右上角（点开才进详情页）。只有需要表格/图表/多步操作时才注册完整页面。
2. **入口最少**：有 `badge` 的插件不再占顶栏图标 / 左栏入口，胶囊就是唯一入口；没有 `badge` 的插件才显示顶栏图标 + 左栏入口。页面内部一个动作一个按钮，能少不多。
3. **系统级视觉**：跟随主题（暗/浅），用 `--pane-bg`、`--pane-glass`、`--pane-br`、`--ios-*` 这套变量或同色系；圆角 10–16px、字号 11–14px、hairline 边框、留白克制。禁止大标题、彩色大色块、渐变海报、无关插画。
4. **内容极简**：不写介绍段落、不用「欢迎使用」「本页面可以…」这类废话；标题不超过 6 个字；说明放 `title` 提示或详情里。直接给数字、状态、列表、图形。
5. **能选不填**：能用开关/分段/下拉/列表解决的，不要输入框；能用单选项不要自由文本；高级参数收进「高级」折叠，默认只露常用项。
6. **能列表不展开**：一屏能看完的用紧凑列表/表格，不要默认铺开多层折叠；详情按需点开。
7. **不抢空间**：页面内容单列、紧凑，卡片 padding ≤ 12px；不要强制全屏高度、不要大留白、不要重复标题。
8. **主题**：`.html` 页面必须读取 `?theme=dark|light` 或 `document.documentElement.dataset.theme`，暗/浅都能看清；背景不要写死纯黑/纯白。

`badge` 声明示例（token-usage 就是按这个做的）：

```ts
ctx.pages.register({
  id: "usage",
  title: "Token 用量",
  entry: "page.html",
  icon: "usage",
  badge: {
    tool: "token_usage",
    args: { format: "json", period: "month" },
    title: "本月用量",
    items: [
      { path: "summary.total", format: "tokens" },
      { path: "summary.cost", format: "money", prefix: "US$" },
    ],
  },
})
```

`format` 支持 `tokens`（自动 万/亿/k）、`money`、`number`、`text`；`path` 是工具 JSON 返回里的字段路径。前端每分钟、每轮回答结束、插件清单变化时自动刷新。

**热插拔**：插件目录随时增删都即时生效，不用重启——
- 服务端 `discover()` 每次被 `list()`/`getPages()`/`getTools()` 调用时重新扫描：新目录补载、消失的目录同步卸载（工具/页面立刻失效）。
- `/api/plugins/ui` 请求时会先 `loadAll()`，所以把文件夹丢进 `plugins/` 就会自动加载。
- 前端每 4s 轮询 `/api/plugins/ui`，清单变了就重建顶栏图标 / 左栏入口 / ⌘K，摘掉已下线页面的注册表项、脚本缓存和 `window.YUAN_PLUGIN_UI` 模块；若正开着被摘的页面，自动退回对话并提示。
- 重载插件时服务端会把插件目录复制到 `plugins/.cache/<名字>-<时间戳>/` 再 import（Bun 的 ESM 缓存只认路径，`?v=` 不生效），所以改完代码点「重载」就是新代码；每个插件只留最近 3 份。

### 生命周期与管理

- 启动时自动发现并加载启用的插件；状态存 `.yuan/plugins.json`
- 设置 → 插件 页面：安装（输入目录路径，复制到 `plugins/`）、启用/停用、重载、卸载
- 修改插件代码后点「重载」即可生效，无需重启服务
- 加载失败只影响该插件，错误显示在插件列表
- API：`GET /api/plugins`、`POST /api/plugins/install`、`POST /api/plugins/toggle`、`POST /api/plugins/reload`、`DELETE /api/plugins/:name`、`GET /api/plugins/commands`

### 约束

- 插件在服务进程内运行，拥有当前用户权限，只安装可信来源
- 不要在插件里做阻塞主线程的长同步操作
- 插件工具会进入主代理/子代理的工具列表，描述要写清触发条件

## 定时任务

代码在 `packages/features/scheduler`，页面入口：左栏「定时」或 ⌘K「定时」。

- **云定时**：服务内调度，服务在跑就按时间触发，改完立即生效
- **系统定时**：写进 Windows 计划任务（`schtasks`），元没开也跑；动作脚本和日志在 `<dataDir>/schedules/scripts/`
- **动作**：SSH 命令 / 本机命令 / HTTP 请求
- **SSH 主机**：只支持密钥登录（Windows 自带 OpenSSH），密码登录没有 sshpass 支持
- **数据**：`<dataDir>/schedules/{jobs.json, ssh.json, runs.jsonl}`
- **接口**：`/api/scheduler/jobs`、`/api/scheduler/jobs/:id/{run,toggle,system,history}`、`/api/scheduler/ssh`、`/api/scheduler/ssh/:id/test`

## 网盘同步

代码在 `packages/features/sync`，页面入口：设置 → 备份与同步（三个页签：备份数据 / 恢复备份 / 云同步）。

- **备份**：把选中的范围（知识库/笔记/书架、会话、定时任务、子代理、记忆与规则）整份复制到 `<数据目录>/backups/backup-YYYYMMDD-HHmmss/`，不压缩，可直接用资源管理器打开
- **恢复**：用备份覆盖当前数据；恢复前自动存一份 `pre-restore-*`，可再次换回
- **扫码登录**：阿里云盘 / 夸克 / 百度都支持「扫码登录」——服务端出二维码，手机 App 扫码确认后自动保存凭据、打开同步并跑一次
  - 阿里云盘 → refresh_token（没有 clientId/Secret 时走网页 token 接口，有则走开放平台 OAuth）
  - 夸克 → cookie（ticket 后同会话走 5 步换 `__pus/__puus`）
  - 百度 → BDUSS/STOKEN cookie，走网页接口（不受 /apps 目录限制）
- **同步内容**：默认 `knowledge`（笔记、知识库、书架），可选 `sessions` / `subagents`，云端目录默认 `/元同步`
- **冲突**：两边都改以本地为准，远端旧版本留在 `<dataDir>/sync/conflicts/`
- **触发**：定时（默认 60s）+ 本地改动（4s 防抖）+ 手动「立即同步」
- **手机端**：服务监听 `0.0.0.0`，同一局域网用 `http://<电脑IP>:3001` 打开同一份数据；设置页显示可用地址
- **数据**：`<dataDir>/sync/{config.json, state.json, runs.jsonl, conflicts/}`、`<dataDir>/backups/`
- **接口**：`GET /api/sync/status`、`POST /api/sync/config`、`POST /api/sync/test`、`POST /api/sync/run`、`GET /api/sync/runs`、`GET /api/sync/events`（SSE）、`POST /api/sync/login`、`GET /api/sync/login/poll`、`GET /api/sync/backups`、`POST /api/sync/backup`、`POST /api/sync/restore`、`POST /api/sync/backup/delete`
- **测试**：`bun test packages/features/sync`（内存驱动跑双向同步、冲突、删除传播）

## 电脑控制（computer 工具）

代码在 `packages/features/computer`，主 agent 和子代理都能用（`kernelToolsFor` 里挂了 `computerTool()`）。

- **Win32 输入层** `src/win32.ts`：`bun:ffi` 直连 `user32.dll`。做法照搬 winctl-mcp（MIT）的 `winapi.py`——
  进程启动即设 DPI 感知（`SetProcessDpiAwarenessContext(-4)`）、一律走 `SendInput`、
  文本按 UTF-16 单元逐个注入（间隔 15ms）、拖拽插值移动、切窗口后**校验前台**再动手。
- **常驻 PowerShell 助手** `src/helper.ps1` + `src/helper.ts`：截图 / 窗口枚举 / 剪贴板 / 启动程序。
  进程只起一次，一行一个 JSON 走 stdin/stdout。冷启动 ~1.5s，之后截图 **~110ms**、窗口枚举 ~60ms。
- **截图坐标契约**（照搬 winctl `capture.py`）：先缩到最长边 1400 再发；`-Grid` 时网格标注的是
  **真实屏幕坐标**；返回 `origin / real / sent / scale`，换算公式随结果一起回灌。
- **工具入口** `computer`，action：`screenshot | screen | grid | perceive | marks | click_mark | drive | shadow | table_audit | table_fix | table_look | cursor | move | click | click_cell | drag | scroll | type | key | clipboard | windows | focus | launch | read | find | click_element | wait | sequence | fill | table`。
- **屏幕网格 `grid` / `click_cell`（表格定位主力）**：`src/helper.ps1` 里用**编译过的 C#**（`YuanVision`）
  抓窗口（`PrintWindow`，被遮住也能抓）→ `LockBits` 逐像素一次扫完 → 找列线/行线/行号栏右边缘，
  返回真实屏幕坐标。实测 **0.10~0.20s**（旧 `selrect` 是 3.5s 且返回 null，已边缘化）。
  `click_cell {addr:'C3'}` 用网格算出该格矩形中心再点，列宽不等/缩放都不偏；`screenshot` 在表格应用里
  会自动附一行网格摘要（可见几列几行、起点、列宽行高），模型看图同时拿到可点坐标。
- **批量执行**：`sequence`（steps 数组，一次调用按顺序执行多步）和 `fill`（rows 二维数组，点起始格后
  逐格输入、Tab 换列、Enter 换行，整表一次填完）。目的：避免每格一次模型往返，过程才连贯。
- **UIA 定位（优先）**：`read` / `find` 读无障碍树（精确坐标，不耗 token），`click_element` 按控件名点击。
  `click_element` 先试 `InvokePattern`（窗口被遮住也能点），不支持再退回中心坐标鼠标点击。
  实测：查找 88ms、调用 66ms；整窗 read 约 0.5s。读不到控件（游戏/画布）才退回截图。
- **急停**：按住 `Ctrl+Alt+Q`，下一步动作立即放弃（每个写操作前检查 `GetAsyncKeyState`）。
- **开关**：设置 → 扩展 → 电脑控制。**默认关闭**，关着时 `computer` 工具不会出现在工具列表里。
  两个开关：允许操作电脑 / 只读模式（只读时只能截图和读控件）。
  只读优先级：`YUAN_COMPUTER_READONLY=1`（env）> 设置页开关。
- 截图走 `@@IMG@@` 契约，模型能直接看到画面（要求当前模型支持视觉，见 `modelSupportsVision`）。
- **实时状态**：工具每个动作前发一条 `tool_work`（`name:"computer"` + `label`），前端在输入框上方
  浮一个状态条显示「正在看屏幕 / 正在输入 N 个字符 / 正在点「文件」」，3.2 秒无新动作自动收起。
  这样即使执行步骤是折叠的，也能看见元当下在干什么。
- **省 token**：请求里只保留**最近 2 张截图**（`YUAN_KEEP_IMAGES` 可调），更早的图不再重发——
  否则每轮都会把所有历史截图 base64 一遍，几十步的任务能因此烧掉几十万 token。
  定位优先用 `read` / `find`（文字结果），截图只在需要看渲染时用。
- **按应用自动切策略**（`src/apps.ts`）：`focus` / `launch` 后按「进程名 → 窗口标题」识别应用类型，
  自动决定截图分辨率、是否叠网格、以及**每个任务最多几张截图**；超上限要求先改用 `read`
  （确实要图可传 `force:true`）。`action=profile` 可查看当前判定。

| 类型 | 例子 | UIA | 图宽 | 上限/任务 |
|---|---|---|---|---|
| 电子表格 | et / excel | partial | 1200（叠网格） | 3 |
| 文档 | wps / winword | partial | 1100 | 2 |
| 演示 | wpp / powerpnt | partial | 1200 | 3 |
| 浏览器 | chrome / edge | partial | 1200 | 3 |
| 编辑器 | code / cursor | rich | 1000 | 1 |
| 终端 | wt / powershell | rich | 1000 | 1 |
| 聊天 | 微信 / slack | partial | 1100 | 2 |
| 媒体 | vlc / 网易云 | none | 1000 | 1 |
| 游戏/画布 | steam 等 | none | 1400（叠网格） | 8 |
| 其它 | — | partial | 1200 | 3 |

### FSD 闭环（`src/fsd.ts`）

照特斯拉 FSD 的结构搬过来，本地不训练网络，但把骨架做实了（显式端到端：中间结果都能看见）：

| FSD | 元里的对应物 |
|---|---|
| 8 路摄像头 | 窗口 / 表格网格 / 弹窗 / 焦点控件 / 剪贴板 / 前台窗口类名 六路「传感器」 |
| HydraNet 多头 | `perceive()` 每路独立解析，共用一次窗口枚举（特征共享），单路失败不影响整体 |
| BEV 向量空间 | `Scene`：每样东西都带真实屏幕坐标 + 编号，后续动作只认坐标/编号 |
| 分层规划 | `plan`：宏动作序列（打开→建表→校验），不是单点点击 |
| 安全监控 / 仲裁 | `preflight()`：弹窗（`#32770` 或枚举不到的模态框）、前台漂移、网格丢失、窗口过小 |
| 影子模式 | `<数据目录>/computer/shadow/<日期>.jsonl`：每步动作 + 前后画面差异 |
| 语言解释 | 每步结果都写「看到了什么 / 自愈了什么 / 变化了多少」 |

四个新动作：

- `perceive`：一次返回一行状态（`场景 210ms；窗口「工作簿1 * - WPS 表格」电子表格（前台）；网格 22 列 × 34 行；焦点 Group`），不耗图片 token。
- `marks`：把可点元素编号画在图上的红框里（Set-of-Mark），返回图 + 编号清单。WPS 读不到单元格，会退一步把左上 5×4 个格子编号。
- `click_mark {id}`：按编号点（60 秒内有效）。
- `drive {goal, plan:[...]}`：逐步执行宏动作；**每步前**做安全仲裁，**每步后**用 `vdiff`（屏幕截图逐像素比对）报告画面变化百分比；失败时自动关弹窗 / 按 Esc 退模态框 / 拉前台 / 最大化，再重试（默认 2 次）。任一步重试仍失败就停下，把场景交回模型判断。
- `shadow`：看影子统计（哪类动作成功率高、平均多久）。

实测（WPS）：`perceive` 200ms、`marks` 1.2s、`drive` 建 6 行表 2.2s（含开程序 8.6s）；记事本 `Ctrl+S` 弹出另存为后，`drive` 自己按 Esc 关掉再继续输入，不会把文件名写进保存框。

C# 侧新增（`helper.ps1` → `YuanVision`）：`Diff`（和上一帧逐像素比，返回变化包围盒 + 百分比，阈值 24）、`Annotate`（PrintWindow 抓窗口后画编号框）、`fgwin`（前台窗口标题/类名/矩形，用来识别枚举不到的模态框）。

### 表格：规范 → 执行 → 回读 → 审计（`src/table/`）

表格「好不好看」不靠模型临场感觉，靠**和规范比对**。整条链是：

```
TableSpec（五轴闭集） → planFormat 生成操作 → COM 套用 → COM 回读 SheetState → audit 打分
```

| 文件 | 作用 |
|---|---|
| `table/spec.ts` | 五轴：骨架（列宽/行高）、文字（字重/对齐）、线条（外框/表头线/内线）、色彩（填充/斑马纹）、留白。三套预设 `threeLine` / `grid` / `zebra`，取值都是闭集 |
| `table/contracts.ts` | `SheetState`（每格四边线型 + 字体 + 对齐 + 数字格式 + 列宽行高）、`Report`（逐项 pass/fail + 修复建议） |
| `table/exec.ts` | `planFormat()` 把规范翻成确定操作：清边框 → 外框 → 表头线 → 内线 → 加粗 → 对齐 → 数字格式 → 填充 → 列宽 → 行高 |
| `table/struct.ts` | `readSheetState()` 走 COM 把界面真值读回来 |
| `table/audit.ts` | 展开规范 + 逐项比对，**扣分制**：一项缺陷直接扣 10~16 分，>=90 好 / >=75 可接受 / <75 重做；任一硬门（gate）不过总分封顶 69 |
| `table/mutate.ts` | 从正例变异出 9 种反例（多余线/虚线/缺表头线/行高不齐/没加粗/数字居左/General/多余填充/溢出），带标签 |

**关键设计**：执行器和审计器互不认识。执行器只管按操作序列改，审计器只管拿回读值和规范比。中间只传 `SheetState`，不传「我按了什么键」。

**为什么格式走 COM 不走快捷键**：`Alt+H → B → A` 这类功能区序列在 WPS 上会静默丢键——返回「我按了」，屏幕上什么都没变（实测：表头没加粗、只画出 4 条边）。COM 改的是同一个运行中文档，界面实时可见，而且改完能立刻回读验证。

**动作**

- `table_audit {range?, preset?, spec?}`：只读体检。返回分数 + 每条不符的 `区域.边：期望 X，实际 Y`。不改任何东西。
- `table_fix {range?, preset?, spec?}`：按体检结果**只修失败项**（不整表重来），每轮修完重新回读打分，最多 3 轮。
- `table_look {range?, preset?, spec?}`：视觉核验。在 PrintWindow 抓图上找「长黑线」（网格线是浅灰，真实边框是深色），数出看得见的横线/竖线，并返回一张表格 1:1 裁切图。
- `table {..., preset?, spec?}`：建表后自动自检 + 自修，返回里带**真实分数**（不再是「已加框线」这种假汇报）。

**修复器（`table/exec.ts` 的 `planRepair`）**：审计报告里每条 item 都有 id（`b-header-bottom` / `align-B` / `row-height` …），修复器按 id 只生成对应的操作。内容溢出只能靠加宽列解决，所以列宽被定义为「至少这么宽」——`width` 是下限，不是精确值，否则「溢出」和「列宽不符」会互相打架。

**踩过的坑**

- **整块清边框会毒化后续画线**：`Range.Borders.LineStyle = -4142` 之后，WPS 里再逐边设 `LineStyle=1`，属性读回正常、`done` 也正常，但屏幕上永远不画。必须逐条边清（`Borders.Item(7..12).LineStyle = -4142`）。这是「审计 100 分但看起来没线」的真因。
- WPS 多实例：`GetActiveObject('KET.Application')` 只能拿到 ROT 里的一条，UI 新开的窗口可能在另一个进程 → 读到旧文档。解法是 `sheetensure`：用 COM 建/复用文档，拿 `ActiveWindow.Hwnd`，UI 操作打在这个句柄上。
- `ActiveWindow.Hwnd` 是子窗口，必须 `GetAncestor(hwnd, GA_ROOT)` 换到顶层窗口，否则抓图/网格全落空。
- **多标签会让「显示的表」和「COM 的活动表」漂移**：`Workbooks.Add()` 新开的是标签页，不显式 `Activate()` 就可能格式化 A 本、看的是 B 本（表现为「体检 100 分但屏幕上没线」）。解法：建完 `$wb.Activate()`；`sheetstate` / `sheetformat` 都接受 `book` 参数先按名字激活，`table*` 动作默认沿用最近一次建表的 `sheetBook`。
- 网格扫描（`gridscan.ps1`）用 `CopyFromScreen`，目标窗口被别的窗口压住就扫不到；`table_look` 不依赖它（走 PrintWindow + 长线检测）。
- 绿色选区框会被当成深色线：视觉核验前先把选区挪到表外。
- 斑马纹 `#FAFAFA` 太浅，肉眼等于没有 → 颜色要够对比（`#F3F4F6` 起）。

### 程序化回放（`program` 工具）

多步任务不要一步步调 `computer`：每步一次往返 + 一段结果留在上下文里，成本随步数平方增长。
`program` 把「怎么操作」编译成一段程序存到磁盘，之后本地回放，模型不参与。

```
program { do:"compile", name:"wps-table", args:{preset,spec,rows} }   // 一次
program { do:"run", name:"wps-table" }                                // 之后每次
→ ok wps-table score=100 fail=0 t=4.4s ref=computer/runs/....json
```

- 程序：`<dataDir>/computer/macros/<name>.json`（`steps` 里支持 `$var` 占位）
- 内置模板可直接跑，不用编译：`wps-report`（表头底色 + 斑马纹 + 全框线，**默认用这个**）、`wps-three-line`、`wps-grid`、`wps-zebra`
- `score=100` 就是完成，不要再截图判断美丑
- 每次执行：`<dataDir>/computer/runs/<时间>-<name>.json`（完整每步输出，最多 2000 字/步）
- 回传**只有一行**；失败回 `E_xxx name step=N 细节 ref=...`，细节在 run 文件里
- `do=status` 看上次，`do=list` 列程序，`do=look` 出 1:1 图，`do=repair` 打补丁升版本
- 步骤类型：`call`（任意 computer action）、`audit`（体检 + 不足分自动 `table_fix`）、`look`
- 读不到分数一律判失败（`E_AUDIT_READ`），绝不当成通过
- 程序记住上一轮自己建的工作簿，下一轮先关掉它，避免 WPS 标签页越堆越多

### 出图：算笔触，不逐笔描

`action=render {plan, size, out?, open?}`：Python 算好笔触、一次光栅化出整张 PNG。
逐笔在 PS 里画，一笔带羽化 400ms+，整张几小时；光栅化同样笔触是秒级。

- 脚本：`packages/features/computer/py/paint.py`（PIL + numpy，无 cv2 依赖）
- 笔画 = `{points:[[x,y],...], width, color, opacity, blur, taper, fill}`，坐标 0~1 归一化
- 图层支持 `blend: multiply | screen | overlay`，`fill:true` 是面不是线
- `plan=cat` 是参数化猫脸；`plan=spec` 读 JSON 规格
- `open:true` 直接用默认程序打开（装了 PS 就是 PS）
- 实测：251~269 笔 / 1024² / **约 2.7~3.0s**（含进程启动），纯渲染 0.4~0.9s

**不要再用手绘去画成品**：`draw` 只在必须留真实笔迹时用少量笔划。

### 一把梭（少往返、看得见）

- **`table`**：`{app:'excel', rows:[[...]]}` 一条命令做完——打开程序 → 拉前台 → 最大化 →
  Ctrl+N 新建 → **Esc（退出编辑态）+ Ctrl+Home 回 A1** → 整块一次粘贴 → **表头自动加粗** → 自适应列宽 → 加框线 → 回 A1。
  全程只用键盘，不走名称框、不读 UIA（WPS 的 UIA 经常读不到，靠它反而跳错格）。
- **不许连续单步**：工具说明里写了硬规则——同一件事超过两次单独调用就是错误用法，
  必须用 `table`（建表+填+表头）或 `sequence`（多步打包）一次做完。之前 57 步就是这么来的。
- **一次粘贴填满**：`fill` / `table` 默认把二维数组拼成「Tab 分列 + 换行分行」一次 Ctrl+V 灌进去，
  多少格都是同一次粘贴；`cells:true` 才退回逐格敲，`mouse:true` 才逐格点击（都慢，只在明确要求时用）。
  `verify:true` 会把写进去的区域复制回来逐行比，用证据确认而不是假设成功。
- **点格子优先用 `click_cell`**（屏幕网格，真鼠标点真实格子），`goto_cell` / `read_cell`（名称框）
  只作备用：WPS 的 UIA 常读不到名称框，靠它会跳错格；它走应用档案里的 `calib.nameBox` 缓存，
  窗口尺寸变化超过 3% 自动重新标定。
- **选区识别 `selrect` 默认关闭**：它在 PowerShell 里扫全屏像素要 3 秒以上，且经常认不到；
  只有 `YUAN_SELRECT=1` 时才启用（调试用）。
- **窗口规范化**：`focus` / `launch` / `table` 后把目标窗口**最大化（全屏）**——
  窗口化会让工具栏折叠、布局变化，坐标和定位都不稳；全屏布局固定，定位更准。新开的程序自动拉到前台。
- **屏幕浮窗**（`overlay.ps1`）：右下角常驻小条显示「元正在操作：电子表格 · 正在填表」，
  置顶、鼠标穿透、4 秒无动作自动隐藏。元自己的窗口被盖住时也看得到在操作哪个应用。
- **鼠标跟随焦点**：演示节奏下，每换一个单元格就把指针移到该格中心（`uiafocused` 拿矩形），
  不会出现"指针停在原地不动"的错觉。

### 纠错与收尾（误操作要能退回来）

- `state`（别名 `verify`）：返回前台窗口标题 + 进程 + 应用类型 + **焦点控件** + 光标位置，纯文字。
  切换页面/标签后先调它核对，比截图便宜也更准。
- `back` = Esc，`undo` = Ctrl+Z：点错按钮、进错页面先退回。
- `close`：按标题或 hwnd 发 `WM_CLOSE`（走应用自己的"是否保存"流程，不暴力杀进程）。
- `cleanup`：`launch` 会记录本任务新开的窗口，收尾时只关这些，**不碰用户原有的窗口**。
- **弹窗**：`dismiss` 关掉挡路的对话框（优先点 取消/不保存/关闭/退出，**绝不点保存**），关完把焦点还给原窗口。
  错误/警告类弹窗在 `type` / `key` / `fill` / `table` / `sequence` 执行前会**自动清掉**——
  只在前台窗口不是上次 focus 的那个时才查，平时零开销。
  兼容老式 `#32770` 对话框和 WinUI 应用内对话框（后者没有独立窗口，直接在前台窗口里找按钮）。
- 应用识别在进程名之外补了**窗口类名**（`XLMAIN` / `OpusApp` / `PPTFrameClass` / `Notepad` /
  `ConsoleWindowClass` / `Chrome_WidgetWin_1`），Office 与浏览器认得准得多。

### 踩过的坑（别重犯）

- **PowerShell 5.1 把无 BOM 的 UTF-8 当 ANSI 读**：`.ps1` 里写中文注释会吞掉换行、导致解析报错。
  `helper.ps1` 因此保持纯 ASCII；传中文参数时 Bun 侧把非 ASCII 转义成 `\uXXXX`。
- **PowerShell 变量不区分大小写**：`$x` 和 `$X` 是同一个变量。用 `$X` 存原点又用 `$x` 当循环变量 → 死循环。
  网格循环的计数器改叫 `$gx/$gy`。
- **常驻子进程会吊住宿主进程**：`helper.ts` 里 spawn 后调 `proc.unref()`。
- **UI 自动化定位比纯视觉准**：优先读控件（UIA），读不到再退回截图点像素。

## 权限模式（输入框「模式」按钮右边）

三档，存在 `.yuan-config.json` 的 `permission.mode`，切换即时生效（每次运行按当时配置新建 `PermissionManager`）。

| 模式 | 行为 |
|---|---|
| **完全访问**（默认） | 全部放行，不问 |
| **读写权限** | `read/list/grep/glob/write/patch/search_files/search_assets` 放行；执行命令、操作电脑、联网等弹「需要授权」 |
| **自动审批** | 需要确认的操作自动同意，不再打断 |

实现：`permissionOptions(sessionID)`（server.ts）把档位翻译成 `defaultEffect + rules + ask`。
`.yuan/kernel.json` 的 `rules` 三档都叠加生效，可以用来固定禁止某些操作。
前端 `permMode` / `showPermPicker()` / `pickPermMode()`，同时写 localStorage 和服务端。

## MCP（工具接入）

- 设置 → 扩展 → MCP 添加服务器（stdio：命令 + 参数），状态机抓 `initialize → notifications/initialized → tools/list`。
- **每个已连接服务器的工具都会自动进 agent**，命名 `mcp__<服务器>__<工具>`（非字母数字换成 `_`），
  参数直接沿用 MCP 的 `inputSchema`。服务器断开/删除后工具同步消失。
- 结果按 MCP `content` 数组解析：`text` / `resource.text` 拼成正文；`image` 落盘到临时目录并走
  `@@IMG@@` 契约，所以 MCP 返回的截图模型也看得见；`isError` 会加「MCP 报错：」前缀。
- 实现：`mcpKernelTools()` / `formatMcpResult()`（server.ts）。

### 商店（一键安装）

设置 → 扩展 → MCP 顶部就是商店：搜索框 + 13 个条目，点「安装」直接连上。

- 目录在 `packages/extensions/mcp/catalog.ts`，只收「装完真能连上」的：npm 包用当前 Bun 跑
  `bun x <包>`（**不依赖 node/npx**），PyPI 包用 `uvx`。
- `needPath` 的条目（文件读写 / SQLite）先弹系统文件夹选择器，路径作为最后一个参数传入。
- 带 `env` 的条目会标注「需 KEY」，装上后到下面的服务器列表里「编辑」补上即可。
- 装好命名为 `cat-<id>`，删除走普通服务器删除。
- 接口：`GET /api/mcp/catalog`、`POST /api/mcp/catalog/install`（60s 超时，防止首次装包下载卡死请求）。
- 没做「全网爬取」的原因：官方注册表里大量条目是 `streamable-http` 远程服务，而元的 MCP 客户端只支持
  stdio，爬下来也装不上；目录只收录当期能真跑起来的。

#### 在线搜索（官方注册表）

MCP 页签顶部可切「推荐 / 在线搜索」，在线模式直接查 `registry.modelcontextprotocol.io`。

- `GET /api/mcp/registry/search?q=`：拉注册表，只保留 `packages[].transport.type === "stdio"` 且
  `registryType` 为 `npm` / `pypi` 的条目（`bun x` / `uvx` 能跑）；docker 和远程服务直接过滤。
- 映射结果存 `registryCache`；`POST /api/mcp/registry/install {name}` 按缓存里的规格拼命令，
  **不信任前端传来的命令**。
- 带 `environmentVariables` 的条目一律标「需 KEY」、不给一键装——注册表经常漏标 `isRequired`，
  装上只会卡在连接。这类让用户用「+ 添加」自己填。
- 连接 60s 超时会 `disconnect`，不留半死进程。

## 其他扩展点

- Skills：`skills/<名称>/SKILL.md`，见 `skills/README.md`
- MCP：`packages/extensions/mcp`
- 内置浏览器：`packages/features/browser`（playwright-core，面板走 3003 WebSocket）
