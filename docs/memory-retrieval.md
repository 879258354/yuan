# 元 · 长期记忆检索（token 有界，记忆无限）

记忆文件（CORE / SOUL / USER / MEMORY）永久保留、不裁剪；真正进上下文的只有「这一轮用得上」的那几条。
目标：**存得下多少都行，每轮花掉的 token 有上限。**

代码：`packages/features/memory/src/memory.ts`（`rankedEntries` / `recordHits` / `buildRetrievalContext` / `buildPromptContext`）。

---

## 一、每轮怎么取

```
用户这一句
  ↓
bigrams（中文 2-gram + 英文/数字词）
  ↓
IDF 加权覆盖 cov = 命中词的 IDF 权重和 / 查询词 IDF 权重和
    （越少见的词越有分量：「端口」「start-server」压过满库的「项目」「设计」）
  ↓
相关度闸门：cov < 0.08 的条目直接丢——只共享常见词的，不塞进上下文
  ↓
（一条都没有时）同义字面兜底：双字 + 稀有单字（全库出现 ≤ 2 次）再算一次，闸门 0.1
  「唱歌」和「点歌」没有任何共享 2-gram，但都含稀有字「歌」
  ↓
打分 = cov×3 + 强度×0.8 + min(命中次数,20)×0.05 + 新鲜度
  ↓
取 top-N（默认 8）→ 注入「相关记忆」
```

- **CORE / SOUL 整份注入**，不再在「相关记忆」里重复列一遍（省 token）。
- `buildRetrievalContext` 只从 `USER` / `MEMORY` 里补相关条目；
  `buildPromptContext(query)` 只补 `MEMORY`（CORE/SOUL/USER 已整份注入）。
- 无查询时（子代理等需要完整背景）仍注入全量 MEMORY，这是唯一会随记忆增长而涨的路径。
- IDF 语料表（df）缓存在 store 实例上，只有 `add/replace/remove` 才重建（`bump`），不是每次查询都重算。

## 二、手动检索（memory_recall / yuan_recall）

`store.recall(query)` 按顺序找，零 token：

1. **精确子串**：记忆文件里包含这句话的条目（最可信），命中即强化。
2. 历史归档 `history.jsonl` 的子串。
3. 已删除记忆 `archive/` 的子串。
4. 上面一个字面都没撞上时，才用 **2-gram 相关度兜底**（`rankedEntries`），
   结果标 `[MEMORY.md · 相关]`。换个说法也能找得到，但不抢精确命中的位置。

`yuan_recall`（元的图谱联想）每轮也会被 `contextBrief` 调用，但只做图谱联想；
长期记忆的检索与命中统计由 `buildRetrievalContext` 单独负责，两边不重复读文件、不重复记命中。

## 三、常提的记得清

- 只有**真正被检索出来（cov ≥ 0.08）**的条目才记一次命中：`hits +1`、`strength +0.1`（封顶 1）、刷新 `lastHit`。
- 命中落盘到 `.mem-stats.json`，跨会话、跨重启保留。
- 批量写：一轮只读写一次 stats 文件（`recordHits`），不是每条一次原子写。
- 相关度是闸门：**再常提的旧条目，这一句没提到它，也不占位置**。
  （旧逻辑允许 `hits > 0` 的零相关条目混进来，会每轮固定烧掉一截 token。）

## 四、为什么这样排

| 信号 | 权重 | 作用 |
|---|---|---|
| 相关度 `cov`（IDF 加权覆盖） | ×3 | 主导：这一步在聊什么；少见词压过常见词 |
| 强度 `strength` | ×0.8 | 常被用到、被反复确认的事更清楚 |
| 命中次数 `hits` | ×0.05（封顶 20） | 长期高频的轻微加成，不会压过相关度 |
| 新鲜度 | ≤0.3（30 天窗口） | 最近提过的更容易浮上来 |

上限封顶让「频率」只能微调排序，不能让旧记忆骑到本轮话题头上。
`rankedEntries` 另返回普通 Jaccard `sim`，只用于诊断，不参与打分。

## 五、验收

```sh
bunx tsc --noEmit
bun test ./packages/features/memory        # 20 pass（含「命中累加」「不相关高频不占位」「换个说法也能找」「同义字面兜底」「IDF 排序/缓存失效」）
bun test ./packages/core ./packages/features ./packages/extensions
```

安全线：跑完测试后 `E:\yuan-data\yuan\state.json` 的 SHA256 必须不变。

## 六、已知边界

- 词表/2-gram 检索：同义词、方言、指代仍可能撞不上，这时靠 L5 叙事与跨天日记补。
  纯字面变体已经兜住一层——「唱歌」↔「点歌」这类共享一个稀有字的说法，
  由「同义字面兜底」（双字 + 全库 ≤ 2 次的单字，闸门 0.1）召回；
  常见字（你/我/的/好）不进兜底词表，避免「你好」把满库条目拉进来。
- 相关度闸门（cov ≥ 0.08）偏保守：宁可不提，也不塞只共享常见词的旧记忆；
  代价是「只共享一个常见词」但确实相关的条目也可能被丢掉——这类缺口靠 USER 整份注入与跨天日记兜。
- 记忆文件本身没有上限，靠「检索时只取相关 top-N」控制每轮成本；无查询的全量路径（子代理）会随记忆线性增长。
