// 元 · MCP 商店目录
//
// 只收录「装完就能连上」的条目：
//   - runtime "bun" → 用当前 Bun 可执行文件跑 `bun x <包>`（不需要 Node）
//   - runtime "uvx" → 用 uvx 跑 Python 包
//   - 远程 streamable-http 服务器暂不支持（元的 MCP 客户端是 stdio），不往这里放
//
// needPath: 安装时先让用户选一个文件夹/文件，路径作为最后一个参数传进去
// env:      需要的环境变量名（没值的也能装，但连上可能报错，界面上会提示）

export interface CatalogEntry {
  id: string
  name: string
  desc: string
  runtime: "bun" | "uvx"
  pkg: string
  args?: string[]
  needPath?: boolean
  pathLabel?: string
  env?: string[]
  tags?: string[]
  homepage?: string
}

export const MCP_CATALOG: CatalogEntry[] = [
  {
    id: "filesystem",
    name: "文件读写",
    desc: "指定一个文件夹，让元读写里面的文件",
    runtime: "bun",
    pkg: "@modelcontextprotocol/server-filesystem",
    needPath: true,
    pathLabel: "允许访问的文件夹",
    tags: ["文件"],
  },
  {
    id: "memory",
    name: "知识图谱记忆",
    desc: "以实体和关系存长期记忆，跨会话不丢",
    runtime: "bun",
    pkg: "@modelcontextprotocol/server-memory",
    tags: ["记忆"],
  },
  {
    id: "sequential-thinking",
    name: "分步推理",
    desc: "把复杂问题拆成可回退的思考步骤",
    runtime: "bun",
    pkg: "@modelcontextprotocol/server-sequential-thinking",
    tags: ["思考"],
  },
  {
    id: "time",
    name: "时间换算",
    desc: "查当前时间、做时区换算",
    runtime: "uvx",
    pkg: "mcp-server-time",
    tags: ["工具"],
  },
  {
    id: "fetch",
    name: "网页抓取",
    desc: "抓一个网址并转成 Markdown",
    runtime: "uvx",
    pkg: "mcp-server-fetch",
    tags: ["网络"],
  },
  {
    id: "git",
    name: "Git 操作",
    desc: "看提交、差异、分支历史",
    runtime: "uvx",
    pkg: "mcp-server-git",
    tags: ["开发"],
  },
  {
    id: "sqlite",
    name: "SQLite 数据库",
    desc: "选一个 .db 文件，直接查询和改表",
    runtime: "uvx",
    pkg: "mcp-server-sqlite",
    args: ["--db-path"],
    needPath: true,
    pathLabel: "数据库文件或目录",
    tags: ["数据库"],
  },
  {
    id: "puppeteer",
    name: "浏览器自动化",
    desc: "开真实浏览器抓页面、截图、点按钮",
    runtime: "bun",
    pkg: "@modelcontextprotocol/server-puppeteer",
    tags: ["网络", "自动化"],
  },
  {
    id: "github",
    name: "GitHub",
    desc: "读写仓库、Issue、PR",
    runtime: "bun",
    pkg: "@modelcontextprotocol/server-github",
    env: ["GITHUB_PERSONAL_ACCESS_TOKEN"],
    tags: ["开发"],
  },
  {
    id: "brave-search",
    name: "Brave 搜索",
    desc: "联网搜索网页和新闻",
    runtime: "bun",
    pkg: "@modelcontextprotocol/server-brave-search",
    env: ["BRAVE_API_KEY"],
    tags: ["搜索"],
  },
  {
    id: "slack",
    name: "Slack",
    desc: "读频道、发消息",
    runtime: "bun",
    pkg: "@modelcontextprotocol/server-slack",
    env: ["SLACK_BOT_TOKEN", "SLACK_TEAM_ID"],
    tags: ["协作"],
  },
  {
    id: "notion",
    name: "Notion",
    desc: "搜索页面、读写数据库",
    runtime: "bun",
    pkg: "@notionhq/notion-mcp-server",
    env: ["NOTION_API_KEY"],
    tags: ["笔记"],
  },
  {
    id: "everything",
    name: "全能示例",
    desc: "官方演示服务器，用来验证 MCP 通路",
    runtime: "bun",
    pkg: "@modelcontextprotocol/server-everything",
    tags: ["测试"],
  },
]

/** 目录条目的服务器名（加前缀，避免和用户自己加的撞名） */
export function catalogServerName(id: string): string {
  return `cat-${id}`
}
