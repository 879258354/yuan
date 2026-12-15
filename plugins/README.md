# 元 插件

每个插件一个目录：`plugins/<名称>/`

```
plugins/
  hello/
    plugin.json   # 元信息（可选）
    index.ts      # 入口，导出 activate(ctx)
```

## plugin.json

```json
{
  "name": "hello",
  "version": "1.0.0",
  "description": "一句话说明",
  "author": "yuan",
  "entry": "index.ts"
}
```

`entry` 可选，缺省按 `index.ts` / `index.js` / `index.mjs` / `plugin.ts` 查找。

## 入口

```ts
export default {
  async activate(ctx) {
    ctx.tools.register({
      name: "hello",
      description: "工具说明（模型据此决定是否调用）",
      parameters: {
        type: "object",
        properties: { name: { type: "string", description: "称呼" } },
      },
      async execute(args) {
        return `你好，${args.name || "朋友"}`
      },
    })
  },
  async deactivate() {},
}
```

也可以直接导出函数：`export default async function activate(ctx) { ... }`。

## ctx 能力

| 字段 | 说明 |
|---|---|
| `ctx.name` | 插件名 |
| `ctx.dataDir` | 插件目录（可读写自己的文件） |
| `ctx.tools.register(tool)` | 注册模型可调用的工具 |
| `ctx.pages.register(page)` | 注册界面页面，自动出现在顶栏 / 左栏 / ⌘K |
| `ctx.events.onAny(fn)` | 订阅全局事件，返回取消函数 |
| `ctx.events.emit(name, data)` | 发事件 |
| `ctx.storage.get(key, fallback)` / `ctx.storage.set(key, value)` | 插件私有持久化 |
| `ctx.log(...)` | 带前缀的日志 |

## 界面页面（即插即显）

注册一个页面，装好立刻出现在 **顶栏图标 + 左栏「插件」+ ⌘K**：

```ts
ctx.pages.register({
  id: "usage",
  title: "Token 用量",
  entry: "page.html",          // .html 或 .js
  icon: "usage",               // usage / growth / chat / tool / book / cloud，也可直接写 <svg> 或图片 URL
  description: "一句话说明",
})
```

两种写法：

- **`.html`**：独立页面，前端用 iframe 嵌进来；页面里直接 `fetch('/api/plugins/<插件>/call', {method:'POST',body:JSON.stringify({tool,args})})` 调自己的工具。会被传入 `?theme=dark|light`。
- **`.js`**：模块方式，把 `{ mount }` 挂到 `window.YUAN_PLUGIN_UI['<插件名>:<页面id>']`，能用 `ctx.call()` / `ctx.storage` / `ctx.toast()`。

也可以写在 `plugin.json` 里，不用改入口代码：

```json
{
  "ui": {
    "pages": [
      { "id": "usage", "title": "Token 用量", "entry": "page.html", "icon": "usage" }
    ]
  }
}
```

## UI 规范（必须遵守）

插件是「元」的一部分，不是外挂网页。**能内联就直接显示，不能内联才给按钮入口。**

- **先内联**：数字/状态/进度用 `badge` 挂在输入框右上角；只有图表、表格、多步操作才做完整页面。
- **入口一个**：有 `badge` 就不再占顶栏 / 左栏，胶囊就是唯一入口；没有 `badge` 才显示按钮。页面里一个动作一个按钮，能少不多。
- **系统风格**：跟随暗/浅主题，圆角 10–16px、字号 11–14px、hairline 边框、留白克制；不要大标题、彩色大块、渐变海报。
- **内容极简**：不写介绍段落和「欢迎使用」；标题 ≤6 字；说明放 `title`；直接给数据、状态、列表、图形。
- **能选不填**：开关/分段/下拉/列表优先，少用输入框；高级参数折叠，默认只露常用项。
- **能列表不展开**：紧凑列表一屏看完，少用多层折叠和大留白。
- **主题**：`.html` 页面读取 `?theme=dark|light`，暗/浅都要能看清。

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

`badge.format`：`tokens`（万/亿/k）、`money`、`number`、`text`；`badge.path` 是工具 JSON 返回里的字段路径。

## 约束

- 插件在服务进程内运行，拥有当前用户权限；只安装可信来源。
- 工具名不要与内置工具（read/write/bash 等）重名。
- 插件抛错不会影响服务，错误显示在设置 → 插件列表。
- 修改代码后在设置 → 插件点「重载」即可生效。
