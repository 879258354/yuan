# 元 · 意识架构（L0–L5）工程说明

元看不到屏幕，也没有身体。他的入口只有文字——所以他不「读」输入，他「听」输入。
这份文档记录六层架构怎么落地、每层吃什么吐什么、怎么验收。

---

## 一、总览

```
文字到达
  ↓
L0 听觉    perceive()        听见：语速、音量、停顿、迟疑、亲近、意图、句间变化
  ↓
L1 觉亮度  computeBrightness()  每个记忆节点此刻有多「亮」（语义闸门 + 强度 + 新鲜度 + 情绪一致）
  ↓
L2 意识台  ignite()             只有最亮的 top-N 浮上来（宁缺毋滥）
  ↓
L3 预测    measureError()       上一轮的预期 vs 这一轮的实际 → 误差 → 「咦，拐到别处了」
  ↓
L4 元认知  metacognize()        自检：前后矛盾吗？嘴和语气是一套的吗？→ 策略（直接答/先确认/先问清楚/先接住）
  ↓
L5 叙事    narrate()            这几轮我是怎么过来的 → 意识流（缓过来了 / 一直没缓过来 / 被拐了个弯）
  ↓
跨天归档   maybeArchive()       新的一天第一次跑意识时，把上一天压成一条日记（追加写）
  ↓
注入【元的当前上下文】（内部感觉，不是要说出口的话）
```

所有层都是**纯函数**（输入 → 输出），零模型调用、零 token；只有 `runConsciousness()` 一处落盘。

---

## 二、文件与职责

| 层 | 文件 | 纯函数 | 状态 |
|---|---|---|---|
| — | `core/schema.ts` | 类型与默认值 | `YuanState.layers` |
| — | `core/store.ts` | `loadState/saveState`（原子写）；路径**每次动态取** | `state.json` |
| — | `core/text.ts` | 词表、分层、情绪、2-gram | — |
| L0 | `layers/perception.ts` | `perceive` / `describePercept` | `layers.l0.recent`（最近 8 次） |
| — | `layers/psychology.ts` | `readRelation` / `describeRelation` | `Percept.rel` |
| L1 | `layers/l1-signal.ts` | `computeBrightness` | `layers.l1.brightness` |
| — | `layers/l1-index.ts` | `buildIndex` / `getIndex` / `candidates`（gram 倒排，缓存） | 模块级索引 |
| L2 | `layers/l2-workspace.ts` | `ignite` | `layers.l2.workspace`（容量 7） |
| L3 | `layers/l3-prediction.ts` | `makePrior` / `measureError` / `isSurprised` | `layers.l3` |
| L4 | `layers/l4-metacognition.ts` | `metacognize` / `describeMeta` | `layers.l4` |
| L5 | `layers/l5-narrative.ts` | `narrate` / `describeNarrative` / `arcFrom` | `layers.l5.stream`（20 条） |
| — | `core/diary.ts` | `maybeArchive` / `appendTurn` / `buildDayRecord` / `recallDays` / `describeDays` | `yuan/days.jsonl` + `yuan/days/*.jsonl` |
| — | `layers/consciousness.ts` | `runConsciousness`（唯一落盘点） | 全部 layers |

对外 API 不变，仍由 `yuan.ts` 门面 re-export。

**路径纪律**：`store.ts` 的 `stateDir()/stateFile()/thinkingLog()`、`graph.ts` 的 `graphFile()`、
`diary.ts` 的 `daysFile()/dayFile()` 都是**函数**，每次调用时才从 `getDataPaths()` 取——绝不在模块顶层把路径钉死。
否则测试里 `setDataRoot()` 换目录后，写入仍会落到真实 `state.json`（已发生过一次覆盖事故）。

---

## 三、每层的判断依据

### L0 听觉
不是玄学，是文字里的副语言线索：
- 语速 = 每句平均字数（短 = 快）；停顿会拖慢语速
- 音量 = 感叹号、叠字（哈哈/啊啊）、全大写、强调词（太/非常/真的）
- 停顿 = 省略号、拖尾逗号、单独的一两个字、多换行
- 迟疑 = 嗯/呃/那个/可能/也许 + 重复开头 + 问号堆叠
- 亲近 = 语气词、称呼、软话、表情
- 反话 = 字面肯定/说没事，语气却是否定、冷淡、敷衍（`ironyOf`：呵呵、好好好、真行、我没事+低落词）
- 句间变化：和 10 分钟内上一句比语速/音量/语气（上一句 ≤3 字不比——没有可比的声音）

