/* ===== 书架（图书管理）：封面网格 + 多排序 + 多分类 + 阅读入口 ===== */
(function () {
  var STYLE_ID = 'bk-style'
  var VIEW_KEY = 'yuan.booksView'
  function savedView() {
    try { return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid' } catch (e) { return 'grid' }
  }
  var state = { books: [], q: '', status: '', tag: '', sort: 'recent', view: savedView(), editing: null }

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return
    var css = `
    .bk-bar{display:flex;align-items:center;gap:8px;margin-bottom:16px;flex-wrap:wrap}
    .bk-bar input{flex:1;min-width:170px;padding:9px 13px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);border-radius:10px;color:#fafafa;font-size:13px;outline:none;font-family:inherit}
    .bk-bar input:focus{border-color:rgba(255,255,255,.16)}
    .bk-sel{padding:8px 10px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);border-radius:9px;color:#c5c9d1;font-size:12px;outline:none;font-family:inherit;cursor:pointer}
    .bk-chip{padding:6px 12px;border-radius:9999px;border:1px solid rgba(255,255,255,.08);color:#9aa0aa;font-size:11px;cursor:pointer;user-select:none;background:rgba(255,255,255,.04);font-family:inherit}
    .bk-chip:hover{border-color:rgba(255,255,255,.16);color:#c5c9d1}
    .bk-chip.on{background:rgba(109,40,217,.22);border-color:rgba(109,40,217,.55);color:#a78bfa}
    .bk-stats{display:flex;gap:16px;font-size:11px;color:#8a8f98;margin-bottom:14px;flex-wrap:wrap}
    .bk-stats b{color:#c5c9d1;font-weight:500}
    .bk-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:14px}
    .bk-card{background:linear-gradient(180deg,rgba(255,255,255,.05),rgba(255,255,255,.02));border:none;border-radius:14px;overflow:hidden;cursor:pointer;transition:all .18s;position:relative}
    .bk-card:hover{background:linear-gradient(180deg,rgba(255,255,255,.08),rgba(255,255,255,.03));transform:translateY(-3px)}
    .bk-cover{height:170px;display:flex;align-items:center;justify-content:center;font-size:60px;background:linear-gradient(160deg,rgba(255,255,255,.06),rgba(0,0,0,.18));position:relative;overflow:hidden}
    .bk-cover img{width:100%;height:100%;object-fit:cover}
    .bk-title-only{padding:10px 12px;font-size:13px;color:#fafafa;font-weight:500;text-align:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .bk-list .bk-card{display:flex;align-items:center;gap:12px;padding:8px 12px}
    .bk-list .bk-cover{width:42px;height:42px;border-radius:8px;font-size:20px;flex-shrink:0}
    .bk-list .bk-title-only{flex:1;padding:0;text-align:left}
    .bk-empty{padding:70px 20px;text-align:center;color:#666a74;font-size:13px;line-height:2}
    .bk-modal-bg{position:fixed;inset:0;background:rgba(0,0,0,.7);z-index:600;display:none;align-items:center;justify-content:center;backdrop-filter:blur(3px)}
    .bk-modal-bg.show{display:flex}
    .bk-modal{background:rgba(26,28,35,.9);border:1px solid rgba(255,255,255,.09);border-radius:18px;padding:20px;width:min(480px,92vw);max-height:86vh;overflow-y:auto;backdrop-filter:blur(24px) saturate(160%);-webkit-backdrop-filter:blur(24px) saturate(160%)}
    .bk-modal h3{font-size:15px;color:#fafafa;margin-bottom:14px}
    .bk-f{margin-bottom:12px}
    .bk-f label{display:block;font-size:11px;color:#8a8f98;margin-bottom:5px}
    .bk-f input,.bk-f textarea,.bk-f select{width:100%;box-sizing:border-box;padding:9px 12px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);border-radius:8px;color:#fafafa;font-size:13px;outline:none;font-family:inherit}
    .bk-f input:focus,.bk-f textarea:focus,.bk-f select:focus{border-color:rgba(255,255,255,.16)}
    .bk-f textarea{min-height:64px;resize:vertical}
    .bk-f-row{display:flex;gap:10px}
    .bk-f-row>*{flex:1}
    .bk-imp{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:14px;padding:10px;background:rgba(255,255,255,.03);border:1px dashed rgba(255,255,255,.14);border-radius:10px}
    .bk-imp-t{font-size:10px;color:#8a8f98;flex:1;min-width:140px;line-height:1.5}
    .bk-covers{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}
    .bk-covers span{font-size:22px;cursor:pointer;padding:4px;border-radius:8px;border:1px solid transparent}
    .bk-covers span.on{border-color:rgba(109,40,217,.6);background:rgba(109,40,217,.16)}
    .bk-btns{display:flex;gap:8px;justify-content:flex-end;margin-top:16px}
    .bk-btn{padding:8px 16px;border-radius:8px;border:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.05);color:#c5c9d1;font-size:12px;cursor:pointer;font-family:inherit}
    .bk-btn:hover{border-color:rgba(255,255,255,.18);color:#fafafa}
    .bk-btn.primary{background:#fafafa;color:#0e1015;border-color:#fafafa}
    .bk-btn.danger:hover{border-color:rgba(127,29,29,.6);color:#f87171}
    .bk-menu{position:fixed;z-index:660;min-width:128px;background:rgba(26,28,35,.97);border:1px solid rgba(255,255,255,.09);border-radius:10px;padding:5px;box-shadow:0 10px 32px rgba(0,0,0,.55);backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px)}
    .bk-menu-i{padding:8px 12px;font-size:12px;color:#c5c9d1;border-radius:6px;cursor:pointer;user-select:none;white-space:nowrap}
    .bk-menu-i:hover{background:rgba(255,255,255,.08);color:#fafafa}
    .bk-menu-i.danger:hover{background:rgba(127,29,29,.4);color:#f87171}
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
  var COVERS = ['📕', '📗', '📘', '📙', '📓', '📔', '📒', '📚', '📖', '🧠', '💡', '🔬', '💻', '🎨', '🏛️', '🌱']
  var STATUS_LABEL = { want: '想读', reading: '在读', done: '读完' }

  window.renderBooksView = function () {
    injectStyle()
    state.q = ''; state.status = ''; state.tag = ''; state.editing = null
    contentEl().innerHTML =
      '<div class="page-wrap"><div class="page-title">书架</div>' +
      '<div class="bk-stats" id="bk-stats"></div>' +
      '<div class="bk-bar">' +
      '<input id="bk-q" placeholder="搜索书名 / 作者 / 标签…" autocomplete="off">' +
      '<select class="bk-sel" id="bk-sort">' +
      '<option value="recent">最近阅读</option><option value="title">书名</option><option value="author">作者</option>' +
      '<option value="progress">阅读进度</option><option value="status">状态</option><option value="added">加入时间</option></select>' +
      '<select class="bk-sel" id="bk-view"><option value="grid"' + (state.view === 'grid' ? ' selected' : '') + '>网格</option><option value="list"' + (state.view === 'list' ? ' selected' : '') + '>列表</option></select>' +
      '<button class="bk-btn primary" data-bk-act="new">+ 添加书籍</button>' +
      '</div>' +
      '<div class="bk-bar" id="bk-filters"></div>' +
      '<div id="bk-body"></div>' +
      '</div>' +
      '<div class="bk-modal-bg" id="bk-modal"><div class="bk-modal" id="bk-modal-box"></div></div>'
    document.getElementById('bk-q').addEventListener('input', function () { state.q = (this.value || '').trim(); render() })
    document.getElementById('bk-sort').addEventListener('change', function () { state.sort = this.value; render() })
    document.getElementById('bk-view').addEventListener('change', function () {
      state.view = this.value === 'list' ? 'list' : 'grid'
      try { localStorage.setItem(VIEW_KEY, state.view) } catch (e) {}
      render()
    })
    if (!window.__bkBound) {
      window.__bkBound = true
      contentEl().addEventListener('click', onBookClick)
      contentEl().addEventListener('contextmenu', onBookContext)
    }
    load()
  }

  function load() {
    var tok = PAGE_TOKEN
    api('/api/books').then(function (d) {
      if (!isPageToken(tok)) return
      state.books = d.books || []
      renderStats(d.stats)
      renderFilters()
      render()
    }).catch(function (e) { showToast('加载失败: ' + e.message) })
  }

  function renderStats(s) {
    var el = document.getElementById('bk-stats')
    if (!el || !s) return
    el.innerHTML = '共 <b>' + s.total + '</b> 本 · 在想读 <b>' + s.want + '</b> · 在读 <b>' + s.reading + '</b> · 读完 <b>' + s.done + '</b> · 摘录 <b>' + s.excerpts + '</b> 条'
  }

  function renderFilters() {
    var el = document.getElementById('bk-filters')
    if (!el) return
    var tags = {}
    state.books.forEach(function (b) { (b.tags || []).forEach(function (t) { tags[t] = 1 }) })
    var h = '<button class="bk-chip' + (state.status === '' && state.tag === '' ? ' on' : '') + '" data-bk-act="fstatus" data-v="">全部</button>'
    ;['reading', 'want', 'done'].forEach(function (s) {
      h += '<button class="bk-chip' + (state.status === s ? ' on' : '') + '" data-bk-act="fstatus" data-v="' + s + '">' + STATUS_LABEL[s] + '</button>'
    })
    Object.keys(tags).sort().forEach(function (t) {
      h += '<button class="bk-chip' + (state.tag === t ? ' on' : '') + '" data-bk-act="ftag" data-v="' + esc(t) + '">' + esc(t) + '</button>'
    })
    el.innerHTML = h
  }

  function filtered() {
    var q = state.q.toLowerCase()
    var list = state.books.filter(function (b) {
      if (state.status && b.status !== state.status) return false
      if (state.tag && (b.tags || []).indexOf(state.tag) < 0) return false
      if (!q) return true
      return (b.title + ' ' + b.author + ' ' + (b.tags || []).join(' ')).toLowerCase().indexOf(q) >= 0
    })
    var s = state.sort
    list.sort(function (a, b) {
      if (s === 'title') return String(a.title).localeCompare(String(b.title), 'zh')
      if (s === 'author') return String(a.author).localeCompare(String(b.author), 'zh')
      if (s === 'progress') return (b.progress.percent || 0) - (a.progress.percent || 0)
      if (s === 'status') return String(a.status).localeCompare(String(b.status))
      if (s === 'added') return String(b.createdAt).localeCompare(String(a.createdAt))
      return String(b.lastReadAt || b.updatedAt).localeCompare(String(a.lastReadAt || a.updatedAt))
    })
    return list
  }

  function render() {
    var el = document.getElementById('bk-body')
    if (!el) return
    var list = filtered()
    if (!list.length) {
      el.innerHTML = '<div class="bk-empty">书架还空着<br>点「+ 添加书籍」录入，或导入 epub / pdf / txt 电子书</div>'
      return
    }
    var h = '<div class="bk-grid' + (state.view === 'list' ? ' bk-list' : '') + '">'
    list.forEach(function (b) {
      var cover = /^\/api\//.test(b.cover) ? '<img src="' + esc(b.cover) + '" alt="">' : esc(b.cover || '📕')
      h += '<div class="bk-card" data-bk-act="open" data-id="' + esc(b.id) + '" title="' + esc(b.title) + '">' +
        '<div class="bk-cover">' + cover + '</div>' +
        '<div class="bk-title-only">' + esc(b.title) + '</div>' +
        '</div>'
    })
    el.innerHTML = h + '</div>'
  }

  function onBookClick(e) {
    var t = e.target.closest('[data-bk-act]')
    if (!t) return
    var act = t.getAttribute('data-bk-act')
    var id = t.getAttribute('data-id')
    if (act === 'new') editBook(null)
    else if (act === 'open') openBook(id)
    else if (act === 'fstatus') { state.status = t.getAttribute('data-v'); renderFilters(); render() }
    else if (act === 'ftag') { state.tag = t.getAttribute('data-v'); renderFilters(); render() }
    else if (act === 'save') saveBook()
    else if (act === 'cancel') closeModal()
    else if (act === 'pickcover') pickCover()
    else if (act === 'setcover') { state._cover = t.getAttribute('data-v'); var box0 = document.getElementById('bk-modal-box'); box0.querySelectorAll('.bk-covers span').forEach(function (s) { s.classList.toggle('on', s.getAttribute('data-v') === state._cover) }); var url0 = document.getElementById('bk-cover-url'); if (url0) url0.value = '' }
    else if (act === 'del') delBook()
    else if (act === 'import' || act === 'urlimport') startImport(act)
  }

  /* ---------- 导入：本地文件 / 网址 ---------- */
  function startImport(kind) {
    if (kind === 'urlimport') {
      uiPrompt('输入书籍/文章网址：', 'https://').then(function (u) {
        if (!u || !/^https?:\/\//i.test(u.trim())) return
        showToast('正在抓取网页信息…')
        api('/api/books/fetch-url', 'POST', { url: u.trim() }).then(function (d) {
        var ensure = state.editing ? Promise.resolve(state.editing) : api('/api/books', 'POST', { title: d.title || '网页导入', format: 'url', source: { type: 'url', url: u.trim() } })
        ensure.then(function (book) {
          state.editing = book
          if (!state.books.some(function (x) { return x.id === book.id })) syncBook(book)
          renderModalFields(book)
          var patch = {
            title: d.title || book.title,
            author: d.author || '',
            description: d.description || '',
            source: { type: 'url', url: u.trim() },
            format: 'url',
          }
          if (d.cover && /^data:/.test(d.cover)) {
            return api('/api/books/' + book.id + '/cover', 'POST', { name: 'cover.jpg', data: d.cover.split(',')[1] })
              .then(function (nb) { syncBook(nb); patch.cover = nb.cover })
              .catch(function () { patch.cover = d.cover })
              .then(function () { return patch })
          }
          return patch
        }).then(function (patch) {
          return api('/api/books/' + state.editing.id, 'PUT', patch)
        }).then(function (nb) {
          syncBook(nb)
          state.editing = nb
          renderModalFields(nb)
          showToast('已抓取并填入，点封面即可阅读')
        }).catch(function (e) { showToast('导入失败: ' + e.message) })
        })
        .catch(function (e) { showToast('抓取失败: ' + e.message) })
      })
      return
    }
    var inp = document.createElement('input')
    inp.type = 'file'
    inp.accept = '.epub,.pdf,.txt,.md'
    inp.onchange = function () { if (inp.files[0]) importLocalFile(inp.files[0]) }
    inp.click()
  }

  function importLocalFile(file) {
    showToast('正在导入 ' + file.name + ' …')
    // 1. 确保有书（新建时先用文件名占位）
    var ensure = state.editing ? Promise.resolve(state.editing) : api('/api/books', 'POST', { title: file.name.replace(/\.[^.]+$/, ''), format: 'txt' })
    ensure.then(function (book) {
      state.editing = book
      if (!state.books.some(function (x) { return x.id === book.id })) syncBook(book)
      renderModalFields(book)
      // 2. 直接上传原始文件（不做 base64，支持大文件）
      return fetch('/api/books/' + encodeURIComponent(book.id) + '/file?name=' + encodeURIComponent(file.name), {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file,
      }).then(function (r) {
        return r.json().then(function (d) { if (!r.ok) throw new Error(d.error || ('HTTP ' + r.status)); return d })
      })
    }).then(function (nb) {
      syncBook(nb)
      state.editing = nb
      renderModalFields(nb)
      showToast('文件已导入，正在提取信息…')
      autoFill(nb, file)
    }).catch(function (e) { showToast('导入失败: ' + e.message) })
  }

  // 3. 按格式自动提取：epub(OPF) / pdf(元数据+大纲) / txt(首行+章节)
  function autoFill(book, file) {
    var patch = {}
    if (book.format === 'epub') autoFillEpub(book, file, patch)
    else if (book.format === 'pdf') autoFillPdf(book, file, patch)
    else autoFillText(book, file, patch)
  }

  function autoFillEpub(book, file, patch) {
    loadScript('/vendor/jszip.min.js', function () {
      if (!window.JSZip) { applyAutofill(book, patch); return }
      file.arrayBuffer().then(function (ab) { return window.JSZip.loadAsync(ab) })
        .then(function (zip) {
          return zip.file('META-INF/container.xml').async('string').then(function (xml) {
            var opfPath = (xml.match(/full-path="([^"]+)"/) || [])[1] || 'content.opf'
            return zip.file(opfPath).async('string').then(function (opf) { return { zip: zip, opf: opf } })
          })
        }).then(function (r) {
          var t = (r.opf.match(/<dc:title[^>]*>([^<]+)</) || [])[1]
          var a = (r.opf.match(/<dc:creator[^>]*>([^<]+)</) || [])[1]
          if (t) patch.title = t.trim()
          if (a) patch.author = a.trim()
          var d = (r.opf.match(/<dc:description[^>]*>([^<]+)</) || [])[1]
          if (d) patch.description = d.trim().slice(0, 500)
          var items = r.opf.match(/<item[^>]+>/g) || []
          var coverHref = ''
          items.forEach(function (it) {
            if (/properties=["']cover-image["']/.test(it) || /id=["'][^"']*cover[^"']*["']/i.test(it)) {
              var h = (it.match(/href=["']([^"']+)["']/) || [])[1]
              if (h && /\.(jpe?g|png|webp|gif)$/i.test(h)) coverHref = h
            }
          })
          if (coverHref) {
            return r.zip.file(coverHref.replace(/^\//, '')).async('base64').then(function (b64) {
              return uploadCoverData('data:image/jpeg;base64,' + b64, 'cover.jpg').then(function (url) { patch.cover = url })
            }).catch(function () {})
          }
        }).then(function () { applyAutofill(book, patch) }).catch(function () { applyAutofill(book, patch) })
    })
  }

  function autoFillPdf(book, file, patch) {
    import('/vendor/pdf.min.mjs').then(function (pdfjsLib) {
      window.pdfjsLib = pdfjsLib
      pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.mjs'
      return file.arrayBuffer().then(function (ab) {
        return pdfjsLib.getDocument({ data: new Uint8Array(ab) }).promise
      }).then(function (doc) {
        return doc.getMetadata().then(function (md) {
          if (md.info && md.info.Title) patch.title = String(md.info.Title).slice(0, 120)
          if (md.info && md.info.Author) patch.author = String(md.info.Author).slice(0, 60)
          return doc.getOutline().then(function (outline) {
            var toc = flattenOutline(outline)
            if (toc.length) patch.toc = toc
          })
        }).then(function () {
          return doc.getPage(1).then(function (page) {
            var vp = page.getViewport({ scale: 0.4 })
            var c = document.createElement('canvas')
            c.width = vp.width; c.height = vp.height
            return page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise.then(function () {
              return new Promise(function (resolve) {
                c.toBlob(function (blob) {
                  var r2 = new FileReader()
                  r2.onload = function () {
                    uploadCoverData(String(r2.result), 'cover.jpg').then(function (url) { patch.cover = url; resolve() }).catch(resolve)
                  }
                  r2.readAsDataURL(blob)
                })
              })
            })
          }).catch(function () {})
        }).then(function () { doc.destroy(); applyAutofill(book, patch) })
      }).catch(function () { applyAutofill(book, patch) })
    }).catch(function () { applyAutofill(book, patch) })
  }

  function autoFillText(book, file, patch) {
    file.text().then(function (text) {
      var lines = text.split(/\r?\n/)
      var first = ''
      for (var li = 0; li < lines.length; li++) { if (lines[li].trim()) { first = lines[li].trim(); break } }
      if (first && first.length <= 40 && !/^(第.+章|chapter\s+\d)/i.test(first)) patch.title = first
      var toc = []
      lines.forEach(function (ln) {
        var m = ln.match(/^\s*(#{1,3})\s+(.+)$/) || ln.match(/^\s*((?:第[^\n]{1,20}章|[Cc]hapter\s+\d+)[^\n]{0,30})\s*$/)
        if (m) toc.push({ label: (m[2] || m[1]).trim().slice(0, 40) })
        if (toc.length >= 60) return
      })
      if (toc.length) patch.toc = toc
      applyAutofill(book, patch)
    }).catch(function () { applyAutofill(book, patch) })
  }

  function flattenOutline(outline, depth) {
    if (!outline || !outline.length) return []
    var out = []
    outline.forEach(function (it) {
      out.push({ label: String(it.title || '').slice(0, 40), page: it.dest ? undefined : undefined })
      if (it.items && it.items.length && (depth || 0) < 2) out = out.concat(flattenOutline(it.items, (depth || 0) + 1))
    })
    return out.slice(0, 60)
  }

  function uploadCoverData(dataUrl, name) {
    return api('/api/books/' + state.editing.id + '/cover', 'POST', { name: name || 'cover.jpg', data: String(dataUrl).split(',')[1] })
      .then(function (nb) { syncBook(nb); return nb.cover })
  }

  function fillForm(d) {
    if (d.title) document.getElementById('bk-title').value = d.title
    if (d.author && document.getElementById('bk-author')) document.getElementById('bk-author').value = d.author
    if (d.description && document.getElementById('bk-desc')) document.getElementById('bk-desc').value = d.description
    if (d.coverUrl && document.getElementById('bk-cover-url')) document.getElementById('bk-cover-url').value = d.coverUrl
  }

  function renderModalFields(book) {
    fillForm(book)
    if (state._cover) { /* keep */ }
  }

  function applyAutofill(book, patch) {
    if (!Object.keys(patch).length) { showToast('已导入，未提取到更多信息'); return }
    api('/api/books/' + book.id, 'PUT', patch).then(function (nb) {
      syncBook(nb)
      state.editing = nb
      renderModalFields(nb)
      showToast('已自动填入：' + (patch.title || '') + (patch.author ? ' / ' + patch.author : '') + (patch.cover ? ' + 封面' : '') + (patch.toc ? ' + 目录' : ''))
    }).catch(function (e) { showToast('保存失败: ' + e.message) })
  }

  function syncBook(b) {
    var i = state.books.findIndex(function (x) { return x.id === b.id })
    if (i >= 0) state.books[i] = b
    else state.books.unshift(b)
    renderFilters()
    render()
  }

  function openBook(id) {
    var b = null
    for (var i = 0; i < state.books.length; i++) if (state.books[i].id === id) b = state.books[i]
    if (!b) return
    loadScript('/js/reader.js', function () { window.openReader(id) })
  }

  /* ---------- 新建/编辑 ---------- */
  function editBook(book) {
    state.editing = book || null
    state._cover = book ? book.cover : '📕'
    var isImg = book && /^\/api\//.test(book.cover)
    var h = '<h3>' + (book ? '编辑书籍' : '添加书籍') + '</h3>' +
      '<div class="bk-imp">' +
      '<button class="bk-btn primary" data-bk-act="import">📂 导入本地文件</button>' +
      '<button class="bk-btn" data-bk-act="urlimport">🌐 从网址导入</button>' +
      '<span class="bk-imp-t">epub / pdf / txt / md，自动填书名、作者、封面、目录</span></div>' +
      '<div class="bk-f"><label>书名 *</label><input id="bk-title" value="' + esc(book ? book.title : '') + '" placeholder="导入后自动填写"></div>' +
      '<div class="bk-f-row"><div class="bk-f"><label>作者</label><input id="bk-author" value="' + esc(book ? book.author : '') + '" placeholder="尤瓦尔·赫拉利"></div>' +
      '<div class="bk-f"><label>状态</label><select id="bk-status"><option value="want"' + (book && book.status === 'want' ? ' selected' : '') + '>想读</option><option value="reading"' + (book && book.status === 'reading' ? ' selected' : '') + '>在读</option><option value="done"' + (book && book.status === 'done' ? ' selected' : '') + '>读完</option></select></div></div>' +
      '<div class="bk-f"><label>标签（逗号分隔）</label><input id="bk-tags" value="' + esc(book ? (book.tags || []).join(',') : '') + '" placeholder="历史,社科"></div>' +
      '<div class="bk-f"><label>封面</label><div class="bk-covers">' + COVERS.map(function (c) { return '<span data-bk-act="setcover" data-v="' + c + '" class="' + (state._cover === c ? 'on' : '') + '">' + c + '</span>' }).join('') + '</div>' +
      '<div style="display:flex;gap:8px;margin-top:8px"><input id="bk-cover-url" placeholder="或粘贴封面图片 URL" value="' + (isImg ? esc(book.cover) : '') + '" style="flex:1;padding:8px 10px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);border-radius:8px;color:#fafafa;font-size:12px;outline:none"><button class="bk-btn" data-bk-act="pickcover">上传封面</button></div></div>' +
      '<div class="bk-f"><label>简介</label><textarea id="bk-desc" placeholder="这本书讲什么…">' + esc(book ? book.description : '') + '</textarea></div>' +
      '<div class="bk-btns">' +
      (book ? '<button class="bk-btn danger" data-bk-act="del">删除</button>' : '') +
      '<button class="bk-btn" data-bk-act="cancel">取消</button>' +
      '<button class="bk-btn primary" data-bk-act="save">保存</button></div>'
    document.getElementById('bk-modal-box').innerHTML = h
    document.getElementById('bk-modal').classList.add('show')
  }

  function pickCover() {
    var inp = document.createElement('input')
    inp.type = 'file'
    inp.accept = 'image/*'
    inp.onchange = function () {
      var f = inp.files[0]
      if (!f || !state.editing) { showToast('请先保存书籍再上传封面'); return }
      var fr = new FileReader()
      fr.onload = function () {
        api('/api/books/' + state.editing.id + '/cover', 'POST', { name: f.name, data: String(fr.result).split(',')[1] })
          .then(function (nb) { showToast('封面已更新'); state.editing = nb; var i = state.books.findIndex(function (x) { return x.id === nb.id }); if (i >= 0) state.books[i] = nb; render() })
          .catch(function (e) { showToast('上传失败: ' + e.message) })
      }
      fr.readAsDataURL(f)
    }
    inp.click()
  }

  function saveBook() {
    var title = (document.getElementById('bk-title').value || '').trim()
    if (!title) { showToast('请填写书名'); return }
    var coverUrl = (document.getElementById('bk-cover-url').value || '').trim()
    var payload = {
      title: title,
      author: (document.getElementById('bk-author').value || '').trim(),
      status: document.getElementById('bk-status').value,
      tags: (document.getElementById('bk-tags').value || '').split(/[,，]/).map(function (t) { return t.trim() }).filter(Boolean),
      cover: coverUrl || state._cover || '📕',
      description: (document.getElementById('bk-desc').value || '').trim(),
    }
    if (state.editing) {
      api('/api/books/' + state.editing.id, 'PUT', payload).then(function (nb) {
        var i = state.books.findIndex(function (x) { return x.id === nb.id })
        if (i >= 0) state.books[i] = nb
        closeModal(); render(); showToast('已保存')
      }).catch(function (e) { showToast('保存失败: ' + e.message) })
    } else {
      api('/api/books', 'POST', payload).then(function (nb) {
        state.books.unshift(nb)
        closeModal(); renderFilters(); render(); showToast('已添加，点封面开始阅读')
      }).catch(function (e) { showToast('添加失败: ' + e.message) })
    }
  }

  function delBook(book) {
    var b = book || state.editing
    if (!b) return
    if (!confirm('删除《' + b.title + '》及其文件？不可恢复。')) return
    api('/api/books/' + b.id, 'DELETE').then(function () {
      state.books = state.books.filter(function (x) { return x.id !== b.id })
      closeModal(); renderFilters(); render(); showToast('已删除')
    }).catch(function (e) { showToast('删除失败: ' + e.message) })
  }

  /* ---------- 右键菜单 ---------- */
  function onBookContext(e) {
    var card = e.target.closest('.bk-card[data-id]')
    if (!card) return
    e.preventDefault()
    var id = card.getAttribute('data-id')
    var b = null
    for (var i = 0; i < state.books.length; i++) if (state.books[i].id === id) b = state.books[i]
    if (!b) return
    var old = document.getElementById('bk-menu')
    if (old) old.remove()
    var m = document.createElement('div')
    m.id = 'bk-menu'
    m.className = 'bk-menu'
    m.innerHTML = '<div class="bk-menu-i" data-bk-menu="open">📖 打开阅读</div>' +
      '<div class="bk-menu-i" data-bk-menu="edit">✏️ 编辑信息</div>' +
      '<div class="bk-menu-i danger" data-bk-menu="del">🗑 删除</div>'
    m.style.left = Math.min(e.clientX, window.innerWidth - 140) + 'px'
    m.style.top = Math.min(e.clientY, window.innerHeight - 110) + 'px'
    document.body.appendChild(m)
    m.querySelectorAll('[data-bk-menu]').forEach(function (it) {
      it.onclick = function () {
        m.remove()
        var act = it.getAttribute('data-bk-menu')
        if (act === 'open') openBook(b.id)
        else if (act === 'edit') editBook(b)
        else if (act === 'del') delBook(b)
      }
    })
    setTimeout(function () {
      document.addEventListener('click', function close() {
        var mm = document.getElementById('bk-menu')
        if (mm) mm.remove()
        document.removeEventListener('click', close)
      })
    }, 10)
  }

  function closeModal() { document.getElementById('bk-modal').classList.remove('show'); state.editing = null }

  // 供阅读器回调：刷新书架数据
  window.__bkReload = load
})()
