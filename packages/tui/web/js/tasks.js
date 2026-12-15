/* ===== 任务系统：看板 / 列表 / 详情抽屉 ===== */
(function () {
  var STYLE_ID = 'tk-style'

  var BOARD = ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'blocked']
  var STATUS_META = {
    backlog: { label: '积压', color: '#9aa0aa' },
    todo: { label: '待办', color: '#60a5fa' },
    in_progress: { label: '进行中', color: '#fbbf24' },
    in_review: { label: '待审核', color: '#c084fc' },
    done: { label: '已完成', color: '#4ade80' },
    blocked: { label: '阻塞', color: '#f87171' },
    cancelled: { label: '已取消', color: '#666a74' }
  }
  var PRI_META = {
    urgent: { label: '紧急', color: '#f87171', rank: 4 },
    high: { label: '高', color: '#fb923c', rank: 3 },
    medium: { label: '中', color: '#60a5fa', rank: 2 },
    low: { label: '低', color: '#8a8f98', rank: 1 }
  }
  var NEXT_ACTION = {
    backlog: { to: 'todo', label: '排期' },
    todo: { to: 'in_progress', label: '开始' },
    in_progress: { to: 'in_review', label: '提交审核' },
    blocked: { to: 'todo', label: '恢复' },
    done: { to: 'in_progress', label: '重开' },
    cancelled: { to: 'todo', label: '恢复' }
  }

  var state = {
    issues: [],
    reviews: [],
    view: 'board',
    q: '',
    status: '',
    priority: '',
    overdue: false,
    drawer: null,
    draft: null,
    delConfirm: false,
    saveTimer: null
  }

  // ---------- 工具 ----------
  function pad2(n) { return n < 10 ? '0' + n : '' + n }
  function statusLabel(s) { return (STATUS_META[s] || {}).label || s }
  function priMeta(p) { return PRI_META[p] || PRI_META.medium }
  function findIssue(id) {
    for (var i = 0; i < state.issues.length; i++) if (state.issues[i].id === id) return state.issues[i]
    return null
  }
  function updateLocal(issue) {
    if (!issue || !issue.id) return
    for (var i = 0; i < state.issues.length; i++) {
      if (state.issues[i].id === issue.id) { state.issues[i] = issue; return }
    }
    state.issues.push(issue)
  }
  function pendingReviewFor(id) {
    var list = state.reviews || []
    for (var i = 0; i < list.length; i++) if (list[i].issueId === id && list[i].status === 'pending') return list[i]
    return null
  }
  function authorName(a) { return !a || a === 'user' ? '我' : a }
  function timeShort(v) {
    if (!v) return ''
    var d = new Date(v)
    if (isNaN(d.getTime())) return ''
    var diff = Date.now() - d.getTime()
    if (diff < 60000) return '刚刚'
    if (diff < 3600000) return Math.floor(diff / 60000) + ' 分钟前'
    if (diff < 86400000) return Math.floor(diff / 3600000) + ' 小时前'
    if (diff < 604800000) return Math.floor(diff / 86400000) + ' 天前'
    return (d.getMonth() + 1) + '月' + d.getDate() + '日'
  }
  function timeFull(v) {
    if (!v) return ''
    var d = new Date(v)
    if (isNaN(d.getTime())) return ''
    return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes())
  }
  function dayStart(v) {
    var d = new Date(v)
    if (isNaN(d.getTime())) return NaN
    d.setHours(0, 0, 0, 0)
    return d.getTime()
  }
  function dueInfo(issue) {
    if (!issue.dueDate) return null
    var d = new Date(issue.dueDate)
    if (isNaN(d.getTime())) return null
    var diff = Math.round((dayStart(d) - dayStart(new Date())) / 86400000)
    var done = issue.status === 'done' || issue.status === 'cancelled'
    if (!done && diff < 0) return { text: '逾期 ' + (-diff) + ' 天', cls: 'over' }
    if (!done && diff === 0) return { text: '今天到期', cls: 'soon' }
    if (!done && diff === 1) return { text: '明天到期', cls: 'soon' }
    return { text: (d.getMonth() + 1) + '-' + pad2(d.getDate()), cls: done ? 'muted' : '' }
  }
  function isOverdue(issue) {
    if (issue.status === 'done' || issue.status === 'cancelled') return false
    if (!issue.dueDate) return false
    var t = dayStart(issue.dueDate)
    return !isNaN(t) && t < dayStart(new Date())
  }
  function toDateInput(v) {
    if (!v) return ''
    var d = new Date(v)
    if (isNaN(d.getTime())) return ''
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate())
  }
  function splitLabels(v) {
    return String(v || '').split(/[,，]/).map(function (x) { return x.trim() }).filter(Boolean)
  }
  function timelineText(t) {
    var m = String((t && t.message) || '')
    var mt = m.match(/^Status changed from (\w+) to (\w+)$/)
    if (mt) return '状态从「' + statusLabel(mt[1]) + '」改为「' + statusLabel(mt[2]) + '」'
    if (/^Issue created:/.test(m)) return '创建了任务'
    mt = m.match(/^Comment added by (.+)$/)
    if (mt) return authorName(mt[1]) + ' 添加了评论'
    return m
  }
  function timelineIcon(t) {
    if (!t) return '·'
    if (t.type === 'created') return '✦'
    if (t.type === 'status_changed') return '→'
    if (t.type === 'comment_added') return '“'
    if (t.type === 'completed') return '✓'
    return '·'
  }

  // ---------- 数据 ----------
  function refresh() {
    var tok = PAGE_TOKEN
    return Promise.all([api('/api/issues'), api('/api/reviews')]).then(function (res) {
      // 页面被关闭（含聊天侧翻转 currentPage）时不打扰；只要任务页 DOM 还在就允许同步
      if (!isPageToken(tok) || !document.getElementById('tk-page')) return
      if (currentPage !== 'issues' && OVERLAY_ID !== 'issues') return
      state.issues = res[0] || []
      state.reviews = res[1] || []
      renderBody()
      if (state.drawer) renderDrawer()
    }).catch(function (e) {
      if (!isPageToken(tok) || !document.getElementById('tk-page')) return
      state.issues = []
      state.reviews = []
      renderBody()
      showToast('任务加载失败：' + e.message)
    })
  }

  function visibleIssues() {
    var q = state.q.trim().toLowerCase()
    return state.issues.filter(function (i) {
      if (state.status && i.status !== state.status) return false
      if (state.priority && i.priority !== state.priority) return false
      if (state.overdue && !isOverdue(i)) return false
      if (!q) return true
      var hay = [i.title || '', i.description || '', (i.labels || []).join(' '), i.assignee || ''].join(' ').toLowerCase()
      return hay.indexOf(q) >= 0
    })
  }
  function sortIssues(list) {
    return list.slice().sort(function (a, b) {
      if (a.status === 'done' && b.status === 'done') {
        var ca = new Date(a.completedAt || a.updatedAt).getTime()
        var cb = new Date(b.completedAt || b.updatedAt).getTime()
        return cb - ca
      }
      var pa = priMeta(a.priority).rank
      var pb = priMeta(b.priority).rank
      if (pa !== pb) return pb - pa
      var da = a.dueDate ? dayStart(a.dueDate) : Infinity
      var db = b.dueDate ? dayStart(b.dueDate) : Infinity
      if (da !== db) return da - db
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    })
  }

  // ---------- 样式 ----------
  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return
    var css = `
    .tk-page{display:flex;flex-direction:column;height:100%;min-height:0;position:relative;color:#e4e6eb}
    .tk-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:0 2px 10px;flex-shrink:0}
    .tk-head-l{display:flex;align-items:baseline;gap:10px;min-width:0}
    .tk-title{font-size:18px;font-weight:600;color:#fafafa;letter-spacing:.2px}
    .tk-sub{font-size:11px;color:#8a8f98;white-space:nowrap}
    .tk-head-r{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    .tk-search{position:relative}
    .tk-search input{width:200px;box-sizing:border-box;padding:7px 11px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);border-radius:9px;color:#fafafa;font-size:12px;outline:none;font-family:inherit;transition:border-color .15s,box-shadow .15s}
    .tk-search input::placeholder{color:#666a74}
    .tk-search input:focus{border-color:rgba(124,58,237,.65);box-shadow:0 0 0 3px rgba(124,58,237,.16)}
    .tk-select{box-sizing:border-box;padding:7px 9px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);border-radius:9px;color:#c5c9d1;font-size:12px;outline:none;font-family:inherit;cursor:pointer}
    .tk-select:focus{border-color:rgba(124,58,237,.65);box-shadow:0 0 0 3px rgba(124,58,237,.16)}
    .tk-select option{background:#1a1c24;color:#e4e6eb}
    .tk-seg{display:flex;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.07);border-radius:9px;padding:2px;gap:2px}
    .tk-seg button{border:0;background:none;color:#8a8f98;font-size:11.5px;padding:5px 12px;border-radius:7px;cursor:pointer;font-family:inherit;transition:all .12s}
    .tk-seg button:hover{color:#e4e6eb}
    .tk-seg button.on{background:rgba(255,255,255,.1);color:#fafafa;box-shadow:0 1px 3px rgba(0,0,0,.25)}
    .tk-new{border:0;background:#7c3aed;color:#fff;font-size:12px;font-weight:500;padding:8px 14px;border-radius:9px;cursor:pointer;font-family:inherit;transition:background .12s;white-space:nowrap}
    .tk-new:hover{background:#6d28d9}
    .tk-stats{display:flex;gap:6px;flex-wrap:wrap;padding:0 2px 10px;flex-shrink:0}
    .tk-chip{display:flex;align-items:center;gap:6px;padding:5px 11px;border-radius:999px;border:1px solid rgba(255,255,255,.07);background:rgba(255,255,255,.03);color:#9aa0aa;font-size:11px;cursor:pointer;font-family:inherit;transition:all .12s}
    .tk-chip:hover{border-color:rgba(255,255,255,.16);color:#e4e6eb}
    .tk-chip.on{background:rgba(124,58,237,.18);border-color:rgba(124,58,237,.45);color:#d8c9ff}
    .tk-chip b{font-weight:600;color:#e4e6eb;font-variant-numeric:tabular-nums}
    .tk-chip.on b{color:#fff}
    .tk-chip.over{color:#f0a3a3;border-color:rgba(127,29,29,.35)}
    .tk-chip.over.on{background:rgba(127,29,29,.22);border-color:rgba(248,113,113,.45);color:#fecaca}
    .tk-body{flex:1;min-height:0;overflow:hidden;display:flex;flex-direction:column}
    .tk-board{display:flex;gap:9px;flex:1;min-height:0;overflow-x:auto;overflow-y:hidden;padding:0 2px 6px;scrollbar-width:thin}
    .tk-board.single .tk-col{max-width:none}
    .tk-col{flex:1 0 230px;min-width:230px;max-width:330px;display:flex;flex-direction:column;min-height:0;background:rgba(255,255,255,.026);border:1px solid rgba(255,255,255,.05);border-radius:14px;transition:background .12s,border-color .12s}
    .tk-col.over{background:rgba(124,58,237,.1);border-color:rgba(124,58,237,.4)}
    .tk-col-h{display:flex;align-items:center;gap:7px;padding:10px 11px 8px;flex-shrink:0}
    .tk-dot{width:7px;height:7px;border-radius:50%;flex-shrink:0}
    .tk-col-name{font-size:11.5px;font-weight:600;color:#d7dbe2;letter-spacing:.2px}
    .tk-col-n{font-size:10px;color:#8a8f98;background:rgba(255,255,255,.06);border-radius:999px;padding:1px 7px;font-variant-numeric:tabular-nums}
    .tk-col-add{margin-left:auto;width:22px;height:22px;border-radius:6px;border:1px solid transparent;background:none;color:#8a8f98;font-size:15px;line-height:1;cursor:pointer;font-family:inherit;padding:0}
    .tk-col-add:hover{background:rgba(255,255,255,.08);color:#fafafa;border-color:rgba(255,255,255,.1)}
    .tk-col-body{flex:1;min-height:40px;overflow-y:auto;overflow-x:hidden;padding:0 7px 8px;display:flex;flex-direction:column;gap:7px;scrollbar-width:thin;border-radius:0 0 13px 13px}
    .tk-col-body.drop{background:rgba(124,58,237,.06)}
    .tk-col-none{color:#5d626c;font-size:11px;text-align:center;padding:14px 4px;border:1px dashed rgba(255,255,255,.07);border-radius:9px}
    .tk-card{position:relative;background:linear-gradient(180deg,rgba(255,255,255,.055),rgba(255,255,255,.025));border:1px solid rgba(255,255,255,.06);border-radius:11px;padding:9px 10px;cursor:grab;transition:border-color .12s,background .12s,transform .12s;user-select:none}
    .tk-card:hover{border-color:rgba(255,255,255,.16);background:linear-gradient(180deg,rgba(255,255,255,.08),rgba(255,255,255,.035))}
    .tk-card:focus-visible{outline:2px solid rgba(124,58,237,.6);outline-offset:1px}
    .tk-card.dragging{opacity:.4}
    .tk-card-t{font-size:12.5px;line-height:1.45;color:#e9ebf0;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word}
    .tk-card-h{display:flex;align-items:flex-start;gap:6px}
    .tk-pri{flex-shrink:0;font-size:9px;font-weight:600;line-height:1.5;padding:1px 6px;border-radius:5px;color:var(--c);background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.07);margin-top:1px}
    .tk-card-lb{display:flex;gap:4px;flex-wrap:wrap;margin-top:6px}
    .tk-lb{font-size:9.5px;color:#a9afba;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.06);border-radius:4px;padding:1px 5px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .tk-card-m{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:7px;font-size:10px;color:#8a8f98}
    .tk-due{display:inline-flex;align-items:center;gap:3px;color:#9aa0aa}
    .tk-due.over{color:#f87171;font-weight:500}
    .tk-due.soon{color:#fbbf24}
    .tk-due.muted{color:#666a74}
    .tk-who{color:#a9afba;max-width:100px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .tk-cm-n::before{content:'·';margin-right:6px;color:#4a4f58}
    .tk-list{flex:1;min-height:0;overflow-y:auto;padding:0 2px 8px;scrollbar-width:thin}
    .tk-group{margin-bottom:14px}
    .tk-group-h{display:flex;align-items:center;gap:7px;padding:6px 4px 7px;position:sticky;top:0;background:linear-gradient(180deg,rgba(20,22,28,.96),rgba(20,22,28,.82));backdrop-filter:blur(6px);z-index:2}
    .tk-group-h .n{font-size:10px;color:#8a8f98;background:rgba(255,255,255,.06);border-radius:999px;padding:1px 7px}
    .tk-row{display:flex;align-items:center;gap:10px;padding:9px 12px;border-radius:10px;background:rgba(255,255,255,.028);border:1px solid rgba(255,255,255,.045);margin-bottom:5px;cursor:pointer;transition:background .12s,border-color .12s}
    .tk-row:hover{background:rgba(255,255,255,.055);border-color:rgba(255,255,255,.1)}
    .tk-row:focus-visible{outline:2px solid rgba(124,58,237,.6);outline-offset:1px}
    .tk-row-t{flex:1;min-width:0;font-size:12.5px;color:#e9ebf0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .tk-row-lb{display:flex;gap:4px;flex-shrink:0}
    .tk-row-m{display:flex;align-items:center;gap:10px;flex-shrink:0;font-size:10px;color:#8a8f98}
    .tk-row-btn{flex-shrink:0;padding:4px 10px;border-radius:6px;border:1px solid rgba(255,255,255,.09);background:rgba(255,255,255,.04);color:#c5c9d1;font-size:10.5px;cursor:pointer;font-family:inherit;white-space:nowrap}
    .tk-row-btn:hover{border-color:rgba(255,255,255,.2);color:#fff}
    .tk-row-btn.approve{color:#4ade80;border-color:rgba(20,83,45,.5)}
    .tk-row-btn.approve:hover{background:rgba(20,83,45,.2)}
    .tk-row-btn.reject{color:#f87171;border-color:rgba(127,29,29,.45)}
    .tk-row-btn.reject:hover{background:rgba(127,29,29,.16)}
    .tk-empty{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;text-align:center;padding:40px 20px;color:#8a8f98}
    .tk-empty-ico{width:46px;height:46px;border-radius:14px;display:flex;align-items:center;justify-content:center;background:rgba(124,58,237,.14);border:1px solid rgba(124,58,237,.3);color:#c4b5fd;font-size:20px}
    .tk-empty h3{margin:0;font-size:14px;color:#e4e6eb;font-weight:600}
    .tk-empty p{margin:0;font-size:11.5px;line-height:1.7;max-width:360px}
    .tk-empty-btns{display:flex;gap:8px;margin-top:2px}
    .tk-none{display:flex;align-items:center;justify-content:center;gap:10px;padding:40px 0;color:#666a74;font-size:12px}
    .tk-link{border:0;background:none;color:#a78bfa;font-size:11.5px;cursor:pointer;font-family:inherit;padding:2px 4px}
    .tk-link:hover{color:#c4b5fd;text-decoration:underline}
    /* 详情抽屉 */
    .tk-scrim{position:absolute;inset:0;background:rgba(6,7,10,.5);backdrop-filter:blur(2px);z-index:12;animation:tk-fade .14s ease}
    .tk-drawer{position:absolute;top:0;right:0;bottom:0;width:min(440px,96%);z-index:13;display:flex;flex-direction:column;background:rgba(23,25,32,.985);border-left:1px solid rgba(255,255,255,.08);box-shadow:-24px 0 70px rgba(0,0,0,.55);animation:tk-slide .18s cubic-bezier(.2,.8,.3,1)}
    @keyframes tk-slide{from{transform:translateX(22px);opacity:.6}to{transform:none;opacity:1}}
    @keyframes tk-fade{from{opacity:0}to{opacity:1}}
    .tk-dw-head{display:flex;align-items:center;gap:8px;padding:12px 16px;border-bottom:1px solid rgba(255,255,255,.06);flex-shrink:0}
    .tk-dw-crumb{font-size:11px;color:#8a8f98;letter-spacing:.3px}
    .tk-dw-crumb b{color:#c5c9d1;font-weight:500}
    .tk-dw-hacts{margin-left:auto;display:flex;gap:4px}
    .tk-ico-btn{width:26px;height:26px;border-radius:7px;border:1px solid transparent;background:none;color:#8a8f98;font-size:13px;line-height:1;cursor:pointer;font-family:inherit;display:flex;align-items:center;justify-content:center}
    .tk-ico-btn:hover{background:rgba(255,255,255,.08);color:#fafafa;border-color:rgba(255,255,255,.09)}
    .tk-ico-btn.danger:hover{background:rgba(127,29,29,.2);color:#f87171;border-color:rgba(127,29,29,.5)}
    .tk-dw-body{flex:1;min-height:0;overflow-y:auto;padding:16px;scrollbar-width:thin}
    .tk-dw-title{width:100%;box-sizing:border-box;background:none;border:0;border-bottom:1px solid transparent;color:#fafafa;font-size:17px;font-weight:600;line-height:1.45;padding:2px 0 8px;outline:none;font-family:inherit;transition:border-color .12s}
    .tk-dw-title:hover{border-bottom-color:rgba(255,255,255,.08)}
    .tk-dw-title:focus{border-bottom-color:rgba(124,58,237,.6)}
    .tk-dw-title::placeholder{color:#5d626c}
    .tk-dw-meta{display:flex;gap:10px;flex-wrap:wrap;font-size:10px;color:#666a74;margin:2px 0 14px}
    .tk-dw-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
    .tk-fld{display:flex;flex-direction:column;gap:5px;min-width:0}
    .tk-fld>span{font-size:10px;color:#8a8f98;letter-spacing:.3px}
    .tk-fld input,.tk-fld select,.tk-fld textarea{box-sizing:border-box;width:100%;padding:7px 9px;background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.07);border-radius:8px;color:#e9ebf0;font-size:12px;outline:none;font-family:inherit;transition:border-color .12s,box-shadow .12s}
    .tk-fld input:focus,.tk-fld select:focus,.tk-fld textarea:focus{border-color:rgba(124,58,237,.6);box-shadow:0 0 0 3px rgba(124,58,237,.13)}
    .tk-fld select option{background:#1a1c24;color:#e4e6eb}
    .tk-fld textarea{min-height:120px;line-height:1.65;resize:vertical}
    .tk-fld.wide{grid-column:1/-1}
    .tk-dw-sec{margin-top:16px;padding-top:13px;border-top:1px solid rgba(255,255,255,.06)}
    .tk-dw-sec-h{display:flex;align-items:center;gap:8px;font-size:11px;color:#9aa0aa;letter-spacing:.3px;margin-bottom:9px}
    .tk-dw-sec-h b{color:#c5c9d1;font-weight:600;font-size:11.5px}
    .tk-dw-sec-h span{font-size:10px;color:#666a74}
    .tk-dw-hint{min-height:16px;font-size:10.5px;color:#8a8f98;padding-top:8px}
    .tk-dw-hint.err{color:#f87171}
    .tk-dw-hint.ok{color:#4ade80}
    .tk-review{border:1px solid rgba(192,132,252,.24);background:rgba(88,28,135,.13);border-radius:10px;padding:10px 12px}
    .tk-review .t{font-size:11.5px;color:#e9d5ff;line-height:1.6}
    .tk-review .acts{display:flex;gap:6px;margin-top:9px}
    .tk-btn{border:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.05);color:#c5c9d1;border-radius:7px;padding:5px 11px;font-size:11px;cursor:pointer;font-family:inherit;transition:all .12s}
    .tk-btn:hover{border-color:rgba(255,255,255,.2);color:#fff}
    .tk-btn.ok{color:#4ade80;border-color:rgba(20,83,45,.5);background:rgba(20,83,45,.14)}
    .tk-btn.ok:hover{background:rgba(20,83,45,.24)}
    .tk-btn.bad{color:#f87171;border-color:rgba(127,29,29,.45);background:rgba(127,29,29,.12)}
    .tk-btn.bad:hover{background:rgba(127,29,29,.2)}
    .tk-cm{padding:9px 0;border-bottom:1px solid rgba(255,255,255,.04)}
    .tk-cm:last-child{border-bottom:0}
    .tk-cm-h{display:flex;align-items:baseline;gap:8px;margin-bottom:3px}
    .tk-cm-h b{font-size:11px;color:#c5c9d1;font-weight:600}
    .tk-cm-h span{font-size:9.5px;color:#666a74}
    .tk-cm-b{font-size:12px;line-height:1.65;color:#dfe3ea;white-space:pre-wrap;word-break:break-word}
    .tk-cm-add{display:flex;flex-direction:column;gap:7px;margin-top:9px}
    .tk-cm-add textarea{box-sizing:border-box;width:100%;min-height:64px;padding:8px 10px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.07);border-radius:9px;color:#e9ebf0;font-size:12px;line-height:1.6;outline:none;font-family:inherit;resize:vertical}
    .tk-cm-add textarea:focus{border-color:rgba(124,58,237,.6);box-shadow:0 0 0 3px rgba(124,58,237,.13)}
    .tk-cm-add .row{display:flex;align-items:center;justify-content:space-between;gap:8px}
    .tk-cm-add .row span{font-size:10px;color:#666a74}
    .tk-tl{list-style:none;margin:0;padding:0}
    .tk-tl li{display:flex;gap:9px;padding:5px 0;font-size:11px;color:#a9afba;line-height:1.55}
    .tk-tl .i{flex-shrink:0;width:16px;text-align:center;color:#7c3aed}
    .tk-tl .t{flex:1;min-width:0}
    .tk-tl .h{color:#666a74;font-size:9.5px;margin-left:6px;white-space:nowrap}
    .tk-dw-foot{display:flex;align-items:center;gap:8px;padding:11px 16px;border-top:1px solid rgba(255,255,255,.06);flex-shrink:0;background:rgba(18,20,26,.6)}
    .tk-dw-foot .meta{flex:1;min-width:0;font-size:10px;color:#666a74;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .tk-btn-primary{border:0;background:#7c3aed;color:#fff;border-radius:8px;padding:7px 15px;font-size:12px;font-weight:500;cursor:pointer;font-family:inherit;transition:background .12s}
    .tk-btn-primary:hover{background:#6d28d9}
    .tk-btn-ghost{border:1px solid rgba(255,255,255,.1);background:none;color:#9aa0aa;border-radius:8px;padding:6px 13px;font-size:11.5px;cursor:pointer;font-family:inherit}
    .tk-btn-ghost:hover{color:#e4e6eb;border-color:rgba(255,255,255,.2)}
    .tk-btn-ghost.armed{color:#f87171;border-color:rgba(248,113,113,.5);background:rgba(127,29,29,.16)}
    @media (max-width:820px){
      .tk-search input{width:150px}
      .tk-col{min-width:215px;flex-basis:215px}
      .tk-dw-grid{grid-template-columns:1fr}
      .tk-row-lb{display:none}
    }
    `
    var st = document.createElement('style')
    st.id = STYLE_ID
    st.textContent = css
    document.head.appendChild(st)
  }

  // ---------- 页面骨架 ----------
  function priorityOptions(sel) {
    var h = '<option value="">全部优先级</option>'
    Object.keys(PRI_META).forEach(function (k) {
      h += '<option value="' + k + '"' + (sel === k ? ' selected' : '') + '>' + PRI_META[k].label + '优先级</option>'
    })
    return h
  }
  function statusOptions(sel) {
    return Object.keys(STATUS_META).map(function (k) {
      return '<option value="' + k + '"' + (sel === k ? ' selected' : '') + '>' + STATUS_META[k].label + '</option>'
    }).join('')
  }
  function shellHtml() {
    return '<div class="tk-page" id="tk-page">' +
      '<div class="tk-head">' +
      '<div class="tk-head-r">' +
      '<div class="tk-seg" id="tk-view"><button type="button" data-view="board" title="看板视图">看板</button><button type="button" data-view="list" title="列表视图">列表</button></div>' +
      '<div class="tk-search"><input id="tk-q" type="text" placeholder="搜索任务" autocomplete="off" spellcheck="false"></div>' +
      '</div></div>' +
      '<div class="tk-stats" id="tk-stats"></div>' +
      '<div class="tk-body" id="tk-body"></div>' +
      '<div id="tk-drawer-root"></div>' +
      '</div>'
  }

  window.renderTasksView = function () {
    injectStyle()
    currentPage = 'issues'
    var el = contentEl()
    if (!el) return
    // 每次进入任务模块回到干净状态，不残留上次打开的详情
    state.drawer = null
    state.draft = null
    state.delConfirm = false
    el.innerHTML = shellHtml()
    var q = document.getElementById('tk-q')
    if (q) q.value = state.q
    var pri = document.getElementById('tk-pri')
    if (pri) pri.value = state.priority
    bindShell()
    updateViewSeg()
    renderBody()
    refresh()
  }

  // 供其它模块（待办清单/聊天）在任务页打开时做增量刷新
  window.refreshTasksView = function () {
    if (document.getElementById('tk-page')) refresh()
  }

  function updateViewSeg() {
    var seg = document.getElementById('tk-view')
    if (!seg) return
    seg.querySelectorAll('[data-view]').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-view') === state.view)
    })
  }

  function bindShell() {
    var q = document.getElementById('tk-q')
    if (q) {
      q.addEventListener('input', function () { state.q = q.value; renderBody() })
      q.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { q.value = ''; state.q = ''; q.blur(); renderBody() }
        if (e.key === 'Enter') { e.preventDefault(); q.blur() }
      })
    }
    var pri = document.getElementById('tk-pri')
    if (pri) pri.addEventListener('change', function () { state.priority = pri.value; renderBody() })
    var seg = document.getElementById('tk-view')
    if (seg) {
      seg.addEventListener('click', function (e) {
        var b = e.target.closest('[data-view]')
        if (!b) return
        state.view = b.getAttribute('data-view')
        updateViewSeg(); renderBody()
      })
    }
    var add = document.getElementById('tk-new')
    if (add) add.addEventListener('click', function () { openDrawer('new') })

    var stats = document.getElementById('tk-stats')
    if (stats) {
      stats.addEventListener('click', function (e) {
        var chip = e.target.closest('[data-tk-filter]')
        if (!chip) return
        var f = chip.getAttribute('data-tk-filter')
        if (f === 'overdue') { state.overdue = !state.overdue; if (state.overdue) state.status = '' }
        else { state.status = state.status === f ? '' : f; state.overdue = false }
        renderBody()
      })
    }

    var body = document.getElementById('tk-body')
    if (!body) return
    body.addEventListener('click', function (e) {
      var act = e.target.closest('[data-tk-act]')
      if (act) {
        var a = act.getAttribute('data-tk-act')
        if (a === 'new') { openDrawer('new', act.getAttribute('data-status') || ''); return }
        if (a === 'open') { openDrawer(act.getAttribute('data-id')); return }
        if (a === 'next') { setStatus(act.getAttribute('data-id'), act.getAttribute('data-next')); return }
        if (a === 'approve') { approveReview(act.getAttribute('data-review')); return }
        if (a === 'reject') { rejectReview(act.getAttribute('data-review')); return }
        if (a === 'request') { requestReview(act.getAttribute('data-id')); return }
        if (a === 'clear-filter') { clearFilters(); return }
      }
      var card = e.target.closest('[data-tk-open]')
      if (card) openDrawer(card.getAttribute('data-tk-open'))
    })
    body.addEventListener('keydown', function (e) {
      var card = e.target.closest && e.target.closest('[data-tk-open]')
      if (card && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault(); openDrawer(card.getAttribute('data-tk-open'))
      }
    })
    body.addEventListener('dragstart', function (e) {
      var card = e.target.closest && e.target.closest('.tk-card')
      if (!card) return
      try {
        e.dataTransfer.setData('text/plain', card.getAttribute('data-id'))
        e.dataTransfer.effectAllowed = 'move'
      } catch (_) {}
      card.classList.add('dragging')
    })
    body.addEventListener('dragend', function (e) {
      var card = e.target.closest && e.target.closest('.tk-card')
      if (card) card.classList.remove('dragging')
      body.querySelectorAll('.tk-col.over').forEach(function (c) { c.classList.remove('over') })
      body.querySelectorAll('.tk-col-body.drop').forEach(function (c) { c.classList.remove('drop') })
    })
    body.addEventListener('dragover', function (e) {
      var col = e.target.closest && e.target.closest('.tk-col')
      if (!col) return
      e.preventDefault()
      try { e.dataTransfer.dropEffect = 'move' } catch (_) {}
      if (!col.classList.contains('over')) {
        body.querySelectorAll('.tk-col.over').forEach(function (c) { c.classList.remove('over') })
        col.classList.add('over')
      }
    })
    body.addEventListener('dragleave', function (e) {
      var col = e.target.closest && e.target.closest('.tk-col')
      if (col && !col.contains(e.relatedTarget)) col.classList.remove('over')
    })
    body.addEventListener('drop', function (e) {
      var col = e.target.closest && e.target.closest('.tk-col')
      if (!col) return
      e.preventDefault()
      col.classList.remove('over')
      var bodyEl = col.querySelector('.tk-col-body')
      if (bodyEl) bodyEl.classList.remove('drop')
      var id = ''
      try { id = e.dataTransfer.getData('text/plain') } catch (_) {}
      var st = col.getAttribute('data-status')
      if (id && st) setStatus(id, st)
    })
  }

  function clearFilters() {
    state.q = ''; state.status = ''; state.priority = ''; state.overdue = false
    var q = document.getElementById('tk-q'); if (q) q.value = ''
    var pri = document.getElementById('tk-pri'); if (pri) pri.value = ''
    renderBody()
  }

  // ---------- 渲染：统计 / 看板 / 列表 ----------
  function statsHtml() {
    var all = state.issues
    var counts = { total: all.length, todo: 0, in_progress: 0, in_review: 0, done: 0, overdue: 0 }
    all.forEach(function (i) {
      if (counts[i.status] !== undefined) counts[i.status]++
      if (isOverdue(i)) counts.overdue++
    })
    function chip(key, label, n, cls) {
      var on = key === 'overdue' ? state.overdue : (!state.overdue && state.status === key)
      return '<button type="button" class="tk-chip ' + (cls || '') + (on ? ' on' : '') + '" data-tk-filter="' + key + '">' +
        esc(label) + '<b>' + n + '</b></button>'
    }
    return chip('', '全部', counts.total) +
      chip('todo', '待办', counts.todo) +
      chip('in_progress', '进行中', counts.in_progress) +
      chip('in_review', '待审核', counts.in_review) +
      chip('done', '已完成', counts.done) +
      chip('overdue', '逾期', counts.overdue, 'over')
  }

  function renderBody() {
    var stats = document.getElementById('tk-stats')
    if (!stats) return
    stats.innerHTML = statsHtml()
    var body = document.getElementById('tk-body')
    if (!body) return
    var list = visibleIssues()
    var sub = document.getElementById('tk-sub')
    if (sub) sub.textContent = (state.view === 'board' ? '看板' : '列表') + ' · ' + list.length + ' / ' + state.issues.length + ' 条'

    if (!state.issues.length) {
      body.innerHTML = '<div class="tk-empty">' +
        '<div class="tk-empty-ico">✓</div>' +
        '<h3>还没有任务</h3>' +
        '<p>把想做的事拆成小任务，按状态推进。拖拽卡片即可改状态，点开可以补充负责人、截止日期和评论。</p>' +
        '<div class="tk-empty-btns"><button type="button" class="tk-btn-primary" data-tk-act="new">＋ 新建第一个任务</button></div>' +
        '</div>'
      return
    }
    if (!list.length) {
      body.innerHTML = '<div class="tk-none"><span>没有匹配的任务</span><button type="button" class="tk-link" data-tk-act="clear-filter">清除筛选</button></div>'
      return
    }
    body.innerHTML = state.view === 'board' ? boardHtml(list) : listHtml(list)
  }

  function boardHtml(list) {
    var cols = state.status && statusLabel(state.status) ? [state.status] : BOARD
    var h = '<div class="tk-board' + (cols.length === 1 ? ' single' : '') + '">'
    cols.forEach(function (st) {
      h += columnHtml(st, list.filter(function (i) { return i.status === st }))
    })
    return h + '</div>'
  }

  function columnHtml(st, items) {
    var meta = STATUS_META[st] || { label: st, color: '#8a8f98' }
    var h = '<section class="tk-col" data-status="' + st + '">' +
      '<div class="tk-col-h">' +
      '<span class="tk-dot" style="background:' + meta.color + '"></span>' +
      '<span class="tk-col-name">' + esc(meta.label) + '</span>' +
      '<span class="tk-col-n">' + items.length + '</span>' +
      (st === 'done' ? '' : '<button type="button" class="tk-col-add" data-tk-act="new" data-status="' + st + '" title="在「' + esc(meta.label) + '」新建任务">＋</button>') +
      '</div>' +
      '<div class="tk-col-body">'
    if (!items.length) h += '<div class="tk-col-none">拖到这里</div>'
    else h += sortIssues(items).map(cardHtml).join('')
    return h + '</div></section>'
  }

  function cardHtml(i) {
    var due = dueInfo(i)
    var meta = priMeta(i.priority)
    var labels = (i.labels || []).slice(0, 3).map(function (l) { return '<span class="tk-lb">' + esc(l) + '</span>' }).join('')
    var comments = (i.comments || []).length
    return '<article class="tk-card" draggable="true" tabindex="0" data-id="' + esc(i.id) + '" data-tk-open="' + esc(i.id) + '" title="' + esc(i.description || i.title) + '">' +
      '<div class="tk-card-h"><span class="tk-pri" style="--c:' + meta.color + '">' + meta.label + '</span>' +
      '<span class="tk-card-t">' + esc(i.title) + '</span></div>' +
      (labels ? '<div class="tk-card-lb">' + labels + '</div>' : '') +
      '<div class="tk-card-m">' +
      (due ? '<span class="tk-due ' + due.cls + '">' + esc(due.text) + '</span>' : '') +
      (i.assignee ? '<span class="tk-who" title="负责人">@' + esc(i.assignee) + '</span>' : '') +
      (comments ? '<span class="tk-cm-n">' + comments + ' 评论</span>' : '') +
      '</div></article>'
  }

  function listHtml(list) {
    var groups = BOARD.concat(['cancelled'])
    var h = '<div class="tk-list">'
    groups.forEach(function (st) {
      var items = list.filter(function (i) { return i.status === st })
      if (!items.length) return
      var meta = STATUS_META[st] || { label: st, color: '#8a8f98' }
      h += '<div class="tk-group"><div class="tk-group-h"><span class="tk-dot" style="background:' + meta.color + '"></span>' +
        '<span class="tk-col-name">' + esc(meta.label) + '</span><span class="n">' + items.length + '</span></div>' +
        sortIssues(items).map(rowHtml).join('') + '</div>'
    })
    return h + '</div>'
  }

  function rowHtml(i) {
    var due = dueInfo(i)
    var meta = priMeta(i.priority)
    var pending = pendingReviewFor(i.id)
    var next = NEXT_ACTION[i.status]
    var acts = ''
    if (i.status === 'in_review') {
      if (pending) {
        acts = '<button type="button" class="tk-row-btn approve" data-tk-act="approve" data-review="' + esc(pending.id) + '">批准</button>' +
          '<button type="button" class="tk-row-btn reject" data-tk-act="reject" data-review="' + esc(pending.id) + '">打回</button>'
      } else {
        acts = '<button type="button" class="tk-row-btn" data-tk-act="request" data-id="' + esc(i.id) + '">发起审核</button>'
      }
    } else if (next) {
      acts = '<button type="button" class="tk-row-btn" data-tk-act="next" data-id="' + esc(i.id) + '" data-next="' + next.to + '">' + next.label + '</button>'
    }
    return '<div class="tk-row" tabindex="0" data-tk-open="' + esc(i.id) + '">' +
      '<span class="tk-pri" style="--c:' + meta.color + '">' + meta.label + '</span>' +
      '<span class="tk-row-t">' + esc(i.title) + '</span>' +
      '<span class="tk-row-lb">' + (i.labels || []).slice(0, 3).map(function (l) { return '<span class="tk-lb">' + esc(l) + '</span>' }).join('') + '</span>' +
      '<span class="tk-row-m">' +
      (due ? '<span class="tk-due ' + due.cls + '">' + esc(due.text) + '</span>' : '') +
      (i.assignee ? '<span class="tk-who">@' + esc(i.assignee) + '</span>' : '') +
      '<span>' + esc(timeShort(i.updatedAt)) + '</span>' +
      '</span>' + acts + '</div>'
  }

  // ---------- 抽屉 ----------
  function openDrawer(id, status) {
    state.delConfirm = false
    if (id === 'new') {
      state.drawer = 'new'
      state.draft = {
        title: '', description: '', status: status || 'todo', priority: 'medium',
        assignee: '', labels: '', dueDate: ''
      }
    } else {
      if (!findIssue(id)) return
      state.drawer = id
      state.draft = null
    }
    renderDrawer()
    setTimeout(function () {
      var t = document.getElementById('tk-d-title')
      if (t) { t.focus(); if (state.drawer === 'new') t.select() }
    }, 30)
  }

  function closeDrawer() {
    if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = null }
    state.drawer = null
    state.draft = null
    state.delConfirm = false
    var root = document.getElementById('tk-drawer-root')
    if (root) root.innerHTML = ''
  }

  function renderDrawer() {
    var root = document.getElementById('tk-drawer-root')
    if (!root) return
    if (!state.drawer) { root.innerHTML = ''; return }
    var isNew = state.drawer === 'new'
    var it = isNew ? state.draft : findIssue(state.drawer)
    if (!it) { closeDrawer(); return }

    var due = !isNew ? dueInfo(it) : null
    var rv = !isNew ? pendingReviewFor(it.id) : null
    var labels = isNew ? it.labels : (it.labels || []).join(', ')
    var footMeta = isNew ? '创建后可添加评论和查看时间线'
      : ('更新于 ' + timeFull(it.updatedAt || it.createdAt))

    var h = '<div class="tk-scrim" data-tk-act="close"></div>' +
      '<aside class="tk-drawer" role="dialog" aria-modal="true" aria-label="任务详情">' +
      '<div class="tk-dw-head">' +
      '<div class="tk-dw-crumb">任务 · <b>' + (isNew ? '新建' : esc(it.id)) + '</b></div>' +
      '<div class="tk-dw-hacts">' +
      (isNew ? '' : '<button type="button" class="tk-ico-btn danger" data-tk-act="del" title="删除任务">⌫</button>') +
      '<button type="button" class="tk-ico-btn" data-tk-act="close" title="关闭（Esc）">✕</button>' +
      '</div></div>' +
      '<div class="tk-dw-body">' +
      '<input id="tk-d-title" class="tk-dw-title" type="text" maxlength="200" placeholder="任务标题" value="' + esc(it.title || '') + '">' +
      '<div class="tk-dw-meta">' +
      (isNew ? '<span>填写标题后即可创建</span>' : '<span>创建于 ' + esc(timeFull(it.createdAt)) + '</span>' +
        '<span>' + (it.comments || []).length + ' 条评论</span>' +
        (due ? '<span class="tk-due ' + due.cls + '">' + esc(due.text) + '</span>' : '')) +
      '</div>' +
      '<div class="tk-dw-grid">' +
      '<label class="tk-fld"><span>状态</span><select id="tk-d-status">' + statusOptions(it.status) + '</select></label>' +
      '<label class="tk-fld"><span>优先级</span><select id="tk-d-priority">' +
      Object.keys(PRI_META).map(function (k) {
        return '<option value="' + k + '"' + (it.priority === k ? ' selected' : '') + '>' + PRI_META[k].label + '</option>'
      }).join('') + '</select></label>' +
      '<label class="tk-fld"><span>负责人</span><input id="tk-d-assignee" type="text" maxlength="60" placeholder="谁负责" value="' + esc(it.assignee || '') + '"></label>' +
      '<label class="tk-fld"><span>截止日期</span><input id="tk-d-due" type="date" value="' + esc(toDateInput(it.dueDate)) + '"></label>' +
      '<label class="tk-fld wide"><span>标签</span><input id="tk-d-labels" type="text" placeholder="用逗号分隔，例如：前端, 体验" value="' + esc(labels) + '"></label>' +
      '<label class="tk-fld wide"><span>描述</span><textarea id="tk-d-desc" placeholder="补充背景、验收标准、参考链接…">' + esc(it.description || '') + '</textarea></label>' +
      '</div>' +
      '<div class="tk-dw-hint" id="tk-d-hint"></div>';

    if (!isNew && it.status === 'in_review') {
      h += '<div class="tk-dw-sec"><div class="tk-dw-sec-h"><b>审核</b><span>' + (rv ? '等待批准' : '无审核记录') + '</span></div>' +
        '<div class="tk-review"><div class="t">' +
        (rv ? '任务已提交审核，批准后自动完成；打回会回到进行中。' : '任务在「待审核」列，但还没有审核记录（审核记录在服务重启后会清空）。') +
        '</div><div class="acts">' +
        (rv
          ? '<button type="button" class="tk-btn ok" data-tk-act="approve" data-review="' + esc(rv.id) + '">批准完成</button>' +
            '<button type="button" class="tk-btn bad" data-tk-act="reject" data-review="' + esc(rv.id) + '">打回重做</button>'
          : '<button type="button" class="tk-btn" data-tk-act="request" data-id="' + esc(it.id) + '">发起审核</button>') +
        '</div></div></div>'
    }

    if (!isNew) {
      var comments = it.comments || []
      h += '<div class="tk-dw-sec"><div class="tk-dw-sec-h"><b>评论</b><span>' + comments.length + '</span></div>' +
        (comments.length ? comments.map(function (c) {
          return '<div class="tk-cm"><div class="tk-cm-h"><b>' + esc(authorName(c.author)) + '</b><span>' + esc(timeFull(c.createdAt)) + '</span></div>' +
            '<div class="tk-cm-b">' + esc(c.content) + '</div></div>'
        }).join('') : '<div style="font-size:11px;color:#666a74">还没有评论</div>') +
        '<div class="tk-cm-add"><textarea id="tk-d-comment" placeholder="写评论，Ctrl+Enter 发送"></textarea>' +
        '<div class="row"><span>评论会记录到任务时间线</span><button type="button" class="tk-btn" data-tk-act="comment">发送评论</button></div></div></div>'

      var tl = (it.timeline || []).slice(-12).reverse()
      h += '<div class="tk-dw-sec"><div class="tk-dw-sec-h"><b>时间线</b><span>' + (it.timeline || []).length + ' 条</span></div>' +
        '<ul class="tk-tl">' + tl.map(function (t) {
          return '<li><span class="i">' + timelineIcon(t) + '</span><span class="t">' + esc(timelineText(t)) +
            '<span class="h">' + esc(timeFull(t.timestamp)) + '</span></span></li>'
        }).join('') + '</ul></div>'
    }

    h += '</div>' +
      '<div class="tk-dw-foot">' +
      '<span class="meta" id="tk-dw-foot-meta">' + esc(footMeta) + '</span>' +
      (isNew
        ? '<button type="button" class="tk-btn-ghost" data-tk-act="close">取消</button><button type="button" class="tk-btn-primary" data-tk-act="create">创建任务</button>'
        : '<button type="button" class="tk-btn-ghost' + (state.delConfirm ? ' armed' : '') + '" data-tk-act="del">' + (state.delConfirm ? '确认删除' : '删除') + '</button>' +
          '<button type="button" class="tk-btn-primary" data-tk-act="save">保存</button>') +
      '</div></aside>'

    root.innerHTML = h
    bindDrawer()
  }

  function hint(msg, cls) {
    var el = document.getElementById('tk-d-hint')
    if (!el) return
    el.textContent = msg || ''
    el.className = 'tk-dw-hint' + (cls ? ' ' + cls : '')
  }

  function bindDrawer() {
    var root = document.getElementById('tk-drawer-root')
    if (!root) return
    // 抽屉内容每次重渲染，点击委托只挂一次，避免重复触发
    if (!root.__tkClickBound) {
      root.__tkClickBound = true
      root.addEventListener('click', function (e) {
        var act = e.target.closest('[data-tk-act]')
        if (!act) return
        var a = act.getAttribute('data-tk-act')
        if (a === 'close') { closeDrawer(); return }
        if (a === 'create') { createFromDrawer(); return }
        if (a === 'save') { saveDrawer(); return }
        if (a === 'del') { onDelete(); return }
        if (a === 'comment') { addComment(); return }
        if (a === 'approve') { approveReview(act.getAttribute('data-review')); return }
        if (a === 'reject') { rejectReview(act.getAttribute('data-review')); return }
        if (a === 'request') { requestReview(act.getAttribute('data-id')); return }
      })
    }

    var title = document.getElementById('tk-d-title')
    if (title) {
      title.addEventListener('input', onDirty)
      title.addEventListener('blur', function () {
        if (state.drawer === 'new') return
        if (title.value.trim()) saveDrawer(true)
      })
      title.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault()
          if (state.drawer === 'new') createFromDrawer()
          else { title.blur(); saveDrawer(true) }
        }
      })
    }
    var ids = ['tk-d-desc', 'tk-d-labels', 'tk-d-assignee', 'tk-d-due', 'tk-d-priority']
    ids.forEach(function (id) {
      var el = document.getElementById(id)
      if (el) {
        el.addEventListener('input', onDirty)
        el.addEventListener('change', onDirty)
      }
    })
    var st = document.getElementById('tk-d-status')
    if (st) st.addEventListener('change', onDrawerStatus)
    var cm = document.getElementById('tk-d-comment')
    if (cm) {
      cm.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); addComment() }
      })
    }
  }

  function onDirty() {
    if (state.drawer === 'new') {
      hint('填写后可点「创建任务」')
      return
    }
    hint('待保存…')
    if (state.saveTimer) clearTimeout(state.saveTimer)
    state.saveTimer = setTimeout(function () { saveDrawer(true) }, 700)
  }

  function collectDrawer() {
    function v(id) { var el = document.getElementById(id); return el ? el.value : '' }
    return {
      title: String(v('tk-d-title')).trim(),
      description: v('tk-d-desc'),
      status: v('tk-d-status') || 'todo',
      priority: v('tk-d-priority') || 'medium',
      assignee: String(v('tk-d-assignee')).trim(),
      labels: splitLabels(v('tk-d-labels')),
      dueDate: v('tk-d-due') || ''
    }
  }

  function saveFields(id, d) {
    return api('/api/issues/' + encodeURIComponent(id), 'PUT', {
      title: d.title,
      description: d.description,
      priority: d.priority,
      assignee: d.assignee,
      labels: d.labels,
      dueDate: d.dueDate
    })
  }

  function saveDrawer(silent) {
    if (state.drawer === 'new') { createFromDrawer(); return }
    var id = state.drawer
    if (!id) return
    if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = null }
    var d = collectDrawer()
    if (!d.title) {
      hint('标题不能为空', 'err')
      var t = document.getElementById('tk-d-title')
      if (t) t.focus()
      return
    }
    hint('保存中…')
    saveFields(id, d).then(function (upd) {
      if (state.drawer !== id) return
      updateLocal(upd)
      hint('已保存 · ' + timeShort(new Date()), 'ok')
      var meta = document.getElementById('tk-dw-foot-meta')
      if (meta) meta.textContent = '更新于 ' + timeFull(upd.updatedAt)
      renderBody()
      if (!silent) showToast('已保存')
    }).catch(function (e) {
      hint('保存失败：' + e.message, 'err')
    })
  }

  function createFromDrawer() {
    var d = collectDrawer()
    if (!d.title) {
      hint('先给任务起个标题', 'err')
      var t = document.getElementById('tk-d-title')
      if (t) t.focus()
      return
    }
    hint('创建中…')
    api('/api/issues', 'POST', {
      title: d.title,
      description: d.description,
      priority: d.priority,
      assignee: d.assignee,
      labels: d.labels,
      dueDate: d.dueDate,
      status: d.status
    }).then(function (issue) {
      state.drawer = null
      state.draft = null
      var root = document.getElementById('tk-drawer-root')
      if (root) root.innerHTML = ''
      showToast('已创建任务「' + issue.title + '」')
      refresh()
    }).catch(function (e) {
      hint('创建失败：' + e.message, 'err')
    })
  }

  function onDrawerStatus() {
    var id = state.drawer
    if (!id || id === 'new') return
    var sel = document.getElementById('tk-d-status')
    if (!sel) return
    var st = sel.value
    var d = collectDrawer()
    if (!d.title) { hint('标题不能为空', 'err'); return }
    saveFields(id, d).then(function (upd) {
      updateLocal(upd)
      return setStatus(id, st)
    }).catch(function (e) {
      hint('修改状态失败：' + e.message, 'err')
    })
  }

  // ---------- 状态 / 审核 / 评论 / 删除 ----------
  function setStatus(id, st) {
    if (!id || !st) return Promise.resolve(null)
    var it = findIssue(id)
    if (it && it.status === st) return Promise.resolve(it)
    if (st === 'in_review' && !pendingReviewFor(id)) return requestReview(id)
    return api('/api/issues/' + encodeURIComponent(id), 'PUT', { status: st }).then(function (upd) {
      updateLocal(upd)
      renderBody()
      if (state.drawer === id) renderDrawer()
      return upd
    }).catch(function (e) {
      showToast('状态修改失败：' + e.message)
      return null
    })
  }

  function requestReview(id) {
    return api('/api/reviews', 'POST', { issueId: id }).then(function () {
      showToast('已提交审核')
      return refresh()
    }).catch(function (e) {
      showToast('提交审核失败：' + e.message)
      return null
    })
  }

  function approveReview(reviewId) {
    if (!reviewId) return
    uiPrompt('批准备注（可留空）', '').then(function (v) {
      if (v === null) return
      return api('/api/reviews/' + encodeURIComponent(reviewId) + '/approve', 'POST', {
        reviewer: 'user', comment: String(v || '').trim()
      }).then(function () {
        showToast('已批准，任务自动完成')
        return refresh()
      }).catch(function (e) {
        showToast('批准失败：' + e.message)
      })
    })
  }

  function rejectReview(reviewId) {
    if (!reviewId) return
    uiPrompt('打回原因', '').then(function (v) {
      if (v === null) return
      var reason = String(v || '').trim()
      if (!reason) { showToast('请填写打回原因'); return }
      return api('/api/reviews/' + encodeURIComponent(reviewId) + '/reject', 'POST', {
        reviewer: 'user', reason: reason
      }).then(function () {
        showToast('已打回，任务回到进行中')
        return refresh()
      }).catch(function (e) {
        showToast('打回失败：' + e.message)
      })
    })
  }

  function addComment() {
    var id = state.drawer
    if (!id || id === 'new') return
    var el = document.getElementById('tk-d-comment')
    if (!el) return
    var txt = String(el.value || '').trim()
    if (!txt) { el.focus(); return }
    api('/api/issues/' + encodeURIComponent(id) + '/comments', 'POST', { author: 'user', content: txt })
      .then(function (c) {
        var it = findIssue(id)
        if (it) {
          it.comments = (it.comments || []).concat([c])
          it.updatedAt = new Date().toISOString()
        }
        renderDrawer()
        renderBody()
        var box = document.getElementById('tk-d-comment')
        if (box) box.focus()
      }).catch(function (e) { showToast('评论失败：' + e.message) })
  }

  function onDelete() {
    var id = state.drawer
    if (!id || id === 'new') return
    if (!state.delConfirm) {
      state.delConfirm = true
      var btns = document.querySelectorAll('#tk-drawer-root [data-tk-act="del"]')
      btns.forEach(function (b) {
        if (b.classList.contains('tk-btn-ghost')) {
          b.classList.add('armed')
          b.textContent = '确认删除'
        }
      })
      showToast('再点一次确认删除')
      setTimeout(function () {
        state.delConfirm = false
        document.querySelectorAll('#tk-drawer-root [data-tk-act="del"]').forEach(function (b) {
          if (b.classList.contains('tk-btn-ghost')) {
            b.classList.remove('armed')
            b.textContent = '删除'
          }
        })
      }, 3200)
      return
    }
    api('/api/issues/' + encodeURIComponent(id), 'DELETE').then(function () {
      closeDrawer()
      showToast('任务已删除')
      refresh()
    }).catch(function (e) { showToast('删除失败：' + e.message) })
  }

  // ---------- 快捷键 ----------
  document.addEventListener('keydown', function (e) {
    if (currentPage !== 'issues') return
    var t = e.target || {}
    var tag = String(t.tagName || '').toUpperCase()
    var typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable
    if (e.key === 'Escape') {
      if (state.drawer) {
        e.preventDefault(); e.stopPropagation(); closeDrawer(); return
      }
      return
    }
    if (state.drawer && (e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 's') {
      e.preventDefault(); e.stopPropagation()
      if (state.drawer === 'new') createFromDrawer()
      else saveDrawer()
      return
    }
    if (state.drawer) return
    if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
      var q = document.getElementById('tk-q')
      if (q) { e.preventDefault(); q.focus(); q.select() }
      return
    }
    if ((e.key === 'n' || e.key === 'N') && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault(); openDrawer('new')
    }
  }, true)
})()
