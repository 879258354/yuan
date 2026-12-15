/* ===== 记忆管理：条目 / 历史 / 归档 / 文件（对齐 Jenny 文件式记忆） ===== */
(function () {
  var STYLE_ID = 'mem-page-style'
  var LABELS = { core: 'CORE · 永久核心', soul: 'SOUL · 行为准则', user: 'USER · 用户画像', memory: 'MEMORY · 长期事实' }
  var state = { data: null, tab: 'entries', file: 'core', q: '', project: '', modules: { modules: [] } }

  document.addEventListener('click', function (e) {
    var menu = document.getElementById('mem-menu')
    if (menu && !e.target.closest('.mem-more')) menu.classList.remove('open')
  })

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return
    var css = `
    .mem-page{max-width:1080px}
    .mem-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:16px;flex-wrap:wrap}
    .mem-head h2{font-size:18px;color:#fafafa;font-weight:600;margin:0}
    .mem-head .sub{font-size:11px;color:#8a8f98;margin-top:4px}
    .mem-more{position:relative}
    .mem-more .mem-btn{background:#7c3aed;border:0;color:#fff;padding:7px 14px;border-radius:8px;font-size:12px;cursor:pointer;font-family:inherit}
    .mem-more .mem-btn:hover{background:#6d28d9}
    .mem-menu{display:none;position:absolute;right:0;top:calc(100% + 5px);min-width:170px;background:rgba(26,28,35,.97);border:1px solid rgba(255,255,255,.09);border-radius:10px;box-shadow:0 10px 30px #0009;padding:4px;z-index:40;backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px)}
    .mem-menu.open{display:block}
    .mem-menu button{display:block;width:100%;text-align:left;padding:8px 10px;background:none;border:0;color:#c5c9d1;font-size:12px;cursor:pointer;border-radius:6px;font-family:inherit}
    .mem-menu button:hover{background:rgba(255,255,255,.08);color:#fafafa}
    .mem-cards{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:10px}
    @media (max-width:800px){.mem-cards{grid-template-columns:repeat(2,1fr)}}
    .mem-card{background:linear-gradient(180deg,rgba(255,255,255,.05),rgba(255,255,255,.02));border:none;border-radius:12px;padding:12px}
    .mem-card .k{font-size:10px;color:#8a8f98;margin-bottom:6px}
    .mem-card .v{font-size:17px;color:#fafafa;font-weight:600}
    .mem-card .v small{font-size:11px;color:#9aa0aa;font-weight:400;margin-left:4px}
    .mem-budgets{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:18px}
    @media (max-width:800px){.mem-budgets{grid-template-columns:1fr}}
    .mem-budget{background:linear-gradient(180deg,rgba(255,255,255,.05),rgba(255,255,255,.02));border:none;border-radius:12px;padding:10px 12px}
    .mem-budget .l{display:flex;justify-content:space-between;font-size:11px;color:#c5c9d1;gap:8px}
    .mem-budget .l b{color:#9aa0aa;font-weight:400;font-size:10px}
    .mem-bar{height:4px;background:rgba(255,255,255,.08);border-radius:999px;margin-top:8px;overflow:hidden}
    .mem-bar i{display:block;height:100%;background:#7c3aed;border-radius:999px}
    .mem-bar i.full{background:#f59e0b}
    .mem-tabs{display:flex;gap:2px;border-bottom:1px solid rgba(255,255,255,.06);margin-bottom:14px}
    .mem-tab{padding:8px 14px;font-size:12px;color:#9aa0aa;cursor:pointer;border-bottom:2px solid transparent;font-family:inherit;background:none;border-top:0;border-left:0;border-right:0}
    .mem-tab:hover{color:#c5c9d1}
    .mem-tab.on{color:#fafafa;border-bottom-color:#7c3aed}
    .mem-tools{display:flex;gap:8px;align-items:center;margin-bottom:10px;flex-wrap:wrap}
    .mem-tools input{flex:1;min-width:160px;box-sizing:border-box;padding:8px 11px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);border-radius:8px;color:#fafafa;font-size:12px;outline:none;font-family:inherit}
    .mem-tools input:focus{border-color:rgba(255,255,255,.16)}
    .mem-chip{padding:5px 11px;border-radius:999px;border:1px solid rgba(255,255,255,.09);color:#c5c9d1;font-size:11px;cursor:pointer;background:rgba(255,255,255,.04);font-family:inherit}
    .mem-chip:hover{border-color:rgba(255,255,255,.18);color:#fafafa}
    .mem-chip.on{background:rgba(255,255,255,.09);border-color:rgba(255,255,255,.2);color:#fafafa}
    .mem-add{display:flex;gap:8px;margin-bottom:10px}
    .mem-add input{flex:1;padding:9px 11px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);border-radius:8px;color:#fafafa;font-size:12px;outline:none;font-family:inherit}
    .mem-add input:focus{border-color:rgba(255,255,255,.16)}
    .mem-add button{padding:0 14px;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.1);border-radius:8px;color:#c5c9d1;font-size:12px;cursor:pointer;font-family:inherit}
    .mem-add button:hover{color:#fafafa;border-color:rgba(255,255,255,.18)}
    .mem-list{display:flex;flex-direction:column;gap:4px}
    .mem-row{display:flex;gap:10px;align-items:flex-start;padding:9px 11px;background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.05);border-radius:10px}
    .mem-row:hover{border-color:rgba(255,255,255,.1);background:rgba(255,255,255,.05)}
    .mem-row .body{flex:1;min-width:0}
    .mem-row .txt{font-size:12.5px;color:#e4e6eb;line-height:1.6;word-break:break-word}
    .mem-row .meta{font-size:10px;color:#666a74;margin-top:4px;display:flex;gap:8px;flex-wrap:wrap}
    .mem-row .acts{display:flex;gap:4px;flex-shrink:0}
    .mem-row .acts button{background:none;border:0;color:#8a8f98;font-size:11px;cursor:pointer;padding:2px 4px;font-family:inherit}
    .mem-row .acts button:hover{color:#fafafa}
    .mem-row .acts button.danger:hover{color:#f87171}
    .mem-badge{font-size:9px;padding:1px 6px;border-radius:9999px;border:1px solid rgba(255,255,255,.08);color:#9aa0aa}
    .mem-badge.pending{color:#fbbf24;border-color:rgba(120,53,15,.6)}
    .mem-empty{padding:36px 10px;text-align:center;color:#666a74;font-size:12px}
    .mem-file{margin-bottom:12px}
    .mem-file summary{cursor:pointer;font-size:12px;color:#c5c9d1;padding:6px 0}
    .mem-file summary span{color:#8a8f98;font-size:10px;margin-left:6px}
    .mem-file textarea{width:100%;box-sizing:border-box;min-height:150px;background:rgba(0,0,0,.25);border:1px solid rgba(255,255,255,.07);border-radius:8px;color:#eef0f4;padding:10px;font-family:monospace;font-size:12px;line-height:1.6;outline:none}
    .mem-file textarea:focus{border-color:rgba(255,255,255,.16)}
    .mem-save{margin-top:4px;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.1);border-radius:8px;color:#eef0f4;padding:7px 14px;font-size:12px;cursor:pointer;font-family:inherit}
    .mem-save:hover{border-color:rgba(255,255,255,.18)}
    .mem-proj{padding:7px 10px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.12);border-radius:8px;color:#e4e6eb;font-size:12px;outline:none;font-family:inherit;cursor:pointer;max-width:260px}
    .mem-proj:focus{border-color:rgba(255,255,255,.22)}
    .mem-proj option{background:#1a1c23;color:#e4e6eb}
    .mem-scope{margin:-4px 0 14px;padding:8px 11px;border-radius:8px;background:rgba(124,58,237,.10);border:1px solid rgba(124,58,237,.22);font-size:11px;color:#c5c9d1;line-height:1.6}
    .mem-proj-count{font-size:10px;color:#8a8f98;margin-left:4px}
    `
    var st = document.createElement('style')
    st.id = STYLE_ID
    st.textContent = css
    document.head.appendChild(st)
  }

  function fmt(ts) {
    if (!ts) return '—'
    var d = new Date(ts)
    return isNaN(d.getTime()) ? String(ts) : d.toLocaleString('zh-CN', { hour12: false })
  }

  function budgetCard(f) {
    var pct = f.budget > 0 ? Math.min(100, Math.round(f.chars / f.budget * 100)) : 0
    return '<div class="mem-budget"><div class="l"><span>' + LABELS[f.key] + '</span><b>' + f.chars + (f.budget > 0 ? ' / ' + f.budget : ' 字符') + '</b></div>' +
      '<div class="mem-bar"><i class="' + (pct >= 100 ? 'full' : '') + '" style="width:' + (f.budget > 0 ? pct : 0) + '%"></i></div></div>'
  }

  function projectOptionsHtml() {
    var mods = (state.modules && state.modules.modules) || []
    var h = '<option value=""' + (state.project === '' ? ' selected' : '') + '>全部（全局）</option>'
    mods.forEach(function (m) {
      h += '<option value="' + esc(m.id) + '"' + (state.project === m.id ? ' selected' : '') + '>' + esc(m.name) + (m.pendingCount ? '（' + m.pendingCount + ' 待整理）' : '') + '</option>'
    })
    return h
  }

  function render() {
    var d = state.data
    var el = contentEl()
    if (!el) return
    if (!d) { el.innerHTML = '<div class="page-wrap mem-page"><div class="mem-empty">加载中…</div></div>'; return }
    var files = d.files || []
    var fmap = {}
    files.forEach(function (f) { fmap[f.key] = f })
    var last = d.state && d.state.lastRunAt ? fmt(d.state.lastRunAt) : '还没整理过'
    var scopeNote = state.project
      ? '<div class="mem-scope">当前是项目「' + esc(state.project) + '」的记忆模块：CORE / SOUL / USER 是全局身份（所有项目共享）；MEMORY / 历史 / 归档是本项目专属。</div>'
      : ''
    var h = '<div class="page-wrap mem-page">' +
      '<div class="mem-head"><div><div class="sub" style="margin-top:0">' + (d.enabled ? '已启用 · CORE 永久保留，USER / MEMORY 由 Dream 定期整理' : '已停用 · 仍可手动编辑') + (d.dreamRunning ? ' · 正在整理…' : '') + '</div></div>' +
      '<div style="display:flex;align-items:center;gap:8px"><select class="mem-proj" id="mem-project" title="切换记忆模块（一个项目一个模块）">' + projectOptionsHtml() + '</select>' +
      '<div class="mem-more"><button class="mem-btn" id="mem-menu-btn">整理 ▾</button>' +
      '<div class="mem-menu" id="mem-menu">' +
      '<button data-mem-act="dream">立即整理记忆</button>' +
      '<button data-mem-act="consolidate">归档全部会话</button>' +
      '<button data-mem-act="atlas">重建知识目录</button>' +
      '</div></div></div></div>' +
      scopeNote +
      '<div class="mem-cards">' +
      '<div class="mem-card"><div class="k">待整理归档</div><div class="v">' + d.pendingCount + '<small>条</small></div></div>' +
      '<div class="mem-card"><div class="k">历史归档</div><div class="v">' + d.historyCount + '<small>条</small></div></div>' +
      '<div class="mem-card"><div class="k">已删除归档</div><div class="v">' + d.archiveCount + '<small>条</small></div></div>' +
      '<div class="mem-card"><div class="k">上次整理</div><div class="v" style="font-size:12px;font-weight:400;color:#c5c9d1">' + esc(last) + '</div></div>' +
      '</div>' +
      '<div class="mem-budgets">' + ['core', 'soul', 'user', 'memory'].map(function (k) { return budgetCard(fmap[k] || { key: k, chars: 0, budget: 0 }) }).join('') + '</div>' +
      '<div class="mem-tabs">' +
      ['entries|条目', 'history|历史', 'archive|归档', 'files|文件'].map(function (x) {
        var p = x.split('|')
        return '<button class="mem-tab' + (state.tab === p[0] ? ' on' : '') + '" data-mem-tab="' + p[0] + '">' + p[1] + '</button>'
      }).join('') +
      '</div><div id="mem-body">' + bodyHtml() + '</div></div>'
    el.innerHTML = h
    var projSel = document.getElementById('mem-project')
    if (projSel) projSel.addEventListener('change', function () {
      state.project = projSel.value
      try { localStorage.setItem('mem-project', state.project) } catch (e) {}
      load()
    })
    document.getElementById('mem-menu-btn').addEventListener('click', function (e) {
      e.stopPropagation()
      document.getElementById('mem-menu').classList.toggle('open')
    })
    el.querySelectorAll('.mem-tab').forEach(function (b) {
      b.addEventListener('click', function () {
        state.tab = b.getAttribute('data-mem-tab'); state.q = ''
        render()
      })
    })
    bindBody()
  }

  function bodyHtml() {
    var d = state.data
    if (state.tab === 'history') {
      var hs = (d.history || []).filter(function (x) {
        return !state.q || x.content.toLowerCase().indexOf(state.q.toLowerCase()) >= 0
      })
      return '<div class="mem-tools"><input id="mem-q" placeholder="搜索历史归档…" value="' + esc(state.q) + '"></div>' +
        '<div class="mem-list">' + (hs.length ? hs.map(function (x) {
          var pending = x.cursor > d.cursor
          return '<div class="mem-row"><div class="body"><div class="txt">' + esc(x.content) + '</div>' +
            '<div class="meta"><span>#' + x.cursor + '</span><span>' + esc(fmt(x.timestamp)) + '</span>' +
            (pending ? '<span class="mem-badge pending">未整理</span>' : '') + '</div></div></div>'
        }).join('') : '<div class="mem-empty">暂无匹配的历史归档</div>') + '</div>'
    }
    if (state.tab === 'archive') {
      var as = (d.archive || []).filter(function (x) {
        return !state.q || (x.text + ' ' + x.file).toLowerCase().indexOf(state.q.toLowerCase()) >= 0
      })
      return '<div class="mem-tools"><input id="mem-q" placeholder="搜索已删除归档…" value="' + esc(state.q) + '"></div>' +
        '<div class="mem-list">' + (as.length ? as.map(function (x) {
          return '<div class="mem-row"><div class="body"><div class="txt">' + esc(x.text) + '</div>' +
            '<div class="meta"><span>' + esc(x.file) + '</span><span>' + esc(fmt(x.archivedAt)) + '</span></div></div>' +
            '<div class="acts"><button data-mem-act="restore" data-id="' + esc(x.id) + '">恢复</button></div></div>'
        }).join('') : '<div class="mem-empty">暂无归档</div>') + '</div>'
    }
    if (state.tab === 'files') {
      return ['core', 'soul', 'user', 'memory'].map(function (k) {
        var c = (d.contents && d.contents[k]) || ''
        return '<details class="mem-file"><summary>' + LABELS[k] + '<span>' + c.length + ' 字符</span></summary>' +
          '<textarea id="mem-f-' + k + '">' + esc(c) + '</textarea></details>'
      }).join('') +
        '<details class="mem-file"><summary>WIKI · 知识目录（只读）<span>' + ((d.contents && d.contents.wiki) || '').replace(/<!--[\s\S]*?-->/g, '').trim().length + ' 字符</span></summary>' +
        '<textarea readonly>' + esc((d.contents && d.contents.wiki) || '') + '</textarea></details>' +
        '<button class="mem-save" data-mem-act="save-files">保存文件</button>'
    }
    var list = ((d.entries && d.entries[state.file]) || []).filter(function (x) {
      return !state.q || x.text.toLowerCase().indexOf(state.q.toLowerCase()) >= 0
    })
    return '<div class="mem-tools"><div style="display:flex;gap:4px">' +
      ['core', 'user', 'memory', 'soul'].map(function (k) {
        return '<button class="mem-chip' + (state.file === k ? ' on' : '') + '" data-mem-file="' + k + '" title="' + (k === 'core' ? '永久核心，不会被 Dream 自动整理' : '') + '">' + k.toUpperCase() + '</button>'
      }).join('') + '</div><input id="mem-q" placeholder="搜索条目…" value="' + esc(state.q) + '" style="max-width:320px"></div>' +
      (state.file === 'core' ? '<div style="font-size:11px;color:#9aa0aa;line-height:1.7;margin:-2px 0 10px">CORE 不会被 Dream 自动压缩或删除，只有你能修改。适合放身份、稳定偏好和底线。</div>' : '') +
      '<div class="mem-add"><input id="mem-new" placeholder="添加一条' + state.file.toUpperCase() + '记忆' + (state.file === 'memory' && state.project ? '（' + esc(state.project) + ' 模块）' : '') + '，回车保存">' +
      '<button data-mem-act="add">添加</button></div>' +
      '<div class="mem-list">' + (list.length ? list.map(function (x) {
        return '<div class="mem-row"><div class="body"><div class="txt">' + esc(x.text) + '</div>' +
          '<div class="meta"><span>id ' + esc(x.id) + '</span></div></div>' +
          '<div class="acts">' + (state.file !== 'core' ? '<button data-mem-act="promote" data-target="' + esc(x.id) + '" data-text="' + esc(x.text) + '">设为核心</button>' : '') +
          '<button data-mem-act="edit" data-target="' + esc(x.id) + '" data-text="' + esc(x.text) + '">编辑</button>' +
          '<button class="danger" data-mem-act="del" data-target="' + esc(x.id) + '">删除</button></div></div>'
      }).join('') : '<div class="mem-empty">这一栏还没有条目</div>') + '</div>'
  }

  function bindBody() {
    var el = document.getElementById('mem-body')
    if (!el) return
    el.querySelectorAll('[data-mem-file]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.file = b.getAttribute('data-mem-file'); state.q = ''; render()
      })
    })
    var q = document.getElementById('mem-q')
    if (q) q.addEventListener('input', function () {
      state.q = this.value.trim()
      var body = document.getElementById('mem-body')
      var fallback = document.createElement('div')
      fallback.innerHTML = bodyHtml()
      var keep = document.getElementById('mem-q')
      var pos = keep ? keep.selectionStart : null
      body.innerHTML = fallback.innerHTML
      bindBody()
      var nq = document.getElementById('mem-q')
      if (nq) { nq.focus(); if (pos != null) { try { nq.setSelectionRange(pos, pos) } catch (e) { } } }
    })
    var add = document.getElementById('mem-new')
    if (add) add.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); doAdd() }
    })
  }

  function doAdd() {
    var inp = document.getElementById('mem-new')
    var text = inp ? inp.value.trim() : ''
    if (!text) return
    api('/api/memory/entry', 'POST', { file: state.file, text: text, project: state.project }).then(function (r) {
      showToast(r.message || '已添加')
      load()
    }).catch(function (e) { showToast('添加失败: ' + e.message) })
  }

  function load() {
    var tok = PAGE_TOKEN
    api('/api/memory/modules').then(function (mods) {
      if (!isPageToken(tok)) return
      state.modules = mods || { modules: [] }
      // 项目可能已被删除/改名：校验，避免选中一个不存在的模块
      var ids = ((state.modules && state.modules.modules) || []).map(function (m) { return m.id })
      if (state.project && ids.indexOf(state.project) < 0) {
        state.project = ''
        try { localStorage.setItem('mem-project', '') } catch (e) {}
      }
      return api('/api/memory?project=' + encodeURIComponent(state.project)).then(function (d) {
        if (!isPageToken(tok)) return
        state.data = d
        render()
      })
    }).catch(function (e) {
      if (!isPageToken(tok)) return
      var el = contentEl()
      if (el) el.innerHTML = '<div class="page-wrap mem-page"><div class="mem-empty">加载失败: ' + esc(e.message) + '</div></div>'
    })
  }

  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-mem-act]')
    if (!t) return
    var act = t.getAttribute('data-mem-act')
    if (act === 'dream') {
      document.getElementById('mem-menu').classList.remove('open')
      showToast('正在整理记忆，请稍候…')
      api('/api/memory/dream', 'POST', { project: state.project }).then(function (r) { showToast(r.message || '整理完成'); load() })
        .catch(function (e) { showToast('整理失败: ' + e.message) })
    } else if (act === 'consolidate') {
      document.getElementById('mem-menu').classList.remove('open')
      showToast('正在归档会话…')
      api('/api/memory/consolidate', 'POST', { project: state.project }).then(function (r) { showToast('已归档 ' + (r.changed || 0) + ' 个会话'); load() })
        .catch(function (e) { showToast('归档失败: ' + e.message) })
    } else if (act === 'atlas') {
      document.getElementById('mem-menu').classList.remove('open')
      api('/api/memory/atlas', 'POST').then(function (r) { showToast(r.changed ? '知识目录已更新' : '知识目录已是最新'); load() })
        .catch(function (e) { showToast('重建失败: ' + e.message) })
    } else if (act === 'add') {
      doAdd()
    } else if (act === 'edit') {
      var old = t.getAttribute('data-text') || ''
      uiPrompt('修改这条记忆', old).then(function (text) {
        if (!text || !text.trim() || text.trim() === old) return
        api('/api/memory/entry', 'PUT', { file: state.file, target: t.getAttribute('data-target'), text: text.trim(), project: state.project }).then(function (r) {
          showToast(r.message || '已保存'); load()
        }).catch(function (e) { showToast('保存失败: ' + e.message) })
      })
    } else if (act === 'promote') {
      var ptext = t.getAttribute('data-text') || ''
      var ptarget = t.getAttribute('data-target')
      var psource = state.file
      api('/api/memory/entry', 'POST', { file: 'core', text: ptext, project: state.project }).then(function (r) {
        if (!r.ok && String(r.message || '').indexOf('已存在') < 0) { showToast(r.message || '设为核心失败'); return }
        return api('/api/memory/entry', 'DELETE', { file: psource, target: ptarget, project: state.project }).then(function (d) {
          showToast('已设为核心' + (d.ok ? '' : '（原条目移除失败）'))
          load()
        })
      }).catch(function (e) { showToast('设为核心失败: ' + e.message) })
    } else if (act === 'del') {
      if (!confirm('删除这条记忆？（会进入归档，可恢复）')) return
      api('/api/memory/entry', 'DELETE', { file: state.file, target: t.getAttribute('data-target'), project: state.project }).then(function (r) {
        showToast(r.message || '已删除'); load()
      }).catch(function (e) { showToast('删除失败: ' + e.message) })
    } else if (act === 'restore') {
      api('/api/memory/archive/restore', 'POST', { id: t.getAttribute('data-id'), project: state.project }).then(function (r) {
        showToast(r.message || '已恢复'); load()
      }).catch(function (e) { showToast('恢复失败: ' + e.message) })
    } else if (act === 'save-files') {
      var jobs = ['core', 'soul', 'user', 'memory'].map(function (k) {
        var box = document.getElementById('mem-f-' + k)
        return api('/api/memory/file', 'PUT', { file: k, content: box ? box.value : '', project: state.project })
      })
      Promise.all(jobs).then(function () { showToast('记忆文件已保存'); load() })
        .catch(function (e) { showToast('保存失败: ' + e.message) })
    }
  })

  window.renderMemoryView = function () {
    injectStyle()
    state.tab = 'entries'; state.q = ''
    try { state.project = localStorage.getItem('mem-project') || '' } catch (e) { state.project = '' }
    render()
    load()
  }
})()
