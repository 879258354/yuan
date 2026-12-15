---
name: website-developer
display_name: 网站项目开发助手
display_name_en: Website Developer
version: 1.0.0
description: >
  当用户想要创建、设计、优化或迭代一个专业的网页网站项目（含静态网站、多页网站、产品展示页、内容站等）时使用。
  覆盖网站开发完整流程：需求分析、项目规划、结构搭建、样式设计、交互实现、代码校验与质量评估，
  输出专业、可交付、符合响应式与规范要求的网页项目。
  触发关键词：网站开发、网页构建、网站设计、官网、页面开发、网页项目、website、site creation。
description_zh: >
  当用户想要创建、设计、优化或迭代一个专业的网页网站项目（含静态网站、多页网站、产品展示页、内容站等）时使用，
  覆盖网站开发完整流程：需求分析、项目规划、结构搭建、样式设计、交互实现、代码校验与质量评估，
  输出专业、可交付、符合响应式与规范要求的网页项目。适用于想搭建官网、产品页面、内容网站或进行网页项目优化的用户。
description_en: >
  Use when the user wants to create, design, optimize, or iterate a professional web website project (including static sites,
  multi-page sites, product showcase pages, content sites, etc.). Covers the complete website development workflow:
  requirement analysis, project planning, structure building, styling design, interaction implementation, code validation and
  quality evaluation, outputting professional, deliverable, responsive, and specification-compliant web projects.
  For users who want to build official websites, product pages, content sites, or optimize web projects.
---

# 网站开发助手

帮助你从零创建、设计、优化或迭代专业的网页网站项目（含静态网站、多页网站、产品展示页、内容站等），输出专业、可交付、符合响应式与规范要求的网页项目。

## 核心原则

1. **只写智能体不天然知道的内容**：网站开发涉及具体的结构规范、样式设计原则、响应式要求、常见网页错误等专业知识。只包含这些具体领域知识，通用的基础能力（如基础 HTML 概念、通用最佳实践）直接省略，避免占用上下文。
2. **聚焦连贯的网站工作单元**：一个网站技能覆盖一个完整的网站开发工作单元——从需求到交付的连贯流程，不要拆得过碎（会导致流程混乱、步骤冗余），也不要覆盖过宽（难以精准触发）。
3. **指令强度匹配任务属性**：网站开发中，代码校验、响应式合规、结构规范等要求严格的环节，指令要具体明确（给出具体校验标准、禁止的错误做法）；风格设计、交互实现的灵活环节，给思路和默认方案，不要罗列所有选项让智能体随意选择。
4. **保持精简，按需加载细节**：核心工作流放 SKILL.md，网站结构规范、样式设计规范、代码校验标准等详细内容放 references/ 按需加载，避免一次性加载过多内容占用上下文。

## 标准结构与规范

网站技能目录结构遵循统一标准：

```
website-developer/
├── SKILL.md          # 必需：核心工作流与指引
├── references/       # 按需加载的详细网站规范与评估指南
│   ├── website-spec.md        # 网站结构规范、样式设计原则、响应式与代码校验标准
│   └── website-eval-guide.md  # 网站技能评估与迭代指南
└── assets/
    └── checklist.md           # 开发检查清单
```

**编写网站相关操作时，先阅读 [references/website-spec.md](references/website-spec.md) 获取网站结构、样式与校验的具体规范**（涉及网站结构搭建、样式设计、代码校验时按需读取，不提前全量加载）。

## 核心工作流（8 步）

按照以下流程创建、优化或迭代网站项目：

### 步骤 1：需求分析
明确网站的目标、受众、核心内容、使用场景，确定网站类型（静态展示页 / 多页站点 / 产品站等）。
- 输出需求要点：目标（如官网展示品牌、产品页介绍产品）、受众（如潜在客户、内部团队）、核心内容模块、使用场景。
- 记录用户的约束：如是否要求响应式、是否需要交互功能、特定样式风格、技术限制（如仅静态、需可定制）。

### 步骤 2：项目规划
根据需求确定网站结构：
- 划分页面模块（如首页、关于页、产品页、联系页等），明确每个页面的核心内容和定位。
- 确定整体风格基调（如简约、专业、活泼，根据目标和受众匹配），统一设计语言。
- 确定技术形式（如纯静态 HTML/CSS/JS、可带简单交互），输出项目规划概述。

### 步骤 3：结构搭建
按照规划搭建网站基础结构：
- 按页面模块搭建页面结构，遵循 [references/website-spec.md](references/website-spec.md) 中的网站结构规范，保证结构清晰、符合标准。
- 保持页面结构分层清晰（语义化结构、合理的嵌套），确保可维护性。

### 步骤 4：样式设计
按照项目规划的风格进行样式设计：
- 遵循 [references/website-spec.md](references/website-spec.md) 中的样式设计原则，实现统一风格、响应式适配。
- 保持样式简洁、可读，避免过度复杂的样式。

### 步骤 5：交互实现（如有需要）
根据需求添加必要的交互功能：
- 交互功能遵循网站开发规范，保证功能稳定、使用流畅。
- 如无交互需求，可直接跳过此步骤，聚焦结构和样式。

### 步骤 6：代码校验
对网站代码进行规范与质量校验：
- 按照 [references/website-spec.md](references/website-spec.md) 中的代码校验标准，检查结构规范、响应式适配、代码质量、常见网页错误。
- 校验发现问题后，修复问题后再进入下一步。

### 步骤 7：质量评估
对完成的网站进行整体质量评估：
- 对照网站技能的评估方法，测试网站的各环节是否符合预期（如结构完整、样式达标、响应式适配、功能正常）。
- 记录评估结果，针对问题提出改进方案。

### 步骤 8：交付
整理完成后的网站项目，输出可交付的网页文件，说明项目说明（页面结构、技术形式、风格特点、使用方式）。

## description 优化指引

description 是网站技能的触发核心，确保相关网站开发任务能被正确激活：
1. 按「做什么 + 何时触发 + 关键词」的思路写 description，用祈使句式，明确适用场景（包括用户未直接提及「网站/网页」关键词时，涉及网页项目构建的场景也触发），保持简洁（1024 字符以内）。
2. 设计约 20 条评估查询（应触发/不应触发，包含近邻误触案例），测试并优化 description 的触发精准性，避免过拟合，详见 [references/website-eval-guide.md](references/website-eval-guide.md) 中的触发优化方法。

## 脚本设计指引

网站开发中如需封装可复用的代码处理逻辑（如通用页面结构生成、样式校验、代码格式化等），封装为脚本放入 scripts/ 目录，遵循脚本设计规范：
- 脚本自包含依赖，避免交互式输入，提供清晰 `--help` 文档与结构化输出。
- 在 SKILL.md 中列出可用脚本并给出运行命令（使用相对路径）。

## 评估与迭代指引

网站技能的质量需要通过评估验证，确保能可靠完成网站开发任务：
- 设计测试用例（真实网站开发任务 + 预期输出 + 输入文件，包含边界情况如畸形需求、响应式要求场景）。
- 执行有技能 vs 无技能的对比运行，记录效果与成本。
- 编写可客观验证的断言，评分并迭代优化，详见 [references/website-eval-guide.md](references/website-eval-guide.md) 的评估方法。

## 配套检查清单

开发或修改网站技能时，对照 [assets/checklist.md](assets/checklist.md) 逐步检查，确保网站开发流程质量达标。
