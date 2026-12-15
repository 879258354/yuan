/* ===== 定时任务：云定时 / 系统定时 + SSH 主机 ===== */
(function () {
  var STYLE_ID = 'sc-style'
  var state = { tab: 'jobs', jobs: [], hosts: [], runs: [], dialog: null, busy: false }

  function $(id) { return document.getElementById(id) }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    })
  }
  function pad2(n) { n = Number(n) || 0; return n < 10 ? '0' + n : '' + n }
  function fmtTime(ts) {
    if (!ts) return '—'
    var d = new Date(ts)
    return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes())
  }
  function relTime(ts) {
    if (!ts) return '—'
    var diff = ts - Date.now()
    var abs = Math.abs(diff)
    var unit = abs < 3600000 ? Math.round(abs / 60000) + ' 分钟' : abs < 86400000 ? Math.round(abs / 3600000) + ' 小时' : Math.round(abs / 86400000) + ' 天'
    return diff >= 0 ? unit + '后' : unit + '前'
  }
  function contentEl() { return OVERLAY_ID ? document.getElementById('overlay-body') : document.getElementById('content') }

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return
    var css = `
.sc-page{display:flex;flex-direction:column;height:100%;min-height:0;color:#e4e6eb}
.sc-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:0 2px 12px;flex-shrink:0}
.sc-seg{display:inline-flex;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.07);border-radius:10px;padding:3px;gap:2px}
.sc-seg button{background:none;border:none;color:#9aa0aa;font-family:inherit;font-size:12px;padding:6px 12px;border-radius:8px;cursor:pointer;display:inline-flex;align-items:center;gap:6px}
.sc-seg button.on{background:rgba(255,255,255,.1);color:#fafafa}
.sc-seg .sc-n{font-size:10px;color:#666a74;background:rgba(255,255,255,.07);border-radius:999px;padding:1px 6px;min-width:16px;text-align:center}
.sc-new{background:#7c5cfa;border:none;color:#fff;font-family:inherit;font-size:12.5px;padding:7px 14px;border-radius:9px;cursor:pointer}
.sc-new:hover{background:#6d4df0}
.sc-list{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:10px;padding:2px 2px 24px}
.sc-card{background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.07);border-radius:14px;padding:14px 16px;display:flex;flex-direction:column;gap:8px}
.sc-card.off{opacity:.55}
.sc-card-top{display:flex;align-items:center;gap:9px;min-width:0}
.sc-dot{width:7px;height:7px;border-radius:50%;background:#666a74;flex-shrink:0}
.sc-dot.ok{background:#4ade80;box-shadow:0 0 7px rgba(74,222,128,.5)}
.sc-dot.err{background:#f87171}
.sc-dot.run{background:#60a5fa;animation:scPulse 1s infinite}
@keyframes scPulse{0%,100%{opacity:1}50%{opacity:.3}}
.sc-name{font-size:13.5px;font-weight:600;color:#fafafa;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sc-badge{font-size:10px;padding:2px 7px;border-radius:6px;border:1px solid rgba(255,255,255,.09);color:#9aa0aa;white-space:nowrap}
.sc-badge.cloud{color:#a78bfa;border-color:rgba(167,139,250,.35);background:rgba(167,139,250,.1)}
.sc-badge.system{color:#60a5fa;border-color:rgba(96,165,250,.35);background:rgba(96,165,250,.1)}
.sc-badge.ok{color:#4ade80;border-color:rgba(74,222,128,.3)}
.sc-grow{flex:1}
.sc-meta{font-size:11.5px;color:#8a8f98;display:flex;flex-wrap:wrap;gap:4px 12px}
.sc-meta b{color:#c5c9d1;font-weight:500}
.sc-out{font-family:ui-monospace,Consolas,monospace;font-size:11px;color:#8a8f98;background:rgba(0,0,0,.22);border-radius:8px;padding:8px 10px;white-space:pre-wrap;max-height:110px;overflow:auto;word-break:break-all}
.sc-acts{display:flex;gap:7px;flex-wrap:wrap}
.sc-acts button{background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.08);color:#c5c9d1;font-family:inherit;font-size:11.5px;padding:5px 11px;border-radius:8px;cursor:pointer}
.sc-acts button:hover{background:rgba(255,255,255,.11);color:#fff}
.sc-acts button.primary{background:rgba(124,92,250,.22);border-color:rgba(124,92,250,.45);color:#c4b5fd}
.sc-acts button.danger:hover{background:rgba(248,113,113,.16);border-color:rgba(248,113,113,.4);color:#fca5a5}
.sc-empty{color:#666a74;font-size:12.5px;text-align:center;padding:60px 0}
.sc-modal{position:fixed;inset:0;z-index:4000;display:none;align-items:center;justify-content:center;background:rgba(0,0,0,.5);backdrop-filter:blur(3px)}
.sc-modal.show{display:flex}
.sc-dialog{width:min(560px,calc(100vw - 40px));max-height:calc(100vh - 80px);display:flex;flex-direction:column;background:rgba(26,28,35,.98);border:1px solid rgba(255,255,255,.1);border-radius:16px;box-shadow:0 24px 60px rgba(0,0,0,.6);overflow:hidden}
.sc-dlg-head{display:flex;align-items:center;justify-content:space-between;padding:14px 16px;border-bottom:1px solid rgba(255,255,255,.07);font-size:13.5px;font-weight:600;color:#fafafa}
.sc-dlg-head button{background:none;border:none;color:#8a8f98;font-size:16px;cursor:pointer;padding:2px 6px}
.sc-dlg-body{padding:14px 16px;overflow:auto;display:flex;flex-direction:column;gap:12px}
.sc-field{display:flex;flex-direction:column;gap:5px}
.sc-field>label{font-size:11px;color:#8a8f98}
.sc-field input,.sc-field select,.sc-field textarea{background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.1);border-radius:8px;color:#e4e6eb;font-family:inherit;font-size:12.5px;padding:7px 9px;outline:none}
.sc-field input:focus,.sc-field select:focus,.sc-field textarea:focus{border-color:rgba(167,139,250,.55)}
.sc-field textarea{min-height:72px;resize:vertical;font-family:ui-monospace,Consolas,monospace;font-size:12px}
.sc-row{display:flex;gap:8px}
.sc-row>*{flex:1;min-width:0}
.sc-hint{font-size:10.5px;color:#666a74;line-height:1.5}
.sc-radio{display:flex;gap:8px}
.sc-radio label{flex:1;display:flex;align-items:center;gap:7px;padding:9px 10px;border:1px solid rgba(255,255,255,.09);border-radius:9px;font-size:12px;color:#c5c9d1;cursor:pointer}
.sc-radio label.on{border-color:rgba(167,139,250,.5);background:rgba(167,139,250,.1)}
.sc-radio input{accent-color:#7c5cfa}
.sc-dlg-foot{display:flex;justify-content:flex-end;gap:8px;padding:12px 16px;border-top:1px solid rgba(255,255,255,.07)}
.sc-dlg-foot button{background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.09);color:#c5c9d1;font-family:inherit;font-size:12.5px;padding:8px 16px;border-radius:9px;cursor:pointer}
.sc-dlg-foot button.primary{background:#7c5cfa;border-color:#7c5cfa;color:#fff}
.sc-dlg-foot button:disabled{opacity:.5;cursor:default}
`
    var st = document.createElement('style')
    st.id = STYLE_ID
    st.textContent = css
    document.head.appendChild(st)
  }

  // ---------- 主视图 ----------
  function shell() {
    return '<div class="sc-page">' +
      '<div class="sc-head">' +
        '<div class="sc-seg">' +
          '<button data-sc-tab="jobs">定时任务 <span class="sc-n">' + state.jobs.length + '</span></button>' +
          '<button data-sc-tab="ssh">SSH 主机 <span class="sc-n">' + state.hosts.length + '</span></button>' +
        '</div>' +
        '<button class="sc-new" data-sc-act="new">＋ 新建' + (state.tab === 'jobs' ? '任务' : '主机') + '</button>' +
      '</div>' +
      '<div class="sc-list" id="sc-list"></div>' +
    '</div>'
  }

  window.renderSchedulerView = function () {
    injectStyle()
    currentPage = 'scheduler'
    closeModal()
    var el = contentEl()
    if (!el) return
    el.innerHTML = shell()
    bindShell()
    refresh()
  }

  function refresh() {
    var p = api('/api/scheduler/jobs').then(function (r) {
      state.jobs = (r && r.jobs) || []
      state.hosts = (r && r.hosts) || []
    }).catch(function (e) { showToast('加载失败：' + e.message) })
    return p.then(function () {
      var seg = document.querySelectorAll('[data-sc-tab]')
      for (var i = 0; i < seg.length; i++) seg[i].classList.toggle('on', seg[i].dataset.scTab === state.tab)
      renderList()
    })
  }

  function renderList() {
    var box = $('sc-list')
    if (!box) return
    box.innerHTML = state.tab === 'jobs' ? jobsHtml() : hostsHtml()
  }

  function describe(s) {
    if (!s) return ''
    if (s.kind === 'every') return '每 ' + s.minutes + ' 分钟'
    if (s.kind === 'hourly') return '每 ' + s.hours + ' 小时（第 ' + pad2(s.minute) + ' 分）'
    if (s.kind === 'weekly') return '每' + ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][s.weekday | 0] + ' ' + pad2(s.hour) + ':' + pad2(s.minute)
    return '每天 ' + pad2(s.hour) + ':' + pad2(s.minute)
  }

  function actionText(a) {
    if (!a) return ''
    if (a.type === 'ssh') {
      var h = null
      for (var i = 0; i < state.hosts.length; i++) if (state.hosts[i].id === a.hostId) h = state.hosts[i]
      return 'SSH ' + (h ? h.name : '未知主机') + ' · ' + (a.command || '').slice(0, 40)
    }
    if (a.type === 'http') return 'HTTP ' + (a.method || 'GET') + ' ' + (a.url || '')
    return '命令 · ' + (a.command || '').slice(0, 50)
  }

  function jobsHtml() {
    if (!state.jobs.length) return '<div class="sc-empty">还没有定时任务。点右上角「＋ 新建任务」。</div>'
    return state.jobs.map(function (j) {
      var dot = j.lastStatus === 'running' ? 'run' : j.lastStatus === 'ok' ? 'ok' : j.lastStatus === 'error' ? 'err' : ''
      var chip = j.mode === 'system' ? 'system' : 'cloud'
      return '<div class="sc-card' + (j.enabled ? '' : ' off') + '" data-job="' + esc(j.id) + '">' +
        '<div class="sc-card-top">' +
          '<span class="sc-dot ' + dot + '"></span>' +
          '<span class="sc-name">' + esc(j.name) + '</span>' +
          '<span class="sc-badge ' + chip + '">' + (j.mode === 'system' ? '系统定时' : '云定时') + '</span>' +
          (j.systemTaskName ? '<span class="sc-badge ok">已登记</span>' : '') +
          '<span class="sc-grow"></span>' +
          '<label class="sc-field" style="flex-direction:row;align-items:center;gap:6px;font-size:11px;color:#8a8f98">' +
            '<input type="checkbox" data-sc-act="toggle" ' + (j.enabled ? 'checked' : '') + ' style="accent-color:#7c5cfa"> 启用' +
          '</label>' +
        '</div>' +
        '<div class="sc-meta">' +
          '<span><b>' + esc(describe(j.schedule)) + '</b></span>' +
          '<span>' + esc(actionText(j.action)) + '</span>' +
          (j.mode === 'cloud' && j.nextRunAt ? '<span>下次 <b>' + fmtTime(j.nextRunAt) + '</b>（' + relTime(j.nextRunAt) + '）</span>' : '') +
          '<span>上次 ' + (j.lastRunAt ? fmtTime(j.lastRunAt) : '—') + '</span>' +
        '</div>' +
        (j.lastOutput ? '<div class="sc-out">' + esc(j.lastOutput.slice(0, 500)) + '</div>' : '') +
        '<div class="sc-acts">' +
          '<button class="primary" data-sc-act="run">立即运行</button>' +
          '<button data-sc-act="edit">编辑</button>' +
          (j.mode === 'system'
            ? (j.systemTaskName
              ? '<button data-sc-act="unsystem">取消系统登记</button>'
              : '<button data-sc-act="system">登记到系统</button>')
            : '') +
          '<button data-sc-act="history">历史</button>' +
          '<button class="danger" data-sc-act="del">删除</button>' +
        '</div>' +
      '</div>'
    }).join('')
  }

  function hostsHtml() {
    if (!state.hosts.length) return '<div class="sc-empty">还没有 SSH 主机。点右上角「＋ 新建主机」。</div>'
    return state.hosts.map(function (h) {
      var ok = h.lastCheckOk
      return '<div class="sc-card" data-host="' + esc(h.id) + '">' +
        '<div class="sc-card-top">' +
          '<span class="sc-dot ' + (h.lastCheckAt ? (ok ? 'ok' : 'err') : '') + '"></span>' +
          '<span class="sc-name">' + esc(h.name) + '</span>' +
          '<span class="sc-badge">' + esc(h.user) + '@' + esc(h.host) + ':' + (h.port || 22) + '</span>' +
        '</div>' +
        '<div class="sc-meta">' +
          '<span>密钥 <b>' + esc(h.keyPath || '默认（~/.ssh）') + '</b></span>' +
          '<span>上次检测 ' + (h.lastCheckAt ? fmtTime(h.lastCheckAt) : '—') + '</span>' +
          (h.note ? '<span>' + esc(h.note) + '</span>' : '') +
        '</div>' +
        (h.lastCheckMsg ? '<div class="sc-out">' + esc(String(h.lastCheckMsg).slice(0, 400)) + '</div>' : '') +
        '<div class="sc-acts">' +
          '<button class="primary" data-sc-act="test">测试连接</button>' +
          '<button data-sc-act="edit">编辑</button>' +
          '<button class="danger" data-sc-act="del">删除</button>' +
        '</div>' +
      '</div>'
    }).join('')
  }

  // ---------- 事件 ----------
  function bindShell() {
    var page = document.querySelector('.sc-page')
    if (!page || page.dataset.bound) return
    page.dataset.bound = '1'
    page.addEventListener('click', function (e) {
      var tab = e.target.closest('[data-sc-tab]')
      if (tab) { state.tab = tab.dataset.scTab; renderList(); return }
      var act = e.target.closest('[data-sc-act]')
      if (!act) return
      var card = act.closest('[data-job]')
      var jobId = card ? card.dataset.job : null
      var hostCard = act.closest('[data-host]')
      var hostId = hostCard ? hostCard.dataset.host : null
      handleAct(act.dataset.scAct, jobId, hostId)
    })
    page.addEventListener('change', function (e) {
      var t = e.target.closest('[data-sc-act="toggle"]')
      if (!t) return
      var jid = t.closest('[data-job]').dataset.job
      api('/api/scheduler/jobs/' + encodeURIComponent(jid) + '/toggle', 'POST', { enabled: t.checked })
        .then(refresh).catch(function (err) { showToast('操作失败：' + err.message) })
    })
  }

  function handleAct(act, jobId, hostId) {
    if (act === 'new') return state.tab === 'jobs' ? openJobDialog(null) : openHostDialog(null)
    if (act === 'run') return runNow(jobId)
    if (act === 'edit') return state.tab === 'jobs' ? openJobDialog(findJob(jobId)) : openHostDialog(findHost(hostId))
    if (act === 'del') {
      var what = state.tab === 'jobs' ? '任务' : '主机'
      if (!confirm('删除这个' + what + '？')) return
      var url = state.tab === 'jobs' ? '/api/scheduler/jobs/' + encodeURIComponent(jobId) : '/api/scheduler/ssh/' + encodeURIComponent(hostId)
      api(url, 'DELETE').then(refresh).catch(function (e) { showToast('删除失败：' + e.message) })
      return
    }
    if (act === 'test') {
      showToast('正在连接…')
      api('/api/scheduler/ssh/' + encodeURIComponent(hostId) + '/test', 'POST', {})
        .then(function (r) { showToast(r.ok ? '连接成功' : '连接失败'); refresh() })
        .catch(function (e) { showToast('测试失败：' + e.message) })
      return
    }
    if (act === 'system') {
      api('/api/scheduler/jobs/' + encodeURIComponent(jobId) + '/system', 'POST', {})
        .then(function (r) { showToast(r.ok ? '已登记到 Windows 计划任务' : '登记失败：' + (r.output || '')); refresh() })
        .catch(function (e) { showToast('登记失败：' + e.message) })
      return
    }
    if (act === 'unsystem') {
      api('/api/scheduler/jobs/' + encodeURIComponent(jobId) + '/system', 'DELETE')
        .then(function (r) { showToast(r.ok ? '已取消系统登记' : '取消失败：' + (r.output || '')); refresh() })
        .catch(function (e) { showToast('取消失败：' + e.message) })
      return
    }
    if (act === 'history') return showHistory(jobId)
  }

  function findJob(id) { for (var i = 0; i < state.jobs.length; i++) if (state.jobs[i].id === id) return state.jobs[i]; return null }
  function findHost(id) { for (var i = 0; i < state.hosts.length; i++) if (state.hosts[i].id === id) return state.hosts[i]; return null }

  function runNow(id) {
    showToast('已开始运行…')
    api('/api/scheduler/jobs/' + encodeURIComponent(id) + '/run', 'POST', {})
      .then(function (r) { showToast(r.ok ? '运行完成' : '运行出错'); refresh() })
      .catch(function (e) { showToast('运行失败：' + e.message) })
  }

  // ---------- 弹窗 ----------
  function openJobDialog(job) {
    var j = job || { name: '', mode: 'cloud', enabled: true, schedule: { kind: 'daily', hour: 9, minute: 0 }, action: { type: 'ssh', hostId: state.hosts[0] ? state.hosts[0].id : '', command: '' } }
    var hostOpts = state.hosts.map(function (h) {
      return '<option value="' + esc(h.id) + '"' + (j.action.hostId === h.id ? ' selected' : '') + '>' + esc(h.name) + ' · ' + esc(h.user) + '@' + esc(h.host) + '</option>'
    }).join('')
    var sch = j.schedule || { kind: 'daily', hour: 9, minute: 0 }
    var html =
      '<div class="sc-dialog" id="sc-dialog">' +
      '<div class="sc-dlg-head">' + (job ? '编辑任务' : '新建任务') + '<button data-sc-close="1">✕</button></div>' +
      '<div class="sc-dlg-body">' +
        '<div class="sc-field"><label>任务名</label><input id="sc-f-name" placeholder="例如：每天备份数据库" value="' + esc(j.name) + '"></div>' +
        '<div class="sc-field"><label>什么时候跑</label>' +
          '<div class="sc-row">' +
            '<select id="sc-f-kind">' +
              opt('every', '每 N 分钟', sch.kind) + opt('hourly', '每 N 小时', sch.kind) + opt('daily', '每天', sch.kind) + opt('weekly', '每周', sch.kind) +
            '</select>' +
            '<span id="sc-f-args" style="flex:2;display:flex;gap:6px;align-items:center"></span>' +
          '</div>' +
          '<div class="sc-hint">云定时按元件自己的时钟跑；系统定时写进 Windows 计划任务，元没开也会跑。</div>' +
        '</div>' +
        '<div class="sc-field"><label>运行方式</label>' +
          '<div class="sc-radio">' +
            '<label class="' + (j.mode !== 'system' ? 'on' : '') + '"><input type="radio" name="sc-mode" value="cloud"' + (j.mode !== 'system' ? ' checked' : '') + '> 云定时（服务内）</label>' +
            '<label class="' + (j.mode === 'system' ? 'on' : '') + '"><input type="radio" name="sc-mode" value="system"' + (j.mode === 'system' ? ' checked' : '') + '> 系统定时（计划任务）</label>' +
          '</div>' +
        '</div>' +
        '<div class="sc-field"><label>干什么</label>' +
          '<select id="sc-f-actor">' + opt('ssh', 'SSH 命令', j.action.type) + opt('shell', '本机命令', j.action.type) + opt('http', 'HTTP 请求', j.action.type) + '</select>' +
        '</div>' +
        '<div class="sc-field" id="sc-f-ssh"><label>目标主机</label><select id="sc-f-host">' + (hostOpts || '<option value="">（先建一台 SSH 主机）</option>') + '</select></div>' +
        '<div class="sc-field" id="sc-f-cmd"><label>命令 / URL</label>' +
          '<textarea id="sc-f-cmdin" placeholder="' + (j.action.type === 'http' ? 'https://example.com/webhook' : 'uptime && df -h') + '">' + esc(j.action.type === 'http' ? (j.action.url || '') : (j.action.command || '')) + '</textarea>' +
          '<div class="sc-hint" id="sc-f-cmdhint"></div>' +
        '</div>' +
      '</div>' +
      '<div class="sc-dlg-foot"><button data-sc-close="1">取消</button><button class="primary" id="sc-save">保存</button></div>' +
      '</div>'
    openModal(html)
    bindJobDialog(j, sch, job)
  }

  function opt(v, label, cur) {
    return '<option value="' + v + '"' + (cur === v ? ' selected' : '') + '>' + label + '</option>'
  }

  function bindJobDialog(j, sch, editing) {
    var kindSel = $('sc-f-kind'), args = $('sc-f-args'), actor = $('sc-f-actor')
    function paintArgs() {
      var k = kindSel.value
      var v = sch
      if (k === 'every') args.innerHTML = '<input id="sc-a1" type="number" min="1" max="1440" value="' + (v.kind === 'every' ? v.minutes : 30) + '" style="width:80px"> <span class="sc-hint">分钟</span>'
      else if (k === 'hourly') args.innerHTML = '<input id="sc-a1" type="number" min="1" max="23" value="' + (v.kind === 'hourly' ? v.hours : 1) + '" style="width:70px"> <span class="sc-hint">小时，第</span><input id="sc-a2" type="number" min="0" max="59" value="' + (v.kind === 'hourly' ? v.minute : 0) + '" style="width:70px"> <span class="sc-hint">分</span>'
      else if (k === 'weekly') args.innerHTML = '<select id="sc-a0">' + ['周日', '周一', '周二', '周三', '周四', '周五', '周六'].map(function (n, i) { return '<option value="' + i + '"' + ((v.kind === 'weekly' ? v.weekday : 1) == i ? ' selected' : '') + '>' + n + '</option>' }).join('') + '</select><input id="sc-a1" type="time" value="' + pad2(v.kind === 'weekly' ? v.hour : 9) + ':' + pad2(v.kind === 'weekly' ? v.minute : 0) + '">'
      else args.innerHTML = '<input id="sc-a1" type="time" value="' + pad2(v.kind === 'daily' ? v.hour : 9) + ':' + pad2(v.kind === 'daily' ? v.minute : 0) + '">'
    }
    function paintActor() {
      var t = actor.value
      $('sc-f-ssh').style.display = t === 'ssh' ? '' : 'none'
      var hint = $('sc-f-cmdhint')
      hint.textContent = t === 'ssh' ? '在目标主机上执行，60 秒超时；建议用密钥登录。' : t === 'http' ? 'GET / POST，60 秒超时。' : '在本机执行（cmd /c）。'
      $('sc-f-cmdin').placeholder = t === 'http' ? 'https://example.com/webhook' : t === 'ssh' ? 'uptime && df -h' : 'echo hello'
    }
    kindSel.addEventListener('change', paintArgs)
    actor.addEventListener('change', paintActor)
    paintArgs(); paintActor()

    var modal = $('sc-modal')
    modal.querySelectorAll('input[name="sc-mode"]').forEach(function (r) {
      r.addEventListener('change', function () {
        modal.querySelectorAll('.sc-radio label').forEach(function (l) { l.classList.toggle('on', l.contains(r) && r.checked) })
      })
    })

    $('sc-save').addEventListener('click', function (e) {
      e.stopPropagation()
      e.preventDefault()
      var k = kindSel.value
      var s
      if (k === 'every') s = { kind: 'every', minutes: Number(($('sc-a1') || {}).value || 30) }
      else if (k === 'hourly') s = { kind: 'hourly', hours: Number(($('sc-a1') || {}).value || 1), minute: Number(($('sc-a2') || {}).value || 0) }
      else if (k === 'weekly') {
        var hm = String(($('sc-a1') || {}).value || '09:00').split(':')
        s = { kind: 'weekly', weekday: Number(($('sc-a0') || {}).value || 1), hour: Number(hm[0] || 9), minute: Number(hm[1] || 0) }
      } else {
        var hm2 = String(($('sc-a1') || {}).value || '09:00').split(':')
        s = { kind: 'daily', hour: Number(hm2[0] || 9), minute: Number(hm2[1] || 0) }
      }
      var at = actor.value
      var val = String(($('sc-f-cmdin') || {}).value || '').trim()
      var action = at === 'ssh'
        ? { type: 'ssh', hostId: ($('sc-f-host') || {}).value || '', command: val }
        : at === 'http'
          ? { type: 'http', url: val, method: 'GET' }
          : { type: 'shell', command: val }
      if (!val) return showToast('命令不能为空')
      if (at === 'ssh' && !action.hostId) return showToast('先建一台 SSH 主机')
      var mode = (modal.querySelector('input[name="sc-mode"]:checked') || {}).value || 'cloud'
      var payload = { name: $('sc-f-name').value.trim(), mode: mode, schedule: s, action: action, enabled: j.enabled !== false }
      if (editing && editing.id) payload.id = editing.id
      var btn = $('sc-save'); btn.disabled = true
      api('/api/scheduler/jobs', 'POST', payload).then(function (r) {
        closeModal()
        if (r && r.system && !r.system.ok) showToast('任务已保存，但系统登记失败：' + (r.system.output || ''))
        else showToast(mode === 'system' ? '已保存并登记到系统' : '已保存')
        refresh()
      }).catch(function (e) { btn.disabled = false; showToast('保存失败：' + e.message) })
    })
  }

  function openHostDialog(host) {
    var h = host || { name: '', host: '', port: 22, user: 'root', keyPath: '', note: '' }
    var html =
      '<div class="sc-dialog">' +
      '<div class="sc-dlg-head">' + (host ? '编辑主机' : '新建 SSH 主机') + '<button data-sc-close="1">✕</button></div>' +
      '<div class="sc-dlg-body">' +
        '<div class="sc-field"><label>名称</label><input id="sc-h-name" placeholder="例如：生产服务器" value="' + esc(h.name) + '"></div>' +
        '<div class="sc-row">' +
          '<div class="sc-field" style="flex:2"><label>地址</label><input id="sc-h-host" placeholder="1.2.3.4 或 example.com" value="' + esc(h.host) + '"></div>' +
          '<div class="sc-field" style="flex:1"><label>端口</label><input id="sc-h-port" type="number" value="' + (h.port || 22) + '"></div>' +
        '</div>' +
        '<div class="sc-field"><label>用户名</label><input id="sc-h-user" value="' + esc(h.user) + '"></div>' +
        '<div class="sc-field"><label>私钥路径（留空用 ~/.ssh 默认）</label><input id="sc-h-key" placeholder="C:\\Users\\you\\.ssh\\id_ed25519" value="' + esc(h.keyPath || '') + '"></div>' +
        '<div class="sc-field"><label>备注</label><input id="sc-h-note" value="' + esc(h.note || '') + '"></div>' +
        '<div class="sc-hint">只支持密钥登录（Windows 自带 OpenSSH）。先在目标机器上把公钥写进 ~/.ssh/authorized_keys。</div>' +
      '</div>' +
      '<div class="sc-dlg-foot"><button data-sc-close="1">取消</button><button class="primary" id="sc-hsave">保存</button></div>' +
      '</div>'
    openModal(html)
    $('sc-hsave').addEventListener('click', function (e) {
      e.stopPropagation()
      e.preventDefault()
      var payload = {
        name: $('sc-h-name').value.trim(),
        host: $('sc-h-host').value.trim(),
        port: Number($('sc-h-port').value || 22),
        user: $('sc-h-user').value.trim() || 'root',
        keyPath: $('sc-h-key').value.trim(),
        note: $('sc-h-note').value.trim(),
      }
      if (!payload.name || !payload.host) return showToast('名称和地址不能为空')
      if (host && host.id) payload.id = host.id
      var btn = $('sc-hsave'); btn.disabled = true
      api('/api/scheduler/ssh', 'POST', payload).then(function () {
        closeModal(); showToast('已保存'); refresh()
      }).catch(function (e) { btn.disabled = false; showToast('保存失败：' + e.message) })
    })
  }

  function showHistory(jobId) {
    api('/api/scheduler/jobs/' + encodeURIComponent(jobId) + '/history').then(function (r) {
      var runs = (r && r.runs) || []
      var body = runs.length
        ? runs.map(function (x) {
          return '<div class="sc-out" style="margin-bottom:6px"><b style="color:' + (x.ok ? '#4ade80' : '#f87171') + '">' + (x.ok ? '成功' : '失败') + '</b> ' +
            fmtTime(x.at) + ' · ' + (x.trigger === 'cloud' ? '云定时' : x.trigger === 'system' ? '系统' : '手动') + '\n' + esc(x.output || '') + '</div>'
        }).join('')
        : '<div class="sc-empty">还没有运行记录</div>'
      openModal('<div class="sc-dialog"><div class="sc-dlg-head">运行历史<button data-sc-close="1">✕</button></div><div class="sc-dlg-body">' + body + '</div><div class="sc-dlg-foot"><button data-sc-close="1">关闭</button></div></div>')
    }).catch(function (e) { showToast('读取失败：' + e.message) })
  }

  function openModal(html) {
    var m = document.getElementById('sc-modal')
    if (!m) {
      m = document.createElement('div')
      m.id = 'sc-modal'
      m.className = 'sc-modal'
      document.body.appendChild(m)
    }
    m.innerHTML = html
    m.classList.add('show')
    m.onclick = function (e) {
      if (e.target === m || e.target.closest('[data-sc-close]')) closeModal()
    }
  }
  function closeModal() {
    var m = document.getElementById('sc-modal')
    if (m) { m.classList.remove('show'); m.innerHTML = ''; m.onclick = null }
  }
})()
