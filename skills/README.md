# Skills

参考 opencode 的技能模型：目录式 `SKILL.md` + 系统提示里的 `<available_skills>` + `skill` 工具按需加载。

## 目录

技能会从以下位置发现（同名时先出现的优先）：

1. `skills/`（本项目）
2. `.yuan/skills/`
3. `~/.yuan/skills/`
4. `.claude/skills/`（兼容 Claude Code）
5. `~/.claude/skills/`

每个技能一个目录：`<名称>/SKILL.md`，同目录可放脚本、模板等附件。

```markdown
---
name: 周报生成
description: 把一周的提交和会话整理成中文周报
---

## 步骤
1. 收集本周提交
2. 按项目分组
3. 输出结论、风险、下周计划
```

- `name` 必填（缺省时用目录名）；`description` 写清“什么时候该用”。
- 正文写可执行的步骤、规则、示例。

## 使用方式

- 系统提示自动注入 `<available_skills>`（名称 + 描述）。
- 任务匹配时，模型调用 `skill` 工具加载：返回 `SKILL.md` 正文、技能所在目录和该目录下的文件列表。
- 技能目录里的相对路径以返回的 base directory 为准。

## 安装

- 设置 → Skills →「从 URL 导入」：
  - 单个 `SKILL.md` 的 URL；或
  - 技能库目录 URL（含 `index.json`，格式 `{ "skills": [{ "name", "files": ["SKILL.md", ...], "version"? }] }`），会批量下载到 `~/.yuan/skills/`。
- 也可以手动把技能目录放进上面的任一位置。