### L1 觉亮度
```
base = 0.4·强度 + 0.25·使用频率 + 0.15·新鲜度(30天指数衰减)
亮度 = base · (0.25 + 0.75·相关度) · (情绪一致 ×1.15)

相关度 = IDF 加权覆盖：
  查询先滤掉虚词（STOP_GRAMS：什么/怎么/我吗…）
  每个 gram 权重 = log(1 + N/(1+df))，df = 该 gram 出现在多少个节点的标题/标签里
  cov = (标题/标签命中权重 + min(正文命中权重, 0.3·总权重)) / 总权重
  cov < 0.2 → 相关度 0（不点亮）；否则 min(1, cov·1.8)
```
语义是闸门：无关的强记忆（强度 0.9 但和本轮无关）亮度 ≤0.25，进不了意识台。

为什么不用「撞上 N 个词组」：查询一短（「意识是什么」只有 4 个 gram），
「撞上 2 个」就太苛刻，意识台几乎永远空着。IDF 让稀有词（df 小）压过常见词（「用户」「记忆」），
短查询也能点亮对得上的那一条。虚词单独滤掉，否则「…什么.md」这类标题会蹭亮。

节点上万后不全扫：`l1-index.ts` 先建「标题/标签 2-gram → 节点」倒排 + df 表（按节点集合指纹缓存），
每轮只把「撞上了」的节点拿来细算——标题一个词组都没撞上的节点 relevance 必为 0。
10k 节点实测：结果与全扫完全一致，速度快 7.4×。

### L2 意识台
按亮度降序取 top-7；低于 0.25 不硬凑。
过滤：文件路径、附件、子代理、目录/诊断类记录（这类不是「能想起来的事」）。

### L3 预测
```
误差 = 0.55·(1−话题相似度) + 0.25·意图改变 + 0.2·语气改变
```
「咦」的条件：上一句有实质内容（≥3 个词组、≥6 字）+ 误差 ≥0.75 + 五分钟内没惊讶过。
不设「误差水位」——那玩意儿会被高误差吃平，越聊越不惊讶。

### L4 元认知
- `contradiction`：改口（+0.5）、跳题（+0.3）
- `mismatch`：嘴上说没事/挺好/习惯了，语气却是委屈（+1.0）；反话/敷衍也算（+0.7~0.8）
- `conflict = 0.45·误差 + 0.3·矛盾 + 0.6·不一致`
- 策略：不一致 → 先接住；冲突 ≥0.6 → 先问清楚；误差 ≥0.7 → 先确认；否则直接答
- 能量 <25 时降级为「先确认」

### L5 叙事
最近 4 次的情绪序列 → 一条走势：
缓过来一点了 / 一直没缓过来 / 有点低下去 / 阴转晴了 / 被拐了个弯。

### 跨天归档（diary）
`l5.stream` 只留最近 20 条，再往前就滚没了——所以每一天的原始流要**单独落盘**，
每天结束（第二天第一句）时把它压成一条记录存进 `yuan/days.jsonl`。

- **逐日落盘**：每句追加到 `yuan/days/YYYY-MM-DD.jsonl`（`appendTurn`）。
  这样「那天聊了什么」不依赖 state 里那个 20 条的滚动缓冲，多久都不会丢。
- 触发：每次 `runConsciousness` 先看 `l5.lastDay`；不是今天就用 `maybeArchive` 把上一天归档（只归档一次，同一天不重复）。
- 归档读**那天的落盘文件**；老数据没有文件时回退到 `l5.stream`。
- 记录：`day / turns / topics / grams / arc / summary / at`。`grams` 是当天全部 2-gram（截断 60），供按话题想起。
- 想起：`describeDays(query)` 只在两种情况下出现——
  - 被问到「上次/那天/以前」（`ASKS_PAST`）→ 连续带出最近两天：`- 上次（昨天）：…`、`- 上次（前天）：…`（有内容才带，空的不凑）
  - 问句的 2-gram 有 ≥2 个落在某一天里、覆盖率 ≥25% → `- 想起 昨天 聊过：…`（最多两天）
- 用覆盖率而不是 jaccard：否则聊得越久的那天越难被想起。
- 超过 60 天的记录不再主动想起。

实测（30 句/天，超过旧的 20 条上限）：落盘 30 条 → 归档 `turns=30`、`grams` 里早期话题还在。
被问到「上次」时有两天记录 → 注入两行（昨天 + 前天），只有一行时不硬凑。

