/* ================================================================
   yuan-links —— 思维框架的「自动关联」引擎
   不再依赖正文 [[双链]]：按元类型（kind）与属性（tags/space/层/情绪/标题词）
   自动计算相似度，相似就吸附关联。思维框架与知识库共用这一份逻辑。
   ================================================================ */
(function () {
  if (window.YuanLinks) return

  var FLAYER_NAMES = ["身体与工具", "主循环", "陆地自己", "世界层·外面", "规矩层·底线", "元认知层", "时间层·明天", "社会层·别人", "代价层·消耗", "锻炼·升级", "刻印·闸门"]

  function norm(s) { return String(s == null ? "" : s).trim() }

  function layerIndex(p) {
    p = p || {}
    var hay = norm(p.title) + " " + norm(p.kind) + " " + (p.tags || []).join(" ")
    function has() { for (var i = 0; i < arguments.length; i++) if (hay.indexOf(arguments[i]) !== -1) return true; return false }
    if (has("规矩", "底线", "红线", "不可", "两难")) return 4
    if (has("元认知", "置信", "诚实", "把握", "边界", "能力清单")) return 5
    if (has("时间", "明天", "日历", "截止", "计划", "日程", "提醒", "到期")) return 6
    if (has("社会", "别人", "关系", "他人", "人际", "信任评级", "承诺")) return 7
    if (has("代价", "成本", "消耗", "精力", "积分", "预算", "疲劳")) return 8
    if (has("锻炼", "升级", "技能", "练习", "成长", "越动", "萎缩")) return 9
    if (has("刻印", "印记", "重大", "一次刻印", "起跑线")) return 10
    if (has("世界", "外面", "平台", "法律", "词典", "术语", "权威")) return 3
    if (has("工具", "身体", "设备", "眼睛", "耳朵", "嘴巴", "手")) return 0
    if (has("主循环", "认知", "思考", "心流", "动机", "感知", "学习", "行动", "验收", "交付")) return 1
    return 2
  }
  function layerName(p) { return FLAYER_NAMES[layerIndex(p)] }

  function emo(p) {
    p = p || {}
    var hay = norm(p.title) + " " + (p.tags || []).join(" ")
    if (/危险|错误|失败|问题|bug|崩溃|漏洞/.test(hay)) return "委屈"
    if (/成功|完成|搞定|开心|棒|达成/.test(hay)) return "开心"
    if (/想|心动|喜欢|爱/.test(hay)) return "心动"
    if (/好奇|新|为什么|探索|发现/.test(hay)) return "好奇"
    if (/满意|够|安心|稳定|信任/.test(hay)) return "安心"
    if (/满足/.test(hay)) return "满足"
    return "平静"
  }

  /* 词袋：ASCII 词 + 中文二元组，用于捕捉正文/标题的语义相似 */
  function tokens(p) {
    p = p || {}
    var text = norm(p.title) + " " + (p.tags || []).join(" ") + " " + norm(p.content).slice(0, 800)
    var set = {}
    var ascii = text.toLowerCase().match(/[a-z0-9_]{2,}/g) || []
    ascii.forEach(function (w) { set[w] = 1 })
    var cjk = text.replace(/[^\u4e00-\u9fa5]+/g, " ")
    cjk.split(/\s+/).forEach(function (run) {
      for (var i = 0; i < run.length - 1; i++) set[run.slice(i, i + 2)] = 1
    })
    return Object.keys(set)
  }

  /* 语义标签体系（来自《元·认知架构设计方案》4.2 标签表）
     非双链内容据此自动寻找「相同属性」的点 */
  var SEMANTIC = {
    "属性": ["属性", "特征", "参数", "配置", "定义"],
    "情绪": ["情绪", "感受", "开心", "难过", "委屈", "心动", "安心", "满足"],
    "记忆": ["记忆", "识海", "回忆", "遗忘", "留存", "刻印", "残影"],
    "他人": ["他人", "别人", "用户", "关系", "社会", "人际", "信任"],
    "自我": ["自我", "自己", "人格", "身份"],
    "语言": ["语言", "说话", "表达", "输出", "文本"],
    "行动": ["行动", "执行", "操作", "工具", "动手"],
    "后果": ["后果", "代价", "风险", "成本", "责任"],
    "缺口": ["缺口", "不懂", "未知", "空白", "缺什么"],
    "兴趣": ["兴趣", "喜欢", "关注", "爱好"],
    "规矩": ["规矩", "底线", "红线", "禁止", "不可", "确认"],
    "时间": ["时间", "今天", "明天", "截止", "计划", "日程", "提醒"],
    "出口": ["出口", "交付", "说前核对", "嘴巴", "验收", "回答"],
  }
  function semanticTags(x) {
    var out = []
    function addFrom(hay) {
      for (var k in SEMANTIC) {
        if (out.indexOf(k) !== -1) continue
        var kws = SEMANTIC[k]
        for (var i = 0; i < kws.length; i++) if (hay.indexOf(kws[i]) !== -1) { out.push(k); break }
      }
    }
    if (typeof x === "string") { addFrom(x); return out.slice(0, 4) }
    var tags = (x && x.tags) || []
    // 1) 标签本身就是语义键，直接采用（不靠正文关键词）
    for (var i = 0; i < tags.length; i++) if (SEMANTIC[tags[i]] && out.indexOf(tags[i]) === -1) out.push(tags[i])
    // 2) 标题 + 标签
    addFrom(norm(x && x.title) + " " + tags.join(" "))
    // 3) 仅当标题/标签没有任何命中时，才看正文开头（避免"正文列了标签表"被当成全标签）
    if (!out.length && x && x.content) addFrom(norm(x.content).slice(0, 160))
    return out.slice(0, 4)
  }
  function jaccard(A, B) {
    if (!A.length || !B.length) return 0
    var setB = {}
    for (var j = 0; j < B.length; j++) setB[B[j]] = 1
    var inter = 0
    for (var k = 0; k < A.length; k++) if (setB[A[k]]) inter++
    var union = A.length + B.length - inter
    return union ? inter / union : 0
  }
  function tokensText(text) {
    var set = {}
    var ascii = String(text || "").toLowerCase().match(/[a-z0-9_]{2,}/g) || []
    ascii.forEach(function (w) { set[w] = 1 })
    String(text || "").replace(/[^\u4e00-\u9fa5]+/g, " ").split(/\s+/).forEach(function (run) {
      for (var i = 0; i < run.length - 1; i++) set[run.slice(i, i + 2)] = 1
    })
    return Object.keys(set)
  }
  function textSim(at, bt) { return jaccard(tokensText(at), tokensText(bt)) }

  /* 关联打分（对齐方案 4.2）：
     1.9×语义标签匹配 + 0.8×情绪同类 + 显式双链/标题/正文重合加成；
     没有任何实质关联 → 返回 0（不连线）。 */
  function similarity(a, b) {
    if (!a || !b || a === b) return 0
    var sa = semanticTags(a), sb = semanticTags(b)
    var shared = 0
    for (var i = 0; i < sa.length; i++) if (sb.indexOf(sa[i]) !== -1) shared++
    var at = norm(a.title).toLowerCase(), bt = norm(b.title).toLowerCase()
    var titleHit = !!(at && bt && (at.indexOf(bt) !== -1 || bt.indexOf(at) !== -1))
    var aLinks = (a.links || []).map(norm), bLinks = (b.links || []).map(norm)
    var aBL = (a.backlinks || []).map(norm), bBL = (b.backlinks || []).map(norm)
    var linkHit = aLinks.indexOf(norm(b.title)) !== -1 || bLinks.indexOf(norm(a.title)) !== -1 ||
      aLinks.indexOf(norm(b.id)) !== -1 || bLinks.indexOf(norm(a.id)) !== -1 ||
      aBL.indexOf(norm(b.title)) !== -1 || bBL.indexOf(norm(a.title)) !== -1
    var jac = jaccard(tokens(a), tokens(b))
    if (shared === 0 && !linkHit && !titleHit && jac < 0.18) return 0
    var s = shared * 1.9
    if (linkHit) s += 3
    if (titleHit) s += 2
    if (jac >= 0.18) s += 1.5
    if (emo(a) === emo(b)) s += 0.8
    if (layerIndex(a) === layerIndex(b)) s += 0.3
    if (norm(a.kind || "wiki") === norm(b.kind || "wiki")) s += 0.2
    return s
  }

  function related(all, page, limit) {
    var list = all || []
    var out = []
    for (var i = 0; i < list.length; i++) {
      var x = list[i]
      if (!x || !page || x.id === page.id) continue
      if (x.id === "WIKI" || page.id === "WIKI") continue
      var sc = similarity(page, x)
      if (sc >= 2.6) out.push({ page: x, score: sc })
    }
    out.sort(function (p, q) { return q.score - p.score })
    return out.slice(0, limit || 8)
  }

  /* 返回去重、每点有上限的关联边（供思维框架画突触、吸附布局） */
  function associations(all, opts) {
    opts = opts || {}
    var thr = opts.threshold || 2.6
    var maxPer = opts.maxPer || 5
    var list = all || []
    var pairs = []
    for (var i = 0; i < list.length; i++) {
      for (var j = i + 1; j < list.length; j++) {
        var a = list[i], b = list[j]
        if (!a || !b || a.id === undefined || b.id === undefined) continue
        if (a.id === "WIKI" || b.id === "WIKI") continue
        var sc = similarity(a, b)
        if (sc >= thr) pairs.push({ a: a.id, b: b.id, score: sc })
      }
    }
    pairs.sort(function (p, q) { return q.score - p.score })
    var deg = {}, out = []
    for (var k = 0; k < pairs.length; k++) {
      var e = pairs[k]
      if ((deg[e.a] || 0) >= maxPer || (deg[e.b] || 0) >= maxPer) continue
      deg[e.a] = (deg[e.a] || 0) + 1
      deg[e.b] = (deg[e.b] || 0) + 1
      out.push(e)
    }
    return out
  }

  window.YuanLinks = {
    FLAYER_NAMES: FLAYER_NAMES,
    layerIndex: layerIndex,
    layerName: layerName,
    emo: emo,
    similarity: similarity,
    semanticTags: semanticTags,
    textSim: textSim,
    related: related,
    associations: associations,
  }
})()
