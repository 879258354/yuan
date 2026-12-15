/* ===== 上下文记录：当前对话的记录列表（查看 / 搜索 / 跳转 / 回滚） ===== */
/* 依赖 index.html 全局：CH / CT / currentSessionId / currentTitle / kernelMap /
   saveCurrentSession / renderChat / focusChat / closeOverlay / openModule /
   OVERLAY_ID / contentEl / esc / api / showToast / I */
(function () {
  var STYLE_ID = 'records-page-style'
  var state = { q: '' }

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return
    var css = `
    .rec-page{max-width:900px}
    .rec-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:12px;flex-wrap:wrap}
    .rec-head h2{font-size:18px;color:#fafafa;font-weight:600;margin:0}
    .rec-sub{font-size:11px;color:#8a8f98;margin-top:4px}
    .rec-tools{display:flex;gap:8px;align-items:center}
    .rec-q{flex:1;min-width:160px;max-width:340px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.12);border-radius:8px;padding:7px 11px;color:#e4e6eb;font-size:12px;outline:none;font-family:inherit}
    .rec-q:focus{border-color:rgba(255,255,255,.24)}
    .rec-btn{background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);color:#e4e6eb;padding:6px 12px;border-radius:8px;font-size:12px;cursor:pointer;font-family:inherit;white-space:nowrap}
    .rec-btn:hover{background:rgba(255,255,255,.12)}
    .rec-btn.warn{border-color:rgba(248,113,113,.35);color:#fca5a5}
    .rec-btn.warn:hover{background:rgba(248,113,113,.12)}
    .rec-btn.primary{background:#7c3aed;border-color:#7c3aed;color:#fff}
    .rec-btn.primary:hover{background:#6d28d9}
    .rec-hint{font-size:11px;color:#8a8f98;line-height:1.7;padding:8px 11px;border-radius:8px;background:rgba(124,58,237,.08);border:1px solid rgba(124,58,237,.18);margin-bottom:14px}
    .rec-list{display:flex;flex-direction:column;gap:8px}
    .rec-empty{padding:40px 0;text-align:center;color:#8a8f98;font-size:13px}
    .rec-item{background:rgba(255,255,255,.035);border:1px solid rgba(255,255,255,.09);border-radius:10px;padding:10px 12px}
    .rec-item:hover{border-color:rgba(255,255,255,.18)}
    .rec-item-top{display:flex;align-items:center;gap:8px;margin-bottom:6px}
    .rec-idx{font-size:10px;color:#8a8f98;font-variant-numeric:tabular-nums}
    .rec-role{font-size:10px;padding:1px 7px;border-radius:99px;line-height:1.5}
    .rec-role.u{background:rgba(59,130,246,.16);color:#93c5fd}
    .rec-role.a{background:rgba(167,139,250,.16);color:#c4b5fd}
    .rec-text{font-size:12.5px;color:#d7dae0;line-height:1.6;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .rec-text .muted{color:#8a8f98}
    .rec-acts{display:flex;gap:6px;margin-top:8px}
    .rec-acts .rec-btn{font-size:11px;padding:4px 10px}
    @keyframes recflash{0%,100%{background:rgba(255,255,255,.035)}25%,60%{background:rgba(124,58,237,.28);border-color:rgba(167,139,250,.6)}}
    .msg.rec-flash{animation:recflash 1.8s ease}
    `
    var st = document.createElement('style')
    st.id = STYLE_ID
    st.textContent = css
    document.head.appendChild(st)
  }

  // 把 CH 翻译成「记录」（turn = 用户问题 + 元回复），anchor 是聊天里可定位的 data-idx
  function buildRecords() {
    var recs = []
    for (var i = 0; i < CH.length; i++) {
      var m = CH[i]
      if (!m) continue
      if (m.role === 'assistant') {
        var u = (i > 0 && CH[i - 1] && CH[i - 1].role === 'user') ? i - 1 : -1
        recs.push({
          kind: 'turn', userIdx: u >= 0 ? u : i, asstIdx: i, anchor: i,
          question: u >= 0 ? (CH[u].text || '') : '',
          answer: m.text || '', streaming: !!m.streaming
        })
      } else {
        // 没有对应回复的孤立用户消息（还没回 / 已被截断）
        if (!(CH[i + 1] && CH[i + 1].role === 'assistant')) {
          recs.push({ kind: 'user', userIdx: i, asstIdx: -1, anchor: i, question: m.text || '', answer: '', streaming: !!m.streaming })
        }
      }
    }
    return recs
  }

  function preview(s, n) { return esc(String(s || '').slice(0, n)) }

  function renderSub() {
    var s = document.getElementById('rec-sub')
    if (!s) return
    if (currentSessionId && CH.length) {
      s.textContent = '当前对话 · ' + (currentTitle || currentSessionId) + ' · 共 ' + CH.length + ' 条消息 · ' + buildRecords().length + ' 条记录'
    } else {
      s.textContent = '还没有对话记录，先去聊两句'
    }
  }

  function renderList() {
    var box = document.getElementById('rec-list')
    if (!box) return
    var has = !!(currentSessionId && CH.length)
    if (!has) { box.innerHTML = '<div class="rec-empty">暂无记录——去对话页发条消息吧</div>'; return }
    var all = buildRecords()
    var q = state.q.trim().toLowerCase()
    var recs = q ? all.filter(function (r) { return (r.question + ' ' + r.answer).toLowerCase().indexOf(q) >= 0 }) : all
    if (!recs.length) { box.innerHTML = '<div class="rec-empty">没有匹配「' + esc(state.q) + '」的记录</div>'; return }
    var h = ''
    recs.forEach(function (r) {
      h += '<div class="rec-item">'
      h += '<div class="rec-item-top"><span class="rec-idx">#' + (r.anchor + 1) + '</span><span class="rec-role u">用户</span>'
      if (r.kind === 'turn') h += '<span class="rec-role a">元</span>'
      if (r.streaming) h += '<span class="rec-role a">生成中…</span>'
      h += '</div>'
      h += '<div class="rec-text" title="' + esc(String(r.question || '')) + '">' + preview(r.question, 120) + '</div>'
      h += '<div class="rec-acts">'
      h += '<button class="rec-btn" onclick="recJump(' + r.anchor + ')">跳转</button>'
      h += '<button class="rec-btn warn" onclick="recRollback(' + r.anchor + ')">回滚到此处</button>'
      h += '</div></div>'
    })
    box.innerHTML = h
  }

  function renderShell() {
    var el = contentEl()
    if (!el) return
    el.innerHTML =
      '<div class="page-wrap rec-page">' +
      '<div class="rec-head"><div><h2>上下文记录</h2><div class="rec-sub" id="rec-sub"></div></div>' +
      '<div class="rec-tools"><input id="rec-q" class="rec-q" placeholder="搜索记录（/ 聚焦）" autocomplete="off" spellcheck="false">' +
      '<button class="rec-btn primary" id="rec-back" title="回到对话">回到对话</button></div></div>' +
      '<div class="rec-list" id="rec-list"></div>' +
      '</div>'
    var q = document.getElementById('rec-q')
    if (q) { q.value = state.q; q.addEventListener('input', function () { state.q = q.value; renderList() }) }
    var back = document.getElementById('rec-back')
    if (back) back.addEventListener('click', function () { focusChat() })
    renderSub()
    renderList()
  }

  // 跳转：回到聊天，滚动到 anchor 对应的消息并闪烁定位
  window.recJump = function (anchor) {
    if (typeof closeOverlay === 'function') closeOverlay()
    setTimeout(function () {
      var el = document.querySelector('.msg[data-idx="' + anchor + '"]')
      if (!el && CH[anchor] && CH[anchor].role === 'user' && CH[anchor + 1]) {
        el = document.querySelector('.msg[data-idx="' + (anchor + 1) + '"]')
      }
      if (!el) { showToast('找不到这条消息（可能已被截断）'); return }
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      el.classList.remove('rec-flash')
      void el.offsetWidth
      el.classList.add('rec-flash')
      setTimeout(function () { el.classList.remove('rec-flash') }, 1900)
    }, 60)
  }

  // 回滚到 anchor（保留 [0..anchor] 共 anchor+1 条）：截内核会话 + 截显示 + 落盘
  window.recRollback = function (anchor) {
    if (!currentSessionId || !CH.length) { showToast('还没有对话'); return }
    var last = CH[CH.length - 1]
    if (last && last.streaming) { showToast('回复还在生成中，先停掉再回滚'); return }
    var keep = anchor + 1
    if (keep >= CH.length) { showToast('已经是最后一条，无需回滚'); return }
    var removed = CH.length - keep
    if (!confirm('回滚到第 ' + keep + ' 条记录？\n\n后续 ' + removed + ' 条消息将被移除，模型下一轮也不会再看到这些内容。')) return
    var kid = (typeof kernelMap === 'function') ? kernelMap()[currentSessionId] : null
    var p = kid
      ? api('/kernel/sessions/' + kid + '/truncate', 'POST', { keep: keep }).then(function () { return true }).catch(function () { return false })
      : Promise.resolve(false)
    p.then(function (kernelOk) {
      CH.length = keep
      CT.length = keep
      if (typeof renderChat === 'function') renderChat()
      if (typeof saveCurrentSession === 'function') saveCurrentSession()
      if (OVERLAY_ID === 'records') { renderSub(); renderList() }
      showToast(kernelOk
        ? '已回滚到第 ' + keep + ' 条，后续 ' + removed + ' 条已移除（模型也已忘掉）'
        : '已回滚显示（后续 ' + removed + ' 条已移除；未找到内核会话，仅显示回滚）')
    })
  }

  window.renderRecordsView = function () {
    injectStyle()
    state.q = ''
    renderShell()
  }

  // 记录页里按 / 聚焦搜索框
  document.addEventListener('keydown', function (e) {
    if (OVERLAY_ID !== 'records') return
    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      var t = e.target
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      var q = document.getElementById('rec-q')
      if (q) { e.preventDefault(); q.focus() }
    }
  })
})()