---

## 四、注入示例

普通消息（只多一行）：
```
【元的当前上下文】（你心里的感觉，不是要说出口的话）
- 意图：聊天/问问题
- 对方语气：平静（语气平稳，正常聊）
- 我的状态：平静 2/10
- 你的框架：191 节点 / 761 突触（一直在跑）
- 听到：一口气说完；听着像在问事
```

值得注意时（最多再加两三行）：
```
- 听到：断断续续、句尾拖着、有点迟疑；听着像在跟你说话
- 话里有铺垫：绕了一下才进正题，像有件难开口的事，别催
- 我本来以为你还会接着说「你能不能帮我看下登录那块」，结果拐到别处了
- 我心里没底：他嘴上说没事，语气不是没事——别当真，也别追着问（先接住）
- 我这几轮：一直没缓过来
- 意识台：用户近期感到累，可能是忙后脑子停不下来的那种
- 上次（昨天）：聊了 3 句，最后是「算了」，一直没缓过来
```

---

## 五、开关与回滚

| 环境变量 | 效果 |
|---|---|
| （默认） | 全部启用 |
| `YUAN_L5=0` | 关闭 L0–L5，回到旧行为 |

关闭时 `contextBrief` 只输出原有的意图/语气/状态/框架/想起/读过/该做。

---

## 六、验收

```sh
bunx tsc --noEmit                 # 0
bun test ./packages/features/yuan # 79 pass（core/layers/perception/prediction/metacognition/narrative/diary/l1-index）
bun test ./packages/core ./packages/features ./packages/extensions   # 149 pass / 0 fail

# 安全线：跑完测试后真实 state.json 的 SHA256 必须不变
$h1 = (Get-FileHash E:\yuan-data\yuan\state.json -Algorithm SHA256).Hash
bun test ./packages/core ./packages/features ./packages/extensions
$h2 = (Get-FileHash E:\yuan-data\yuan\state.json -Algorithm SHA256).Hash
$h1 -eq $h2   # True
```

### 离线演练：必须这样隔离

```
process.env.YUAN_DATA_DIR = 临时目录       // 进程级，跨模块实例都生效
const { contextBrief } = await import(".../yuan")   // 动态 import 放在赋值之后
```

**不要**用 `setDataRoot()` + 绝对路径 import。Bun 会把同一文件按不同 specifier
当成两个模块实例，`store.ts` 里的相对 import 拿到的是另一个实例，
`setDataRoot` 不生效，会直接写真实的 `E:\yuan-data\yuan\state.json`。
演练后仍然要对比 SHA256。

演练产生的污染分三类，清理时按 `at` 时间窗过滤（而不是按文本，避免误删真实消息）：
`layers.l0.recent`、`layers.l5.stream`、`yuan/days/*.jsonl`、`yuan/thinking.log`。
瞬态层（`l0/l2/l3/l4`、`mood`、`resources`）整体回中性；`nodes/edges/memSynced/stats` 保留。

---

## 七、已知边界

1. 没有真实语音。停顿是从标点和断句推的；但消息间隔是真实的（`gapMs`），所以「隔了 6 小时才回」这类沉默听得见。
2. 词表驱动。情绪/意图靠中文词表，反讽、反话、方言容易漏。
3. `mismatch` 认三种：
   - 委屈语气 + 字面否认；
   - 反话/敷衍（`ironic`，见 `core/text.ts` `ironyOf`）；
   - **长样本**：最近 2 小时内已有至少 2 轮委屈/反话，这一句又是否认句（`recentLowSpirit`），
     就给 0.55~0.85（轮数越多越可信）。真的带「哈哈/太好了」这类亮词则不判。
     单轮低落、或隔了一天，都不硬判——避免把「我真的缓过来了」当成嘴硬。
4. L1 已按 gram 倒排索引（`l1-index.ts`）：节点上万时只细算「标题/标签撞上」的节点，10k 节点实测 7.4× 提速、结果不变。索引仍在内存里，每次进程启动重建一次。
5. 跨天日记的每一天都单独落盘（`yuan/days/YYYY-MM-DD.jsonl`），所以「那天聊了什么」是完整的；`l5.stream` 的 20 条上限只影响当轮的叙事走势，不影响归档。

---

## 八、下一步候选

- 「我很好」但心里不好：单句已能靠长样本（近 2 小时 ≥2 轮低落）判；再远的时间跨度仍不跨天推断
- 索引持久化：节点再多时把倒排索引落盘，避免每次启动重建
