/* ===== 专业块编辑器（Notion 风格：斜杠命令/块菜单/拖拽/待办/代码/图片）
   桥接设计：blocks ↔ Markdown 双向转换 → 存储/双链/版本/图谱全部复用知识内核 ===== */
(function () {
  var CID = 0
  function nid() { return 'b' + (++CID) + '_' + Math.random().toString(36).slice(2, 6) }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') }

  /* ---------- Markdown → blocks ---------- */
  function parseBlocks(md) {
    var lines = String(md || '').replace(/\r\n/g, '\n').split('\n')
    var blocks = []
    var i = 0
    while (i < lines.length) {
      var line = lines[i]
      var m
      if (/^```/.test(line)) {
        var lang = line.replace(/^```/, '').trim()
        var buf = []
        i++
        while (i < lines.length && !/^```/.test(lines[i])) { buf.push(lines[i]); i++ }
        i++
        blocks.push({ id: nid(), type: 'code', text: buf.join('\n'), meta: { lang: lang } })
        continue
      }
      if (/^\s*(---|\*\*\*|___)\s*$/.test(line)) { blocks.push({ id: nid(), type: 'divider', text: '', meta: {} }); i++; continue }
      if ((m = line.match(/^(#{1,3})\s+(.*)$/))) { blocks.push({ id: nid(), type: 'h' + m[1].length, text: m[2], meta: {} }); i++; continue }
      if ((m = line.match(/^[-*+]\s+\[([ xX])\]\s*(.*)$/))) { blocks.push({ id: nid(), type: 'todo', text: m[2], meta: { checked: m[1].toLowerCase() === 'x' } }); i++; continue }
      if ((m = line.match(/^(\s*)[-*+]\s+(.*)$/))) { blocks.push({ id: nid(), type: 'bullet', text: m[2], meta: { indent: Math.floor(m[1].length / 2) } }); i++; continue }
      if ((m = line.match(/^(\s*)\d+[.)]\s+(.*)$/))) { blocks.push({ id: nid(), type: 'num', text: m[2], meta: { indent: Math.floor(m[1].length / 2) } }); i++; continue }
      if ((m = line.match(/^>\s?(.*)$/))) { blocks.push({ id: nid(), type: 'quote', text: m[1], meta: {} }); i++; continue }
      if ((m = line.match(/^!\[([^\]]*)\]\(([^)]+)\)\s*$/))) { blocks.push({ id: nid(), type: 'image', text: '', meta: { url: m[2], alt: m[1] } }); i++; continue }
      if (line.trim() === '') { i++; continue }
      blocks.push({ id: nid(), type: 'text', text: line, meta: {} })
      i++
    }
    if (!blocks.length) blocks.push({ id: nid(), type: 'text', text: '', meta: {} })
    return blocks
  }

  /* ---------- blocks → Markdown ---------- */
  function serializeBlocks(blocks) {
    var out = []
    blocks.forEach(function (b) {
      var t = (b.text || '').replace(/\s+$/, '')
      var ind = new Array((b.meta.indent || 0) * 2 + 1).join(' ')
      switch (b.type) {
        case 'h1': out.push('# ' + t); break
        case 'h2': out.push('## ' + t); break
        case 'h3': out.push('### ' + t); break
        case 'bullet': out.push(ind + '- ' + t); break
        case 'num': out.push(ind + '1. ' + t); break
        case 'todo': out.push(ind + '- [' + (b.meta.checked ? 'x' : ' ') + '] ' + t); break
        case 'quote': out.push('> ' + t); break
        case 'code': out.push('```' + (b.meta.lang || '') + '\n' + (b.text || '') + '\n```'); break
        case 'divider': out.push('---'); break
        case 'image': out.push('![' + (b.meta.alt || '') + '](' + (b.meta.url || '') + ')'); break
        default: if (t !== '' || blocks.length > 1) out.push(t)
      }
    })
    return out.join('\n\n')
  }

  /* ---------- 行内渲染（粗体/斜体/代码/高亮/链接/颜色span） ---------- */
  function inline(s) {
    var h = String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    h = h.replace(/`([^`]+)`/g, '<code>$1</code>')
    h = h.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    h = h.replace(/~~([^~]+)~~/g, '<del>$1</del>')
    h = h.replace(/==([^=]+)==/g, '<mark>$1</mark>')
    h = h.replace(/\[\[([^\]]+)\]\]/g, '<a class="kb-link" data-kblink="$1">$1</a>')
    h = h.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    // 颜色 span：编辑器自己生成的内联样式，转义后还原（仅白名单 color/background-color）。
    // 注意 kb-editor 的 esc 不转义引号，所以这里是直引号而非 &quot;
    h = h.replace(/&lt;span style="(color|background-color):(#[0-9a-fA-F]{3,8})"&gt;/g, '<span style="$1:$2">')
    h = h.replace(/&lt;\/span&gt;/g, '</span>')
    return h
  }

  var SLASH_ITEMS = [
    { t: 'text', label: '正文', desc: '普通段落' },
    { t: 'h1', label: '标题 1', desc: '大标题' },
    { t: 'h2', label: '标题 2', desc: '中标题' },
    { t: 'h3', label: '标题 3', desc: '小标题' },
    { t: 'bullet', label: '无序列表', desc: '- 项目符号' },
    { t: 'num', label: '有序列表', desc: '1. 编号' },
    { t: 'todo', label: '待办', desc: '带勾选框' },
    { t: 'quote', label: '引用', desc: '> 引用块' },
    { t: 'code', label: '代码块', desc: '``` 代码' },
    { t: 'divider', label: '分割线', desc: '---' },
    { t: 'image', label: '图片', desc: '粘贴/上传图片' },
    { t: 'link', label: '链接到页面', desc: '引用其他主题 [[ ]' },
    { t: 'page', label: '子页面', desc: '在当前页内嵌套新页面' },
  ]

  /* ---------- 编辑器 ---------- */
  function BlockEditor(container, opts) {
    this.el = container
    this.opts = opts || {}
    this.blocks = []
  }
  BlockEditor.prototype.setMarkdown = function (md) { this.blocks = parseBlocks(md); this.render() }
  BlockEditor.prototype.getMarkdown = function () { this.syncFromDom(); return serializeBlocks(this.blocks) }
  BlockEditor.prototype.find = function (id) { for (var i = 0; i < this.blocks.length; i++) if (this.blocks[i].id === id) return this.blocks[i]; return null }
  BlockEditor.prototype.idx = function (id) { for (var i = 0; i < this.blocks.length; i++) if (this.blocks[i].id === id) return i; return -1 }
  BlockEditor.prototype.syncFromDom = function () {
    var self = this
    this.el.querySelectorAll('.kb-block').forEach(function (node) {
      var b = self.find(node.getAttribute('data-id'))
      if (!b) return
      // 只同步勾选态：文本以 input 事件维护的模型为准。
      // 失焦渲染后 DOM 里是真 HTML，再读 innerText 会把 **/$() 等语法丢掉。
      var cb = node.querySelector('.kb-todo input')
      if (b.type === 'todo' && cb) b.meta.checked = cb.checked
    })
  }
  BlockEditor.prototype.render = function () {
    var self = this
    var h = ''
    this.blocks.forEach(function (b, i) { h += self.blockHtml(b, i) })
    this.el.innerHTML = h
    this.bind()
  }
  BlockEditor.prototype.blockHtml = function (b, i) {
    var id = b.id
    var inner = ''
    switch (b.type) {
      case 'divider':
        inner = '<div class="kb-divider"></div>'; break
      case 'code':
        inner = '<div class="kb-code"><div class="kb-code-lang">' + esc(b.meta.lang || 'code') + '</div><pre class="kb-ed" contenteditable="true" data-plain="1" spellcheck="false">' + esc(b.text) + '</pre></div>'; break
      case 'image':
        inner = '<div class="kb-img-block"><img src="' + esc(b.meta.url) + '" alt="' + esc(b.meta.alt) + '"><input class="kb-img-url" value="' + esc(b.meta.url) + '" placeholder="图片地址" spellcheck="false"></div>'; break
      case 'todo':
        inner = '<div class="kb-todo' + (b.meta.checked ? ' done' : '') + '"><input type="checkbox" ' + (b.meta.checked ? 'checked' : '') + '><span class="kb-ed" contenteditable="true" data-placeholder="待办事项">' + inline(b.text) + '</span></div>'; break
      case 'quote':
        inner = '<div class="kb-quote"><span class="kb-ed" contenteditable="true" data-placeholder="引用">' + inline(b.text) + '</span></div>'; break
      case 'bullet':
      case 'num':
        inner = '<div class="kb-li"><span class="kb-li-dot' + (b.type === 'num' ? ' n' : '') + '">' + (b.type === 'num' ? '1.' : '•') + '</span><span class="kb-ed" contenteditable="true" data-placeholder="列表项" style="margin-left:' + ((b.meta.indent || 0) * 22) + 'px">' + inline(b.text) + '</span></div>'; break
      case 'h1': case 'h2': case 'h3':
        inner = '<div class="kb-hd ' + b.type + '"><span class="kb-ed" contenteditable="true" data-placeholder="标题">' + inline(b.text) + '</span></div>'; break
      default:
        inner = '<div class="kb-p"><span class="kb-ed" contenteditable="true" data-placeholder="输入 / 唤起命令，或直接开始书写">' + inline(b.text) + '</span></div>'
    }
    var handle = '<div class="kb-grip" data-kb-act="grip" data-id="' + id + '" title="拖动排序 / 点击打开块菜单" draggable="true">⋮⋮</div>' +
      '<div class="kb-plus" data-kb-act="plus" data-id="' + id + '" title="在下方插入块">+</div>'
    var menu = (b.type === 'divider' || b.type === 'image') ? '' : '<div class="kb-bmenu" data-id="' + id + '">' + blockMenuHtml() + '</div>'
    return '<div class="kb-block kb-b-' + b.type + (b.type === 'text' ? ' kb-b-empty' : '') + '" data-id="' + id + '" data-i="' + i + '">' + handle + '<div class="kb-bc">' + inner + '</div>' + menu + '</div>'
  }
  function blockMenuHtml() {
    var types = [['text', '正文'], ['h1', '标题1'], ['h2', '标题2'], ['h3', '标题3'], ['bullet', '无序列表'], ['num', '有序列表'], ['todo', '待办'], ['quote', '引用'], ['code', '代码块']]
    var h = '<div class="kb-bmenu-in">'
    types.forEach(function (t) { h += '<button data-kb-turn="' + t[0] + '" onmousedown="event.preventDefault()">转' + t[1] + '</button>' })
    h += '<button data-kb-mv="-1" onmousedown="event.preventDefault()">上移</button><button data-kb-mv="1" onmousedown="event.preventDefault()">下移</button>'
    h += '<button data-kb-copy onmousedown="event.preventDefault()">复制</button><button data-kb-del onmousedown="event.preventDefault()">删除</button></div>'
    return h
  }
  /* ---------- 事件绑定 ---------- */
  BlockEditor.prototype.bind = function () {
    var self = this
    this.el.addEventListener('mousedown', function (e) {
      var a = e.target.closest('a.kb-link[data-kblink]')
      if (a && self.opts.onOpenLink) { e.preventDefault(); self.opts.onOpenLink(a.getAttribute('data-kblink')) }
    })
    this.el.addEventListener('contextmenu', function (e) {
      var ed = e.target.closest('.kb-ed')
      if (!ed) return
      e.preventDefault()
      self.el.querySelectorAll('.kb-block').forEach(function (n) { n.classList.remove('focus') })
      var blk = ed.closest('.kb-block')
      if (blk) blk.classList.add('focus')
      self._openInsertMenu(e.clientX, e.clientY)
    })
    this.el.querySelectorAll('.kb-ed').forEach(function (ed) {
      ed.addEventListener('keydown', function (e) { self.onKey(e, ed) })
      ed.addEventListener('focus', function () {
        self.el.querySelectorAll('.kb-block').forEach(function (n) { n.classList.remove('focus') })
        ed.closest('.kb-block').classList.add('focus')
        // 聚焦 = 编辑 markdown 源：把渲染过的 DOM 还原成原始文本，避免语法丢失
        var bb = self.find(ed.closest('.kb-block').getAttribute('data-id'))
        if (bb && ed.textContent !== (bb.text || '')) {
          ed.textContent = bb.text || ''
          var rr = document.createRange()
          rr.selectNodeContents(ed)
          rr.collapse(false)
          var ss = window.getSelection()
          ss.removeAllRanges()
          ss.addRange(rr)
        }
      })
      ed.addEventListener('blur', function () {
        var bb = self.find(ed.closest('.kb-block').getAttribute('data-id'))
        // 失焦 = 渲染预览（color span/粗体/高亮等当场可见）
        if (bb) ed.innerHTML = inline(bb.text || '')
      })
      ed.addEventListener('input', function () {
        var b = self.find(ed.closest('.kb-block').getAttribute('data-id'))
        if (b && /^(text|bullet|num|todo|quote|h1|h2|h3)$/.test(b.type)) b.text = ed.innerText
        if (b) ed.closest('.kb-block').classList.toggle('kb-b-empty', !(b.text || '').trim() && b.type === 'text')
        if (b && /^(text|bullet|num|todo|quote|h1|h2|h3)$/.test(b.type)) self.maybeMention(ed)
        if (self.opts.onChange) self.opts.onChange()
      })
      ed.addEventListener('paste', function (e) {
        var items = e.clipboardData && e.clipboardData.items
        if (!items) return
        for (var i = 0; i < items.length; i++) {
          if (items[i].kind === 'file' && /^image\//.test(items[i].type || '')) {
            e.preventDefault()
            var f = items[i].getAsFile()
            if (self.opts.onImage) self.opts.onImage(f)
            return
          }
        }
      })
    })
    this.el.querySelectorAll('.kb-todo input').forEach(function (cb) {
      cb.addEventListener('change', function () {
        var b = self.find(cb.closest('.kb-block').getAttribute('data-id'))
        if (b) { b.meta.checked = cb.checked; cb.closest('.kb-todo').classList.toggle('done', cb.checked) }
        if (self.opts.onChange) self.opts.onChange()
      })
    })
    this.el.querySelectorAll('.kb-img-url').forEach(function (inp) {
      inp.addEventListener('change', function () {
        var b = self.find(inp.closest('.kb-block').getAttribute('data-id'))
        if (b) {
          b.meta.url = inp.value
          var img = inp.closest('.kb-img-block').querySelector('img')
          if (img) img.src = inp.value
        }
        if (self.opts.onChange) self.opts.onChange()
      })
    })
    this.el.querySelectorAll('[data-kb-act]').forEach(function (h) {
      var act = h.getAttribute('data-kb-act')
      var id = h.getAttribute('data-id')
      if (act === 'grip') {
        h.addEventListener('click', function (e) {
          e.stopPropagation()
          var menu = h.parentNode.querySelector('.kb-bmenu')
          self.el.querySelectorAll('.kb-bmenu').forEach(function (m) { if (m !== menu) m.classList.remove('show') })
          if (menu) menu.classList.toggle('show')
        })
        h.addEventListener('dragstart', function (e) {
          e.dataTransfer.setData('text/kb-block', id)
          e.dataTransfer.effectAllowed = 'move'
        })
      }
      if (act === 'plus') {
        h.addEventListener('click', function (e) {
          e.stopPropagation()
          self.insertAfter(id, { id: nid(), type: 'text', text: '', meta: {} }, true)
        })
      }
    })
    this.el.querySelectorAll('.kb-bmenu button').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation()
        var id = btn.closest('.kb-bmenu').getAttribute('data-id')
        var b = self.find(id)
        if (!b) return
        if (btn.hasAttribute('data-kb-turn')) {
          b.type = btn.getAttribute('data-kb-turn')
          if (b.type === 'todo' && b.meta.checked === undefined) b.meta.checked = false
          if ((b.type === 'bullet' || b.type === 'num') && !b.meta.indent) b.meta.indent = 0
        }
        else if (btn.hasAttribute('data-kb-mv')) self.move(id, parseInt(btn.getAttribute('data-kb-mv'), 10))
        else if (btn.hasAttribute('data-kb-copy')) {
          var copy = JSON.parse(JSON.stringify(b))
          copy.id = nid()
          self.insertAfter(id, copy, false)
        }
        else if (btn.hasAttribute('data-kb-del')) self.remove(id)
        self.render()
        if (self.opts.onChange) self.opts.onChange()
      })
    })
    this.el.querySelectorAll('.kb-block').forEach(function (node) {
      node.addEventListener('dragover', function (e) {
        if (!e.dataTransfer.types.contains('text/kb-block')) return
        e.preventDefault()
        node.classList.add('kb-drop')
      })
      node.addEventListener('dragleave', function () { node.classList.remove('kb-drop') })
      node.addEventListener('drop', function (e) {
        node.classList.remove('kb-drop')
        var dragId = e.dataTransfer.getData('text/kb-block')
        if (!dragId || dragId === node.getAttribute('data-id')) return
        e.preventDefault()
        e.stopPropagation()
        self.moveTo(dragId, node.getAttribute('data-id'), e.offsetY < node.clientHeight / 2)
        self.render()
        if (self.opts.onChange) self.opts.onChange()
      })
    })
    this.el.addEventListener('dragover', function (e) { if (e.dataTransfer.types.contains('Files')) e.preventDefault() })
    this.el.addEventListener('drop', function (e) {
      if (!e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return
      var f = e.dataTransfer.files[0]
      if (/^image\//.test(f.type || '') && self.opts.onImage) {
        e.preventDefault()
        self.opts.onImage(f)
      }
    })
  }
  /* ---------- 光标工具 ---------- */
  function isAtStart(ed) {
    var sel = window.getSelection()
    if (!sel || !sel.rangeCount) return true
    var r = sel.getRangeAt(0)
    if (!r.collapsed) return false
    var pre = r.cloneRange()
    pre.selectNodeContents(ed)
    pre.setEnd(r.endContainer, r.endOffset)
    return pre.toString().length === 0
  }
  function isAtEnd(ed) {
    var sel = window.getSelection()
    if (!sel || !sel.rangeCount) return false
    var r = sel.getRangeAt(0)
    var post = r.cloneRange()
    post.selectNodeContents(ed)
    post.setStart(r.endContainer, r.endOffset)
    return post.toString().length === 0
  }
  function isAtEdge(ed, top) {
    var sel = window.getSelection()
    if (!sel || !sel.rangeCount) return false
    var r = sel.getRangeAt(0)
    var pre = r.cloneRange()
    pre.selectNodeContents(ed)
    pre.setEnd(r.endContainer, r.endOffset)
    var before = pre.toString()
    var post = r.cloneRange()
    post.selectNodeContents(ed)
    post.setStart(r.endContainer, r.endOffset)
    var after = post.toString()
    return top ? before.length === 0 : after.length === 0
  }

  /* ---------- 键盘 ---------- */
  BlockEditor.prototype.onKey = function (e, ed) {
    var block = ed.closest('.kb-block')
    var id = block.getAttribute('data-id')
    var b = this.find(id)
    if (!b) return
    if (this._mention) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); this._mentionMove(e.key === 'ArrowDown' ? 1 : -1); return }
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this._mentionPick(); return }
      if (e.key === 'Escape') { e.preventDefault(); this.closeMention(); return }
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      e.preventDefault()
      if (this.opts.onSave) this.opts.onSave()
      return
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      b.text = ed.innerText.replace(/\n$/, '')
      if ((b.type === 'bullet' || b.type === 'num' || b.type === 'todo' || b.type === 'quote') && !b.text.trim() && !b.meta.indent) {
        b.type = 'text'
        this.render()
        this.focusBlock(id, true)
        return
      }
      var carry = (b.type === 'bullet' || b.type === 'num' || b.type === 'todo')
      var nb = carry
        ? { id: nid(), type: b.type, text: '', meta: b.type === 'todo' ? { checked: false, indent: b.meta.indent || 0 } : { indent: b.meta.indent || 0 } }
        : { id: nid(), type: 'text', text: '', meta: {} }
      this.insertAfter(id, nb, true)
      return
    }
    if (e.key === 'Backspace' && isAtStart(ed)) {
      e.preventDefault()
      if ((b.type === 'bullet' || b.type === 'num' || b.type === 'todo') && (b.meta.indent || 0) > 0) {
        b.meta.indent--
        this.render()
        this.focusBlock(id, true)
        return
      }
      if (b.type !== 'text') {
        b.type = 'text'
        this.render()
        this.focusBlock(id, true)
        return
      }
      var pi = this.idx(id)
      if (pi > 0) {
        var prev = this.blocks[pi - 1]
        var plen = (prev.text || '').length
        prev.text = (prev.text || '') + (b.text || '')
        this.splice(id)
        this.render()
        this.focusBlock(prev.id, false, plen)
      }
      return
    }
    if (e.key === 'Tab' && (b.type === 'bullet' || b.type === 'num' || b.type === 'todo')) {
      e.preventDefault()
      b.meta.indent = Math.max(0, Math.min(4, (b.meta.indent || 0) + (e.shiftKey ? -1 : 1)))
      this.render()
      this.focusBlock(id, true)
      return
    }
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && isAtEdge(ed, e.key === 'ArrowUp')) {
      e.preventDefault()
      var di = this.idx(id) + (e.key === 'ArrowUp' ? -1 : 1)
      if (di >= 0 && di < this.blocks.length) this.focusBlock(this.blocks[di].id, true)
      return
    }
    if (e.key === '/' && isAtEnd(ed) && !(b.text || '').trim()) {
      e.preventDefault()
      this.openSlash(block, id)
      return
    }
    if (e.key === ' ' && isAtEnd(ed)) {
      var raw = ed.innerText
      var t = raw.trim()
      var map = { '#': 'h1', '##': 'h2', '###': 'h3', '-': 'bullet', '*': 'bullet', '1.': 'num', '>': 'quote', '[]': 'todo', '[ ]': 'todo' }
      if (map[t]) {
        e.preventDefault()
        b.type = map[t]
        if (b.type === 'todo') b.meta.checked = false
        if ((b.type === 'bullet' || b.type === 'num') && !b.meta.indent) b.meta.indent = 0
        // 保留标记后面的正文（Notion 行为：## 标题 → 标题块含着文字）
        b.text = raw.slice(t.length).replace(/^\s+/, '')
        this.render()
        this.focusBlock(id, true)
      }
    }
  }
  /* ---------- 斜杠命令菜单 ---------- */
  BlockEditor.prototype.openSlash = function (block, id) {
    var self = this
    this.closeSlash()
    var rect = block.getBoundingClientRect()
    var pop = document.createElement('div')
    pop.className = 'kb-slash'
    pop.style.left = Math.min(rect.left, window.innerWidth - 280) + 'px'
    pop.style.top = (rect.bottom + 4) + 'px'
    pop.innerHTML = '<div class="kb-slash-q"><input placeholder="搜索命令…" spellcheck="false"></div><div class="kb-slash-l"></div>'
    document.body.appendChild(pop)
    var filter = ''
    function drawList() {
      var l = pop.querySelector('.kb-slash-l')
      var items = SLASH_ITEMS.filter(function (it) { return !filter || it.label.indexOf(filter) >= 0 || it.t.indexOf(filter) >= 0 })
      l.innerHTML = items.length
        ? items.map(function (it, i) { return '<div class="kb-slash-i' + (i === 0 ? ' on' : '') + '" data-t="' + it.t + '"><b>' + it.label + '</b><span>' + it.desc + '</span></div>' }).join('')
        : '<div class="kb-slash-i">无匹配命令</div>'
    }
    drawList()
    function pick(t) {
      var b = self.find(id)
      self.closeSlash()
      if (!b) return
      if (t === 'image') {
        if (self.opts.onImagePicker) self.opts.onImagePicker(id)
        return
      }
      if (t === 'link') {
        self.render()
        self.focusBlock(id, true)
        setTimeout(function () { self.openMentionForBlock(id, '[[') }, 0)
        return
      }
      if (t === 'page') {
        var title = (b.text || '').trim() || '无标题'
        Promise.resolve(self.opts.createSubpage ? self.opts.createSubpage(title) : title).then(function (ft) {
          var nb = self.find(id)
          if (nb) { nb.text = '[[' + (ft || title) + ']]'; self.render(); self.focusBlock(id, true) }
          if (self.opts.onChange) self.opts.onChange()
        })
        return
      }
      b.type = t
      if (t === 'todo') b.meta.checked = false
      if ((t === 'bullet' || t === 'num') && !b.meta.indent) b.meta.indent = 0
      self.render()
      self.focusBlock(id, true)
      if (self.opts.onChange) self.opts.onChange()
    }
    var inp = pop.querySelector('input')
    setTimeout(function () { inp.focus() }, 0)
    inp.addEventListener('input', function () { filter = inp.value.trim(); drawList() })
    inp.addEventListener('keydown', function (e) {
      var items = pop.querySelectorAll('.kb-slash-i[data-t]')
      var cur = 0
      items.forEach(function (n, i) { if (n.classList.contains('on')) cur = i })
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        var ni = (cur + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
        items.forEach(function (n, i) { n.classList.toggle('on', i === ni) })
      } else if (e.key === 'Enter') {
        e.preventDefault()
        var on = pop.querySelector('.kb-slash-i.on')
        if (on) pick(on.getAttribute('data-t'))
      } else if (e.key === 'Escape') {
        self.closeSlash()
        self.focusBlock(id, true)
      }
    })
    pop.querySelector('.kb-slash-l').addEventListener('click', function (e) {
      var it = e.target.closest('.kb-slash-i[data-t]')
      if (it) pick(it.getAttribute('data-t'))
    })
    pop.querySelector('.kb-slash-l').addEventListener('mouseover', function (e) {
      var it = e.target.closest('.kb-slash-i[data-t]')
      if (!it) return
      pop.querySelectorAll('.kb-slash-i[data-t]').forEach(function (n) { n.classList.toggle('on', n === it) })
    })
    this._slashPop = pop
  }
  BlockEditor.prototype.closeSlash = function () {
    if (this._slashPop) { this._slashPop.remove(); this._slashPop = null }
  }
  /* ---------- 页面提及 / 双链（[[ / @ / + / 斜杠 /link） ---------- */
  function textBeforeCaret(ed) {
    var sel = window.getSelection()
    if (!sel || !sel.rangeCount) return ''
    var r = sel.getRangeAt(0)
    if (r.endContainer !== ed && !ed.contains(r.endContainer)) return ''
    var pre = r.cloneRange()
    pre.selectNodeContents(ed)
    pre.setEnd(r.endContainer, r.endOffset)
    return pre.toString()
  }
  function textAfterCaret(ed) {
    var sel = window.getSelection()
    if (!sel || !sel.rangeCount) return ''
    var r = sel.getRangeAt(0)
    var post = r.cloneRange()
    post.selectNodeContents(ed)
    post.setStart(r.endContainer, r.endOffset)
    return post.toString()
  }
  function setCaret(ed, pos) {
    var r = document.createRange(), sel = window.getSelection()
    var walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT)
    var n, acc = 0, done = false
    while ((n = walker.nextNode())) {
      if (acc + n.length >= pos) { r.setStart(n, Math.max(0, pos - acc)); r.collapse(true); done = true; break }
      acc += n.length
    }
    if (!done) { r.selectNodeContents(ed); r.collapse(false) }
    sel.removeAllRanges(); sel.addRange(r)
  }
  function mentionMatch(before) {
    var m
    if ((m = before.match(/\[\[([^\]\n]*)$/))) return { trigger: '[[', query: m[1] }
    if ((m = before.match(/@([^@\n\]]*)$/))) return { trigger: '@', query: m[1] }
    if ((m = before.match(/^\+(.*)$/))) return { trigger: '+', query: m[1] }
    return null
  }

  BlockEditor.prototype.maybeMention = function (ed) {
    if (this._mention && this._mention.pinned) return
    var mt = mentionMatch(textBeforeCaret(ed))
    if (!mt) { this.closeMention(); return }
    this.openMention(ed, mt.trigger, mt.query.trim())
  }
  BlockEditor.prototype.openMentionForBlock = function (id, trigger) {
    var node = this.el.querySelector('.kb-block[data-id="' + id + '"] .kb-ed')
    if (node) { node.focus(); setCaret(node, (node.innerText || '').length); this.openMention(node, trigger, '', true) }
  }
  BlockEditor.prototype.openMention = function (ed, trigger, q, pinned) {
    var self = this
    this.closeMention()
    var ql = q.toLowerCase()
    var pages = ((this.opts.pages && this.opts.pages()) || []).filter(function (p) { return !ql || String(p.title || '').toLowerCase().indexOf(ql) >= 0 }).slice(0, 8)
    var newItem = { create: true, title: q || '无标题', label: q ? ('新建子页面「' + q + '」') : '新建子页面' }
    var items = []
    if (trigger === '+') items.push(newItem)
    pages.forEach(function (p) { items.push({ title: p.title, icon: p.icon || '📄', kind: p.kind }) })
    if (trigger !== '+') items.push(newItem)
    if (!items.length) { this.closeMention(); return }
    var block = ed.closest('.kb-block')
    var rect = block.getBoundingClientRect()
    var pop = document.createElement('div')
    pop.className = 'kb-mention'
    pop.innerHTML = items.map(function (it, i) {
      return '<div class="kb-mention-i' + (i === 0 ? ' on' : '') + (it.create ? ' new' : '') + '" data-i="' + i + '">' +
        '<span class="mi-ico">' + (it.create ? '＋' : esc(it.icon)) + '</span>' +
        '<b>' + esc(it.label || it.title) + '</b>' +
        (it.create ? '' : '<span class="mi-d">' + (it.kind === 'note' ? '笔记' : it.kind === 'book-summary' ? '书籍' : '页面') + '</span>') +
        '</div>'
    }).join('')
    document.body.appendChild(pop)
    pop.style.left = Math.min(rect.left, window.innerWidth - 310) + 'px'
    pop.style.top = Math.min(rect.bottom + 4, window.innerHeight - 200) + 'px'
    pop.addEventListener('mousedown', function (e) {
      var it = e.target.closest('.kb-mention-i')
      if (!it) return
      e.preventDefault()
      self._mention.sel = parseInt(it.getAttribute('data-i'), 10)
      self._mentionPick()
    })
    this._mention = { ed: ed, items: items, sel: 0, pop: pop, pinned: !!pinned, baseLen: pinned ? (ed.innerText || '').length : 0 }
  }
  BlockEditor.prototype._mentionMove = function (dir) {
    var m = this._mention
    if (!m) return
    m.sel = (m.sel + dir + m.items.length) % m.items.length
    var nodes = m.pop.querySelectorAll('.kb-mention-i')
    nodes.forEach(function (n, i) { n.classList.toggle('on', i === m.sel) })
    if (nodes[m.sel]) nodes[m.sel].scrollIntoView({ block: 'nearest' })
  }
  BlockEditor.prototype._mentionPick = function () {
    var m = this._mention
    if (!m) return
    var it = m.items[m.sel]
    var ed = m.ed
    var pinned = !!m.pinned
    var baseLen = m.baseLen || 0
    this.closeMention()
    if (!it) return
    var self = this
    if (it.create) {
      Promise.resolve(this.opts.createSubpage ? this.opts.createSubpage(it.title) : it.title).then(function (ft) {
        self.insertMention(ed, ft || it.title, pinned, baseLen)
      })
    } else {
      this.insertMention(ed, it.title, pinned, baseLen)
    }
  }
  BlockEditor.prototype.insertMention = function (ed, title, pinned, baseLen) {
    var before = textBeforeCaret(ed), after = textAfterCaret(ed)
    var clean
    if (pinned) {
      clean = before.slice(0, Math.min(baseLen, before.length))
    } else {
      var mt = mentionMatch(before)
      clean = mt ? before.slice(0, before.length - mt.trigger.length - mt.query.length) : before
    }
    var link = '[[' + title + ']]'
    var block = ed.closest('.kb-block')
    var b = block ? this.find(block.getAttribute('data-id')) : null
    if (b) b.text = clean + link + after
    ed.textContent = clean + link + after
    setCaret(ed, clean.length + link.length)
    if (this.opts.onChange) this.opts.onChange()
  }
  BlockEditor.prototype.closeMention = function () {
    if (this._mention) { if (this._mention.pop) this._mention.pop.remove(); this._mention = null }
  }

  /* ---------- 便捷插入：工具栏按钮 / 右键菜单 ---------- */
  BlockEditor.prototype._pickLinkBlock = function () {
    var focus = this.el.querySelector('.kb-block.focus')
    if (focus) return focus
    var blocks = this.el.querySelectorAll('.kb-block')
    var last = null
    for (var i = 0; i < blocks.length; i++) {
      var b = this.find(blocks[i].getAttribute('data-id'))
      if (b && /^(text|bullet|num|todo|quote|h1|h2|h3)$/.test(b.type)) last = blocks[i]
    }
    return last || blocks[blocks.length - 1] || null
  }
  BlockEditor.prototype.openLinkPicker = function () {
    this.closeInsertMenu()
    var block = this._pickLinkBlock()
    if (!block) return
    var id = block.getAttribute('data-id')
    this.focusBlock(id, true)
    var self = this
    setTimeout(function () {
      var node = self.el.querySelector('.kb-block[data-id="' + id + '"] .kb-ed')
      if (node) { node.focus(); setCaret(node, (node.innerText || '').length); self.openMention(node, '[[', '', true) }
    }, 0)
  }
  BlockEditor.prototype.createSubpageHere = function () {
    this.closeInsertMenu()
    var block = this._pickLinkBlock()
    var id = block ? block.getAttribute('data-id') : null
    var b = id ? this.find(id) : null
    var def = (b && (b.text || '').trim()) || '无标题'
    var self = this
    var ask = window.uiPrompt ? window.uiPrompt('子页面标题', def) : Promise.resolve(window.prompt('子页面标题', def))
    Promise.resolve(ask).then(function (t) {
      var title = (t || '').trim() || '无标题'
      return self.opts.createSubpage ? self.opts.createSubpage(title) : title
    }).then(function (ft) {
      var nb = id ? self.find(id) : null
      if (nb) { nb.text = '[[' + (ft || '无标题') + ']]'; self.render(); self.focusBlock(id, true) }
      if (self.opts.onChange) self.opts.onChange()
    })
  }
  BlockEditor.prototype._openInsertMenu = function (x, y) {
    this.closeInsertMenu()
    var self = this
    var m = document.createElement('div')
    m.className = 'kb-insertmenu'
    m.innerHTML = '<button data-ins="link"><span class="k">🔗</span>链接到页面</button>' +
      '<button data-ins="page"><span class="k">＋</span>新建子页面</button>'
    document.body.appendChild(m)
    m.style.left = Math.min(x, window.innerWidth - 170) + 'px'
    m.style.top = Math.min(y, window.innerHeight - 90) + 'px'
    m.addEventListener('mousedown', function (ev) {
      var b = ev.target.closest('button[data-ins]')
      if (!b) return
      ev.preventDefault()
      var t = b.getAttribute('data-ins')
      self.closeInsertMenu()
      if (t === 'link') self.openLinkPicker()
      else self.createSubpageHere()
    })
    window.__kbInsertMenu = m
  }
  BlockEditor.prototype.closeInsertMenu = function () {
    if (window.__kbInsertMenu) { window.__kbInsertMenu.remove(); window.__kbInsertMenu = null }
  }

  /* ---------- 块操作 ---------- */
  BlockEditor.prototype.splice = function (id) {
    var i = this.idx(id)
    if (i >= 0) this.blocks.splice(i, 1)
  }
  BlockEditor.prototype.remove = function (id) {
    this.splice(id)
    this.render()
    if (this.opts.onChange) this.opts.onChange()
  }
  BlockEditor.prototype.insertAfter = function (id, blk, focus) {
    var i = this.idx(id)
    this.blocks.splice(i + 1, 0, blk)
    this.render()
    if (focus) this.focusBlock(blk.id, true)
    if (this.opts.onChange) this.opts.onChange()
  }
  BlockEditor.prototype.move = function (id, dir) {
    var i = this.idx(id)
    var j = i + dir
    if (i < 0 || j < 0 || j >= this.blocks.length) return
    var t = this.blocks[i]
    this.blocks[i] = this.blocks[j]
    this.blocks[j] = t
    this.render()
    if (this.opts.onChange) this.opts.onChange()
  }
  BlockEditor.prototype.moveTo = function (dragId, targetId, before) {
    var di = this.idx(dragId)
    if (di < 0) return
    var blk = this.blocks.splice(di, 1)[0]
    var ti = this.idx(targetId)
    if (ti < 0) { this.blocks.push(blk); return }
    this.blocks.splice(before ? ti : ti + 1, 0, blk)
  }
  BlockEditor.prototype.focusBlock = function (id, toEnd, offset) {
    // 同步聚焦（render 后 DOM 已就绪），失败再重试一次，避免异步切换丢后续输入
    var ok = this._doFocus(id, toEnd, offset)
    if (!ok) {
      var self = this
      setTimeout(function () { self._doFocus(id, toEnd, offset) }, 30)
    }
  }
  BlockEditor.prototype._doFocus = function (id, toEnd, offset) {
    var node = this.el.querySelector('.kb-block[data-id="' + id + '"] .kb-ed')
    if (!node) return false
    node.focus()
    var r = document.createRange()
    var sel = window.getSelection()
    r.selectNodeContents(node)
    if (toEnd || offset !== undefined) {
      var text = node.innerText || ''
      var pos = offset !== undefined ? Math.min(offset, text.length) : text.length
      if (text.length && node.firstChild) {
        var walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
        var n, acc = 0, done = false
        while ((n = walker.nextNode())) {
          if (acc + n.length >= pos) { r.setStart(n, pos - acc); r.collapse(true); done = true; break }
          acc += n.length
        }
        if (!done) r.collapse(false)
      } else r.collapse(false)
    } else r.collapse(true)
    sel.removeAllRanges()
    sel.addRange(r)
    return true
  }
  BlockEditor.prototype.insertImageAfter = function (id, url, alt) {
    this.insertAfter(id, { id: nid(), type: 'image', text: '', meta: { url: url, alt: alt || '图片' } }, false)
  }

  /* 点击别处关掉块菜单/斜杠 */
  document.addEventListener('click', function (e) {
    document.querySelectorAll('.kb-bmenu.show').forEach(function (m) {
      if (!m.contains(e.target) && !e.target.closest('.kb-grip')) m.classList.remove('show')
    })
    if (!e.target.closest('.kb-mention')) {
      var mp = document.querySelector('.kb-mention')
      if (mp) mp.remove()
    }
    if (!e.target.closest('.kb-insertmenu')) {
      var im = document.querySelector('.kb-insertmenu')
      if (im) im.remove()
    }
  })

  window.KBBlockEditor = BlockEditor
  window.KBSlashItems = SLASH_ITEMS
})()
/* __END__ */
