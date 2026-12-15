/* ===== 阅读器：epub(epub.js) / pdf(pdf.js) / txt 直读
   划词摘录 · 问 AI · 一键沉淀知识库 · 进度记忆 ===== */
(function () {
  var STYLE_ID = 'rd-style'
  var state = { book: null, excerpts: [], rendition: null, pdfDoc: null, pdfPage: 1, selText: '', saveTick: 0 }

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return
    var css = `
    .rd-ov{position:fixed;inset:0;z-index:800;background:linear-gradient(180deg,#12151c,#0e1015);display:none;flex-direction:column}
    .rd-ov.show{display:flex}
    .rd-hd{display:flex;align-items:center;gap:10px;padding:9px 14px;border-bottom:none;flex-shrink:0;background:linear-gradient(180deg,rgba(255,255,255,.04),rgba(255,255,255,0))}
    .rd-hd .t{font-size:14px;color:#fafafa;font-weight:600;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .rd-hd .a{font-size:11px;color:#8a8f98;flex-shrink:0}
    .rd-btn{padding:6px 11px;border-radius:8px;border:1px solid rgba(255,255,255,.09);background:rgba(255,255,255,.04);color:#c5c9d1;font-size:11px;cursor:pointer;font-family:inherit;white-space:nowrap}
    .rd-btn:hover{border-color:rgba(255,255,255,.18);color:#fafafa}
    .rd-btn.on{background:rgba(109,40,217,.22);border-color:rgba(109,40,217,.55);color:#a78bfa}
    .rd-btn.primary{background:#fafafa;color:#0e1015;border-color:#fafafa}
    .rd-btn.cancel{background:rgba(127,29,29,.2);border-color:rgba(127,29,29,.55);color:#fca5a5}
    .rd-btn.cancel:hover{background:rgba(127,29,29,.34);border-color:#ef4444;color:#fff}
    .rd-body{flex:1;display:flex;min-height:0}
    .rd-stage{flex:1;min-width:0;position:relative;overflow:hidden;background:linear-gradient(180deg,#12151c,#0e1015)}
    .rd-view{position:absolute;inset:0;overflow-y:auto}
    .rd-txt{padding:40px 4% 80px;font-size:16px;line-height:2;color:#e4e6eb;white-space:pre-wrap;max-width:none;margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
    .rd-txt.sepia{color:#5b4636}
    .rd-view.light{background:#f5f0e6}
    .rd-view.light .rd-txt{color:#3d3225}
    .rd-side{width:280px;flex-shrink:0;border-left:none;background:linear-gradient(180deg,rgba(255,255,255,.035),rgba(255,255,255,.01));display:flex;flex-direction:column}
    .rd-side.hide{display:none}
    .rd-pdfpage{position:relative;flex:0 0 auto;background:#fff;box-shadow:0 4px 24px rgba(0,0,0,.5);border-radius:4px;overflow:hidden}
    .rd-pdfpage canvas{display:block;width:100%;height:100%}
    .textLayer{position:absolute;left:0;top:0;overflow:hidden;line-height:1;text-size-adjust:none;forced-color-adjust:none;transform-origin:0 0;caret-color:CanvasText;z-index:2}
    .textLayer span,.textLayer br{color:transparent;position:absolute;white-space:pre;cursor:text;transform-origin:0% 0%}
    .textLayer .markedContent{display:contents}
    .textLayer ::selection{background:rgba(109,40,217,.35)}
    .rd-tabs{display:flex;border-bottom:1px solid rgba(255,255,255,.06);flex-shrink:0}
    .rd-tab{flex:1;padding:9px;text-align:center;font-size:11px;color:#9aa0aa;cursor:pointer;border-bottom:2px solid transparent}
    .rd-tab.on{color:#fafafa;border-color:#6d28d9}
    .rd-pane{flex:1;overflow-y:auto;padding:12px;display:none}
    .rd-pane.on{display:block}
    .rd-sec{font-size:10px;color:#8a8f98;letter-spacing:.6px;margin:4px 0 8px}
    .rd-sel{background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.07);border-radius:10px;padding:10px;margin-bottom:10px;font-size:11px;color:#c5c9d1;line-height:1.7;max-height:140px;overflow-y:auto}
    .rd-sel-t{font-size:10px;color:#a78bfa;letter-spacing:.6px;margin-bottom:6px;font-weight:600}
    .rd-sel-btns{display:flex;gap:6px;margin-bottom:10px}
    .rd-sel-btns .rd-btn{flex:1;text-align:center}
    .rd-x{padding:10px;border:1px solid rgba(255,255,255,.06);border-radius:10px;margin-bottom:8px;font-size:12px;color:#e4e6eb;line-height:1.7;background:rgba(255,255,255,.025)}
    .rd-x .t{cursor:pointer;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
    .rd-x.open .t{-webkit-line-clamp:unset;overflow:visible}
    .rd-x .n{font-size:10px;color:#8a8f98;margin-top:6px}
    .rd-x .d{font-size:10px;color:#666a74;cursor:pointer;float:right}
    .rd-x .d:hover{color:#f87171}
    .rd-qa-sel{font-size:11px;color:#9aa0aa;line-height:1.6;margin-bottom:6px;padding-left:8px;border-left:2px solid rgba(255,255,255,.16)}
    .rd-qa-a{font-size:12px;color:#e4e6eb;line-height:1.8;white-space:pre-wrap}
    .rd-qa-item{border-bottom:1px solid rgba(255,255,255,.05);padding:8px 0;margin-bottom:8px}
    .rd-toc{position:absolute;left:0;top:0;bottom:0;width:230px;background:rgba(22,24,30,.97);border-right:1px solid rgba(255,255,255,.08);z-index:20;display:none;flex-direction:column;backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px)}
    .rd-toc.show{display:flex}
    .rd-toc-h{font-size:11px;color:#c5c9d1;padding:10px 12px;border-bottom:1px solid rgba(255,255,255,.06);flex-shrink:0}
    .rd-toc-l{overflow-y:auto;flex:1;padding:6px}
    .rd-toc-i{display:block;width:100%;text-align:left;background:none;border:none;color:#d7dbe2;font-size:12px;padding:6px 9px;border-radius:6px;cursor:pointer;font-family:inherit;line-height:1.5}
    .rd-toc-i:hover{background:rgba(255,255,255,.08);color:#fff}
    .rd-toc-i.on{color:#a78bfa;background:rgba(167,139,250,.10)}
    .rd-qa{display:flex;gap:6px;align-items:center;margin-bottom:10px}
    .rd-qa input{flex:1;padding:8px 10px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);border-radius:8px;color:#fafafa;font-size:12px;outline:none;font-family:inherit}
    .rd-qa input:focus{border-color:rgba(255,255,255,.16)}
    .rd-ans{font-size:12px;color:#e4e6eb;line-height:1.8;white-space:pre-wrap}
    .rd-ocr-sel{position:absolute;border:1px solid #a78bfa;background:rgba(167,139,250,.08);box-shadow:0 0 0 9999px rgba(0,0,0,.45);z-index:6;pointer-events:none}
    .rd-ocr-sel i{position:absolute;width:7px;height:7px;background:#a78bfa;border-radius:1px;box-shadow:0 0 0 1px #242730}
    .rd-ocr-sel i:nth-child(1){left:-4px;top:-4px}
    .rd-ocr-sel i:nth-child(2){right:-4px;top:-4px}
    .rd-ocr-sel i:nth-child(3){left:-4px;bottom:-4px}
    .rd-ocr-sel i:nth-child(4){right:-4px;bottom:-4px}
    .rd-ocr-size{position:absolute;right:0;bottom:-19px;background:rgba(24,26,33,.96);border:1px solid rgba(255,255,255,.1);color:#c4b5fd;font-size:10px;line-height:1;padding:3px 6px;border-radius:4px;white-space:nowrap}
    .rd-ocr-acts{position:absolute;display:flex;gap:4px;background:rgba(24,26,33,.96);border:1px solid rgba(255,255,255,.1);border-radius:8px;padding:4px;z-index:9;box-shadow:0 6px 20px rgba(0,0,0,.5)}
    .rd-ocr-acts button{background:none;border:none;color:#e4e6eb;font-size:11px;font-family:inherit;padding:5px 10px;border-radius:5px;cursor:pointer}
    .rd-ocr-acts button:hover{background:rgba(255,255,255,.08);color:#fafafa}
    .rd-ocr-acts button[data-ocr="go"]{background:#6d28d9;color:#fff}
    .rd-ocr-acts button[data-ocr="go"]:hover{background:#7c3aed}
    .rd-ocr-tip{position:absolute;left:50%;top:12px;transform:translateX(-50%);background:rgba(24,26,33,.96);border:1px solid rgba(109,40,217,.5);color:#c4b5fd;font-size:11px;padding:6px 12px;border-radius:8px;z-index:8;white-space:nowrap}
    .rd-empty{padding:40px 10px;text-align:center;color:#666a74;font-size:11px;line-height:1.9}
    .rd-bar{display:flex;align-items:center;gap:8px;padding:7px 14px;border-top:none;background:linear-gradient(180deg,rgba(255,255,255,.03),rgba(255,255,255,0));flex-shrink:0;font-size:11px;color:#8a8f98}
    .rd-prog{flex:1;height:3px;background:rgba(255,255,255,.08);border-radius:2px;overflow:hidden;cursor:pointer}
    .rd-prog i{display:block;height:100%;background:#6d28d9}
    .rd-pop{position:absolute;z-index:810;background:rgba(26,28,35,.97);border:1px solid rgba(255,255,255,.09);border-radius:10px;padding:5px;display:none;gap:3px;box-shadow:0 8px 24px rgba(0,0,0,.5);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px)}
    .rd-pop.show{display:flex}
    .rd-pop button{background:transparent;border:none;color:#c5c9d1;font-size:11px;padding:6px 9px;border-radius:6px;cursor:pointer;font-family:inherit;white-space:nowrap}
    .rd-pop button:hover{background:rgba(255,255,255,.08);color:#fafafa}
    .rd-prefs{position:absolute;top:52px;right:12px;z-index:40;width:274px;background:rgba(26,28,35,.92);border:1px solid rgba(255,255,255,.09);border-radius:14px;padding:13px;box-shadow:0 14px 40px rgba(0,0,0,.6);display:none;backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px)}
    .rd-prefs.show{display:block}
    .rd-prefs .row{margin-bottom:13px}
    .rd-prefs .row:last-child{margin-bottom:2px}
    .rd-note{font-size:10px;color:#a78bfa;line-height:1.6;background:rgba(109,40,217,.14);border:1px solid rgba(109,40,217,.3);border-radius:8px;padding:8px 10px;margin-bottom:12px}
    .rd-prefs .lab{font-size:10px;color:#9aa0aa;letter-spacing:.5px;margin-bottom:7px;display:flex;justify-content:space-between}
    .rd-swatches{display:flex;gap:8px}
    .rd-sw{width:28px;height:28px;border-radius:8px;border:2px solid rgba(255,255,255,.12);cursor:pointer;box-shadow:inset 0 0 0 1px rgba(255,255,255,.06)}
    .rd-sw.on{border-color:#a78bfa}
    .rd-fchips{display:flex;gap:6px;flex-wrap:wrap}
    .rd-fchip{padding:5px 10px;border:1px solid rgba(255,255,255,.09);border-radius:7px;background:rgba(255,255,255,.04);color:#c5c9d1;font-size:11px;cursor:pointer;font-family:inherit}
    .rd-fchip.on{border-color:rgba(109,40,217,.55);background:rgba(109,40,217,.22);color:#a78bfa}
    .rd-size{display:flex;align-items:center;gap:8px}
    .rd-size input[type=range]{flex:1;accent-color:#6d28d9}
    .rd-size .rd-btn{width:28px;padding:4px 0;text-align:center}
    `
    var st = document.createElement('style')
    st.id = STYLE_ID
    st.textContent = css
    document.head.appendChild(st)
  }

  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') }
  function flattenOutline(outline, depth) {
    if (!outline || !outline.length) return []
    var out = []
    outline.forEach(function (it) {
      out.push({ label: String(it.title || '').slice(0, 40) })
      if (it.items && it.items.length && (depth || 0) < 2) out = out.concat(flattenOutline(it.items, (depth || 0) + 1))
    })
    return out.slice(0, 60)
  }

  // PDF 大纲 → 带页码的目录（dest 可能是命名目标或 [Ref, ...]）
  function destPage(doc, dest) {
    return Promise.resolve(typeof dest === 'string' ? doc.getDestination(dest) : dest).then(function (d) {
      if (!Array.isArray(d) || !d.length) return 0
      var ref = d[0]
      if (ref && typeof ref === 'object') return doc.getPageIndex(ref).then(function (i) { return i + 1 }).catch(function () { return 0 })
      if (typeof ref === 'number') return ref + 1
      return 0
    }).catch(function () { return 0 })
  }
  function outlineToToc(doc, outline, depth, out) {
    out = out || []
    var i = 0
    function step() {
      if (i >= outline.length || out.length >= 120) return Promise.resolve(out)
      var it = outline[i++]
      return destPage(doc, it.dest).then(function (page) {
        var label = String(it.title || '').slice(0, 60)
        if (label) {
          var node = { label: label }
          if (page) node.page = page
          out.push(node)
        }
        if (it.items && it.items.length && (depth || 0) < 2) {
          return outlineToToc(doc, it.items, (depth || 0) + 1, out).then(step)
        }
        return step()
      })
    }
    return step()
  }

  window.openReader = function (bookId) {
    injectStyle()
    // 彻底清掉上一本书的阅读状态，防止目录跳转/翻页误用到旧书的 rendition 或 pdfDoc
    var oldOv = document.getElementById('rd-ov')
    if (oldOv) oldOv.remove()
    if (state.rendition) { try { state.rendition.destroy() } catch (e) {} }
    if (state.pdfDoc) { try { state.pdfDoc.destroy() } catch (e) {} }
    state.rendition = null
    state.pdfDoc = null
    state.pdfjsLib = null
    state.pdfPage = 1
    state.selText = ''
    state.askAbort = null
    state.saveTick = 0
    state.book = null
    state.pdfNoText = false
    state.scanWarned = false
    state.ocrBlockClick = false
    state.scanMode = false
    state.ocr = null
    api('/api/books/' + encodeURIComponent(bookId)).then(function (d) {
      state.book = d
      state.excerpts = d.excerpts || []
      renderShell()
      renderExcerpts()
      loadContent()
    }).catch(function (e) { showToast('打开失败: ' + e.message) })
  }

  function renderShell() {
    var b = state.book
    var old = document.getElementById('rd-ov')
    if (old) old.remove()
    var ov = document.createElement('div')
    ov.className = 'rd-ov show'
    ov.id = 'rd-ov'
    ov.innerHTML =
      '<div class="rd-hd"><span class="t">' + esc(b.title) + '</span><span class="a">' + esc(b.author || '') + '</span>' +
      '<button class="rd-btn" id="rd-side-btn" title="显示 / 隐藏摘录 / AI 侧栏">侧栏</button>' +
      '<button class="rd-btn" id="rd-font" title="阅读设置（背景 / 字体 / 字号）">Aa</button>' +
      '<button class="rd-btn" id="rd-toc-btn">目录</button>' +
      '<button class="rd-btn" id="rd-summary" title="让元通读全文，提炼要点写入知识库和长期记忆">让元精读</button>' +
      '<button class="rd-btn" id="rd-prev">‹</button><button class="rd-btn" id="rd-next">›</button>' +
      '<button class="rd-btn" id="rd-close">关闭</button></div>' +
      prefsHtml() +
      '<div class="rd-body"><div class="rd-stage" id="rd-stage"><div class="rd-view" id="rd-view"></div>' +
      '<div class="rd-toc" id="rd-toc"><div class="rd-toc-h">目录</div><div class="rd-toc-l" id="rd-toc-list"></div></div>' +
      '<div class="rd-pop" id="rd-pop"><button data-rd="save">存摘录</button><button data-rd="ai">问 AI</button><button data-rd="kb">存入知识库</button></div></div>' +
      '<div class="rd-side"><div class="rd-tabs"><div class="rd-tab on" data-tab="excerpts">摘录</div><div class="rd-tab" data-tab="ai">问 AI</div></div>' +
      '<div class="rd-pane on" id="rd-pane-excerpts"><div class="rd-sec">划词后可用浮窗保存</div><div id="rd-excerpts"></div></div>' +
      '<div class="rd-pane" id="rd-pane-ai"><div class="rd-sel" id="rd-sel">未选中文字——先在正文划词，再提问</div>' +
      '<div class="rd-sel-btns" id="rd-sel-btns" style="display:none"><button class="rd-btn" id="rd-save-sel">存摘录</button><button class="rd-btn" id="rd-kb-sel">存入知识库</button><button class="rd-btn" id="rd-clear-sel">删除选中</button></div>' +
      '<div class="rd-qa"><input id="rd-q" placeholder="就选中内容提问…"><button class="rd-btn primary" id="rd-ask">问</button><button class="rd-btn cancel" id="rd-cancel" style="display:none" title="停止生成">取消</button></div>' +
      '<div class="rd-ans" id="rd-ans"></div></div></div></div>' +
      '<div class="rd-bar"><span id="rd-pct">' + (b.progress.percent || 0) + '%</span><div class="rd-prog" id="rd-prog"><i style="width:' + (b.progress.percent || 0) + '%"></i></div><span id="rd-chap"></span></div>'
    document.body.appendChild(ov)
    ov.querySelector('#rd-close').onclick = closeReader
    ov.querySelector('#rd-font').onclick = function () {
      var p = document.getElementById('rd-prefs')
      if (p) p.classList.toggle('show')
    }
    ov.querySelector('#rd-toc-btn').onclick = function () {
      var t = document.getElementById('rd-toc')
      if (t) t.classList.toggle('show')
    }
    ov.querySelector('#rd-summary').onclick = genSummary
    ov.querySelector('#rd-side-btn').onclick = function () {
      prefs.side = prefs.side === false
      savePrefs()
      applyPrefs()
      if (state.pdfDoc) setTimeout(function () { renderPdfPage(state.pdfPage) }, 30)
    }
    ov.querySelector('#rd-prev').onclick = function () { navPage(-1) }
    ov.querySelector('#rd-next').onclick = function () { navPage(1) }
    // PDF：左键下一页，右键上一页（有选区时不翻页）
    var stageEl = ov.querySelector('#rd-stage')
    stageEl.addEventListener('click', function (e) {
      if (!state.pdfDoc || !state.book || state.book.format !== 'pdf') return
      if (state.ocrBlockClick) return
      if (e.target.closest('#rd-toc, #rd-pop, #rd-prefs, .rd-ocr-acts, .rd-ocr-sel')) return
      var sel = window.getSelection()
      if (sel && String(sel).trim()) return
      navPage(1)
    })
    stageEl.addEventListener('contextmenu', function (e) {
      if (!state.pdfDoc || !state.book || state.book.format !== 'pdf') return
      if (e.target.closest('#rd-toc, #rd-pop, #rd-prefs, .rd-ocr-acts, .rd-ocr-sel')) return
      e.preventDefault()
      navPage(-1)
    })
    // 扫描版 PDF：长按（或直接拖拽）圈选区域 → OCR 取字
    stageEl.addEventListener('mousedown', onPdfDown)
    ov.querySelector('#rd-ask').onclick = askAI
    ov.querySelector('#rd-save-sel').onclick = function () { onSelAction('save') }
    ov.querySelector('#rd-kb-sel').onclick = function () { onSelAction('kb') }
    ov.querySelector('#rd-clear-sel').onclick = clearSel
    ov.querySelector('#rd-q').addEventListener('keydown', function (e) { if (e.key === 'Enter') askAI() })
    ov.querySelectorAll('.rd-tab').forEach(function (t) {
      t.onclick = function () {
        ov.querySelectorAll('.rd-tab').forEach(function (x) { x.classList.remove('on') })
        t.classList.add('on')
        ov.querySelectorAll('.rd-pane').forEach(function (p) { p.classList.remove('on') })
        document.getElementById('rd-pane-' + t.getAttribute('data-tab')).classList.add('on')
        if (t.getAttribute('data-tab') === 'ai') renderSel()
      }
    })
    ov.querySelector('#rd-pop').querySelectorAll('button').forEach(function (btn) {
      btn.onclick = function () { onSelAction(btn.getAttribute('data-rd')) }
    })
    var viewEl = document.getElementById('rd-stage')
    if (viewEl) viewEl.addEventListener('mouseup', onSelection)
    document.addEventListener('keydown', onKey)
    state.saveTick = 0
    applyPrefs()
    bindPrefs()
  }

  function closeReader() {
    saveProgress(true)
    if (state.askAbort) { try { state.askAbort.abort() } catch (e) {} ; state.askAbort = null }
    var viewEl = document.getElementById('rd-stage')
    if (viewEl) viewEl.removeEventListener('mouseup', onSelection)
    document.removeEventListener('mousemove', onPdfMove)
    document.removeEventListener('mouseup', onPdfUp)
    document.removeEventListener('keydown', onKey)
    var ov = document.getElementById('rd-ov')
    if (ov) ov.remove()
    if (state.rendition) { try { state.rendition.destroy() } catch (e) {} ; state.rendition = null }
    if (window.__bkReload) window.__bkReload()
  }

  /* ---------- 内容加载 ---------- */
  function loadContent() {
    var b = state.book
    var view = document.getElementById('rd-view')
    var loc = b.progress.location
    renderToc(b.toc || [])
    if (b.format === 'url' || b.source.type === 'url') {
      var u = b.source.url || ''
      view.innerHTML = '<div class="rd-empty">📖 在线阅读源<br>' + esc(u || '未填写网址，也没有电子书文件') + '<br><br>' +
        (u ? '<button class="rd-btn" id="rd-open-url">在新窗口打开</button> ' : '') +
        '<button class="rd-btn primary" id="rd-import">导入本地文件</button></div>'
      var ob = document.getElementById('rd-open-url')
      if (ob) ob.onclick = function () { window.open(u) }
      document.getElementById('rd-import').onclick = function () { pickFileIntoBook(b) }
      return
    }
    if (!b.source.path) {
      view.innerHTML = '<div class="rd-empty">这本书还没有电子书文件<br><br><button class="rd-btn primary" id="rd-import">导入本地文件</button></div>'
      document.getElementById('rd-import').onclick = function () { pickFileIntoBook(b) }
      return
    }
    if (b.format === 'txt' || b.format === 'md') {
      loadText()
    } else if (b.format === 'pdf') {
      loadPdf()
    } else if (b.format === 'epub') {
      loadEpub(loc)
    }
  }

  /* ---------- 目录 ---------- */
  function renderToc(items) {
    var box = document.getElementById('rd-toc-list')
    if (!box) return
    if (!items || !items.length) { box.innerHTML = '<div class="rd-toc-i" style="color:#666a74;cursor:default">暂无目录</div>'; return }
    box.innerHTML = items.map(function (t, i) {
      return '<button class="rd-toc-i" data-toc-i="' + i + '">' + esc(t.label) + (t.page ? ' <span style="color:#8a8f98">· ' + t.page + '</span>' : '') + '</button>'
    }).join('')
    box.querySelectorAll('[data-toc-i]').forEach(function (btn) {
      btn.onclick = function () { gotoToc(parseInt(btn.getAttribute('data-toc-i'), 10)) }
    })
  }
  function gotoToc(i) {
    var b = state.book
    var items = (b.toc || [])[i]
    if (!items) return
    var tocEl = document.getElementById('rd-toc')
    if (tocEl) tocEl.classList.remove('show')
    if (b.format === 'epub' && items.href && state.rendition) {
      state.rendition.display(items.href)
    } else if (b.format === 'pdf' && items.page && state.pdfDoc) {
      renderPdfPage(items.page)
    } else {
      // txt：按标签文本定位
      var txt = document.getElementById('rd-txt')
      if (txt && items.label) {
        var view = document.getElementById('rd-view')
        var walker = document.createTreeWalker(txt, NodeFilter.SHOW_TEXT)
        var n
        while ((n = walker.nextNode())) {
          var idx = n.textContent.indexOf(items.label)
          if (idx >= 0) {
            var range = document.createRange()
            range.setStart(n, idx)
            range.collapse(true)
            var sel = window.getSelection()
            sel.removeAllRanges()
            sel.addRange(range)
            var r = range.getBoundingClientRect()
            view.scrollTop += (r.top - view.getBoundingClientRect().top - 80)
            break
          }
        }
      }
    }
  }

  function loadText() {
    var b = state.book
    var p = 'p=' + encodeURIComponent(b.id + '/' + b.source.path)
    fetch('/api/books/asset?' + p).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status)
      return r.text()
    }).then(function (text) {
      var view = document.getElementById('rd-view')
      view.innerHTML = '<div class="rd-txt" id="rd-txt">' + esc(text) + '</div>'
      applyPrefs()
      // 没有导入时提取的目录：按章节标题现场生成
      if (!(state.book.toc || []).length) {
        var toc = []
        text.split(/\r?\n/).forEach(function (ln) {
          var m = ln.match(/^\s*(#{1,3})\s+(.+)$/) || ln.match(/^\s*((?:第[^\n]{1,20}章|[Cc]hapter\s+\d+)[^\n]{0,30})\s*$/)
          if (m) toc.push({ label: (m[2] || m[1]).trim().slice(0, 40) })
          if (toc.length >= 60) return
        })
        if (toc.length) { state.book.toc = toc; renderToc(toc) }
      }
      if (b.progress.percent) {
        var el = document.getElementById('rd-txt')
        el.parentElement.scrollTop = (el.parentElement.scrollHeight * b.progress.percent) / 100
      }
      view.onscroll = function () { throttledSave(Math.round((view.scrollTop / (view.scrollHeight - view.clientHeight)) * 100)) }
    }).catch(function (e) { showToast('读取失败: ' + e.message) })
  }

  function loadPdf() {
    var b = state.book
    var view = document.getElementById('rd-view')
    if (view) view.innerHTML = '<div class="rd-empty">正在打开 PDF…</div>'
    import('/vendor/pdf.min.mjs').then(function (pdfjsLib) {
      state.pdfjsLib = pdfjsLib
      pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.mjs'
      var url = '/api/books/asset?p=' + encodeURIComponent(b.id + '/' + b.source.path)
      pdfjsLib.getDocument(url).promise.then(function (doc) {
        state.pdfDoc = doc
        doc.getOutline().then(function (outline) {
          return outlineToToc(doc, outline || [], 0, []).then(function (toc) {
            if (!toc.length) return
            state.book.toc = toc
            renderToc(toc)
            api('/api/books/' + state.book.id, 'PUT', { toc: toc }).catch(function () {})
          })
        }).catch(function () {})
        var start = doc.numPages ? 1 + Math.round(((b.progress.percent || 0) / 100) * (doc.numPages - 1)) : 1
        renderPdfPage(start)
      }).catch(function (e) { pdfFail(e) })
    }).catch(function (e) { pdfFail(e) })
  }
  function pdfFail(e) {
    var view = document.getElementById('rd-view')
    var msg = (e && e.message) || String(e)
    if (view) view.innerHTML = '<div class="rd-empty">PDF 打开失败：' + esc(msg) + '<br><br>可能是加密 PDF、文件损坏或读取中断。<br><br><button class="rd-btn primary" id="rd-import">重新导入文件</button></div>'
    var ib = document.getElementById('rd-import')
    if (ib) ib.onclick = function () { pickFileIntoBook(state.book) }
    showToast('PDF 打开失败: ' + msg)
  }

  // 阅读器内直接给当前书导入/替换本地文件
  function pickFileIntoBook(book) {
    var inp = document.createElement('input')
    inp.type = 'file'
    inp.accept = '.epub,.pdf,.txt,.md'
    inp.onchange = function () {
      var f = inp.files[0]
      if (!f) return
      var view = document.getElementById('rd-view')
      if (view) view.innerHTML = '<div class="rd-empty">正在导入 ' + esc(f.name) + ' …</div>'
      fetch('/api/books/' + encodeURIComponent(book.id) + '/file?name=' + encodeURIComponent(f.name), {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: f,
      }).then(function (r) {
        return r.json().then(function (d) { if (!r.ok) throw new Error(d.error || ('HTTP ' + r.status)); return d })
      }).then(function (nb) {
        state.book = nb
        var t = document.querySelector('#rd-ov .rd-hd .t')
        if (t) t.textContent = nb.title
        showToast('导入成功')
        loadContent()
      }).catch(function (e) {
        if (view) view.innerHTML = '<div class="rd-empty">导入失败：' + esc(e.message) + '<br><br><button class="rd-btn primary" id="rd-import">重试</button></div>'
        var ib = document.getElementById('rd-import')
        if (ib) ib.onclick = function () { pickFileIntoBook(book) }
        showToast('导入失败: ' + e.message)
      })
    }
    inp.click()
  }
  function renderPdfPage(n) {
    var doc = state.pdfDoc
    if (!doc) return
    state.pdfPage = n
    var stage = document.getElementById('rd-stage')
    if (!stage) return
    var old = document.getElementById('rd-pdfwrap')
    if (old) old.remove()
    var wrap = document.createElement('div')
    wrap.id = 'rd-pdfwrap'
    wrap.style.cssText = 'position:absolute;inset:0;overflow-y:auto;display:flex;align-items:flex-start;justify-content:center;padding:16px'
    stage.appendChild(wrap)
    var lv = document.getElementById('rd-view')
    if (lv) lv.innerHTML = ''
    applyPrefs()
    doc.getPage(n).then(function (page) {
      var vp1 = (stage.clientWidth || 0) - 32
      if (vp1 <= 0) vp1 = 760
      // 字号设置（Aa）驱动 PDF 缩放：size 16 = 适宽基准，每 +2px ≈ 放大 12%
      var zoom = Math.max(0.75, Math.min(2.2, prefs.size / 16))
      var scale = Math.min(2.6, (vp1 / page.getViewport({ scale: 1 }).width) * zoom)
      var vp = page.getViewport({ scale: scale })
      var pageBox = document.createElement('div')
      pageBox.className = 'rd-pdfpage'
      pageBox.style.width = vp.width + 'px'
      pageBox.style.height = vp.height + 'px'
      pageBox.style.setProperty('--scale-factor', String(scale))
      var canvas = document.createElement('canvas')
      canvas.width = vp.width
      canvas.height = vp.height
      pageBox.appendChild(canvas)
      wrap.appendChild(pageBox)
      page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise.then(function () {
        // 深色主题：PDF 白底黑字反成黑底白字（hue-rotate 保住图片色彩，只反转明暗）
        var th = themeOf(prefs.theme)
        if (th.pdfInvert) canvas.style.filter = 'invert(.92) hue-rotate(180deg)'
      }).catch(function () {})
      // 文字层：让 PDF 可选中、可划词摘录
      page.getTextContent().then(function (tc) {
        if (!tc.items || !tc.items.length) {
          state.pdfNoText = true
          if (!state.scanWarned) { state.scanWarned = true; showToast('扫描版 PDF：长按并拖拽圈选文字，可识别后摘录 / 问 AI') }
          return
        }
        state.pdfNoText = false
        var layer = document.createElement('div')
        layer.className = 'textLayer'
        pageBox.appendChild(layer)
        if (!state.pdfjsLib || !state.pdfjsLib.renderTextLayer) return
        var tl = state.pdfjsLib.renderTextLayer({ textContentSource: tc, container: layer, viewport: vp, textDivs: [] })
        if (tl && tl.promise) tl.promise.catch(function () {})
      }).catch(function () {})
      var pct = Math.round(((n - 1) / Math.max(1, doc.numPages - 1)) * 100)
      setPct(pct, '第 ' + n + ' / ' + doc.numPages + ' 页')
      throttledSave(pct, String(n))
      wrap.scrollTop = 0
    })
  }

  /* ---------- 扫描版 PDF：长按 / 拖拽圈选 → OCR ---------- */
  function ocrGeom(o) {
    var pb = o.pb
    var left = Math.min(o.x0, o.x1) - pb.left
    var top = Math.min(o.y0, o.y1) - pb.top
    var w = Math.abs(o.x1 - o.x0)
    var h = Math.abs(o.y1 - o.y0)
    left = Math.max(0, Math.min(left, pb.width))
    top = Math.max(0, Math.min(top, pb.height))
    w = Math.min(w, pb.width - left)
    h = Math.min(h, pb.height - top)
    return { left: left, top: top, w: w, h: h }
  }

  function drawOcrRect(o) {
    var g = ocrGeom(o)
    if (!o.rect) {
      o.rect = document.createElement('div')
      o.rect.className = 'rd-ocr-sel'
      o.rect.innerHTML = '<i></i><i></i><i></i><i></i><span class="rd-ocr-size"></span>'
      o.pageBox.appendChild(o.rect)
    }
    o.rect.style.left = g.left + 'px'
    o.rect.style.top = g.top + 'px'
    o.rect.style.width = g.w + 'px'
    o.rect.style.height = g.h + 'px'
    var size = o.rect.querySelector('.rd-ocr-size')
    if (size) size.textContent = Math.round(g.w) + ' × ' + Math.round(g.h)
  }

  function cleanupShot() {
    if (state.shot) {
      if (state.shot.rect) state.shot.rect.remove()
      if (state.shot.acts) state.shot.acts.remove()
      state.shot = null
    }
  }

  function showOcrActs(pageBox, g, rect) {
    cleanupShot()
    var acts = document.createElement('div')
    acts.className = 'rd-ocr-acts'
    acts.innerHTML = '<button data-ocr="go">识别文字</button><button data-ocr="cancel">取消</button>'
    acts.style.left = Math.max(0, Math.min(g.left, pageBox.clientWidth - 150)) + 'px'
    var actsTop = g.top + g.h + 8
    if (actsTop + 40 > pageBox.clientHeight) actsTop = Math.max(0, g.top - 40)
    acts.style.top = actsTop + 'px'
    pageBox.appendChild(acts)
    state.shot = { pageBox: pageBox, g: g, rect: rect, acts: acts }
    acts.querySelector('[data-ocr="go"]').onclick = function () {
      var s = state.shot
      if (!s) return
      state.shot = null
      if (s.rect) s.rect.remove()
      acts.remove()
      runOcr(s.pageBox, s.g, null)
    }
    acts.querySelector('[data-ocr="cancel"]').onclick = function (e) {
      e.stopPropagation()
      cleanupShot()
    }
  }

  function onPdfDown(e) {
    if (e.button !== 0 || !state.pdfDoc) return
    if (e.target.closest && e.target.closest('#rd-toc, #rd-pop, #rd-prefs, .rd-ocr-acts, .rd-ocr-sel')) return
    var pageBox = e.target.closest ? e.target.closest('.rd-pdfpage') : null
    if (!pageBox) return
    var sel = window.getSelection()
    if (sel && String(sel).trim()) return
    // 当前页没有文字层 → 扫描页，直接拖拽即可圈选；文字页点「圈选」或长按
    var scanned = state.scanMode || !pageBox.querySelector('.textLayer')
    if (scanned) e.preventDefault()
    state.ocr = {
      x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY,
      pageBox: pageBox, pb: pageBox.getBoundingClientRect(), scanned: scanned,
      moved: false, long: false, rect: null, timer: 0,
    }
    state.ocr.timer = setTimeout(function () {
      var o = state.ocr
      if (!o) return
      o.long = true
      var st = document.getElementById('rd-stage')
      if (st) st.style.cursor = 'crosshair'
      showToast('圈选模式：拖拽框选文字区域')
    }, 320)
    document.addEventListener('mousemove', onPdfMove)
    document.addEventListener('mouseup', onPdfUp, { once: true })
  }

  function stopPdfTrack() {
    document.removeEventListener('mousemove', onPdfMove)
    document.removeEventListener('mouseup', onPdfUp)
    state.scanMode = false
    var st = document.getElementById('rd-stage')
    if (st) st.style.cursor = ''
    if (state.ocr) { clearTimeout(state.ocr.timer); state.ocr = null }
  }

  function onPdfMove(e) {
    var o = state.ocr
    if (!o) return
    var dx = e.clientX - o.x0, dy = e.clientY - o.y0
    if (!o.moved && Math.abs(dx) < 6 && Math.abs(dy) < 6) return
    // 文字版 PDF 未长按就拖动 → 这是原生划词，不进入 OCR
    if (!o.long && !o.scanned) { stopPdfTrack(); return }
    o.moved = true
    o.x1 = e.clientX
    o.y1 = e.clientY
    drawOcrRect(o)
  }

  function onPdfUp() {
    document.removeEventListener('mousemove', onPdfMove)
    var o = state.ocr
    state.ocr = null
    var wasScan = !!state.scanMode
    state.scanMode = false
    var st = document.getElementById('rd-stage')
    if (st) st.style.cursor = ''
    if (!o) return
    clearTimeout(o.timer)
    if (!o.moved && !o.long) {
      if (wasScan) {
        state.ocrBlockClick = true
        setTimeout(function () { state.ocrBlockClick = false }, 80)
      }
      return
    }
    state.ocrBlockClick = true
    setTimeout(function () { state.ocrBlockClick = false }, 80)
    var g = ocrGeom(o)
    if (g.w < 8 || g.h < 8) { if (o.rect) o.rect.remove(); return }
    showOcrActs(o.pageBox, g, o.rect)
  }

  function cleanOcr(t) {
    var s = String(t || '').replace(/\r/g, '')
    var prev = ''
    while (prev !== s) {
      prev = s
      s = s.replace(/([\u4e00-\u9fff])[ \t]+(?=[\u4e00-\u9fff，。、；：！？）》”’])/g, '$1')
    }
    prev = ''
    while (prev !== s) {
      prev = s
      s = s.replace(/([，。、；：！？（《“‘])[ \t]+(?=[\u4e00-\u9fff])/g, '$1')
    }
    return s.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim()
  }

  function ensureAiPane() {
    if (prefs.side === false) {
      prefs.side = true
      savePrefs()
      applyPrefs()
    }
    var tab = document.querySelector('.rd-tab[data-tab="ai"]')
    if (tab && !tab.classList.contains('on')) tab.click()
  }

  function runOcr(pageBox, g, o) {
    var canvas = pageBox.querySelector('canvas')
    if (!canvas || !canvas.width) return
    var k = canvas.width / Math.max(1, pageBox.clientWidth)
    var pad = Math.max(4, Math.round(Math.max(g.w, g.h) * k * 0.03))
    var sx = Math.max(0, Math.round(g.left * k) - pad)
    var sy = Math.max(0, Math.round(g.top * k) - pad)
    var sw = Math.min(canvas.width - sx, Math.max(1, Math.round(g.w * k) + pad * 2))
    var sh = Math.min(canvas.height - sy, Math.max(1, Math.round(g.h * k) + pad * 2))
    var longest = Math.max(sw, sh)
    // 小图放大（Windows OCR 对小字不敏感）；最多 2 倍，过大反而丢笔画
    var sc = longest < 900 ? 2 : 1
    var tmp = document.createElement('canvas')
    tmp.width = Math.max(1, Math.round(sw * sc))
    tmp.height = Math.max(1, Math.round(sh * sc))
    var tctx = tmp.getContext('2d')
    tctx.imageSmoothingEnabled = true
    tctx.imageSmoothingQuality = 'high'
    tctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, tmp.width, tmp.height)
    var tip = document.createElement('div')
    tip.className = 'rd-ocr-tip'
    tip.textContent = '识别中…'
    pageBox.appendChild(tip)
    api('/api/ocr', 'POST', { image: tmp.toDataURL('image/png') }).then(function (d) {
      tip.remove()
      var text = cleanOcr(d.text)
      if (!text) { showToast('未识别到文字，换个区域再试'); return }
      state.selText = text
      ensureAiPane()
      renderSel()
      var pb = pageBox.getBoundingClientRect()
      showPop({ clientX: pb.left + g.left + Math.min(g.w, 200), clientY: pb.top + g.top + g.h })
      var sel = document.getElementById('rd-sel')
      if (sel && sel.scrollIntoView) sel.scrollIntoView({ block: 'nearest' })
      showToast('已识别 ' + text.length + ' 字：可存摘录 / 问 AI')
    }).catch(function (e) {
      tip.remove()
      showToast('识别失败: ' + e.message)
    })
  }

  function loadEpub(loc) {
    var b = state.book
    var url = '/api/books/asset?p=' + encodeURIComponent(b.id + '/' + b.source.path)
    var view = document.getElementById('rd-view')
    if (view) view.innerHTML = '<div class="rd-empty">正在打开 EPUB…</div>'
    loadScript('/vendor/jszip.min.js', function () {
      loadScript('/vendor/epub.min.js', function () {
        try {
          view.innerHTML = ''
          var book = window.ePub(url)
          state.rendition = book.renderTo(document.getElementById('rd-view'), { width: '100%', height: '100%', flow: 'paginated' })
          state.rendition.display(loc || undefined)
          applyPrefs()
          // nav 目录异步就绪：同步到书模型并渲染抽屉
          book.loaded.navigation.then(function (nav) {
            var toc = (nav || []).map(function (n) { return { label: String(n.label || '').slice(0, 40), href: n.href } }).filter(function (t) { return t.label })
            if (toc.length) {
              state.book.toc = toc
              renderToc(toc)
              api('/api/books/' + state.book.id, 'PUT', { toc: toc }).catch(function () {})
            }
          }).catch(function () {})
          state.rendition.on('relocated', function (l) {
            var pct = l && l.start ? Math.round((l.start.percentage || 0) * 100) : state.book.progress.percent
            setPct(pct)
            throttledSave(pct, l && l.start ? l.start.href : '')
          })
          state.rendition.on('selected', function (cfiRange, contents) {
            state.selText = state.rendition.getContents ? contents.window.getSelection().toString() : ''
            renderSel()
            showPop()
          })
        } catch (e) {
          var v2 = document.getElementById('rd-view')
          if (v2) v2.innerHTML = '<div class="rd-empty">EPUB 打开失败：' + esc(e && e.message || e) + '<br><br><button class="rd-btn primary" id="rd-import">重新导入文件</button></div>'
          var ib = document.getElementById('rd-import')
          if (ib) ib.onclick = function () { pickFileIntoBook(state.book) }
          showToast('EPUB 打开失败: ' + (e && e.message || e))
        }
      })
    })
  }

  function navPage(dir) {
    if (state.rendition) { dir > 0 ? state.rendition.next() : state.rendition.prev() }
    else if (state.pdfDoc) {
      var n = state.pdfPage + dir
      if (n >= 1 && n <= state.pdfDoc.numPages) renderPdfPage(n)
    } else {
      var v = document.getElementById('rd-view')
      v.scrollTop += dir * v.clientHeight * 0.9
    }
  }

  function onKey(e) {
    var ov = document.getElementById('rd-ov')
    if (!ov || !ov.classList.contains('show')) return
    if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return
    if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); navPage(1) }
    if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); navPage(-1) }
    if (e.key === 'Escape') closeReader()
  }

  /* ---------- 阅读外观：背景色 / 字体 / 字号 ---------- */
  var PREFS_KEY = 'yuan.rd.prefs'
  var THEMES = [
    { id: 'dark', bg: '#12151c', fg: '#e4e6eb', pdfInvert: true },
    { id: 'night', bg: '#16161c', fg: '#c8c8d0', pdfInvert: true },
    { id: 'sepia', bg: '#f5efe1', fg: '#4a3f30' },
    { id: 'paper', bg: '#ffffff', fg: '#232323' },
    { id: 'green', bg: '#c9e7cf', fg: '#22352a' }
  ]
  var FONTS = [
    { id: 'mono', label: '默认', css: 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace' },
    { id: 'serif', label: '衬线', css: "Georgia,'Times New Roman','Songti SC','SimSun',serif" },
    { id: 'sans', label: '黑体', css: "-apple-system,'PingFang SC','Microsoft YaHei',sans-serif" },
    { id: 'kai', label: '楷体', css: "'Kaiti SC',KaiTi,'STKaiti',serif" },
    { id: 'song', label: '宋体', css: "'Songti SC',SimSun,'STSong',serif" }
  ]
  var prefs = loadPrefs()
  function loadPrefs() {
    var d = { theme: 'dark', font: 'mono', size: 16, side: true }
    try { var v = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null'); if (v && typeof v === 'object') d = Object.assign(d, v) } catch (e) {}
    return d
  }
  function savePrefs() { try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)) } catch (e) {} }
  function themeOf(id) { for (var i = 0; i < THEMES.length; i++) if (THEMES[i].id === id) return THEMES[i]; return THEMES[0] }
  function fontOf(id) { for (var i = 0; i < FONTS.length; i++) if (FONTS[i].id === id) return FONTS[i]; return FONTS[0] }

  function prefsHtml() {
    var isPdf = !!(state.book && state.book.format === 'pdf')
    return '<div class="rd-prefs" id="rd-prefs">' +
      (isPdf ? '<div class="rd-note">PDF 是固定版式：背景色生效；字体、字号不会改变原页面。</div>' : '') +
      '<div class="row"><div class="lab">背景颜色</div><div class="rd-swatches">' +
      THEMES.map(function (t) { return '<span class="rd-sw" data-rdtheme="' + t.id + '" title="' + t.id + '" style="background:' + t.bg + '"></span>' }).join('') +
      '</div></div>' +
      '<div class="row"><div class="lab">字体</div><div class="rd-fchips">' +
      FONTS.map(function (f) { return '<button class="rd-fchip" data-rdfont="' + f.id + '">' + f.label + '</button>' }).join('') +
      '</div></div>' +
      '<div class="row"><div class="lab"><span>字号</span><span id="rd-size-val">' + prefs.size + 'px</span></div><div class="rd-size">' +
      '<button class="rd-btn" id="rd-size-minus">−</button><input type="range" id="rd-size" min="12" max="30" step="1" value="' + prefs.size + '"><button class="rd-btn" id="rd-size-plus">+</button>' +
      '</div></div>' +
      '</div>'
  }

  function applyPrefs() {
    var th = themeOf(prefs.theme), fn = fontOf(prefs.font)
    var stage = document.getElementById('rd-stage')
    var view = document.getElementById('rd-view')
    var wrap = document.getElementById('rd-pdfwrap')
    var side = document.querySelector('#rd-ov .rd-side')
    if (side) side.classList.toggle('hide', prefs.side === false)
    var sbtn = document.getElementById('rd-side-btn')
    if (sbtn) sbtn.classList.toggle('on', prefs.side !== false)
    if (stage) stage.style.background = th.bg
    if (view) view.style.background = th.bg
    if (wrap) wrap.style.background = th.bg
    var t = document.getElementById('rd-txt')
    if (t) { t.style.fontFamily = fn.css; t.style.fontSize = prefs.size + 'px'; t.style.color = th.fg }
    if (state.rendition) {
      try {
        state.rendition.themes.font(fn.css)
        state.rendition.themes.fontSize(Math.round(prefs.size / 16 * 100) + '%')
        state.rendition.themes.override('background-color', th.bg)
        state.rendition.themes.override('color', th.fg)
      } catch (e) {}
    }
    var box = document.getElementById('rd-prefs')
    if (box) {
      box.querySelectorAll('[data-rdtheme]').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-rdtheme') === prefs.theme) })
      box.querySelectorAll('[data-rdfont]').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-rdfont') === prefs.font) })
      var sv = box.querySelector('#rd-size-val'); if (sv) sv.textContent = prefs.size + 'px'
      var rng = box.querySelector('#rd-size'); if (rng) rng.value = prefs.size
    }
  }

  function bindPrefs() {
    var panel = document.getElementById('rd-prefs')
    if (!panel) return
    panel.addEventListener('click', function (e) {
      var th = e.target.closest('[data-rdtheme]')
      if (th) { prefs.theme = th.getAttribute('data-rdtheme'); savePrefs(); applyPrefs(); return }
      var fn = e.target.closest('[data-rdfont]')
      if (fn) { prefs.font = fn.getAttribute('data-rdfont'); savePrefs(); applyPrefs(); return }
      if (e.target.closest('#rd-size-minus')) setSize(prefs.size - 1)
      else if (e.target.closest('#rd-size-plus')) setSize(prefs.size + 1)
    })
    var rng = panel.querySelector('#rd-size')
    if (rng) rng.addEventListener('input', function () { setSize(parseInt(rng.value, 10)) })
  }
  function setSize(n) {
    prefs.size = Math.max(12, Math.min(30, n || 16)); savePrefs(); applyPrefs()
    // PDF 是 canvas 位图，CSS 字号无效——把字号当缩放倍数，重新渲染整页
    if (state.pdfDoc) renderPdfPage(state.pdfPage)
  }

  /* ---------- 进度 ---------- */
  function setPct(p, extra) {
    var el = document.getElementById('rd-pct')
    var bar = document.querySelector('#rd-prog i')
    var chap = document.getElementById('rd-chap')
    if (el) el.textContent = (p || 0) + '%'
    if (bar) bar.style.width = (p || 0) + '%'
    if (chap && extra) chap.textContent = extra
  }
  function throttledSave(p, loc) {
    state.saveTick++
    if (state.saveTick % 5 === 0 || loc === undefined) saveProgress(false, p, loc)
  }
  function saveProgress(force, p, loc) {
    if (!state.book) return
    api('/api/books/' + state.book.id + '/progress', 'PUT', { percent: p !== undefined ? p : state.book.progress.percent, location: loc || state.book.progress.location })
      .catch(function () {})
  }

  /* 输入浮层：托管全局 uiPrompt（替代原生 prompt：原生对话框会阻塞页面事件、弄坏后续划词） */
  function rdPrompt(msg, initial) {
    return window.uiPrompt(msg, initial)
  }
  function onSelection(e) {
    if (e.target && e.target.closest && e.target.closest('.rd-pop')) return
    var sel = window.getSelection()
    var text = sel ? String(sel).trim() : ''
    if (!text) { hidePop(); return }
    // epub iframe 内选区
    try {
      var ifr = document.querySelector('#rd-view iframe')
      if (ifr && ifr.contentWindow) {
        var s2 = ifr.contentWindow.getSelection()
        if (s2 && String(s2).trim()) text = String(s2).trim()
      }
    } catch (err) {}
    if (text.length >= 2) {
      state.selText = text
      renderSel()
      showPop(e)
    } else hidePop()
  }
  function renderSel() {
    var el = document.getElementById('rd-sel')
    if (!el) return
    el.innerHTML = state.selText
      ? '<div class="rd-sel-t">已选中</div>' + esc(state.selText.length > 400 ? state.selText.slice(0, 400) + '…' : state.selText)
      : '未选中文字——先在正文划词，再提问'
    var btns = document.getElementById('rd-sel-btns')
    if (btns) btns.style.display = state.selText ? '' : 'none'
  }
  function showPop(e) {
    var pop = document.getElementById('rd-pop')
    if (!pop) return
    var stage = document.getElementById('rd-stage').getBoundingClientRect()
    var x = e && e.clientX ? e.clientX : stage.left + 60
    var y = e && e.clientY ? e.clientY : stage.top + 60
    pop.style.left = Math.max(0, Math.min(x - stage.left, stage.width - 210)) + 'px'
    pop.style.top = Math.max(0, Math.min(y - stage.top + 8, stage.height - 44)) + 'px'
    pop.classList.add('show')
  }
  function hidePop() { var p = document.getElementById('rd-pop'); if (p) p.classList.remove('show') }

  function clearSel() {
    state.selText = ''
    hidePop()
    try { if (window.getSelection) window.getSelection().removeAllRanges() } catch (e) {}
    try {
      var ifr = document.querySelector('#rd-view iframe')
      if (ifr && ifr.contentWindow && ifr.contentWindow.getSelection) ifr.contentWindow.getSelection().removeAllRanges()
    } catch (e) {}
    renderSel()
  }

  function onSelAction(kind) {
    var text = state.selText
    if (!text) return
    hidePop()
    if (kind === 'save') {
      rdPrompt('给这条摘录写个想法（可留空）', '').then(function (note) {
        if (note === null) return
        api('/api/books/' + state.book.id + '/excerpts', 'POST', { text: text, note: note || '', chapter: state.book.progress.location || '' })
          .then(function (e) {
            state.excerpts.unshift(e)
            renderExcerpts()
            showToast('已存入摘录')
          })
          .catch(function (e) { showToast('保存失败: ' + e.message) })
      })
    } else if (kind === 'ai') {
      if (prefs.side === false) { prefs.side = true; savePrefs(); applyPrefs() }
      rdPrompt('就选中内容向 AI 提问…', '').then(function (q) {
        if (!q) return
        document.querySelector('.rd-tab[data-tab="ai"]').click()
        document.getElementById('rd-q').value = q
        askAI()
      })
    } else if (kind === 'kb') {
      absorb([text], '')
    }
  }

  function renderExcerpts() {
    var el = document.getElementById('rd-excerpts')
    if (!el) return
    var list = state.excerpts || []
    if (!list.length) { el.innerHTML = '<div class="rd-empty">还没有摘录<br>在正文划词即可保存</div>'; return }
    el.innerHTML = list.map(function (x) {
      return '<div class="rd-x" data-xid="' + esc(x.id) + '"><span class="d" data-del="' + esc(x.id) + '" title="删除">×</span>' +
        '<div class="t" onclick="this.parentElement.classList.toggle(\'open\')" title="点击展开/收起">' + esc(x.text) + '</div>' +
        (x.note ? '<div class="n">💡 ' + esc(x.note) + '</div>' : '') + '</div>'
    }).join('')
    el.querySelectorAll('[data-del]').forEach(function (d) {
      d.onclick = function () {
        api('/api/books/' + state.book.id + '/excerpts/' + d.getAttribute('data-del'), 'DELETE').then(function () {
          state.excerpts = state.excerpts.filter(function (x) { return x.id !== d.getAttribute('data-del') })
          renderExcerpts()
        })
      }
    })
  }

  /* ---------- 问 AI（展示划词原文 + 问答记录，可取消） ---------- */
  function askAI() {
    if (state.askAbort) return   // 已有生成中，防重复
    var q = (document.getElementById('rd-q').value || '').trim()
    if (!q) return
    var selText = state.selText
    var ctx = selText ? ('我正在读《' + state.book.title + '》，选中了这段：\n"' + selText.slice(0, 2000) + '"\n\n我的问题：' + q) : ('我正在读《' + state.book.title + '》。我的问题：' + q)
    var ans = document.getElementById('rd-ans')
    ans.textContent = '思考中…'
    document.getElementById('rd-q').value = ''
    // 问答记录：先渲染问题与划词原文，再追加回复
    var qaBox = document.createElement('div')
    qaBox.className = 'rd-qa-item'
    var qh = '<div class="rd-qa-q">Q：' + esc(q) + '</div>'
    if (selText) qh += '<div class="rd-qa-sel">选中：' + esc(selText.slice(0, 600)) + (selText.length > 600 ? '…' : '') + '</div>'
    qaBox.innerHTML = qh + '<div class="rd-qa-a">思考中…</div>'
    ans.innerHTML = ''
    ans.appendChild(qaBox)
    var aBox = qaBox.querySelector('.rd-qa-a')
    var ctrl = new AbortController()
    state.askAbort = ctrl
    var cancelBtn = document.getElementById('rd-cancel')
    cancelBtn.style.display = ''
    cancelBtn.onclick = function () {
      ctrl.abort()
      cancelBtn.style.display = 'none'
      state.askAbort = null
      aBox.textContent = '已取消'
      showToast('已停止生成')
    }
    fetch('/api/chat/stream', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: ctx, history: [], agentMode: 'direct', sessionId: currentSessionId || undefined }),
      signal: ctrl.signal,
    }).then(function (r) {
      var reader = r.body.getReader()
      var dec = new TextDecoder()
      var buf = ''
      var full = ''
      function read() {
        reader.read().then(function (res) {
          if (res.done) { finish(full, q, selText, aBox); cancelBtn.style.display = 'none'; state.askAbort = null; return }
          buf += dec.decode(res.value, { stream: true })
          var lines = buf.split('\n\n')
          buf = lines.pop() || ''
          lines.forEach(function (l) {
            if (!l.startsWith('data: ')) return
            try {
              var d = JSON.parse(l.slice(6))
              if (d.type === 'text') { full += d.content; aBox.textContent = full }
            } catch (e) {}
          })
          read()
        })
      }
      read()
    }).catch(function (e) {
      cancelBtn.style.display = 'none'
      state.askAbort = null
      if (e && e.name === 'AbortError') { aBox.textContent = '已取消'; return }
      aBox.textContent = '提问失败: ' + e.message
    })
  }
  function finish(full, q, selText, aBox) {
    if (!full.trim()) { aBox.textContent = '（没有拿到回答）'; return }
    aBox.textContent = full
    var btn = document.createElement('button')
    btn.className = 'rd-btn'
    btn.style.marginTop = '6px'
    btn.textContent = '存入知识库'
    btn.onclick = function () { absorb(['AI 问答：' + q, (selText ? '选中：' + selText + '\n\n' : '') + full], '') }
    aBox.appendChild(btn)
  }

  /* ---------- 沉淀知识库 ---------- */
  function absorb(texts, note) {
    api('/api/books/' + state.book.id + '/absorb', 'POST', { texts: texts, note: note })
      .then(function (p) {
        showToast('已沉淀到知识库：《' + p.title + '》')
      })
      .catch(function (e) { showToast('沉淀失败: ' + e.message) })
  }

  /* ---------- 让元通读全文：精读 → 知识库 + 长期记忆 ---------- */
  function genSummary() {
    var b = state.book
    if (!b) return
    var tip = b.format === 'pdf' ? '\n\n（有文字层的 PDF 会逐页通读；扫描版需先 OCR）' : ''
    rdPrompt('让元通读《' + esc(b.title) + '》全文，提炼要点写进知识库和长期记忆？' + tip + '\n输入“确认”开始：', '').then(function (v) {
      if (!v) return
      startLearn(b)
    })
  }
  function startLearn(b) {
    api('/api/books/' + encodeURIComponent(b.id) + '/learn', 'POST', {}).then(function (d) {
      var job = d && d.job
      if (!job) { showToast('启动精读失败'); return }
      showToast('元开始通读全文…')
      pollLearn(b, job)
    }).catch(function (e) { showToast('启动精读失败: ' + e.message) })
  }
  function pollLearn(b, job) {
    var ov = document.getElementById('rd-learn-prog')
    if (!ov) {
      ov = document.createElement('div')
      ov.id = 'rd-learn-prog'
      ov.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:9999;background:rgba(24,26,33,.94);border:1px solid rgba(255,255,255,.09);border-radius:12px;padding:10px 14px;color:#e4e6eb;font-size:12px;max-width:320px;box-shadow:0 8px 24px rgba(0,0,0,.45);backdrop-filter:blur(16px)'
      document.body.appendChild(ov)
    }
    ov.innerHTML = '<div style="margin-bottom:6px">元正在精读《' + esc(b.title) + '》</div>' +
      '<div style="height:6px;background:rgba(255,255,255,.08);border-radius:999px;overflow:hidden"><i style="display:block;height:100%;width:' + (job.progress || 0) + '%;background:#3b82f6;transition:width .3s"></i></div>' +
      '<div style="margin-top:6px;color:#9aa0aa">' + esc(job.message || '') + '</div>'
    if (job.status === 'running') {
      setTimeout(function () { checkLearn(b) }, 1600)
    } else if (job.status === 'done') {
      setTimeout(function () { if (ov) ov.remove() }, 4000)
      showToast('元已通读《' + b.title + '》：要点已存入知识库与记忆')
    } else if (job.status === 'error') {
      setTimeout(function () { if (ov) ov.remove() }, 6000)
      showToast('精读失败: ' + (job.error || job.message))
    }
  }
  function checkLearn(b) {
    api('/api/books/' + encodeURIComponent(b.id) + '/learn').then(function (d) {
      var job = d && d.job
      if (!job) { var ov = document.getElementById('rd-learn-prog'); if (ov) ov.remove(); return }
      pollLearn(b, job)
    }).catch(function () {
      var ov = document.getElementById('rd-learn-prog'); if (ov) ov.remove()
      showToast('无法获取精读进度')
    })
  }
})()

