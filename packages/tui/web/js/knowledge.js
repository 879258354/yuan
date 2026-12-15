/* ===== 统一知识库/笔记模块（与 wiki 内核同一存储，kind 过滤视图） ===== */
(function () {
  var STYLE_ID = 'kb-style'
  var state = { kind: 'note', pages: [], tags: [], tagFilter: '', q: '', current: null, dirty: false, tab: 'list', preview: false, loaded: false, space: '', spaces: [], groupsMap: {} }
  var SPACE_ALL = '__all__'
  // 「资料馆」视图隐藏系统/自动生成页（文件不删，仅不在资料馆里显示）：
  // 元记忆空间、项目记忆、子代理自动输出、长期记忆 MEMORY/USER、内置导览页。
  function isSysPage(p) {
    if (!p) return false
    var sp = p.space || ''
    if (sp === 'yuan-memory' || sp === 'memory') return true
    var id = String(p.id || '')
    var t = String(p.title || '')
    if (/^子代理--/.test(id) || /^子代理--/.test(t)) return true
    if (id === 'MEMORY' || id === 'USER' || t === 'MEMORY' || t === 'USER') return true
    if (id === '书架与阅读' || id === 'yuan-工作台总览') return true
    return false
  }

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return
    var css = `
    /* 无缝分区：背景渐变 + 留白，不用硬边框 */
    .kb-grid{display:flex;align-items:stretch;gap:0;height:calc(100vh - 150px);min-height:420px;border-radius:14px;overflow:hidden}
    .kb-col{display:flex;flex-direction:column;min-height:0;overflow:hidden}
    .kb-col.left{width:var(--kb-lw,200px);flex-shrink:0;background:linear-gradient(180deg,rgba(255,255,255,.03),rgba(255,255,255,0) 55%)}
    .kb-col.mid{flex:1;min-width:0;background:linear-gradient(180deg,rgba(255,255,255,.05),rgba(255,255,255,.015) 45%,rgba(255,255,255,0))}
    .kb-col.right{width:var(--kb-rw,212px);flex-shrink:0;background:linear-gradient(180deg,rgba(255,255,255,.025),rgba(255,255,255,0) 55%)}
    .kb-grid.kb-nolist .kb-col.left{width:0;display:none}
    .kb-grid.kb-noinfo .kb-col.right{width:0;display:none}
    /* 列分隔：上下渐隐的细线，视觉无缝 */
    .kb-coldiv{width:1px;flex-shrink:0;align-self:stretch;background:linear-gradient(to bottom,transparent,rgba(255,255,255,.055) 18%,rgba(255,255,255,.055) 82%,transparent);cursor:col-resize;position:relative}
    .kb-coldiv:after{content:'';position:absolute;inset:0 -4px}
    .kb-coldiv:hover,.kb-coldiv.dragging{background:linear-gradient(to bottom,transparent,#3b82f6 15%,#3b82f6 85%,transparent)}
    .kb-list-title{font-size:10px;color:#8a8f98;padding:12px 12px 4px;letter-spacing:.6px;text-transform:uppercase;flex-shrink:0;text-align:center}
    .kb-left-title{position:sticky;top:0;z-index:5;background:linear-gradient(180deg,rgba(18,20,26,.96) 55%,rgba(18,20,26,0));font-size:10px;color:#8a8f98;padding:12px 12px 10px;letter-spacing:.6px;text-transform:uppercase;text-align:center}
    .kb-col-h{font-size:11px;color:#8a8f98;padding:10px 12px 6px;letter-spacing:.6px;text-transform:uppercase;flex-shrink:0}
    .kb-scroll{overflow-y:auto;flex:1;padding:0 8px 8px;scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.14) transparent}
    .kb-scroll::-webkit-scrollbar{width:8px}
    .kb-scroll::-webkit-scrollbar-track{background:transparent}
    .kb-scroll::-webkit-scrollbar-thumb{background:rgba(255,255,255,.12);border-radius:8px;border:2px solid transparent;background-clip:padding-box}
    .kb-scroll::-webkit-scrollbar-thumb:hover{background:rgba(255,255,255,.2);background-clip:padding-box}
    .kb-tag{display:inline-block;margin:0 4px 4px 0;padding:2px 8px;border-radius:9999px;background:rgba(255,255,255,.04);color:#9aa0aa;font-size:11px;cursor:pointer;user-select:none}
    .kb-tag:hover{background:rgba(255,255,255,.08);color:#c5c9d1}
    .kb-tag.on{background:rgba(59,130,246,.22);color:#a78bfa}
    .kb-item{padding:5px 9px;border-radius:6px;cursor:pointer;margin-bottom:1px;display:flex;align-items:center;gap:6px}
    .kb-item:hover{background:rgba(255,255,255,.045)}
    .kb-item.on{background:rgba(255,255,255,.07)}
    .kb-item-t{font-size:12.5px;color:#c5c9d1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;line-height:1.5}
    .kb-item.on .kb-item-t{color:#fafafa}
    .kb-item-m{display:none}
    .kb-kind{font-size:9px;padding:0 5px;border-radius:4px;background:rgba(255,255,255,.04);color:#9aa0aa;flex-shrink:0}
    .kb-kind.note{color:#a78bfa;background:rgba(59,130,246,.16)}
    .kb-kind.book-summary{color:#4ade80;background:rgba(22,101,52,.18)}
    .kb-head{display:flex;align-items:center;gap:8px;margin-bottom:12px}
    .kb-search{position:relative;flex:1;min-width:160px;display:flex}
    .kb-head input{flex:1;width:100%;height:34px;padding:8px 70px 8px 12px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);border-radius:10px;color:#fafafa;font-size:13px;outline:none;font-family:inherit;transition:border-color .15s,box-shadow .15s}
    .kb-head input::placeholder{color:#7c818c}
    .kb-head input:focus{border-color:rgba(10,132,255,.55);box-shadow:0 0 0 3px rgba(10,132,255,.12)}
    .kb-search-kbd{position:absolute;right:9px;top:50%;transform:translateY(-50%);font-size:10px;color:#7c818c;border:1px solid rgba(255,255,255,.1);border-radius:5px;padding:1px 5px;pointer-events:none;background:rgba(255,255,255,.03);letter-spacing:.3px;transition:opacity .15s}
    .kb-search:focus-within .kb-search-kbd{opacity:0}
    .kb-btn:focus-visible,.kb-icobtn:focus-visible,.kb-viewbtn:focus-visible{outline:2px solid rgba(10,132,255,.6);outline-offset:1px}
    .kb-views{display:flex;gap:2px;padding:2px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.07);border-radius:9px;flex-shrink:0}
    .kb-viewbtn{padding:4px 14px;border-radius:7px;border:none;background:transparent;color:#9aa0aa;font-size:12.5px;cursor:pointer;font-family:inherit;transition:all .15s;white-space:nowrap}
    .kb-viewbtn:hover{color:#e4e6eb}
    .kb-viewbtn.on{background:#0a84ff;color:#fff;font-weight:500}
    .kb-icobtn{width:30px;height:30px;border-radius:8px;border:1px solid rgba(255,255,255,.08);background:transparent;color:#9aa0aa;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;transition:all .15s;flex-shrink:0;font-family:inherit}
    .kb-icobtn:hover{border-color:rgba(255,255,255,.16);color:#fafafa}
    .kb-icobtn.on{color:#a78bfa;border-color:rgba(59,130,246,.5)}
    /* 编辑器格式工具栏：单行贴顶，图标化，窄屏横向滚动不换行 */
    .kb-fmt{display:flex;align-items:center;gap:1px;padding:4px 8px;flex-shrink:0;flex-wrap:nowrap;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;border-bottom:1px solid rgba(255,255,255,.05);background:rgba(255,255,255,.012)}
    .kb-fmt::-webkit-scrollbar{display:none}
    .kb-fmt button{display:inline-flex;align-items:center;justify-content:center;min-width:27px;height:26px;padding:0 5px;background:transparent;border:none;border-radius:6px;color:#9aa0aa;font-size:12px;cursor:pointer;font-family:inherit;flex-shrink:0;transition:background .12s,color .12s}
    .kb-fmt button:hover{background:rgba(255,255,255,.07);color:#eef0f4}
    .kb-fmt button.on{background:rgba(59,130,246,.16);color:#8bbcf7}
    .kb-fmt button:active{transform:translateY(.5px)}
    .kb-fmt button svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}
    .kb-fmt .sep{width:1px;height:15px;background:rgba(255,255,255,.07);margin:0 5px;flex-shrink:0}
    .kb-fmtmore{position:fixed;z-index:710;width:188px;background:rgba(24,26,33,.98);border:1px solid rgba(255,255,255,.1);border-radius:10px;padding:5px;box-shadow:0 16px 44px rgba(0,0,0,.58)}
    .kb-fmtmore button{display:flex;align-items:center;gap:9px;width:100%;text-align:left;background:none;border:none;color:#c8ccd4;font-size:12.5px;padding:6px 8px;border-radius:6px;cursor:pointer;font-family:inherit}
    .kb-fmtmore button:hover{background:rgba(255,255,255,.08);color:#fff}
    .kb-fmtmore svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex-shrink:0}
    .kb-fmtmore .sep{height:1px;background:rgba(255,255,255,.07);margin:4px 2px}
    /* 空状态引导 */
    .kb-empty{margin:52px auto;max-width:440px;text-align:center;color:#7c818c;padding:0 20px}
    .kb-empty h3{font-size:17px;color:#eef0f4;font-weight:600;margin-bottom:8px}
    .kb-empty p{font-size:12.5px;line-height:1.9;color:#8a8f98}
    .kb-empty kbd{background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.1);border-radius:4px;padding:1px 6px;font-size:11px;color:#c5c9d1;font-family:inherit}
    .kb-empty-ico{width:52px;height:52px;border-radius:14px;display:flex;align-items:center;justify-content:center;font-size:24px;margin:0 auto 16px;background:linear-gradient(180deg,rgba(255,255,255,.08),rgba(255,255,255,.02));border:1px solid rgba(255,255,255,.07)}
    .kb-empty-acts{display:flex;gap:8px;justify-content:center;margin-top:18px}
    .kb-kbdgrid{display:grid;grid-template-columns:auto 1fr;gap:9px 14px;max-width:300px;margin:26px auto 0;text-align:left;font-size:11.5px;color:#7c818c}
    .kb-kbdgrid .keys{display:flex;gap:3px;justify-content:flex-end}
    .kb-recent{max-width:380px;margin:24px auto 0;text-align:left}
    .kb-recent-h{font-size:10px;letter-spacing:.6px;text-transform:uppercase;color:#7c818c;padding:0 4px 6px}
    .kb-recent-i{display:flex;align-items:center;gap:8px;padding:7px 9px;border-radius:7px;cursor:pointer;border:1px solid transparent;transition:background .12s,border-color .12s}
    .kb-recent-i:hover{background:rgba(255,255,255,.045);border-color:rgba(255,255,255,.06)}
    .kb-recent-i .t{flex:1;min-width:0;font-size:12.5px;color:#d5d8de;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .kb-recent-i .m{font-size:10px;color:#666a74;flex-shrink:0}
    .kb-list-empty{padding:22px 10px;text-align:center;color:#666a74;font-size:11.5px;line-height:1.8}
    .kb-list-empty .ico{font-size:20px;opacity:.7;margin-bottom:4px}
    .kb-list-empty .kb-btn{margin-top:8px}
    .kb-savestate{font-size:10px;color:#7c818c;min-width:44px;text-align:right;transition:color .15s}
    .kb-savestate.dirty{color:#fbbf24}
    .kb-savestate.saving{color:#8a8f98}
    .kb-savestate.saved{color:#4ade80}
    .kb-btn{padding:7px 14px;border-radius:8px;border:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.04);color:#c5c9d1;font-size:12px;cursor:pointer;font-family:inherit;transition:all .15s}
    .kb-btn:hover{border-color:rgba(255,255,255,.18);color:#fafafa;background:rgba(255,255,255,.07)}
    .kb-btn.primary{background:#fafafa;color:#0e1015;border-color:#fafafa}
    .kb-btn.primary:hover{background:#eef0f4}
    .kb-btn.on{border-color:rgba(59,130,246,.6);color:#c4b5fd;background:rgba(59,130,246,.14)}
    .kb-btn.danger:hover{border-color:rgba(127,29,29,.7);color:#f87171}
    .kb-btn.sm{padding:4px 10px;font-size:11px}
    .kb-editor{width:100%;flex:1;min-height:280px;background:rgba(0,0,0,.22);border:1px solid rgba(255,255,255,.07);border-radius:10px;color:#eef0f4;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;line-height:1.7;padding:14px;resize:vertical;outline:none}
    .kb-editor:focus{border-color:rgba(255,255,255,.16)}
    .kb-preview{flex:1;overflow-y:auto;background:transparent;border:none;border-radius:0;padding:38px 40px 60px;font-size:15.5px;color:#dfe3ea;line-height:1.8;margin:0 auto;max-width:788px;width:100%;box-shadow:none}
    .kb-preview>:first-child{margin-top:0}
    .kb-preview h1,.kb-preview h2,.kb-preview h3,.kb-preview h4{color:#fafafa;margin:22px 0 10px;line-height:1.45}
    .kb-preview h1{font-size:32px;letter-spacing:-.02em}
    .kb-preview h2{font-size:23px}
    .kb-preview h3{font-size:18px}
    .kb-preview p{margin:12px 0}
    .kb-preview ul,.kb-preview ol{margin:11px 0;padding-left:24px}
    .kb-preview li{margin:5px 0}
    .kb-preview li.kb-task{list-style:none;margin-left:-24px;display:grid;grid-template-columns:auto minmax(0,1fr);gap:9px;align-items:flex-start;padding:2px 0}
    .kb-preview li.kb-task input{width:15px;height:15px;margin-top:6px;flex-shrink:0;accent-color:#3b82f6;cursor:pointer}
    .kb-preview li.kb-task.done span{color:#9aa0aa;text-decoration:line-through}
    .kb-preview pre{background:rgba(0,0,0,.28);border:1px solid rgba(255,255,255,.06);border-radius:8px;padding:12px 14px;overflow-x:auto;font-size:12.5px;margin:12px 0}
    .kb-preview code{background:rgba(0,0,0,.28);border:1px solid rgba(255,255,255,.06);border-radius:4px;padding:1px 5px;font-size:12.5px;color:#a78bfa}
    .kb-preview pre code{background:none;border:none;padding:0;color:#c5c9d1}
    .kb-preview blockquote{border-left:3px solid rgba(255,255,255,.14);padding:2px 0 2px 14px;color:#8b8b93;margin:12px 0}
    .kb-preview table{border-collapse:collapse;margin:12px 0}
    .kb-preview td,.kb-preview th{border:1px solid rgba(255,255,255,.08);padding:7px 11px;font-size:12.5px}
    .kb-link{color:#60a5fa;cursor:pointer;text-decoration:underline;text-underline-offset:2px}
    .kb-wikilink{color:#60a5fa;cursor:pointer;text-decoration:underline;text-underline-offset:2px}
    .kb-preview a,.kb-doc a{color:#60a5fa;text-decoration:underline;text-underline-offset:2px}
    .kb-link:hover,.kb-wikilink:hover,.kb-preview a:hover,.kb-doc a:hover{color:#93c5fd}
    .kb-info-row{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 0;font-size:11px;color:#9aa0aa;border-bottom:1px solid rgba(255,255,255,.04)}
    .kb-info-row b{color:#c5c9d1;font-weight:500}
    .kb-health{display:flex;align-items:flex-start;gap:6px;font-size:11px;color:#9aa0aa;padding:4px 0;line-height:1.7}
    .kb-health .dot{width:7px;height:7px;border-radius:50%;flex-shrink:0;margin-top:5px}
    .kb-health .dot.ok{background:#30d158}.kb-health .dot.bad{background:#ff9f0a}
    .kb-audit{border:1px solid rgba(255,255,255,.06);border-radius:8px;padding:7px 9px;margin:4px 0;font-size:11px;color:#c5c9d1;line-height:1.6;background:rgba(255,255,255,.025)}
    .kb-audit .h{display:flex;justify-content:space-between;gap:6px;color:#8a8f98;font-size:10px;margin-bottom:3px}
    .kb-audit-acts{display:inline-flex;gap:4px}
    .kb-audit-acts button{background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);color:#9aa0aa;border-radius:5px;font-size:10px;padding:0 6px;line-height:18px;cursor:pointer;font-family:inherit}
    .kb-audit-acts button:hover{color:#fafafa;border-color:rgba(255,255,255,.16)}
    .kb-lnk{display:block;width:100%;text-align:left;background:none;border:none;color:#60a5fa;font-size:12px;padding:4px 0;cursor:pointer;font-family:inherit}
    .kb-lnk:hover{color:#c4b5fd;text-decoration:underline}
    .kb-ver{display:flex;justify-content:space-between;align-items:center;font-size:11px;color:#9aa0aa;padding:5px 0;border-bottom:1px solid rgba(255,255,255,.04);gap:6px}
    .kb-verbar{display:flex;gap:6px;align-items:center;padding:4px 0}
    .kb-verbar select{flex:1;min-width:0;background:rgba(0,0,0,.22);border:1px solid rgba(255,255,255,.08);border-radius:6px;color:#e4e6eb;font-size:11px;padding:5px 6px;outline:none;font-family:inherit}
    .kb-verbar .kb-btn{padding:4px 8px;font-size:11px}
    .kb-tagedit{display:flex;flex-wrap:wrap;gap:4px;padding:6px 0;align-items:center}
    .kb-tagedit input{flex:1;min-width:60px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);border-radius:6px;color:#fafafa;font-size:11px;padding:4px 8px;outline:none;font-family:inherit}
    .kb-tagedit input:focus{border-color:rgba(255,255,255,.16)}
    .kb-modal{position:fixed;inset:0;background:rgba(0,0,0,.72);z-index:600;display:none;align-items:center;justify-content:center;backdrop-filter:blur(3px)}
    .kb-modal.show{display:flex}
    .kb-modal-box{background:rgba(26,28,35,.9);border:1px solid rgba(255,255,255,.09);border-radius:16px;padding:18px;width:min(860px,92vw);max-height:86vh;display:flex;flex-direction:column;backdrop-filter:blur(24px) saturate(160%);-webkit-backdrop-filter:blur(24px) saturate(160%)}
    /* ---- 自动分类面板 ---- */
    .kb-cbox{width:min(640px,92vw);gap:10px}
    .kb-crules{flex:1;overflow:auto;display:flex;flex-direction:column;gap:6px;padding:2px}
    .kb-crule{display:flex;align-items:center;gap:8px;background:rgba(0,0,0,.25);border:1px solid rgba(255,255,255,.06);border-radius:8px;padding:7px 10px;font-size:12px}
    .kb-crule-name{font-weight:600;color:#e4e6eb;flex-shrink:0}
    .kb-crule-match{flex:1;min-width:0;color:#9aa0aa;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .kb-crule-state{cursor:pointer;font-size:11px;color:#8a8f98;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);border-radius:6px;padding:1px 8px}
    .kb-crule-state.on{color:#7aa8f0}
    .kb-cform{display:grid;grid-template-columns:1fr 1fr;gap:6px;padding-top:8px;border-top:1px solid rgba(255,255,255,.06)}
    .kb-cform .kb-gsearch{grid-column:span 1}
    .kb-cform .primary{grid-column:span 2}
    /* ---- 正文块：无横线纸张，居中 708px，Notion 式排版 ---- */
    .kb-doc{width:100%;max-width:708px;margin:0 auto;padding:6px 0 40px;position:relative}
    #kb-scroll{padding:0 40px 6px}
    .kb-b-divider .kb-divider{height:1px;background:rgba(255,255,255,.09);margin:18px 0;border:0;border-radius:0}
    .kb-code,.kb-img-block,.kb-quote{background:rgba(0,0,0,.18);position:relative;z-index:1;border-radius:6px}
    .kb-block{position:relative;padding:2px 0;border-radius:4px}
    .kb-block.kb-drop{box-shadow:0 -2px 0 #3b82f6}
    .kb-bc{position:relative}
    .kb-grip,.kb-plus{position:absolute;left:-52px;top:2px;width:22px;height:22px;border-radius:5px;display:none;align-items:center;justify-content:center;color:#8a8f98;font-size:13px;cursor:pointer;user-select:none;background:rgba(0,0,0,.3);border:1px solid rgba(255,255,255,.08);z-index:5}
    .kb-plus{left:-28px;font-size:14px}
    .kb-block:hover .kb-grip,.kb-block:hover .kb-plus,.kb-block.focus .kb-grip,.kb-block.focus .kb-plus{display:flex}
    .kb-grip:hover,.kb-plus:hover{color:#e4e6eb;border-color:rgba(255,255,255,.18)}
    .kb-ed{outline:none;display:block;min-height:1.6em;caret-color:#60a5fa}
    .kb-ed:empty:before{content:attr(data-placeholder);color:#666a74}
    .kb-ed code,.kb-preview code{background:rgba(0,0,0,.28);border:1px solid rgba(255,255,255,.06);border-radius:4px;padding:1px 5px;font-size:12px;color:#a78bfa}
    .kb-b-h1 .kb-ed{font-size:30px;font-weight:700;color:#f7f8fa;margin:24px 0 8px;line-height:1.3;letter-spacing:-.015em}
    .kb-b-h2 .kb-ed{font-size:23px;font-weight:650;color:#f1f3f8;margin:20px 0 6px;line-height:1.35;letter-spacing:-.01em}
    .kb-b-h3 .kb-ed{font-size:18px;font-weight:600;color:#e8ebf2;margin:16px 0 4px;line-height:1.4}
    .kb-p .kb-ed{font-size:15.5px;color:#dfe3ea;line-height:1.8;padding:2px 0}
    .kb-li{display:flex;align-items:flex-start;gap:8px;padding:2px 0}
    .kb-li-dot{color:#9aa0aa;font-size:14px;line-height:1.8;flex-shrink:0;width:18px;text-align:center}
    .kb-li-dot.n{color:#8a8f98;font-size:12px;line-height:2}
    .kb-li .kb-ed{font-size:15.5px;color:#dfe3ea;line-height:1.8;flex:1}
    .kb-todo{display:flex;align-items:flex-start;gap:9px;padding:2px 0}
    .kb-todo input{margin-top:6px;accent-color:#3b82f6;cursor:pointer}
    .kb-todo .kb-ed{font-size:15.5px;color:#dfe3ea;line-height:1.8;flex:1}
    .kb-todo.done .kb-ed{color:#8a8f98;text-decoration:line-through}
    .kb-quote{border-left:3px solid rgba(255,255,255,.14);padding:2px 0 2px 14px;margin:4px 0}
    .kb-quote .kb-ed{font-size:14px;color:#c5c9d1;line-height:1.7;font-style:italic}
    .kb-code{background:rgba(0,0,0,.3);border:1px solid rgba(255,255,255,.06);border-radius:10px;margin:8px 0;overflow:hidden}
    .kb-code-lang{font-size:10px;color:#8a8f98;padding:6px 12px 2px;letter-spacing:.5px;text-transform:uppercase}
    .kb-code pre{margin:0;padding:4px 12px 12px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12.5px;line-height:1.7;color:#c5c9d1;white-space:pre-wrap;word-break:break-word;min-height:1.7em}
    .kb-divider{height:1px;background:linear-gradient(to right,transparent,rgba(255,255,255,.12),transparent);margin:14px 0;border:0}
    .kb-img-block{margin:8px 0}
    .kb-img-block img{max-width:100%;border-radius:10px;border:1px solid rgba(255,255,255,.07);display:block}
    .kb-img-url{margin-top:6px;width:100%;background:rgba(0,0,0,.25);border:1px solid rgba(255,255,255,.07);border-radius:6px;color:#9aa0aa;font-size:11px;padding:4px 8px;outline:none;font-family:inherit}
    .kb-bmenu{display:none;position:absolute;left:-52px;top:26px;z-index:20}
    .kb-bmenu.show{display:block}
    .kb-bmenu-in{display:flex;flex-wrap:wrap;gap:2px;width:170px;background:rgba(24,26,33,.97);border:1px solid rgba(255,255,255,.1);border-radius:8px;padding:5px;box-shadow:0 8px 24px rgba(0,0,0,.5)}
    .kb-bmenu-in button{background:transparent;border:none;color:#c5c9d1;font-size:11px;padding:4px 7px;border-radius:5px;cursor:pointer;font-family:inherit}
    .kb-bmenu-in button:hover{background:rgba(255,255,255,.08);color:#fafafa}
    .kb-slash{position:fixed;z-index:700;width:250px;background:rgba(24,26,33,.97);border:1px solid rgba(255,255,255,.1);border-radius:10px;box-shadow:0 12px 40px rgba(0,0,0,.55);overflow:hidden}
    .kb-slash-q{padding:8px}
    .kb-slash-q input{width:100%;background:rgba(0,0,0,.3);border:1px solid rgba(255,255,255,.08);border-radius:6px;color:#fafafa;font-size:12px;padding:6px 9px;outline:none;font-family:inherit}
    .kb-slash-l{max-height:260px;overflow-y:auto;padding:0 6px 6px}
    .kb-slash-i{display:flex;align-items:center;gap:8px;padding:7px 9px;border-radius:6px;cursor:pointer}
    .kb-slash-i b{font-size:12px;color:#e4e6eb;font-weight:500;flex-shrink:0}
    .kb-slash-i span{font-size:10px;color:#8a8f98;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .kb-slash-i.on{background:rgba(255,255,255,.09)}
    .kb-mention{position:fixed;z-index:720;width:290px;max-height:320px;overflow-y:auto;background:rgba(24,26,33,.97);border:1px solid rgba(255,255,255,.1);border-radius:10px;box-shadow:0 12px 40px rgba(0,0,0,.55);padding:4px}
    .kb-mention-i{display:flex;align-items:center;gap:8px;padding:6px 9px;border-radius:6px;cursor:pointer}
    .kb-mention-i .mi-ico{width:18px;text-align:center;font-size:14px;flex-shrink:0}
    .kb-mention-i b{font-size:12.5px;color:#e4e6eb;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .kb-mention-i .mi-d{font-size:10px;color:#8a8f98;margin-left:auto;flex-shrink:0}
    .kb-mention-i.on{background:rgba(255,255,255,.09)}
    .kb-mention-i.new b{color:#93c5fd}
    .kb-mention-empty{padding:10px;font-size:12px;color:#8a8f98}
    .kb-outline{max-height:180px;overflow-y:auto;font-size:11px}
    .kb-status{display:flex;align-items:center;gap:14px;padding:6px 14px;font-size:11px;color:#666a74;flex-shrink:0;border-top:1px solid rgba(255,255,255,.04);background:rgba(0,0,0,.06)}
    .kb-emojipop{position:fixed;z-index:700;width:236px;background:rgba(24,26,33,.97);border:1px solid rgba(255,255,255,.1);border-radius:10px;padding:8px;box-shadow:0 12px 40px rgba(0,0,0,.55);display:none;grid-template-columns:repeat(6,1fr);gap:4px}
    .kb-emojipop.show{display:grid}
    .kb-emojipop span{font-size:18px;text-align:center;padding:5px;border-radius:6px;cursor:pointer}
    .kb-emojipop span:hover{background:rgba(255,255,255,.08)}
    .kb-colorpop{position:fixed;z-index:700;width:184px;background:rgba(24,26,33,.97);border:1px solid rgba(255,255,255,.1);border-radius:10px;padding:8px;box-shadow:0 12px 40px rgba(0,0,0,.55);display:none}
    .kb-colorpop.show{display:block}
    .kb-colorpop .cp-row{display:flex;flex-wrap:wrap;gap:5px}
    .kb-colorpop .cp-t{font-size:10px;color:#8a8f98;margin:2px 0 6px}
    .kb-colorpop i{width:20px;height:20px;border-radius:5px;cursor:pointer;display:inline-block;border:1px solid rgba(255,255,255,.1)}
    .kb-colorpop i:hover{transform:scale(1.12)}
    .kb-outline-i{display:block;width:100%;text-align:left;background:none;border:none;color:#9aa0aa;font-size:11px;padding:3px 0;cursor:pointer;font-family:inherit;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .kb-outline-i:hover{color:#c5c9d1}
    .kb-outline-i.h2{padding-left:10px}.kb-outline-i.h3{padding-left:20px}
    .kb-ghead{display:flex;align-items:center;gap:10px;padding:12px 16px;flex-shrink:0}
    .kb-gtitle{font-size:13px;color:#eef0f4;font-weight:600}
    .kb-gsearch{width:210px;background:rgba(0,0,0,.25);border:1px solid rgba(255,255,255,.08);border-radius:8px;color:#fafafa;font-size:12px;padding:6px 10px;outline:none;font-family:inherit}
    .kb-gsearch:focus{border-color:rgba(59,130,246,.6)}
    .kb-gcount{font-size:11px;color:#8a8f98;margin-left:auto}
    /* ---- 左侧页面树（Notion 式：展开箭头 + emoji 图标 + 收藏） ---- */
    .kb-node{position:relative;display:flex;align-items:center;gap:5px;padding:4px 8px;border-radius:6px;cursor:pointer;transition:background .12s}
    .kb-node:hover{background:rgba(255,255,255,.05)}
    .kb-node.on{background:rgba(10,132,255,.10)}
    .kb-node.on:before{content:'';position:absolute;left:0;top:6px;bottom:6px;width:2px;border-radius:2px;background:#0a84ff}
    .kb-node.on .kb-item-t{color:#fff;font-weight:500}
    .kb-caret{width:13px;flex-shrink:0;text-align:center;color:#8a8f98;font-size:9px;user-select:none;border-radius:3px}
    .kb-caret:hover{color:#eef0f4;background:rgba(255,255,255,.08)}
    .kb-caret.empty{color:#666a74;font-size:11px}
    .kb-nodeicon{flex-shrink:0;font-size:13px;width:17px;text-align:center;line-height:1}
    .kb-node .kb-item-t{font-size:12.5px;color:#c5c9d1}
    .kb-node.on .kb-item-t{color:#fafafa}
    .kb-nodefav{flex-shrink:0;font-size:11px;color:#666a74;opacity:0;transition:opacity .12s}
    .kb-node:hover .kb-nodefav{opacity:1}
    .kb-nodefav.on{opacity:1;color:#fbbf24}
    .kb-nodefav:hover{color:#fbbf24}
    .kb-node-kids{margin-left:10px;border-left:1px solid rgba(255,255,255,.05);padding-left:2px}
    .kb-node-empty{padding:4px 10px;color:#8a8f98;font-size:12px;cursor:pointer;border-radius:5px}
    .kb-node-empty:hover{background:rgba(255,255,255,.05);color:#c5c9d1}
    .kb-sect{font-size:10.5px;color:#9aa0aa;padding:9px 10px 3px;letter-spacing:.4px;display:flex;align-items:center;gap:5px;cursor:pointer;user-select:none}
    .kb-sect:hover{color:#c5c9d1}
    .kb-sect-caret{font-size:9px;width:10px;color:#8a8f98;flex-shrink:0}
    .kb-sect-count{margin-left:auto;font-size:9.5px;color:#666a74;background:rgba(255,255,255,.05);border-radius:8px;padding:0 6px;line-height:14px}
    .kb-sect-body{position:relative}
    /* ---- 分组（Obsidian 式文件夹）头部：大标题/粗体/文件夹图标，与内部笔记条目明确区分 ---- */
    .kb-grp{display:flex;align-items:center;gap:6px;padding:7px 8px;margin-top:5px;border-radius:8px;cursor:pointer;color:#eef0f4;font-size:13.5px;font-weight:600;background:rgba(255,255,255,.05);user-select:none}
    .kb-grp:hover{background:rgba(255,255,255,.08)}
    .kb-grp-caret{font-size:9px;width:11px;color:#9aa0aa;flex-shrink:0}
    .kb-grp-ico{flex-shrink:0;font-size:14px}
    .kb-grp-t{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;letter-spacing:.3px}
    .kb-grp-count{flex-shrink:0;font-size:10px;color:#9aa0aa;background:rgba(0,0,0,.22);border-radius:8px;padding:0 6px;line-height:15px;font-weight:400}
    .kb-grp-add,.kb-grp-act{flex-shrink:0;width:18px;height:18px;border-radius:4px;display:none;align-items:center;justify-content:center;color:#c5c9d1;font-size:11px;cursor:pointer}
    .kb-grp:hover .kb-grp-add,.kb-grp:hover .kb-grp-act{display:inline-flex}
    .kb-grp-add:hover,.kb-grp-act:hover{background:rgba(255,255,255,.09);color:#fafafa}
    .kb-grp-body{position:relative}
    /* 空间下的分组（子文件夹）：比空间头小一号、缩进 */
    .kb-grp-sub{margin:2px 0 2px 6px;font-size:12.5px;font-weight:500;background:transparent;padding:5px 8px}
    .kb-grp-sub:hover{background:rgba(255,255,255,.05)}
    .kb-grp-sub .kb-grp-ico{font-size:13px}
    .kb-grp-sub .kb-grp-t{font-weight:500;color:#b4b4bd}
    .kb-grp-sub:hover .kb-grp-t{color:#eef0f4}
    /* 拖拽悬停到空间/分组头：高亮为可放置 */
    .kb-grp.dragover{background:rgba(59,130,246,.2);color:#fafafa;box-shadow:0 0 0 1px rgba(59,130,246,.5)}
    .kb-grp.dragover .kb-grp-t{color:#fafafa}
    .kb-item-meta{flex-shrink:0;font-size:9.5px;color:#666a74;padding:0 2px}
    .kb-node:hover .kb-item-meta{color:#9aa0aa}
    /* ---- 页面头：大图标 + 大标题（Vol.2 排版，居中 708） ---- */
    .kb-page{padding-bottom:2px}
    .kb-cover{position:relative;height:176px;background:linear-gradient(135deg,rgba(59,130,246,.28),rgba(10,132,255,.18));display:flex;align-items:center;justify-content:center;overflow:hidden}
    .kb-cover img{width:100%;height:100%;object-fit:cover;display:block}
    .kb-cover-empty{height:118px;background:transparent;border-bottom:1px solid rgba(255,255,255,.06)}
    .kb-cover-act{position:absolute;right:14px;bottom:12px;display:flex;gap:6px;opacity:0;transition:opacity .15s}
    .kb-cover:hover .kb-cover-act,.kb-cover-act.always{opacity:1}
    .kb-cover-act button{background:rgba(9,9,11,.6);border:1px solid rgba(255,255,255,.1);color:#c5c9d1;font-size:11px;padding:4px 9px;border-radius:6px;cursor:pointer;font-family:inherit;backdrop-filter:blur(4px)}
    .kb-cover-act button:hover{color:#fafafa;border-color:rgba(255,255,255,.2)}
    .kb-pagebody{max-width:708px;margin:0 auto;padding:40px 0 0}
    .kb-pageicon{width:56px;height:56px;border-radius:12px;display:flex;align-items:center;justify-content:center;font-size:42px;line-height:1;cursor:pointer;margin:0 0 8px -6px;transition:background .12s;user-select:none}
    .kb-pageicon:hover{background:rgba(255,255,255,.06)}
    .kb-pagetitle{font-size:38px;font-weight:700;color:#f7f8fa;line-height:1.2;outline:none;margin:0 0 10px;padding:0;min-height:1.2em;word-break:break-word;letter-spacing:-.025em;caret-color:#60a5fa}
    .kb-pagetitle:empty:before{content:'无标题';color:#565b66}
    .kb-pagemeta{display:flex;align-items:center;gap:14px;color:#7c818c;font-size:12px;padding:0 0 4px;flex-wrap:wrap}
    .kb-pagemeta b{font-weight:500;color:#a1a6b0}
    .kb-doc-wrap{max-width:708px;margin:0 auto;padding:6px 0 96px}
    .kb-coverpop{position:fixed;z-index:700;width:260px;background:rgba(24,26,33,.97);border:1px solid rgba(255,255,255,.1);border-radius:10px;padding:10px;box-shadow:0 12px 40px rgba(0,0,0,.55);display:none}
    .kb-coverpop.show{display:block}
    .kb-coverpop .cp-t{font-size:10px;color:#8a8f98;margin:2px 0 6px}
    .kb-coverpop .kb-grads{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-bottom:10px}
    .kb-coverpop .kb-grads i{height:26px;border-radius:6px;cursor:pointer;border:1px solid rgba(255,255,255,.1)}
    .kb-coverpop .kb-grads i:hover{transform:scale(1.05)}
    .kb-coverpop .kb-btn{width:100%;margin-top:6px;text-align:center}
    /* ---- Notion 侧栏（页面树） ---- */
    /* 空间切换（knowledge 根目录下的文件夹） */
    .kb-spacerow{padding:2px 4px 8px;margin-bottom:4px;border-bottom:1px solid rgba(255,255,255,.05)}
    .kb-space-cur{display:flex;align-items:center;gap:7px;padding:6px 8px;border-radius:7px;cursor:pointer;color:#eef0f4;transition:background .12s}
    .kb-space-cur:hover{background:rgba(255,255,255,.06)}
    .kb-space-cur b{font-size:12.5px;font-weight:600;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .kb-space-ico{font-size:13px;flex-shrink:0}
    .kb-space-caret{color:#8a8f98;font-size:10px}
    .kb-spacemenu{position:fixed;z-index:760;min-width:210px;background:rgba(26,28,35,.97);border:1px solid rgba(255,255,255,.09);border-radius:8px;padding:4px;box-shadow:0 14px 44px rgba(0,0,0,.62);display:none}
    .kb-spacemenu.show{display:block}
    .kb-spacemenu button{display:flex;align-items:center;gap:9px;width:100%;text-align:left;background:none;border:none;color:#c8c8cf;font-size:12.5px;padding:6px 9px;border-radius:5px;cursor:pointer;font-family:inherit}
    .kb-spacemenu button:hover{background:rgba(255,255,255,.08);color:#fff}
    .kb-spacemenu .sep{height:1px;background:rgba(255,255,255,.07);margin:4px 2px}
    .kb-spacemenu .k{width:15px;text-align:center;font-size:12px;opacity:.85}
    /* 正文右键插入菜单（链接到页面/新建子页面） */
    .kb-insertmenu{position:fixed;z-index:770;min-width:160px;background:rgba(26,28,35,.97);border:1px solid rgba(255,255,255,.09);border-radius:8px;padding:4px;box-shadow:0 14px 44px rgba(0,0,0,.62)}
    .kb-insertmenu button{display:flex;align-items:center;gap:9px;width:100%;text-align:left;background:none;border:none;color:#c8c8cf;font-size:12.5px;padding:6px 9px;border-radius:5px;cursor:pointer;font-family:inherit}
    .kb-insertmenu button:hover{background:rgba(255,255,255,.08);color:#fff}
    .kb-insertmenu .k{width:15px;text-align:center;font-size:12px}
    /* 首次进入笔记的引导卡片 */
    .kb-onboard{max-width:470px}
    .kb-onboard h3{font-size:20px;color:#eef0f4;font-weight:600}
    .kb-onboard .kb-onboard-btns{display:flex;gap:10px;justify-content:center;margin-top:18px}
    /* 树节点悬停操作 */
    .kb-node-plus,.kb-node-more{flex-shrink:0;width:18px;height:18px;border-radius:4px;display:none;align-items:center;justify-content:center;color:#9aa0aa;font-size:12px;background:rgba(0,0,0,.28);border:1px solid rgba(255,255,255,.08)}
    .kb-node-plus{font-size:13px;line-height:1}
    .kb-node:hover .kb-node-plus,.kb-node:hover .kb-node-more{display:inline-flex}
    .kb-node-plus:hover,.kb-node-more:hover{color:#fafafa;border-color:rgba(255,255,255,.18)}
    .kb-node .kb-nodefav{display:none}
    .kb-node:hover .kb-nodefav,.kb-node .kb-nodefav.on{display:inline}
    /* 右键菜单 */
    .kb-ctxmenu{position:fixed;z-index:750;min-width:190px;background:rgba(26,28,35,.97);border:1px solid rgba(255,255,255,.09);border-radius:8px;padding:4px;box-shadow:0 14px 44px rgba(0,0,0,.62);display:none}
    .kb-ctxmenu.show{display:block}
    .kb-ctxmenu button{display:flex;align-items:center;gap:9px;width:100%;text-align:left;background:none;border:none;color:#c8c8cf;font-size:12.5px;padding:6px 9px;border-radius:5px;cursor:pointer;font-family:inherit}
    .kb-ctxmenu button:hover{background:rgba(255,255,255,.08);color:#fff}
    .kb-ctxmenu button.danger:hover{background:rgba(127,29,29,.5);color:#fecaca}
    .kb-ctxmenu .sep{height:1px;background:rgba(255,255,255,.07);margin:4px 2px}
    .kb-ctxmenu .k{width:15px;text-align:center;font-size:12px;opacity:.85}
    /* 顶栏：面包屑 + 页操作（Notion 式，贴顶、低存在感） */
    .kb-topbar{display:flex;align-items:center;gap:2px;padding:5px 8px 5px 12px;flex-shrink:0;min-height:38px}
    .kb-crumbs{display:flex;align-items:center;gap:4px;flex:1;min-width:0;font-size:12.5px;color:#8a8f98;flex-wrap:nowrap;overflow:hidden}
    .kb-crumbs a{color:#9aa0aa;cursor:pointer;padding:2px 4px;border-radius:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:170px}
    .kb-crumbs a:hover{background:rgba(255,255,255,.06);color:#e6e8ee}
    .kb-crumbs .cur{color:#c9cdd6;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .kb-crumbs .kb-crumb-space{color:#7c818c;flex-shrink:0;max-width:150px;overflow:hidden;text-overflow:ellipsis}
    .kb-crumbs .sep{color:#565b66;font-size:11px;flex-shrink:0;user-select:none}
    .kb-tbbtn{display:inline-flex;align-items:center;justify-content:center;gap:5px;height:28px;min-width:28px;padding:0 7px;border-radius:7px;border:none;background:transparent;color:#9aa0aa;font-size:12px;cursor:pointer;font-family:inherit;flex-shrink:0;transition:background .12s,color .12s}
    .kb-tbbtn:hover{background:rgba(255,255,255,.07);color:#eef0f4}
    .kb-tbbtn:active{transform:translateY(.5px)}
    .kb-tbbtn svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}
    .kb-tbbtn.on{color:#fbbf24}
    .kb-tbbtn.primary{background:#3b82f6;color:#fff;padding:0 13px;font-weight:500}
    .kb-tbbtn.primary:hover{background:#2f6fe0}
    /* 页内子页面列表块 */
    .kb-children{max-width:708px;margin:0 auto;padding:2px 0 6px}
    .kb-child{display:flex;align-items:center;gap:6px;padding:3px 6px;border-radius:6px;cursor:pointer}
    .kb-child:hover{background:rgba(255,255,255,.045)}
    .kb-child-handle{width:13px;color:#8a8f98;font-size:12px;opacity:0;cursor:grab;flex-shrink:0}
    .kb-child-plus,.kb-child-more{opacity:0;color:#9aa0aa;font-size:12px;width:17px;text-align:center;border-radius:4px;flex-shrink:0}
    .kb-child:hover .kb-child-handle,.kb-child:hover .kb-child-plus,.kb-child:hover .kb-child-more{opacity:1}
    .kb-child-plus:hover,.kb-child-more:hover{background:rgba(255,255,255,.09);color:#fafafa}
    .kb-child-ico{font-size:14px;width:18px;text-align:center;flex-shrink:0}
    .kb-child-t{font-size:14px;color:#c9cdd6;text-decoration:none;border-bottom:1px solid rgba(255,255,255,.14);padding-bottom:1px;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .kb-child:hover .kb-child-t{color:#eef0f4;border-bottom-color:rgba(255,255,255,.28)}
    .kb-child-add{display:flex;align-items:center;gap:8px;padding:4px 6px;color:#7c818c;font-size:13px;cursor:pointer;border-radius:6px}
    .kb-child-add:hover{background:rgba(255,255,255,.05);color:#c5c9d1}
    .kb-fav.on{color:#fbbf24;border-color:rgba(251,191,36,.5)}
    @media (max-width:1100px){.kb-col.left{width:170px}.kb-col.right{display:none}.kb-pagebody{padding:28px 16px 0}.kb-doc-wrap{padding:6px 16px 76px}.kb-children{padding:2px 16px 6px}#kb-scroll{padding:0 18px 6px}}
    `
    var st = document.createElement('style')
    st.id = STYLE_ID
    st.textContent = css
    document.head.appendChild(st)
  }

  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') }
  function timeAgo(iso) {
    var d = new Date(iso); if (isNaN(d.getTime && d.getTime())) return ''
    var s = Math.floor((Date.now() - d.getTime()) / 1000)
    if (s < 60) return '刚刚'
    if (s < 3600) return Math.floor(s / 60) + ' 分钟前'
    if (s < 86400) return Math.floor(s / 3600) + ' 小时前'
    return Math.floor(s / 86400) + ' 天前'
  }
  function kindBadge(k) { return '<span class="kb-kind ' + esc(k) + '">' + (k === 'note' ? '笔记' : k === 'book-summary' ? '书籍' : k === 'wiki' ? '知识' : esc(k)) + '</span>' }

  function kbIsNarrow() {
    var c = contentEl()
    var w = c ? c.getBoundingClientRect().width : window.innerWidth
    return w > 0 && w < 800
  }

  /* ============ 视图入口 ============ */
  window.renderKnowledgeView = function (kind) {
    injectStyle()
    // 默认「笔记」为主视图，知识库为副（一次性记住用户上次选择）
    state.kind = kind || lsGet('yuan.kbKind') || 'note'
    state.current = null; state.dirty = false; state.tagFilter = ''; state.q = ''; state.preview = false; state.tab = 'list'; state.loaded = false
    // 资料馆视图：跨全部空间展示所有类型的页面
    state.space = state.kind === 'wiki' ? SPACE_ALL : (lsGet('yuan.kbSpace' + state.kind) || '')
    var hashId = (location.hash || '').indexOf('#kb=') === 0 ? decodeURIComponent(location.hash.slice(4)) : ''
    if (hashId) window.__kbPendingOpen = hashId
    // 顶栏极简：笔记（主）/ 知识库（副）+ 新建 + ⋯，次要操作全收进 ⋯
    var seg = '<div class="kb-views" id="kb-views">' +
      '<button class="kb-viewbtn' + (state.kind === 'note' ? ' on' : '') + '" data-kb-act="viewnote">笔记</button>' +
      '<button class="kb-viewbtn' + (state.kind === 'wiki' ? ' on' : '') + '" data-kb-act="viewwiki">知识库</button>' +
      '</div>'
    contentEl().innerHTML =
      '<div class="page-wrap"><div class="kb-head">' +
      '<button class="kb-icobtn" data-kb-act="togglelist" title="收起/展开页面列表">☰</button>' +
      '<div class="kb-search"><input id="kb-q" placeholder="搜索标题/正文/标签…" title="按 / 聚焦搜索"><span class="kb-search-kbd">/</span></div>' +
      seg +
      '<button class="kb-btn primary" data-kb-act="new" title="新建（Ctrl+Alt+N）">＋ 新建</button>' +
      '<button class="kb-icobtn" data-kb-act="headmenu" title="更多操作">⋯</button>' +
      '</div>' +
      '<div class="kb-grid" id="kb-grid">' +
      '<div class="kb-col left">' +
      '<div class="kb-scroll" id="kb-left-scroll">' +
      '<div class="kb-spacerow" id="kb-spacerow"></div>' +
      '<div id="kb-list-inner"></div>' +
      '</div>' +
      '</div>' +
      '<div class="kb-coldiv" data-kb-act="resize-l" title="拖动调节左栏宽度"></div>' +
      '<div class="kb-col mid" id="kb-mid"></div>' +
      '<div class="kb-coldiv" data-kb-act="resize-r" title="拖动调节右栏宽度"></div>' +
      '<div class="kb-col right"><div class="kb-col-h" style="display:flex;justify-content:space-between;align-items:center">页面信息<span data-kb-act="toggleinfo" style="cursor:pointer">▸</span></div><div class="kb-scroll" id="kb-info"></div></div>' +
      '</div></div>'
    bindShell()
    kbRestoreCols()
    // 窄容器里左树是抽屉：默认收起，别盖住正文
    setTimeout(function () {
      var g = document.getElementById('kb-grid')
      if (g && kbIsNarrow()) g.classList.add('kb-nolist')
    }, 60)
    // 先校验/纠正空间（旧空间可能已被删除），再加载列表，避免记到失效空间导致列表空白
    kbLoadSpaces().then(function () {
      kbLoad(function () {
        // 挂起的跳转优先（从资料馆"去编辑"过来），否则恢复上次页面
        var pending = window.__kbPendingOpen
        if (pending) { window.__kbPendingOpen = null; kbOpen(pending); return }
        var last = lsGet('yuan.lastKb' + state.kind)
        if (last && state.pages.some(function (p) { return p.id === last })) kbOpen(last)
        else kbEmptyState()
      })
    })
  }

  /* 资料馆 / 笔记 视图切换（同一模块，只换列表组织方式） */
  function kbSwitchView(kind) {
    if (state.dirty && !confirm('有未保存的修改，切换视图会丢失，继续？')) return
    lsSet('yuan.kbKind', kind)
    renderKnowledgeView(kind)
  }

  /* 中间栏空状态（没打开页面时） */
  function kbEmptyState() {
    editor = null
    state.current = null
    var mid = document.getElementById('kb-mid')
    if (!mid) return
    var isNote = state.kind === 'note'
    function kbd(k) { return '<kbd>' + k + '</kbd>' }
    if (isNote && state.loaded && !state.pages.length) {
      var cur = state.spaces.filter(function (s) { return s.name === state.space })[0] || { label: state.space || '元 空间' }
      if (state.space && state.space !== SPACE_ALL) {
        mid.innerHTML =
          '<div class="kb-empty kb-onboard">' +
          '<div class="kb-empty-ico">🗒️</div>' +
          '<h3>空间「' + esc(cur.label || state.space) + '」还没有笔记</h3>' +
          '<p>笔记可能在别的空间里。切到「🌐 全部空间」即可查看全部。</p>' +
          '<div class="kb-empty-acts">' +
          '<button class="kb-btn primary" data-kb-act="spaceall">🌐 查看全部空间</button>' +
          '<button class="kb-btn" data-kb-act="new">＋ 在这里新建笔记</button>' +
          '</div>' +
          '</div>'
        return
      }
      mid.innerHTML =
        '<div class="kb-empty kb-onboard">' +
        '<div class="kb-empty-ico">📝</div>' +
        '<h3>创建你的第一篇笔记</h3>' +
        '<p>笔记按空间与分组整理，支持块编辑、双链与自动保存。</p>' +
        '<div class="kb-empty-acts">' +
        '<button class="kb-btn primary" data-kb-act="new">＋ 新建笔记</button>' +
        '<button class="kb-btn" data-kb-act="newspace">＋ 新建空间</button>' +
        '</div>' +
        '</div>'
      return
    }
    var recent = state.pages.slice().sort(function (a, b) {
      var ta = String((a.metadata && a.metadata.updatedAt) || a.updatedAt || '')
      var tb = String((b.metadata && b.metadata.updatedAt) || b.updatedAt || '')
      return tb.localeCompare(ta)
    }).slice(0, 5)
    var recentHtml = ''
    if (recent.length) {
      recentHtml = '<div class="kb-recent"><div class="kb-recent-h">最近编辑</div>' +
        recent.map(function (p) {
          var t = (p.metadata && p.metadata.updatedAt) || p.updatedAt || ''
          return '<div class="kb-recent-i" data-kb-act="open" data-id="' + esc(p.id) + '" title="' + esc(p.title) + '">' +
            '<span class="kb-nodeicon">' + esc(p.icon || (p.kind === 'note' ? '📝' : '📄')) + '</span>' +
            '<span class="t">' + esc(p.title || '无标题') + '</span>' +
            '<span class="m">' + esc(timeAgo(t)) + '</span></div>'
        }).join('') + '</div>'
    }
    mid.innerHTML =
      '<div class="kb-empty">' +
      '<div class="kb-empty-ico">' + (isNote ? '📝' : '📚') + '</div>' +
      '<h3>' + (isNote ? '开始写点什么' : '打开一篇知识') + '</h3>' +
      '<p>' + (isNote ? '从左侧选择一篇笔记，或现在写下一条。' : '从左侧选择页面，或新建一篇。') + '</p>' +
      '<div class="kb-empty-acts"><button class="kb-btn primary" data-kb-act="new">＋ 新建' + (isNote ? '笔记' : '页面') + '</button></div>' +
      '<div class="kb-kbdgrid">' +
      '<span class="keys">' + kbd('/') + '</span><span>块命令 · 聚焦搜索</span>' +
      '<span class="keys">' + kbd('Ctrl') + kbd('S') + '</span><span>保存（编辑时自动保存）</span>' +
      '<span class="keys">' + kbd('Ctrl') + kbd('Alt') + kbd('N') + '</span><span>新建' + (isNote ? '笔记' : '页面') + '</span>' +
      '<span class="keys">' + kbd('[[') + '</span><span>链接到其他页面</span>' +
      '</div>' + recentHtml +
      '</div>'
  }

  function bindShell() {
    var q = document.getElementById('kb-q')
    if (q) q.addEventListener('input', function () {
      clearTimeout(window.__kbTimer)
      window.__kbTimer = setTimeout(kbLoad, 300)
    })
    kbBindResize()
    if (!window.__kbShellBound) {
      window.__kbShellBound = true
      contentEl().addEventListener('click', onShellClick)
      contentEl().addEventListener('contextmenu', onShellContext)
      document.addEventListener('click', function (e) {
        if (!e.target.closest('.kb-spacemenu') && !e.target.closest('[data-kb-act="spacemenu"]')) closeSpaceMenu()
      })
      // 全局快捷键：Ctrl/⌘+S 保存 · Ctrl/⌘+Alt+N 新建 · / 或 Ctrl/⌘+K 聚焦搜索
      document.addEventListener('keydown', function (e) {
        var grid = document.getElementById('kb-grid')
        if (!grid) return
        var k = String(e.key || '').toLowerCase()
        var mod = e.ctrlKey || e.metaKey
        if (mod) {
          if (k === 's') {
            if (state.current && state.tab === 'edit' && !state.preview) { e.preventDefault(); kbSave() }
          } else if (k === 'n' && !e.shiftKey) {
            e.preventDefault(); kbNew()
          } else if (k === 'k') {
            e.preventDefault()
            var q = document.getElementById('kb-q')
            if (q) { q.focus(); q.select() }
          }
          return
        }
        if (k === '/' && !e.altKey) {
          var ae = document.activeElement
          if (ae && (ae.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName || ''))) return
          e.preventDefault()
          var qs = document.getElementById('kb-q')
          if (qs) { qs.focus(); qs.select() }
        }
      })
      document.addEventListener('click', function (ev) { if (!ev.target.closest('.kb-ctxmenu') && !ev.target.closest('[data-kb-act="headmenu"]') && !ev.target.closest('[data-kb-act="pagemenu"]')) kbCloseCtx() })
      document.addEventListener('scroll', kbCloseCtx, true)
      document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') kbCloseCtx() })
      // 窄容器：点抽屉外面自动收起
      document.addEventListener('click', function (ev) {
        var grid = document.getElementById('kb-grid')
        if (!grid || grid.classList.contains('kb-nolist') || !kbIsNarrow()) return
        if (ev.target.closest('.kb-col.left') || ev.target.closest('[data-kb-act="togglelist"]')) return
        grid.classList.add('kb-nolist')
      })
      // 笔记行拖拽 → 空间/分组头放置即移动
      var c = contentEl()
      c.addEventListener('dragstart', onNodeDragStart)
      c.addEventListener('dragover', onGroupDragOver)
      c.addEventListener('dragleave', onGroupDragLeave)
      c.addEventListener('drop', onGroupDrop)
    }
  }
  function onNodeDragStart(e) {
    var node = e.target.closest('.kb-node')
    if (!node) return
    window.__kbDragId = node.getAttribute('data-id')
    if (e.dataTransfer) { e.dataTransfer.setData('text/plain', window.__kbDragId); e.dataTransfer.effectAllowed = 'move' }
  }
  function onGroupDragOver(e) {
    if (!window.__kbDragId) return
    var grp = e.target.closest('.kb-grp')
    if (!grp) return
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
    var cur = document.querySelector('.kb-grp.dragover')
    if (cur && cur !== grp) cur.classList.remove('dragover')
    grp.classList.add('dragover')
  }
  function onGroupDragLeave(e) {
    var grp = e.target.closest('.kb-grp')
    if (grp) grp.classList.remove('dragover')
  }
  function onGroupDrop(e) {
    if (!window.__kbDragId) return
    var grp = e.target.closest('.kb-grp')
    document.querySelectorAll('.kb-grp.dragover').forEach(function (x) { x.classList.remove('dragover') })
    if (!grp) return
    e.preventDefault()
    var id = window.__kbDragId
    window.__kbDragId = null
    kbMovePage(id, grp.getAttribute('data-space') || '', grp.getAttribute('data-group') || '')
  }

  /* ---------- 右键菜单（Notion 式页面操作） ---------- */
  function onShellContext(e) {
    var rect = { getBoundingClientRect: function () { return { left: e.clientX, right: e.clientX, bottom: e.clientY, top: e.clientY } } }
    var node = e.target.closest('.kb-node') || e.target.closest('.kb-child')
    if (node) { e.preventDefault(); kbNodeMenu(node.getAttribute('data-id'), rect); return }
    var grp = e.target.closest('.kb-grp')
    if (grp) { e.preventDefault(); kbGroupMenu(grp, rect); return }
  }
  function kbCloseCtx() {
    var m = document.querySelector('.kb-ctxmenu')
    if (m) m.remove()
  }
  function findPage(id) { for (var i = 0; i < state.pages.length; i++) if (state.pages[i].id === id) return state.pages[i]; return null }
  function kbNodeMenu(id, anchorEl) {
    if (!id) return
    kbCloseCtx()
    var p = findPage(id)
    var faved = kbFavs().indexOf(id) >= 0
    var menu = document.createElement('div')
    menu.className = 'kb-ctxmenu'
    menu.innerHTML =
      '<button data-kb-act="rename" data-id="' + esc(id) + '"><span class="k">✎</span>重命名</button>' +
      '<button data-kb-act="newchild" data-id="' + esc(id) + '"><span class="k">＋</span>新建子页面</button>' +
      '<button data-kb-act="favorite" data-id="' + esc(id) + '"><span class="k">★</span>' + (faved ? '取消收藏' : '添加到收藏') + '</button>' +
      '<div class="sep"></div>' +
      '<button data-kb-act="move" data-id="' + esc(id) + '"><span class="k">↪</span>移动到…</button>' +
      '<button data-kb-act="copylink" data-id="' + esc(id) + '"><span class="k">🔗</span>复制链接</button>' +
      '<button data-kb-act="duplicate" data-id="' + esc(id) + '"><span class="k">⧉</span>复制页面</button>' +
      '<div class="sep"></div>' +
      '<button class="danger" data-kb-act="nodedel" data-id="' + esc(id) + '"><span class="k">🗑</span>删除</button>'
    document.body.appendChild(menu)
    var r = anchorEl.getBoundingClientRect()
    menu.style.left = Math.min(r.left, window.innerWidth - 210) + 'px'
    menu.style.top = Math.min(r.bottom + 4, window.innerHeight - menu.offsetHeight - 8) + 'px'
    menu.classList.add('show')
    menu.addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-kb-act]')
      if (!b) return
      var act = b.getAttribute('data-kb-act'), bid = b.getAttribute('data-id')
      var br = b.getBoundingClientRect()
      kbCloseCtx()
      if (act === 'rename') kbRenamePage(bid)
      else if (act === 'newchild') kbAddSubpage(bid)
      else if (act === 'favorite') kbToggleFav(bid)
      else if (act === 'move') kbMoveMenu(bid, { getBoundingClientRect: function () { return br } })
      else if (act === 'copylink') kbCopyLink(bid)
      else if (act === 'duplicate') kbDuplicatePage(bid)
      else if (act === 'nodedel') kbDelById(bid)
    })
  }
  // 移动到…：列出所有空间 + 其分组，点选即移动
  function kbMoveMenu(id, anchorEl) {
    kbCloseCtx()
    var menu = document.createElement('div')
    menu.className = 'kb-ctxmenu'
    var html = '<div style="padding:6px 9px;font-size:10px;color:#8a8f98;letter-spacing:.4px">移动到…</div>'
    var any = false
    state.spaces.forEach(function (s) {
      var sname = s.name || ''
      html += '<button data-mv="1" data-space="' + esc(sname) + '" data-group="">' +
        '<span class="k">' + (sname ? '🗂️' : '🏠') + '</span>' + esc(s.label || '根目录') + '</button>'
      any = true
      ;(state.groupsMap[sname] || []).forEach(function (g) {
        html += '<button data-mv="1" data-space="' + esc(sname) + '" data-group="' + esc(g.name) + '" style="padding-left:30px">' +
          '<span class="k">📁</span>' + esc(g.name) + '</button>'
      })
    })
    if (!any) html += '<div style="padding:6px 9px;font-size:11px;color:#666a74">暂无其它空间/分组</div>'
    menu.innerHTML = html
    document.body.appendChild(menu)
    var r = anchorEl.getBoundingClientRect()
    menu.style.left = Math.min(r.left, window.innerWidth - 210) + 'px'
    menu.style.top = Math.min(r.bottom + 4, window.innerHeight - menu.offsetHeight - 8) + 'px'
    menu.classList.add('show')
    menu.addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-mv]')
      if (!b) return
      var space = b.getAttribute('data-space'), group = b.getAttribute('data-group')
      kbCloseCtx()
      kbMovePage(id, space, group)
    })
  }
  function kbMovePage(id, space, group) {
    var p = findPage(id)
    if (!p) return
    if ((p.space || '') === (space || '') && (p.group || '') === (group || '')) { showToast('已在当前位置'); return }
    api('/api/knowledge/pages/' + encodeURIComponent(id) + '/move', 'POST', { space: space || '', group: group || '' }).then(function () {
      showToast('已移动到：' + (group || (space || '根目录')))
      kbLoad()
    }).catch(function (e) { showToast('移动失败: ' + e.message) })
  }
  // 空间 / 分组头的右键菜单：新建笔记、新建分组(仅空间)、重命名、删除
  function kbGroupMenu(el, anchorEl) {
    kbCloseCtx()
    var space = el.getAttribute('data-space') || ''
    var group = el.getAttribute('data-group') || ''
    var isSpace = !group
    var canEdit = isSpace ? !!space : true   // 根目录空间不能重命名/删除
    var menu = document.createElement('div')
    menu.className = 'kb-ctxmenu'
    menu.innerHTML =
      '<button data-gact="new"><span class="k">＋</span>新建笔记</button>' +
      (isSpace ? '<button data-gact="newgroup"><span class="k">📁</span>新建分组</button>' : '') +
      (canEdit ? '<div class="sep"></div><button data-gact="rename"><span class="k">✎</span>重命名</button><div class="sep"></div><button class="danger" data-gact="del"><span class="k">🗑</span>删除</button>' : '')
    document.body.appendChild(menu)
    var r = anchorEl.getBoundingClientRect()
    menu.style.left = Math.min(r.left, window.innerWidth - 210) + 'px'
    menu.style.top = Math.min(r.bottom + 4, window.innerHeight - menu.offsetHeight - 8) + 'px'
    menu.classList.add('show')
    menu.addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-gact]')
      if (!b) return
      var gact = b.getAttribute('data-gact')
      kbCloseCtx()
      if (gact === 'new') { if (group) kbNewInGroup(space, group); else kbNewInSpace(space) }
      else if (gact === 'newgroup') kbNewGroup(space)
      else if (gact === 'rename') { if (group) kbRenameGroup(space, group); else kbRenameSpace(space) }
      else if (gact === 'del') { if (group) kbDeleteGroup(space, group); else kbDeleteSpace(space) }
    })
  }
  function kbRenamePage(id) {
    kbCloseCtx()
    var p = findPage(id)
    window.uiPrompt('重命名页面：', p ? p.title : '').then(function (nv) {
      nv = (nv || '').trim()
      if (!nv || (p && nv === p.title)) return
      api('/api/knowledge/pages/' + encodeURIComponent(id)).then(function (full) {
        var lines = String(full.content || '').split('\n')
        if (lines[0] && /^#\s/.test(lines[0])) lines[0] = '# ' + nv
        else lines.unshift('# ' + nv)
        return api('/api/knowledge/pages/' + encodeURIComponent(id), 'PUT', { content: lines.join('\n'), message: '重命名' })
      }).then(function () {
        showToast('已重命名')
        if (state.current && state.current.id === id) kbOpen(id)
        kbLoad()
      }).catch(function (e) { showToast('重命名失败: ' + e.message) })
    })
  }
  function kbDuplicatePage(id) {
    kbCloseCtx()
    api('/api/knowledge/pages/' + encodeURIComponent(id)).then(function (full) {
      var title = full.title + ' 副本'
      var content = String(full.content || '').replace(/^#\s*[^\n]*/, '# ' + title)
      return api('/api/knowledge/pages', 'POST', {
        title: title, content: content, kind: full.kind || state.kind,
        tags: full.tags || [], icon: full.icon, cover: full.cover, parent: full.parent
      })
    }).then(function () { showToast('已复制页面'); kbLoad() }).catch(function (e) { showToast('复制失败: ' + e.message) })
  }
  function kbCopyLink(id) {
    kbCloseCtx()
    var url = location.origin + location.pathname + '#kb=' + encodeURIComponent(id)
    var done = function () { showToast('链接已复制') }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done).catch(function () { showToast(url) })
    else showToast(url)
  }
  function kbDelById(id) {
    kbCloseCtx()
    var p = findPage(id)
    if (!confirm('删除页面「' + (p ? p.title : id) + '」？此操作不可恢复。')) return
    api('/api/knowledge/pages/' + encodeURIComponent(id), 'DELETE').then(function () {
      showToast('已删除')
      if (state.current && state.current.id === id) { state.current = null; state.tab = 'list'; kbEmptyState() }
      kbLoad()
    }).catch(function (e) { showToast('删除失败: ' + e.message) })
  }
  function kbAddSubpage(parentId) {
    kbCloseCtx()
    window.uiPrompt('子页面标题：', '').then(function (t) {
      if (!t || !t.trim()) return
      kbCreate(t.trim(), parentId)
    })
  }

  function onShellClick(e) {
    var t = e.target.closest('[data-kb-act]')
    if (!t) return
    var act = t.getAttribute('data-kb-act')
    if (act === 'new') kbNew()
    else if (act === 'classify') kbClassifyPanel()
    else if (act === 'classifyAdd') kbClassifyAdd()
    else if (act === 'classifyDel') kbClassifyDel(t.getAttribute('data-id'))
    else if (act === 'classifyToggle') kbClassifyToggle(t.getAttribute('data-id'))
    else if (act === 'classifyApply') kbClassifyApply()
    else if (act === 'nodeMenu') kbNodeMenu(t.getAttribute('data-id'), t)
    else if (act === 'newchild') { e.stopPropagation(); kbAddSubpage(t.getAttribute('data-id')) }
    else if (act === 'rename') kbRenamePage(t.getAttribute('data-id'))
    else if (act === 'duplicate') kbDuplicatePage(t.getAttribute('data-id'))
    else if (act === 'copylink') kbCopyLink(t.getAttribute('data-id'))
    else if (act === 'nodedel') kbDelById(t.getAttribute('data-id'))
    else if (act === 'favorite') kbToggleFav(t.getAttribute('data-id'))
    else if (act === 'save') kbSave()
    else if (act === 'del') kbDel()
    else if (act === 'edit') { state.preview = false; kbTab('edit') }
    else if (act === 'preview') { state.preview = !state.preview; kbTab('edit') }
    else if (act === 'previewtoggle') { state.preview = !state.preview; kbTab('edit') }
    else if (act === 'pagemenu') kbPageMenu()
    else if (act === 'tagfilter') { var tg = t.getAttribute('data-tag') || ''; state.tagFilter = state.tagFilter === tg ? '' : tg; kbRenderTags(); kbLoad() }
    else if (act === 'spacemenu') kbSpaceMenu()
    else if (act === 'spaceall') kbSwitchSpace(SPACE_ALL)
    else if (act === 'newspace') kbNewSpace()
    else if (act === 'linkpage') kbLinkPage()
    else if (act === 'open') {
      kbOpen(t.getAttribute('data-id'))
      if (kbIsNarrow()) { var _g = document.getElementById('kb-grid'); if (_g) _g.classList.add('kb-nolist') }
    }
    else if (act === 'openlink') kbOpenByTitle(t.getAttribute('data-title'))
    else if (act === 'restore') kbRestore(parseInt(t.getAttribute('data-v'), 10))
    else if (act === 'restorever') kbRestore(kbSelectedVersion())
    else if (act === 'delver') kbDelVersion(kbSelectedVersion())
    else if (act === 'addtag') kbAddTag()
    else if (act === 'deltag') kbDelTag(t.getAttribute('data-tag'))
    else if (act === 'outline') kbFocusBlock(t.getAttribute('data-kb-out'))
    else if (act === 'fmt') kbWrapSel(t.getAttribute('data-fmt'))
    else if (act === 'fmtmore') kbFmtMore(t)
    else if (act === 'icon') kbIconPicker(t)
    else if (act === 'cover') kbCoverPicker(t)
    else if (act === 'rmcover') kbSetCover('')
    else if (act === 'pagefav') kbToggleFav(state.current && state.current.id)
    else if (act === 'expand') kbToggleExpand(t.getAttribute('data-id'))
    else if (act === 'fav') kbToggleFav(t.getAttribute('data-id'))
    else if (act === 'kindsect') { var kk = t.getAttribute('data-key'); var ex2 = window.__kbExp || (window.__kbExp = {}); ex2[kk] = ex2[kk] === false ? true : false; kbRenderList() }
    else if (act === 'grptoggle') { var gk = t.getAttribute('data-key'); var gx = window.__kbExp || (window.__kbExp = {}); gx[gk] = gx[gk] === false ? true : false; kbRenderList() }
    else if (act === 'spacerename') kbRenameSpace(t.getAttribute('data-space'))
    else if (act === 'spacedel') kbDeleteSpace(t.getAttribute('data-space'))
    else if (act === 'spaceadd') kbNewInSpace(t.getAttribute('data-space'))
    else if (act === 'spaceaddgroup') kbNewGroup(t.getAttribute('data-space'))
    else if (act === 'groupadd') kbNewInGroup(t.getAttribute('data-space'), t.getAttribute('data-group'))
    else if (act === 'grouprename') kbRenameGroup(t.getAttribute('data-space'), t.getAttribute('data-group'))
    else if (act === 'groupdel') kbDeleteGroup(t.getAttribute('data-space'), t.getAttribute('data-group'))
    else if (act === 'viewwiki') kbSwitchView('wiki')
    else if (act === 'viewnote') kbSwitchView('note')
    else if (act === 'headmenu') kbHeadMenu()
    else if (act === 'resolveAudit') kbResolveAudit(t.getAttribute('data-id'))
    else if (act === 'deleteAudit') kbDeleteAudit(t.getAttribute('data-id'))
    else if (act === 'togglelist' || act === 'toggleinfo') kbToggleCol(act)
  }

  /* ============ 数据 ============ */
  function kbLoad(after) {
    state.q = (document.getElementById('kb-q').value || '').trim()
    var tok = PAGE_TOKEN
    var url = '/api/knowledge/pages'
    var params = []
    if (state.kind === 'note') params.push('kind=note')
    if (state.tagFilter) params.push('tag=' + encodeURIComponent(state.tagFilter))
    if (state.q) params.push('q=' + encodeURIComponent(state.q))
    if (state.space !== SPACE_ALL) params.push('space=' + encodeURIComponent(state.space || ''))
    if (params.length) url += '?' + params.join('&')
    api(url).then(function (list) {
      if (!isPageToken(tok)) return
      var pages = list || []
      // 资料馆视图：隐藏系统/自动生成页（不删文件）
      if (state.kind === 'wiki') pages = pages.filter(function (p) { return !isSysPage(p) })
      state.pages = pages
      var tagSet = {}
      state.pages.forEach(function (p) { (p.tags || []).forEach(function (t) { tagSet[t] = (tagSet[t] || 0) + 1 }) })
      state.tags = Object.keys(tagSet).sort()
      kbRenderTags()
      kbLoadSpaces()
      kbLoadGroups()
      // 列表恒在左栏；中栏有编辑器时不重建，避免编辑器被冲掉
      kbRenderList()
      if (state.tab !== 'edit') kbEmptyState()
      kbRenderInfo()
      state.loaded = true
      if (after) after()
    }).catch(function (e) { showToast('加载失败: ' + e.message); state.loaded = true; if (after) after() })
  }

  /* ---------- 列宽拖拽调节 ---------- */
  function kbRestoreCols() {
    var grid = document.getElementById('kb-grid')
    if (!grid) return
    var lw = lsGet('yuan.kbLW'), rw = lsGet('yuan.kbRW')
    if (lw) grid.style.setProperty('--kb-lw', lw + 'px')
    if (rw) grid.style.setProperty('--kb-rw', rw + 'px')
  }
  function kbBindResize() {
    document.querySelectorAll('.kb-coldiv').forEach(function (d) {
      d.addEventListener('mousedown', function (e) {
        e.preventDefault()
        var grid = document.getElementById('kb-grid')
        var isLeft = d.getAttribute('data-kb-act') === 'resize-l'
        var startX = e.clientX
        var startW = isLeft
          ? (document.querySelector('.kb-col.left') || {}).getBoundingClientRect ? document.querySelector('.kb-col.left').getBoundingClientRect().width : 156
          : document.querySelector('.kb-col.right').getBoundingClientRect().width
        d.classList.add('dragging')
        function move(ev) {
          var delta = ev.clientX - startX
          var w = isLeft ? startW + delta : startW - delta
          w = Math.max(96, Math.min(440, w))
          grid.style.setProperty(isLeft ? '--kb-lw' : '--kb-rw', w + 'px')
        }
        function up() {
          document.removeEventListener('mousemove', move)
          document.removeEventListener('mouseup', up)
          d.classList.remove('dragging')
          var lw = Math.round(document.querySelector('.kb-col.left').getBoundingClientRect().width)
          var rw = Math.round(document.querySelector('.kb-col.right').getBoundingClientRect().width)
          lsSet('yuan.kbLW', lw)
          lsSet('yuan.kbRW', rw)
        }
        document.addEventListener('mousemove', move)
        document.addEventListener('mouseup', up)
      })
    })
  }

  function kbToggleCol(which) {
    var grid = document.getElementById('kb-grid')
    if (!grid) return
    if (which === 'togglelist') grid.classList.toggle('kb-nolist')
    else grid.classList.toggle('kb-noinfo')
    var listBtn = document.querySelector('[data-kb-act="togglelist"]')
    var infoBtn = document.querySelector('[data-kb-act="toggleinfo"]')
    if (listBtn) listBtn.textContent = grid.classList.contains('kb-nolist') ? '☰' : '☰'
    if (infoBtn) infoBtn.textContent = grid.classList.contains('kb-noinfo') ? '◂' : '▸'
  }

  /* 顶栏 ⋯：把次要操作收进一个菜单，保持顶栏线性极简 */
  function kbHeadMenu() {
    kbCloseCtx()
    var anchor = document.querySelector('[data-kb-act="headmenu"]')
    if (!anchor) return
    var grid = document.getElementById('kb-grid')
    var noinfo = !!(grid && grid.classList.contains('kb-noinfo'))
    var nolist = !!(grid && grid.classList.contains('kb-nolist'))
    var menu = document.createElement('div')
    menu.className = 'kb-ctxmenu'
    menu.innerHTML =
      '<button data-hact="classify"><span class="k">✦</span>自动分类</button>' +
      '<button data-hact="toggleinfo"><span class="k">▸</span>' + (noinfo ? '显示信息面板' : '隐藏信息面板') + '</button>' +
      '<button data-hact="togglelist"><span class="k">☰</span>' + (nolist ? '显示页面列表' : '隐藏页面列表') + '</button>'
    document.body.appendChild(menu)
    var r = anchor.getBoundingClientRect()
    menu.style.left = Math.min(r.left, window.innerWidth - 210) + 'px'
    menu.style.top = Math.min(r.bottom + 4, window.innerHeight - menu.offsetHeight - 8) + 'px'
    menu.classList.add('show')
    menu.addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-hact]')
      if (!b) return
      var hact = b.getAttribute('data-hact')
      kbCloseCtx()
      if (hact === 'classify') kbClassifyPanel()
      else if (hact === 'toggleinfo') kbToggleCol('toggleinfo')
      else if (hact === 'togglelist') kbToggleCol('togglelist')
    })
  }

  /* 页面 ⋯：收藏 / 复制链接 / 删除（顶栏只留 编辑·预览 · 保存） */
  function kbPageMenu() {
    kbCloseCtx()
    var anchor = document.querySelector('[data-kb-act="pagemenu"]')
    if (!anchor || !state.current) return
    var p = state.current
    var faved = kbFavs().indexOf(p.id) >= 0
    var menu = document.createElement('div')
    menu.className = 'kb-ctxmenu'
    menu.innerHTML =
      '<button data-pact="favorite"><span class="k">★</span>' + (faved ? '取消收藏' : '收藏页面') + '</button>' +
      '<button data-pact="copylink"><span class="k">🔗</span>复制链接</button>' +
      '<div class="sep"></div>' +
      '<button class="danger" data-pact="del"><span class="k">🗑</span>删除页面</button>'
    document.body.appendChild(menu)
    var r = anchor.getBoundingClientRect()
    menu.style.left = Math.min(r.left, window.innerWidth - 210) + 'px'
    menu.style.top = Math.min(r.bottom + 4, window.innerHeight - menu.offsetHeight - 8) + 'px'
    menu.classList.add('show')
    menu.addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-pact]')
      if (!b) return
      var pact = b.getAttribute('data-pact')
      kbCloseCtx()
      if (pact === 'favorite') kbToggleFav(p.id)
      else if (pact === 'copylink') kbCopyLink(p.id)
      else if (pact === 'del') kbDel()
    })
  }

  /* ---------- 空间（knowledge 根目录下的文件夹） ---------- */
  function kbLoadSpaces() {
    var tok = PAGE_TOKEN
    return api('/api/knowledge/spaces').then(function (list) {
      if (!isPageToken(tok)) return
      state.spaces = list || []
      // 当前空间已不存在 → 回退默认（「全部空间」除外）
      if (state.space && state.space !== SPACE_ALL && !state.spaces.some(function (s) { return s.name === state.space })) {
        state.space = ''
        lsSet('yuan.kbSpace' + state.kind, '')
      }
      kbRenderSpaces()
    }).catch(function () {})
  }
  function kbRenderSpaces() {
    var el = document.getElementById('kb-spacerow')
    if (!el) return
    var all = state.space === SPACE_ALL
    var cur = all ? { label: '全部空间', name: SPACE_ALL }
      : state.spaces.filter(function (s) { return s.name === state.space })[0] || { label: state.space || '元 空间', name: state.space || '' }
    el.innerHTML = '<div class="kb-space-cur" data-kb-act="spacemenu" title="切换/新建空间">' +
      '<span class="kb-space-ico">' + (all ? '🌐' : state.space ? '🗂️' : '🏠') + '</span>' +
      '<b>' + esc(cur.label || '元 空间') + '</b>' +
      '<span class="kb-space-caret">▾</span></div>'
  }
  function kbSpaceMenu() {
    closeSpaceMenu()
    kbLoadSpaces().then(kbBuildSpaceMenu)
  }
  function kbBuildSpaceMenu() {
    var anchor = document.getElementById('kb-spacerow')
    if (!anchor) return
    var m = document.createElement('div')
    m.className = 'kb-spacemenu show'
    var totalAll = state.spaces.reduce(function (n, s) { return n + (s.count || 0) }, 0)
    m.innerHTML = '<button data-kb-act="' + (state.space === SPACE_ALL ? '' : 'spaceswitch') + '" data-space="' + SPACE_ALL + '">' +
      '<span class="k">' + (state.space === SPACE_ALL ? '✓' : '🌐') + '</span>全部空间' +
      '<span style="margin-left:auto;color:#8a8f98;font-size:10px">' + totalAll + '</span></button>' +
      state.spaces.map(function (s) {
      return '<button data-kb-act="' + (s.name === state.space ? '' : 'spaceswitch') + '" data-space="' + esc(s.name) + '">' +
        '<span class="k">' + (s.name === state.space ? '✓' : (s.name ? '🗂️' : '🏠')) + '</span>' +
        esc(s.label || s.name) +
        '<span style="margin-left:auto;color:#8a8f98;font-size:10px">' + (s.count || 0) + '</span></button>'
    }).join('') +
      '<div class="sep"></div>' +
      '<button data-kb-act="newspace"><span class="k">＋</span>新建空间</button>'
    document.body.appendChild(m)
    var r = anchor.getBoundingClientRect()
    m.style.left = r.left + 'px'
    m.style.top = (r.bottom + 4) + 'px'
    m.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-kb-act]')
      if (!b) return
      var act = b.getAttribute('data-kb-act')
      closeSpaceMenu()
      if (act === 'spaceswitch') kbSwitchSpace(b.getAttribute('data-space'))
      else if (act === 'newspace') kbNewSpace()
    })
    // 右键空间条目 → 删除空间（笔记移到根目录）
    m.addEventListener('contextmenu', function (e) {
      var b = e.target.closest('button[data-space]')
      if (!b) return
      var name = b.getAttribute('data-space')
      if (!name || name === SPACE_ALL) return
      e.preventDefault()
      closeSpaceMenu()
      kbDeleteSpace(name)
    })
    window.__kbSpaceMenu = m
  }
  function closeSpaceMenu() {
    if (window.__kbSpaceMenu) { window.__kbSpaceMenu.remove(); window.__kbSpaceMenu = null }
  }
  function kbSwitchSpace(name) {
    state.space = name || ''
    lsSet('yuan.kbSpace' + state.kind, state.space)
    state.current = null
    state.tagFilter = ''
    state.tab = 'list'
    lsDel('yuan.lastKb' + state.kind)
    kbLoad(function () { kbEmptyState() })
  }
  function kbLinkPage() {
    if (!editor) { showToast('先打开或新建一个页面'); return }
    editor.openLinkPicker()
  }
  function kbNewSpace() {
    closeSpaceMenu()
    uiPrompt('新分组名称（将在知识库根目录创建同名文件夹）', '新分组').then(function (name) {
      if (!name || !name.trim()) return
      var nm = name.trim()
      api('/api/knowledge/spaces', 'POST', { name: nm }).then(function (s) {
        showToast('已创建分组：' + (s.label || s.name))
        return kbLoadSpaces()
      }).then(function () { kbSwitchSpace(nm) })
        .catch(function (e) { showToast('创建失败: ' + e.message) })
    })
  }
  function kbRenameSpace(name) {
    if (!name) return
    var sp = null
    for (var i = 0; i < state.spaces.length; i++) if (state.spaces[i].name === name) { sp = state.spaces[i]; break }
    uiPrompt('重命名分组', sp ? sp.label : name).then(function (nm) {
      if (!nm || !nm.trim() || nm.trim() === name) return
      api('/api/knowledge/spaces/' + encodeURIComponent(name), 'PUT', { name: nm.trim() }).then(function (s) {
        showToast('已重命名为：' + (s.label || s.name))
        if (state.space === name) { state.space = s.name; lsSet('yuan.kbSpace' + state.kind, s.name) }
        return kbLoadSpaces()
      }).then(function () { kbLoad() })
        .catch(function (e) { showToast('重命名失败: ' + e.message) })
    })
  }
  function kbDeleteSpace(name) {
    if (!name) return
    if (!confirm('删除分组「' + name + '」？其中笔记会移到根目录，不会丢失。')) return
    api('/api/knowledge/spaces/' + encodeURIComponent(name), 'DELETE').then(function () {
      showToast('已删除分组')
      if (state.space === name) { state.space = ''; lsSet('yuan.kbSpace' + state.kind, '') }
      return kbLoadSpaces()
    }).then(function () { kbLoad() })
      .catch(function (e) { showToast('删除失败: ' + e.message) })
  }
  function kbNewInSpace(name) {
    state.space = name || ''
    lsSet('yuan.kbSpace' + state.kind, state.space)
    kbNew()
  }
  // 新建分组：在指定空间下建子文件夹（默认当前空间）
  function kbNewGroup(space) {
    var target = space
    if (!target) {
      if (state.space === SPACE_ALL) { showToast('请先选择具体空间，再新建分组'); return }
      target = state.space || ''
    }
    uiPrompt('新分组名称（将在「' + (target || '根目录') + '」空间下创建子文件夹）', '新分组').then(function (name) {
      if (!name || !name.trim()) return
      api('/api/knowledge/groups', 'POST', { name: name.trim(), space: target }).then(function (s) {
        showToast('已创建分组：' + s.name)
        var exk = window.__kbExp || (window.__kbExp = {})
        exk['space_' + (target || '_root')] = true
        return kbLoadGroups()
      }).then(function () { kbRenderList() })
        .catch(function (e) { showToast('创建失败: ' + e.message) })
    })
  }
  function kbRenameGroup(space, group) {
    if (!group) return
    uiPrompt('重命名分组', group).then(function (nm) {
      if (!nm || !nm.trim() || nm.trim() === group) return
      api('/api/knowledge/groups/' + encodeURIComponent(group), 'PUT', { name: nm.trim(), space: space || '' }).then(function (s) {
        showToast('已重命名为：' + s.name)
        return kbLoadGroups()
      }).then(function () { kbLoad() })
        .catch(function (e) { showToast('重命名失败: ' + e.message) })
    })
  }
  function kbDeleteGroup(space, group) {
    if (!group) return
    if (!confirm('删除分组「' + group + '」？其中笔记会移到该空间根目录，不会丢失。')) return
    api('/api/knowledge/groups/' + encodeURIComponent(group) + '?space=' + encodeURIComponent(space || ''), 'DELETE').then(function () {
      showToast('已删除分组')
      return kbLoadGroups()
    }).then(function () { kbLoad() })
      .catch(function (e) { showToast('删除失败: ' + e.message) })
  }
  function kbNewInGroup(space, group) {
    state.space = space || ''
    lsSet('yuan.kbSpace' + state.kind, state.space)
    uiPrompt('新页面标题（将放入分组「' + group + '」）', '').then(function (title) {
      if (!title || !title.trim()) return
      var exk = window.__kbExp || (window.__kbExp = {})
      exk['space_' + (space || '_root')] = true
      exk['group_' + (space || '') + '/' + group] = true
      kbCreate(title.trim(), null, group)
    })
  }

  function kbLoadGroups() {
    return api('/api/knowledge/groups').then(function (list) {
      state.groupsMap = {}
      ;(list || []).forEach(function (g) {
        var key = g.space || ''
        ;(state.groupsMap[key] = state.groupsMap[key] || []).push(g)
      })
    }).catch(function () {})
  }

  function kbRenderTags() {}

  // 用显式 parent 推导父子层级；未显式指定父页的页面，其 [[链接]] 目标作为子级（Notion"链接到页面"式嵌套）
  function kbBuildTree() {
    var byId = {}, byTitle = {}, childrenOf = {}, placed = {}
    state.pages.forEach(function (p) { byId[p.id] = p; byTitle[String(p.title || '').toLowerCase()] = p })
    function addChild(pid, child) {
      if (!pid || pid === child.id || !byId[pid]) return
      var arr = childrenOf[pid] || (childrenOf[pid] = [])
      if (arr.indexOf(child) < 0) arr.push(child)
      placed[child.id] = true
    }
    state.pages.forEach(function (p) { if (p.parent && byId[p.parent]) addChild(p.parent, p) })
    state.pages.forEach(function (p) {
      if (p.parent && byId[p.parent]) return
      ;(p.links || []).forEach(function (t) {
        var c = byTitle[String(t || '').trim().toLowerCase()]
        if (c && c.id !== p.id && !(c.parent && byId[c.parent])) addChild(p.id, c)
      })
    })
    return { childrenOf: childrenOf, roots: state.pages.filter(function (p) { return !placed[p.id] }), byId: byId, byTitle: byTitle }
  }

  function kbRenderList() {
    var el = document.getElementById('kb-list-inner')
    if (!el) return
    if (!state.pages.length) {
      var emptyMsg = state.q ? '没有匹配的页面' : (state.kind === 'note' ? '还没有笔记' : '暂无页面')
      var emptyBtn = state.q ? '' : '<button class="kb-btn sm" data-kb-act="new">＋ 新建</button>'
      el.innerHTML = '<div class="kb-list-empty"><div class="ico">' + (state.q ? '🔍' : '📝') + '</div><div>' + emptyMsg + '</div>' + emptyBtn + '</div>'
      return
    }
    var tree = kbBuildTree()
    var childrenOf = tree.childrenOf
    var ex = window.__kbExp || (window.__kbExp = {})
    var favs = kbFavs()
    var seen = {}
    var KIND_ICON = { wiki: '📚', note: '📝', 'book-summary': '📖' }
    var KIND_LABEL = { wiki: '知识库', note: '笔记', 'book-summary': '书籍' }
    function timeOf(p) { return p.updatedAt || (p.metadata && p.metadata.updatedAt) || '' }
    function row(p, depth) {
      if (!p || seen[p.id] || depth > 8) return ''
      seen[p.id] = true
      var kids = childrenOf[p.id] || []
      var open = !!ex[p.id]
      var on = state.current && state.current.id === p.id
      var t = timeOf(p)
      var tip = p.title + (t ? ' · ' + timeAgo(t) : '')
      var h = '<div class="kb-node' + (on ? ' on' : '') + '" data-kb-act="open" data-id="' + esc(p.id) + '" title="' + esc(tip) + '" draggable="true" style="padding-left:' + (6 + depth * 12) + 'px">' +
        '<span class="kb-caret" data-kb-act="expand" data-id="' + esc(p.id) + '">' + (open ? '▾' : '▸') + '</span>' +
        '<span class="kb-nodeicon">' + esc(p.icon || KIND_ICON[p.kind] || '📄') + '</span>' +
        '<span class="kb-item-t">' + esc(p.title) + '</span>' +
        '<span class="kb-nodefav' + (favs.indexOf(p.id) >= 0 ? ' on' : '') + '" data-kb-act="fav" data-id="' + esc(p.id) + '" title="收藏">★</span>' +
        '<span class="kb-node-plus" data-kb-act="newchild" data-id="' + esc(p.id) + '" title="新建子页面">＋</span>' +
        '<span class="kb-node-more" data-kb-act="nodeMenu" data-id="' + esc(p.id) + '" title="更多">⋯</span>' +
        '</div>'
      if (open) {
        if (kids.length) h += '<div class="kb-node-kids">' + kids.map(function (c) { return row(c, depth + 1) }).join('') + '</div>'
        else h += '<div class="kb-node-kids"><div class="kb-node-empty" data-kb-act="newchild" data-id="' + esc(p.id) + '">＋ 新建子页面</div></div>'
      }
      return h
    }
    function sect(key, label, count, body) {
      var open = ex[key] !== false
      return '<div class="kb-sect" data-kb-act="kindsect" data-key="' + esc(key) + '" title="折叠/展开">' +
        '<span class="kb-sect-caret">' + (open ? '▾' : '▸') + '</span>' + label +
        '<span class="kb-sect-count">' + count + '</span></div>' +
        (open ? '<div class="kb-sect-body">' + body + '</div>' : '')
    }
    var h = ''
    var favPages = favs.map(function (id) { return tree.byId[id] }).filter(Boolean)
    if (favPages.length) {
      h += sect('fav', '★ 收藏', favPages.length, favPages.map(function (p) { return row(p, 0) }).join(''))
    }
    if (state.kind === 'note') {
      // Obsidian 式文件树：空间(文件夹) = 顶层大分组，笔记(文件) = 内部小条目
      // 空间 → 分组(子文件夹) → 文件(笔记) 三层 Obsidian 式文件树
      var bySG = {}
      tree.roots.forEach(function (p) {
        var s = p.space || '', g = p.group || ''
        bySG[s] = bySG[s] || {}
        ;(bySG[s][g] = bySG[s][g] || []).push(p)
      })
      var names = []
      if (bySG['']) names.push('')
      state.spaces.forEach(function (s) { if (s.name && bySG[s.name] && names.indexOf(s.name) < 0) names.push(s.name) })
      Object.keys(bySG).forEach(function (n) { if (names.indexOf(n) < 0) names.push(n) })
      names.forEach(function (name) {
        var sp = null
        for (var i = 0; i < state.spaces.length; i++) if (state.spaces[i].name === name) { sp = state.spaces[i]; break }
        var label = name ? (sp && sp.label || name) : '根目录'
        var key = 'space_' + (name || '_root')
        var open = ex[key] !== false
        var spacePages = bySG[name] || {}
        var total = 0
        Object.keys(spacePages).forEach(function (g) { total += spacePages[g].length })
        // 空间下的分组（含尚未放笔记的空分组，来自 groupsMap）
        var gnames = []
        Object.keys(spacePages).forEach(function (g) { if (g && gnames.indexOf(g) < 0) gnames.push(g) })
        ;(state.groupsMap[name] || []).forEach(function (g) { if (gnames.indexOf(g.name) < 0) gnames.push(g.name) })
        var body = ''
        gnames.forEach(function (gname) {
          var gpages = spacePages[gname] || []
          var gkey = 'group_' + name + '/' + gname
          var gopen = ex[gkey] !== false
          body += '<div class="kb-grp kb-grp-sub" data-kb-act="grptoggle" data-key="' + esc(gkey) + '" data-space="' + esc(name) + '" data-group="' + esc(gname) + '" title="折叠/展开">' +
            '<span class="kb-grp-caret">' + (gopen ? '▾' : '▸') + '</span>' +
            '<span class="kb-grp-ico">📁</span>' +
            '<span class="kb-grp-t">' + esc(gname) + '</span>' +
            '<span class="kb-grp-count">' + gpages.length + '</span>' +
            '<span class="kb-grp-add" data-kb-act="groupadd" data-space="' + esc(name) + '" data-group="' + esc(gname) + '" title="在此新建笔记">＋</span>' +
            '<span class="kb-grp-act" data-kb-act="grouprename" data-space="' + esc(name) + '" data-group="' + esc(gname) + '" title="重命名分组">✏️</span>' +
            '<span class="kb-grp-act" data-kb-act="groupdel" data-space="' + esc(name) + '" data-group="' + esc(gname) + '" title="删除分组（笔记移到空间根）">🗑</span>' +
            '</div>' +
            (gopen ? '<div class="kb-grp-body">' + gpages.map(function (p) { return row(p, 1) }).join('') + '</div>' : '')
        })
        // 空间根目录下未分组的笔记（直接铺在分组后面）
        if ((spacePages[''] || []).length) body += spacePages[''].map(function (p) { return row(p, 0) }).join('')
        if (!body) body = '<div class="kb-node-empty" data-kb-act="spaceadd" data-space="' + esc(name) + '">＋ 新建笔记</div>'
        var acts = name
          ? '<span class="kb-grp-act" data-kb-act="spacerename" data-space="' + esc(name) + '" title="重命名空间">✏️</span>' +
            '<span class="kb-grp-act" data-kb-act="spacedel" data-space="' + esc(name) + '" title="删除空间（笔记移到根目录）">🗑</span>'
          : ''
        h += '<div class="kb-grp" data-kb-act="grptoggle" data-key="' + esc(key) + '" data-space="' + esc(name) + '" title="折叠/展开">' +
          '<span class="kb-grp-caret">' + (open ? '▾' : '▸') + '</span>' +
          '<span class="kb-grp-ico">' + (name ? '🗂️' : '📁') + '</span>' +
          '<span class="kb-grp-t">' + esc(label) + '</span>' +
          '<span class="kb-grp-count">' + total + '</span>' +
          '<span class="kb-grp-add" data-kb-act="spaceadd" data-space="' + esc(name) + '" title="在此新建笔记">＋</span>' +
          '<span class="kb-grp-act" data-kb-act="spaceaddgroup" data-space="' + esc(name) + '" title="在此新建分组">📁＋</span>' +
          acts +
          '</div>' +
          (open ? '<div class="kb-grp-body">' + body + '</div>' : '')
      })
    } else {
      // 知识库视图：按类型分组（知识库 / 笔记 / 书籍摘要）；书籍（AI 沉淀）
      // 降低显示要求：三类分组即使没有数据也始终渲染（书籍空组显示 0），
      // 避免 AI 沉淀区因为缺数据就整块消失，用户能清楚看到该分组入口。
      var kinds = ['wiki', 'note', 'book-summary']
      kinds.forEach(function (k) {
        var grp = tree.roots.filter(function (p) { return (p.kind || 'wiki') === k })
        h += sect('kind_' + k, (KIND_ICON[k] || '📄') + ' ' + (KIND_LABEL[k] || k), grp.length, grp.map(function (p) { return row(p, 0) }).join(''))
      })
      var other = tree.roots.filter(function (p) { return kinds.indexOf(p.kind || 'wiki') < 0 })
      if (other.length) h += sect('kind_other', '📄 其他', other.length, other.map(function (p) { return row(p, 0) }).join(''))
    }
    el.innerHTML = h
  }

  /* ---------- 收藏 / 展开 ---------- */
  function kbFavs() { try { return JSON.parse(lsGet('yuan.kbFav') || '[]') } catch (e) { return [] } }
  function kbToggleFav(id) {
    if (!id) return
    var f = kbFavs(), i = f.indexOf(id)
    if (i >= 0) f.splice(i, 1); else f.push(id)
    lsSet('yuan.kbFav', JSON.stringify(f))
    var fb = document.querySelector('.kb-fav')
    if (fb && state.current && state.current.id === id) fb.classList.toggle('on', f.indexOf(id) >= 0)
    kbRenderList()
  }
  function kbToggleExpand(id) {
    if (!id) return
    var ex = window.__kbExp || (window.__kbExp = {})
    ex[id] = !ex[id]
    kbRenderList()
  }
  function kbReveal(id) {
    var tree = kbBuildTree()
    var parentOf = {}
    Object.keys(tree.childrenOf).forEach(function (pid) { tree.childrenOf[pid].forEach(function (c) { parentOf[c.id] = pid }) })
    var ex = window.__kbExp || (window.__kbExp = {})
    var cur = id, guard = 0
    while (parentOf[cur] && guard++ < 16) { ex[parentOf[cur]] = true; cur = parentOf[cur] }
  }

  /* ============ 中栏：编辑器（列表恒在左栏） ============ */
  var editor = null   // KBBlockEditor 实例
  function loadEditorLib(cb) {
    if (window.KBBlockEditor) { cb(); return }
    loadScript('/js/kb-editor.js', cb)
  }
  var _fmtSvg = function (p) { return '<svg viewBox="0 0 24 24">' + p + '</svg>' }
  var FMT_ICON = {
    bold: _fmtSvg('<path d="M6 4h7a4 4 0 0 1 0 8H6z"/><path d="M6 12h8a4 4 0 0 1 0 8H6z"/>'),
    italic: _fmtSvg('<path d="M19 4h-9M14 20H5M15 4 9 20"/>'),
    del: _fmtSvg('<path d="M6 12h12"/><path d="M16 7a4 3.5 0 0 0-8 .2c0 1.9 2 2.4 4 2.8M8 17a4 3.5 0 0 0 8 0c0-1.3-.9-2-2-2.4"/>'),
    code: _fmtSvg('<path d="M8 6 3 12l5 6M16 6l5 6-5 6"/>'),
    mark: _fmtSvg('<path d="M4 21h16"/><path d="m6 16 8.5-8.5 4 4L10 20H6z"/>'),
    link: _fmtSvg('<path d="M10.5 13.5a4.5 4.5 0 0 0 6.4 0l2.1-2.1a4.5 4.5 0 0 0-6.4-6.4L11.5 6"/><path d="M13.5 10.5a4.5 4.5 0 0 0-6.4 0l-2.1 2.1a4.5 4.5 0 0 0 6.4 6.4L12.5 18"/>'),
    bullet: _fmtSvg('<path d="M9 6h12M9 12h12M9 18h12"/><circle cx="4.5" cy="6" r="1.4" fill="currentColor" stroke="none"/><circle cx="4.5" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="4.5" cy="18" r="1.4" fill="currentColor" stroke="none"/>'),
    num: _fmtSvg('<path d="M10 6h11M10 12h11M10 18h11M4 7.5 5.5 6v6M3.8 12h3"/>'),
    todo: _fmtSvg('<rect x="3" y="3" width="18" height="18" rx="4"/><path d="m7.5 12 3 3 6-6"/>'),
    quote: '<span style="font-family:Georgia,serif;font-size:17px;line-height:1;font-weight:700;transform:translateY(-1px)">&#10077;</span>',
    codeblock: _fmtSvg('<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="m9 10-2 2 2 2M15 10l2 2-2 2"/>'),
    image: _fmtSvg('<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.4"/><path d="m4 17 5-5 4 4 3-3 4 4"/>'),
    divider: _fmtSvg('<path d="M3 12h18"/><path d="M6 6h12M6 18h12" opacity=".35"/>'),
    date: _fmtSvg('<rect x="3" y="5" width="18" height="16" rx="2.5"/><path d="M8 3v4M16 3v4M3 11h18"/>'),
    textcolor: _fmtSvg('<path d="m5 18 5.5-13L16 18"/><path d="M7 13h7"/><path d="M4 21h16" stroke="#f87171"/>'),
    bgcolor: _fmtSvg('<path d="M4 20h16"/><path d="m6 15 7.5-7.5 4.5 4.5L10.5 20H6z"/><path d="M14.5 4.5 16 3"/>'),
    undo: _fmtSvg('<path d="M9 14 4 9l5-5"/><path d="M4 9h9a6 6 0 0 1 0 12H8"/>'),
    redo: _fmtSvg('<path d="m15 14 5-5-5-5"/><path d="M20 9h-9a6 6 0 0 0 0 12h5"/>'),
    more: _fmtSvg('<path d="M12 5v14M5 12h14"/>'),
  }
  var UI_ICON = {
    star: _fmtSvg('<path d="m12 3 2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.8 6.2 20.9l1.1-6.5L2.6 9.8l6.5-.9z"/>'),
    eye: _fmtSvg('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
    edit: _fmtSvg('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>'),
    more: _fmtSvg('<circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none"/>'),
  }
  var FMT_BTNS = [
    ['bold', 'bold', '加粗'],
    ['italic', 'italic', '斜体'],
    ['del', 'del', '删除线'],
    ['sep'],
    ['h1', 'H1', '标题 1'],
    ['h2', 'H2', '标题 2'],
    ['h3', 'H3', '标题 3'],
    ['sep'],
    ['bullet', 'bullet', '无序列表'],
    ['num', 'num', '有序列表'],
    ['todo', 'todo', '待办'],
    ['quote', 'quote', '引用'],
    ['sep'],
    ['code', 'code', '行内代码'],
    ['codeblock', 'codeblock', '代码块'],
    ['mark', 'mark', '高亮'],
    ['link', 'link', '链接'],
    ['sep'],
    ['more', 'more', '插入 / 颜色'],
    ['sep'],
    ['undo', 'undo', '撤销'],
    ['redo', 'redo', '重做'],
  ]
  function fmtIcon(key) {
    if (/^h[1-3]$/.test(key)) return '<span style="font-size:10.5px;font-weight:700;letter-spacing:.2px">' + key.toUpperCase() + '</span>'
    return FMT_ICON[key] || key
  }
  function kbTab(tab) {
    state.tab = tab
    var mid = document.getElementById('kb-mid')
    if (!mid) return
    if (tab === 'list' || !state.current) { kbEmptyState(); return }
    var p = state.current
    var fmtHtml = '<div class="kb-fmt">'
    FMT_BTNS.forEach(function (b) {
      if (b[0] === 'sep') { fmtHtml += '<span class="sep"></span>'; return }
      var actName = b[0] === 'more' ? 'fmtmore' : 'fmt'
      fmtHtml += '<button data-kb-act="' + actName + '" data-fmt="' + b[0] + '" title="' + b[2] + '" onmousedown="event.preventDefault()">' + fmtIcon(b[1]) + '</button>'
    })
    fmtHtml += '</div>'
    var faved = kbFavs().indexOf(p.id) >= 0
    var tools =
      '<div class="kb-topbar">' +
      '<div class="kb-crumbs" id="kb-crumbs">' + kbCrumbs(p) + '</div>' +
      '<button class="kb-tbbtn kb-fav' + (faved ? ' on' : '') + '" data-kb-act="pagefav" title="收藏页面">' + UI_ICON.star + '</button>' +
      '<span id="kb-savestate" class="kb-savestate' + (state.dirty ? ' dirty' : ' saved') + '">' + (state.dirty ? '待保存' : '已保存') + '</span>' +
      '<button class="kb-tbbtn' + (state.preview ? ' on' : '') + '" data-kb-act="previewtoggle" title="' + (state.preview ? '返回编辑' : '预览') + '">' + (state.preview ? UI_ICON.edit : UI_ICON.eye) + '</button>' +
      '<button class="kb-tbbtn primary" data-kb-act="save" title="保存（Ctrl+S）">保存</button>' +
      '<button class="kb-tbbtn" data-kb-act="pagemenu" title="页面操作">' + UI_ICON.more + '</button>' +
      '</div>'
    var statusBar = state.preview ? '' : '<div class="kb-status" id="kb-status"></div>'
    var body = state.preview
      ? '<div class="kb-preview" id="kb-preview"></div>'
      : '<div class="kb-scroll" id="kb-scroll"><div class="kb-page" id="kb-page">' + kbPageInner(p) + '</div>' +
        '<div class="kb-doc-wrap"><div class="kb-doc" id="kb-doc"></div></div></div>'
    mid.innerHTML = '<div style="display:flex;flex-direction:column;height:100%;min-height:0">' + tools + (state.preview ? '' : fmtHtml) + body + statusBar + '</div>'
    if (state.preview) { kbPreview(); kbBindPreviewTasks(); return }
    loadEditorLib(function () {
      editor = new window.KBBlockEditor(document.getElementById('kb-doc'), {
        onChange: function () { markDirty() },
        onSave: function () { kbSave() },
        onImage: function (file) { uploadNoteImage(file, null) },
        onImagePicker: function (blockId) { pickNoteImage(blockId) },
        onOpenLink: function (title) { kbOpenByTitle(title) },
        pages: function () { return state.pages },
        createSubpage: function (title) {
          var t = (title || '').trim() || '无标题'
          var exist = state.pages.filter(function (p) { return p.title === t })[0]
          if (exist) { showToast('已引用：' + t); return t }
          return api('/api/knowledge/pages', 'POST', {
            title: t, content: '# ' + t + '\n\n', kind: state.kind, tags: [],
            parent: state.current ? state.current.id : undefined,
            space: state.space || ''
          }).then(function (p) {
            showToast('已创建子页面：' + p.title)
            if (state.current) { var ex = window.__kbExp || (window.__kbExp = {}); ex[state.current.id] = true }
            kbLoad()
            return p.title
          })
        },
      })
      window.__kbEditor = editor
      var content = stripTitle((p.content || '').replace(/<!--\s*kind:[\s\S]*?-->\n?/, ''))
      editor.setMarkdown(content)
      kbBindTitle()
      kbRenderOutline()
      kbUpdateStatus()
      // 新建后聚焦大标题并全选，输入即命名
      if (window.__kbFocusTitleOnLoad) {
        window.__kbFocusTitleOnLoad = false
        var ft = document.getElementById('kb-title')
        if (ft) {
          ft.focus()
          try {
            var fr = document.createRange()
            fr.selectNodeContents(ft)
            var fs = window.getSelection()
            fs.removeAllRanges()
            fs.addRange(fr)
          } catch (e) {}
        }
      }
    })
  }

  /* ---------- 页面头（大标题） ---------- */
  function kbHeaderHtml(p) {
    return '<div class="kb-pagebody">' +
      '<div class="kb-pageicon" id="kb-pageicon" data-kb-act="icon" title="更换图标">' + esc(p.icon || (p.kind === 'book-summary' ? '📘' : p.kind === 'wiki' ? '📄' : '📝')) + '</div>' +
      '<h1 class="kb-pagetitle" id="kb-title" contenteditable="true" spellcheck="false">' + esc(p.title) + '</h1>' +
      '</div>'
  }
  function kbPageInner(p) { return kbHeaderHtml(p) + kbChildrenHtml(p) }
  function kbCrumbs(p) {
    var tree = kbBuildTree()
    var parentOf = {}
    Object.keys(tree.childrenOf).forEach(function (pid) { tree.childrenOf[pid].forEach(function (c) { parentOf[c.id] = pid }) })
    var chain = [], cur = p.id, guard = 0
    while (parentOf[cur] && guard++ < 16) { cur = parentOf[cur]; if (tree.byId[cur]) chain.unshift(tree.byId[cur]) }
    var spaceLabel = '元 空间'
    if (state.space && state.space !== SPACE_ALL) {
      var sp = state.spaces.filter(function (s) { return s.name === state.space })[0]
      if (sp && sp.label) spaceLabel = sp.label
    } else if (state.kind === 'wiki') {
      spaceLabel = '全部空间'
    }
    var parts = ['<span class="kb-crumb-space">' + esc(spaceLabel) + '</span>']
    chain.forEach(function (a) { parts.push('<a data-kb-act="open" data-id="' + esc(a.id) + '" title="' + esc(a.title) + '">' + esc(a.title) + '</a>') })
    parts.push('<span class="cur" title="' + esc(p.title) + '">' + esc(p.title) + '</span>')
    return parts.join('<span class="sep">/</span>')
  }
  function kbChildrenHtml(p) {
    var tree = kbBuildTree()
    var kids = tree.childrenOf[p.id] || []
    var h = '<div class="kb-children">'
    kids.forEach(function (c) {
      h += '<div class="kb-child" data-kb-act="open" data-id="' + esc(c.id) + '" title="' + esc(c.title) + '">' +
        '<span class="kb-child-handle">⋮⋮</span>' +
        '<span class="kb-child-plus" data-kb-act="newchild" data-id="' + esc(c.id) + '" title="添加子页面">＋</span>' +
        '<span class="kb-child-ico">' + esc(c.icon || '📄') + '</span>' +
        '<span class="kb-child-t">' + esc(c.title) + '</span>' +
        '<span class="kb-child-more" data-kb-act="nodeMenu" data-id="' + esc(c.id) + '" title="更多">⋯</span>' +
        '</div>'
    })
    h += '<div class="kb-child-add" data-kb-act="newchild" data-id="' + esc(p.id) + '">＋ 新建子页面</div>'
    h += '</div>'
    return h
  }
  function kbBindTitle() {
    var t = document.getElementById('kb-title')
    if (!t || !state.current) return
    t.addEventListener('input', function () {
      state.current.title = (t.textContent || '').replace(/\n/g, ' ').trim()
      markDirty()
    })
    t.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); t.blur() } })
    t.addEventListener('blur', function () {
      var v = (t.textContent || '').replace(/\n/g, ' ').trim() || '无标题'
      state.current.title = v
      t.textContent = v
    })
  }
  function stripTitle(content) {
    var lines = String(content || '').split('\n')
    if (lines[0] && /^#\s/.test(lines[0])) {
      lines.shift()
      while (lines.length && !lines[0].trim()) lines.shift()
    }
    return lines.join('\n')
  }
  function currentContent() {
    if (editor && state.tab === 'edit' && !state.preview && state.current) {
      var title = (state.current.title || '').trim() || '无标题'
      return '# ' + title + '\n\n' + editor.getMarkdown()
    }
    return state.current ? state.current.content : ''
  }

  /* ---------- 格式工具栏：文本包裹用 markdown 语法（insertText 保文本模型） ---------- */
  var KB_TURN_MAP = { h1: 'h1', h2: 'h2', h3: 'h3', bullet: 'bullet', num: 'num', todo: 'todo', quote: 'quote', codeblock: 'code' }
  // 当前选区是否在某個 .kb-ed 内（点工具栏不会失焦，但兜底判断）
  function selInEditor() {
    var sel = window.getSelection()
    if (!sel || !sel.rangeCount || !sel.anchorNode || !sel.anchorNode.parentElement) return null
    var ed = sel.anchorNode.parentElement.closest('.kb-ed')
    return ed || null
  }
  // 焦点块（.focus）或最后一个可编辑块
  function focusBlockId() {
    var f = document.querySelector('.kb-block.focus')
    if (f) return f.getAttribute('data-id')
    var blocks = document.querySelectorAll('#kb-doc .kb-block')
    for (var i = blocks.length - 1; i >= 0; i--) {
      if (blocks[i].querySelector('.kb-ed')) return blocks[i].getAttribute('data-id')
    }
    return null
  }
  function kbWrapSel(type) {
    if (type === 'undo' || type === 'redo') { document.execCommand(type); markDirty(); return }
    if (type === 'divider' || type === 'image') { kbEditorBlockAct(type); return }
    if (KB_TURN_MAP[type]) { kbEditorBlockAct(type); return }
    if (type === 'textcolor' || type === 'bgcolor') {
      var btn = document.querySelector('.kb-fmt button[data-fmt="' + type + '"]')
      kbColorPicker(btn, type === 'bgcolor' ? 'bg' : 'text')
      return
    }
    var ed = selInEditor()
    var text = ed ? window.getSelection().toString() : ''
    // 有选区：包裹选中文字
    if (ed && text) {
      if (type === 'date') { document.execCommand('insertText', false, new Date().toLocaleString('zh-CN', { hour12: false })); markDirty(); return }
      var wrap = { bold: ['**', '**'], italic: ['*', '*'], del: ['~~', '~~'], code: ['`', '`'], mark: ['==', '=='] }[type]
      if (wrap) { document.execCommand('insertText', false, wrap[0] + text + wrap[1]); markDirty() }
      else if (type === 'link') {
        var rng = saveSel()
        uiPrompt('链接地址', 'https://').then(function (url) {
          if (!url) return
          restoreSel(rng)
          document.execCommand('insertText', false, '[' + text + '](' + url + ')')
          markDirty()
        })
      }
      return
    }
    // 无选区（点工具栏导致失焦等）：退化为操作焦点块全文
    if (!editor) return
    var bid = focusBlockId()
    var b = bid ? editor.find(bid) : null
    if (!b) { showToast('请先点击一个文本块'); return }
    if (type === 'date') { b.text = (b.text || '') + new Date().toLocaleString('zh-CN', { hour12: false }) }
    else if (type === 'link') {
      uiPrompt('链接地址', 'https://').then(function (u2) {
        if (!u2) return
        b.text = (b.text || '') + '[' + (b.text || '链接') + '](' + u2 + ')'
        editor.render()
        markDirty()
      })
      return
    } else {
      var w2 = { bold: ['**', '**'], italic: ['*', '*'], del: ['~~', '~~'], code: ['`', '`'], mark: ['==', '=='] }[type] || ['', '']
      b.text = w2[0] + (b.text || '') + w2[1]
    }
    editor.render()
    markDirty()
  }

  /* 块级动作：转换当前块类型 / 插入块 */
  function kbFmtMore(anchor) {
    var old = document.querySelector('.kb-fmtmore')
    if (old) old.remove()
    var pop = document.createElement('div')
    pop.className = 'kb-fmtmore'
    var items = [
      ['image', 'image', '图片'],
      ['divider', 'divider', '分割线'],
      ['date', 'date', '日期'],
      ['sep'],
      ['textcolor', 'textcolor', '文字颜色'],
      ['bgcolor', 'bgcolor', '背景颜色'],
      ['sep'],
      ['linkpage', 'link', '链接到页面'],
    ]
    pop.innerHTML = items.map(function (it) {
      if (it[0] === 'sep') return '<span class="sep"></span>'
      return '<button data-more="' + it[0] + '" onmousedown="event.preventDefault()">' + fmtIcon(it[1]) + '<span>' + it[2] + '</span></button>'
    }).join('')
    document.body.appendChild(pop)
    var r = anchor.getBoundingClientRect()
    pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 200)) + 'px'
    pop.style.top = Math.min(r.bottom + 6, window.innerHeight - 260) + 'px'
    pop.addEventListener('click', function (e) {
      var b = e.target.closest('[data-more]')
      if (!b) return
      var f = b.getAttribute('data-more')
      pop.remove()
      if (f === 'linkpage') kbLinkPage()
      else kbWrapSel(f)
    })
    setTimeout(function () {
      document.addEventListener('click', function close(ev) {
        if (!pop.contains(ev.target)) { pop.remove(); document.removeEventListener('click', close) }
      })
    }, 10)
  }
  function kbEditorBlockAct(type) {
    if (!editor) return
    var focusNode = document.querySelector('.kb-block.focus') || editor.el.querySelector('.kb-block:last-child')
    var bid = focusNode ? focusNode.getAttribute('data-id') : null
    var b = bid ? editor.find(bid) : null
    if (KB_TURN_MAP[type] && b) {
      b.type = KB_TURN_MAP[type]
      if (KB_TURN_MAP[type] === 'todo' && b.meta.checked === undefined) b.meta.checked = false
      if ((KB_TURN_MAP[type] === 'bullet' || KB_TURN_MAP[type] === 'num') && !b.meta.indent) b.meta.indent = 0
      editor.render()
      markDirty()
      return
    }
    if (type === 'divider' && bid) {
      editor.insertAfter(bid, { id: 'd' + Date.now(), type: 'divider', text: '', meta: {} }, false)
      // 分割线后自动补一个文本块，保证还能继续打字
      var lastId = editor.blocks[editor.blocks.length - 1].id
      editor.insertAfter(lastId, { id: nid2(), type: 'text', text: '', meta: {} }, true)
      return
    }
    if (type === 'image') pickNoteImage(bid || '')
  }
  function nid2() { return 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5) }

  function kbSaveState(text, cls) {
    var el = document.getElementById('kb-savestate')
    if (!el) return
    el.textContent = text
    el.className = 'kb-savestate' + (cls ? ' ' + cls : '')
  }
  function markDirty() {
    state.dirty = true
    kbSaveState('待保存', 'dirty')
    kbUpdateStatus()
    clearTimeout(window.__kbSaveTimer)
    window.__kbSaveTimer = setTimeout(function () { kbSave(true) }, 1500)  // 自动保存（Notion 式）
  }

  function kbRenderOutline() {
    var el = document.getElementById('kb-info')
    if (!el || !editor) return
    var box = document.getElementById('kb-outline-box')
    if (!box) return
    var h = ''
    editor.blocks.forEach(function (b) {
      if (/^h[123]$/.test(b.type) && (b.text || '').trim()) {
        h += '<button class="kb-outline-i ' + b.type + '" data-kb-act="outline" data-kb-out="' + b.id + '">' + esc(b.text) + '</button>'
      }
    })
    box.innerHTML = h || '<div style="font-size:11px;color:#666a74">用 # 标题构建大纲</div>'
  }

  function kbFocusBlock(id) {
    if (editor) editor.focusBlock(id, false)
  }

  /* 图片：选择/粘贴 → 上传知识库资源目录 → 插入 image 块 */
  function pickNoteImage(blockId) {
    var inp = document.createElement('input')
    inp.type = 'file'
    inp.accept = 'image/*'
    inp.onchange = function () { if (inp.files[0]) uploadNoteImage(inp.files[0], blockId) }
    inp.click()
  }
  function uploadNoteImage(file, blockId) {
    showToast('图片上传中…')
    var fr = new FileReader()
    fr.onload = function () {
      var b64 = String(fr.result || '').split(',')[1] || ''
      api('/api/knowledge/upload', 'POST', { name: file.name, mime: file.type || 'image/png', data: b64, pageId: state.current ? state.current.id : 'common' })
        .then(function (d) {
          if (!editor) return
          if (blockId) editor.find(blockId).type = 'image', editor.find(blockId).meta = { url: d.url, alt: file.name }
          else editor.insertAfter(editor.blocks[editor.blocks.length - 1].id, { id: 'img_' + Date.now(), type: 'image', text: '', meta: { url: d.url, alt: file.name } }, false)
          editor.render()
          markDirty()
          showToast('图片已插入')
        })
        .catch(function (e) { showToast('图片上传失败: ' + e.message) })
    }
    fr.readAsDataURL(file)
  }

  function kbPreviewSource() {
    var raw = editor ? editor.getMarkdown() : stripTitle((state.current ? state.current.content : ''))
    raw = String(raw || '').replace(/<!--\s*kind:[\s\S]*?-->\n?/, '')
    var title = state.current ? (state.current.title || '').trim() : ''
    if (title) raw = '# ' + title + '\n\n' + raw
    return raw
  }

  // 预览内可点击待办对勾：切换第 idx 个任务行并立即保存
  function kbBindPreviewTasks() {
    var box = document.getElementById('kb-preview')
    if (!box || box.getAttribute('data-taskbound')) return
    box.setAttribute('data-taskbound', '1')
    box.addEventListener('click', function (e) {
      var cb = e.target && e.target.closest ? e.target.closest('input[data-task]') : null
      if (!cb) return
      kbTogglePreviewTask(parseInt(cb.getAttribute('data-task'), 10))
    })
  }
  function kbTogglePreviewTask(idx) {
    if (!state.current || isNaN(idx)) return
    var lines = kbPreviewSource().split('\n')
    var n = -1, changed = false
    for (var i = 0; i < lines.length; i++) {
      var m = lines[i].match(/^(\s*)[-*+]\s+\[([ xX])\]\s*(.*)$/)
      if (!m) continue
      n++
      if (n !== idx) continue
      lines[i] = m[1] + '- [' + (m[2].toLowerCase() === 'x' ? ' ' : 'x') + '] ' + m[3]
      changed = true
      break
    }
    if (!changed) return
    var title = String(state.current.title || '').trim()
    var newRaw = lines.join('\n')
    var body = newRaw
    if (title && body.indexOf('# ' + title + '\n') === 0) {
      body = body.slice(('# ' + title + '\n').length).replace(/^\s*\n/, '')
    }
    var content = '# ' + (title || '无标题') + '\n\n' + body
    if (editor && editor.setMarkdown) editor.setMarkdown(body)
    var fm = String(state.current.content || '').match(/<!--\s*kind:[\s\S]*?-->/)
    state.current.content = fm ? content.replace(/^(#[^\n]*\n)/, '$1' + fm[0] + '\n') : content
    kbPreview()
    api('/api/knowledge/pages/' + encodeURIComponent(state.current.id), 'PUT', { content: content, message: '预览勾选待办' })
      .then(function (np) { if (np) { state.current = np; kbRenderInfo(); kbRenderList() } })
      .catch(function (e) { showToast('保存失败: ' + e.message) })
  }

  function kbPreview() {
    var raw = kbPreviewSource()
    var links = []
    var tokenized = raw.replace(/\[\[([^\]]+)\]\]/g, function (m, t) {
      links.push(t.trim())
      return '\u0000KBLINK' + (links.length - 1) + '\u0000'
    })
    var html = window.renderWiki ? window.renderWiki(tokenized) : '<pre>' + esc(tokenized) + '</pre>'
    // 预览同样还原编辑器生成的颜色 span
    html = html.replace(/&lt;span style=&quot;(color|background-color):(#[0-9a-fA-F]{3,8})&quot;&gt;/g, '<span style="$1:$2">')
      .replace(/&lt;\/span&gt;/g, '</span>')
    html = html.replace(/\u0000KBLINK(\d+)\u0000/g, function (m, i) {
      var t = links[parseInt(i, 10)] || ''
      return '<a class="kb-link" data-kb-act="openlink" data-title="' + esc(t) + '">' + esc(t) + '</a>'
    })
    var box = document.getElementById('kb-preview')
    if (box) box.innerHTML = html
  }

  /* ============ 页面操作 ============ */
  function kbOpen(id) {
    api('/api/knowledge/pages/' + encodeURIComponent(id)).then(function (p) {
      state.current = p
      state.dirty = false
      state.preview = state.kind !== 'note'   // 笔记默认直接编辑，知识页默认阅读
      lsSet('yuan.lastKb' + state.kind, p.id)
      kbReveal(p.id)
      kbTab('edit')
      kbRenderInfo()
      kbRenderList()
    }).catch(function (e) { showToast('打开失败: ' + e.message) })
  }
  // 供知识库(资料馆)跳转编辑用：等模块完成首次加载即打开（目标页可以不是当前 kind 的页）
  window.__kbOpenPage = function (id) {
    if (state.loaded) { kbOpen(id); return }
    var n = 0
    var iv = setInterval(function () {
      n++
      if (state.loaded) { clearInterval(iv); kbOpen(id) }
      else if (n > 25) { clearInterval(iv); showToast('打开页面超时，请重试') }
    }, 200)
  }

  function kbOpenByTitle(title) {
    var t = (title || '').trim()
    if (!t) return
    for (var i = 0; i < state.pages.length; i++) {
      if (state.pages[i].title.toLowerCase() === t.toLowerCase()) { kbOpen(state.pages[i].id); return }
    }
    // 当前类别没找到：按标题跨类别查找（可能是知识页 / 摘要）
    api('/api/knowledge/pages?q=' + encodeURIComponent(t)).then(function (list) {
      var tl = t.toLowerCase()
      var hit = (list || []).filter(function (p) { return (p.title || '').toLowerCase() === tl })[0]
      if (!hit) { kbOfferCreate(t); return }
      kbOpen(hit.id)
    }).catch(function () { kbOfferCreate(t) })
  }

  function kbOfferCreate(title) {
    if (!confirm('链接的页面「' + title + '」还不存在，要创建吗？')) return
    kbCreate(title)
  }

  function kbNew() {
    // 直接创建并聚焦标题（不再弹原生 prompt），输入即命名
    var base = state.kind === 'note' ? '无标题笔记' : '无标题'
    var used = {}
    state.pages.forEach(function (p) { used[String(p.title || '').trim()] = true; used[String(p.id || '')] = true })
    var title = base, n = 2
    while (used[title]) { title = base + ' ' + n; n++ }
    kbCreate(title, null, null, { silent: true, focusTitle: true })
  }

  function kbCreate(title, parentId, group, opts) {
    opts = opts || {}
    var payload = { title: title, content: '# ' + title + '\n\n', kind: state.kind, tags: [], space: state.space || '' }
    if (group) payload.group = group
    if (parentId) payload.parent = parentId
    api('/api/knowledge/pages', 'POST', payload)
      .then(function (p) {
        if (!opts.silent) showToast('已创建：' + p.title)
        if (parentId) { var ex = window.__kbExp || (window.__kbExp = {}); ex[parentId] = true }
        state.current = p
        state.preview = false
        lsSet('yuan.lastKb' + state.kind, p.id)
        if (opts.focusTitle) window.__kbFocusTitleOnLoad = true
        kbLoad()
        kbTab('edit')
        kbRenderInfo()
      })
      .catch(function (e) { showToast('创建失败: ' + e.message) })
  }

  function kbSave(auto) {
    var p = state.current
    if (!p) return
    clearTimeout(window.__kbSaveTimer)
    var content = currentContent()
    kbSaveState('保存中…', 'saving')
    api('/api/knowledge/pages/' + encodeURIComponent(p.id), 'PUT', { content: content, message: auto ? '自动保存' : '网页编辑' }).then(function (np) {
      state.current = np
      state.dirty = false
      kbSaveState('已保存', 'saved')
      if (!auto) showToast('已保存')
      kbLoad()
      kbRenderInfo()
    }).catch(function (e) {
      kbSaveState('保存失败', 'dirty')
      showToast('保存失败: ' + e.message)
    })
  }

  function kbDel() {
    var p = state.current
    if (!p) return
    if (!confirm('删除页面「' + p.title + '」？此操作不可恢复。')) return
    api('/api/knowledge/pages/' + encodeURIComponent(p.id), 'DELETE').then(function () {
      showToast('已删除')
      state.current = null
      state.tab = 'list'
      lsDel('yuan.lastKb' + state.kind)
      kbLoad()
    }).catch(function (e) { showToast('删除失败: ' + e.message) })
  }

  function kbAddTag() {
    var p = state.current
    if (!p) return
    var v = (document.getElementById('kb-tag-input').value || '').trim()
    if (!v) return
    api('/api/knowledge/pages/' + encodeURIComponent(p.id) + '/tags', 'PUT', { tags: (p.tags || []).concat(v) }).then(function (np) {
      state.current = np
      showToast('标签已更新')
      kbLoad()
      kbRenderInfo()
    }).catch(function (e) { showToast('标签更新失败: ' + e.message) })
  }

  function kbDelTag(tag) {
    var p = state.current
    if (!p) return
    api('/api/knowledge/pages/' + encodeURIComponent(p.id) + '/tags', 'PUT', { tags: (p.tags || []).filter(function (t) { return t !== tag }) }).then(function (np) {
      state.current = np
      kbLoad()
      kbRenderInfo()
    })
  }

  function kbSelectedVersion() {
    var s = document.getElementById('kb-ver-select')
    var v = s ? parseInt(s.value, 10) : NaN
    return isNaN(v) ? 0 : v
  }

  function kbDelVersion(v) {
    var p = state.current
    if (!p || !v) { showToast('请选择版本'); return }
    if (!confirm('删除版本 v' + v + '？该历史记录将无法恢复。')) return
    api('/api/knowledge/pages/' + encodeURIComponent(p.id) + '/versions/' + v, 'DELETE').then(function () {
      showToast('已删除 v' + v)
      kbRenderInfo()
    }).catch(function (e) { showToast('删除失败: ' + e.message) })
  }

  function kbRestore(v) {
    var p = state.current
    if (!p) return
    if (!v) { showToast('请选择版本'); return }
    if (!confirm('回滚到版本 v' + v + '？当前内容会自动存为新版本。')) return
    api('/api/knowledge/pages/' + encodeURIComponent(p.id) + '/restore', 'POST', { version: v }).then(function (np) {
      state.current = np
      showToast('已回滚到 v' + v)
      kbTab('edit')
      kbRenderInfo()
    }).catch(function (e) { showToast('回滚失败: ' + e.message) })
  }

  /* ---------- 文字颜色 / 背景颜色 ---------- */
  var KB_TEXT_COLORS = ['#fafafa', '#c5c9d1', '#9aa0aa', '#f87171', '#fb923c', '#fbbf24', '#4ade80', '#60a5fa', '#a78bfa', '#f472b6']
  var KB_BG_COLORS = ['#666a74', '#7f1d1d', '#78350f', '#14532d', '#1e3a8a', '#4c1d95', '#831843', '#8a8f98']
  function saveSel() { var s = window.getSelection(); return s && s.rangeCount ? s.getRangeAt(0).cloneRange() : null }
  function restoreSel(r) { if (!r) return; var s = window.getSelection(); s.removeAllRanges(); s.addRange(r) }
  function kbColorPicker(btn, mode) {
    var saved = saveSel()
    var ed = selInEditor()
    var text = ed ? window.getSelection().toString() : ''
    var blockId = ed
      ? ed.closest('.kb-block').getAttribute('data-id')
      : focusBlockId()
    var old = document.querySelector('.kb-colorpop')
    if (old) { old.remove() }
    var pop = document.createElement('div')
    pop.className = 'kb-colorpop'
    var colors = mode === 'bg' ? KB_BG_COLORS : KB_TEXT_COLORS
    var h = '<div class="cp-t">' + (mode === 'bg' ? '背景颜色' : '文字颜色') + (text ? '' : '（无选中：作用于整块）') + '</div><div class="cp-row">'
    colors.forEach(function (c) { h += '<i data-c="' + c + '" style="background:' + c + '" onmousedown="event.preventDefault()"></i>' })
    h += '</div>'
    pop.innerHTML = h
    document.body.appendChild(pop)
    var r = btn.getBoundingClientRect()
    pop.style.left = Math.min(r.left, window.innerWidth - 200) + 'px'
    pop.style.top = (r.bottom + 6) + 'px'
    pop.classList.add('show')
    var prop = mode === 'bg' ? 'background-color' : 'color'
    pop.addEventListener('click', function (e) {
      var i = e.target.closest('[data-c]')
      if (!i) return
      var c = i.getAttribute('data-c')
      if (text && saved) {
        // 包选区
        restoreSel(saved)
        document.execCommand('insertText', false, '<span style="' + prop + ':' + c + '">' + text + '</span>')
        // 立即失焦触发渲染：让颜色当场可见（而不是继续显示原始 span 文本）
        var cur = document.activeElement
        if (cur && cur.blur) cur.blur()
      } else if (editor && blockId) {
        // 无选区：包焦点块全文
        var b = editor.find(blockId)
        if (b) {
          b.text = '<span style="' + prop + ':' + c + '">' + (b.text || '') + '</span>'
          editor.render()
        }
      } else {
        showToast('请先点击一个文本块')
      }
      pop.remove()
      markDirty()
    })
    setTimeout(function () {
      document.addEventListener('click', function close(ev) {
        if (!pop.contains(ev.target)) { pop.remove(); document.removeEventListener('click', close) }
      })
    }, 10)
  }

  /* ---------- 页面图标（emoji） ---------- */
  var KB_ICONS = ['📄', '📘', '📕', '📗', '📙', '📓', '📔', '📒', '🗂️', '⭐', '💡', '🔥', '✅', '🎯', '🧩', '🚀', '🎨', '🧠', '📊', '🛠️', '🐛', '✨', '❤️', '☕', '🌈', '🗓️']
  function kbIconPicker(btn) {
    var old = document.querySelector('.kb-emojipop')
    if (old) { old.remove(); if (old.__same) return }
    var pop = document.createElement('div')
    pop.className = 'kb-emojipop'
    pop.__same = true
    pop.innerHTML = KB_ICONS.map(function (e) { return '<span data-icon="' + e + '" onmousedown="event.preventDefault()">' + e + '</span>' }).join('')
    document.body.appendChild(pop)
    var r = btn.getBoundingClientRect()
    pop.style.left = Math.min(r.left, window.innerWidth - 250) + 'px'
    pop.style.top = (r.bottom + 6) + 'px'
    pop.classList.add('show')
    pop.addEventListener('click', function (e) {
      var s = e.target.closest('[data-icon]')
      if (!s) return
      var icon = s.getAttribute('data-icon')
      api('/api/knowledge/pages/' + encodeURIComponent(state.current.id), 'PUT', { content: currentContent(), icon: icon }).then(function (np) {
        state.current = np
        var b = document.getElementById('kb-pageicon')
        if (b) b.textContent = np.icon || '📄'
        pop.remove()
        showToast('图标已更新')
        kbLoad()
      }).catch(function (err) { showToast('图标更新失败: ' + err.message) })
    })
    setTimeout(function () {
      document.addEventListener('click', function close(ev) {
        if (!pop.contains(ev.target)) { pop.remove(); document.removeEventListener('click', close) }
      })
    }, 10)
  }

  /* ---------- 页面封面 ---------- */
  var KB_COVER_GRADS = [
    'linear-gradient(135deg,#667eea,#764ba2)',
    'linear-gradient(135deg,#f093fb,#f5576c)',
    'linear-gradient(135deg,#4facfe,#00f2fe)',
    'linear-gradient(135deg,#43e97b,#38f9d7)',
    'linear-gradient(135deg,#fa709a,#fee140)',
    'linear-gradient(135deg,#30cfd0,#330867)',
    'linear-gradient(135deg,#a8edea,#fed6e3)',
    'linear-gradient(135deg,#232526,#414345)'
  ]
  function kbSetCover(url) {
    if (!state.current) return
    api('/api/knowledge/pages/' + encodeURIComponent(state.current.id), 'PUT', { content: currentContent(), cover: url }).then(function (np) {
      state.current = np
      var page = document.getElementById('kb-page')
      if (page) page.innerHTML = kbPageInner(np)
      kbBindTitle()
      showToast(url ? '封面已更新' : '封面已移除')
      kbLoad()
    }).catch(function (e) { showToast('封面更新失败: ' + e.message) })
  }
  function kbUploadCover() {
    var inp = document.createElement('input')
    inp.type = 'file'; inp.accept = 'image/*'
    inp.onchange = function () {
      var f = inp.files[0]; if (!f) return
      var fr = new FileReader()
      fr.onload = function () {
        var b64 = String(fr.result || '').split(',')[1] || ''
        api('/api/knowledge/upload', 'POST', { name: f.name, mime: f.type || 'image/png', data: b64, pageId: state.current ? state.current.id : 'common' })
          .then(function (d) { kbSetCover(d.url) })
          .catch(function (e) { showToast('封面上传失败: ' + e.message) })
      }
      fr.readAsDataURL(f)
    }
    inp.click()
  }
  function kbCoverPicker(btn) {
    var old = document.querySelector('.kb-coverpop')
    if (old) { old.remove(); if (old.__same) return }
    var pop = document.createElement('div')
    pop.className = 'kb-coverpop'; pop.__same = true
    var h = '<div class="cp-t">渐变封面</div><div class="kb-grads">'
    KB_COVER_GRADS.forEach(function (g) { h += '<i data-g="' + g + '" style="background:' + g + '"></i>' })
    h += '</div><button class="kb-btn sm" data-cact="url">图片链接…</button><button class="kb-btn sm" data-cact="upload">上传图片…</button>'
    pop.innerHTML = h
    document.body.appendChild(pop)
    var r = btn.getBoundingClientRect()
    pop.style.left = Math.min(r.left, window.innerWidth - 274) + 'px'
    pop.style.top = Math.min(r.bottom + 6, window.innerHeight - 210) + 'px'
    pop.classList.add('show')
    pop.addEventListener('click', function (e) {
      var gi = e.target.closest('[data-g]')
      if (gi) { pop.remove(); kbSetCover(gi.getAttribute('data-g')); return }
      var ca = e.target.closest('[data-cact]')
      if (!ca) return
      var kind = ca.getAttribute('data-cact')
      pop.remove()
      if (kind === 'url') window.uiPrompt('封面图片链接：', 'https://').then(function (u) { if (u) kbSetCover(u.trim()) })
      else kbUploadCover()
    })
    setTimeout(function () {
      document.addEventListener('click', function close(ev) {
        if (!pop.contains(ev.target)) { pop.remove(); document.removeEventListener('click', close) }
      })
    }, 10)
  }

  /* ---------- 底部状态栏 ---------- */
  function kbUpdateStatus() {
    var el = document.getElementById('kb-status')
    if (!el || !editor) return
    var blocks = editor.blocks.length
    var chars = 0
    editor.blocks.forEach(function (b) { chars += (b.text || '').length })
    var lines = Math.ceil(chars / 40)
    var mins = Math.max(1, Math.round(chars / 300))
    var last = state.current && state.current.metadata ? new Date(state.current.metadata.updatedAt).toLocaleTimeString('zh-CN', { hour12: false }) : ''
    el.innerHTML = '<span>' + blocks + ' 块</span><span>' + chars + ' 字</span><span>约 ' + mins + ' 分钟读完</span><span style="margin-left:auto">最后编辑 ' + last + '</span>'
  }
  var _statusTick = setInterval(function () { if (document.getElementById('kb-status')) kbUpdateStatus() }, 5000)
  function kbRenderInfo() {
    var el = document.getElementById('kb-info')
    if (!el) return
    var p = state.current
    var h = ''
    h += '<div class="kb-col-h" style="padding-left:0">健康 / 纠错</div><div id="kb-health" class="kb-health">检查中…</div><div id="kb-audits"></div>'
    if (!p) { el.innerHTML = h + '<div style="padding:30px 12px;text-align:center;color:#666a74;font-size:12px">从中间列表选择页面</div>'; kbFillHealth(); return }
    h += '<div class="kb-col-h" style="padding-left:0">大纲</div><div class="kb-outline" id="kb-outline-box"></div>'
    h += '<div class="kb-info-row"><span>类型</span><b>' + (p.kind === 'note' ? '笔记' : p.kind === 'book-summary' ? '书籍' : '知识') + '</b></div>'
    h += '<div class="kb-info-row"><span>创建</span><b>' + timeAgo(p.metadata && p.metadata.createdAt) + '</b></div>'
    h += '<div class="kb-info-row"><span>更新</span><b>' + timeAgo(p.metadata && p.metadata.updatedAt) + '</b></div>'
    h += '<div class="kb-col-h" style="padding-left:0">标签</div><div class="kb-tagedit">'
    ;(p.tags || []).forEach(function (t) {
      h += '<span class="kb-tag on">' + esc(t) + '<span data-kb-act="deltag" data-tag="' + esc(t) + '" style="margin-left:6px;cursor:pointer">×</span></span>'
    })
    h += '<input id="kb-tag-input" placeholder="+ 标签" onkeydown="if(event.key===\'Enter\'){event.preventDefault();kbAddTagInline()}"><button class="kb-btn sm" data-kb-act="addtag">添加</button></div>'
    h += '<div class="kb-col-h" style="padding-left:0">关联（自动 · 相似吸附）</div><div id="kb-related"><div style="font-size:11px;color:#666a74;padding:2px 0">计算中…</div></div>'
    h += '<div class="kb-col-h" style="padding-left:0">版本历史</div><div id="kb-versions"><div style="font-size:11px;color:#666a74">加载中…</div></div>'
    el.innerHTML = h
    kbFillHealth()
    kbRenderOutline()
    kbFillRelated(p)
    api('/api/knowledge/pages/' + encodeURIComponent(p.id) + '/versions').then(function (vs) {
      var box = document.getElementById('kb-versions')
      if (!box) return
      if (!vs || !vs.length) { box.innerHTML = '<div style="font-size:11px;color:#666a74">暂无历史</div>'; return }
      var MAX = 20
      var list = vs.slice().reverse().slice(0, MAX)  // 最新在最上面，只展示最近 20 条
      var opts = list.map(function (v) {
        return '<option value="' + v.version + '">v' + v.version + ' · ' + timeAgo(v.timestamp) + (v.message ? ' · ' + esc(v.message) : '') + '</option>'
      }).join('')
      box.innerHTML = '<div class="kb-verbar"><select id="kb-ver-select">' + opts + '</select>' +
        '<button class="kb-btn sm" data-kb-act="restorever">恢复</button>' +
        '<button class="kb-btn sm danger" data-kb-act="delver">删除</button></div>' +
        '<div style="font-size:10px;color:#666a74;padding:2px 0">显示最近 ' + list.length + ' / 共 ' + vs.length + ' 个版本 · 自动保存每 10 分钟最多留一条</div>'
    }).catch(function () { })
  }
  /* 资料馆健康检查 + 待处理纠错（全局，随信息面板刷新） */
  function kbFillHealth() {
    var box = document.getElementById('kb-health')
    if (!box) return
    api('/api/knowledge/lint').then(function (r) {
      var el = document.getElementById('kb-health')
      if (!el) return
      var lines = []
      if (r.deadLinks.length) lines.push('死链 ' + r.deadLinks.length + ' 处')
      if (r.orphans.length) lines.push('孤页 ' + r.orphans.length + ' 个')
      if (r.duplicates.length) lines.push('疑似重复 ' + r.duplicates.length + ' 组')
      if (r.oversized.length) lines.push('超大页 ' + r.oversized.length + ' 个')
      el.innerHTML = r.issueCount === 0
        ? '<span class="dot ok"></span><span>未发现问题</span>'
        : '<span class="dot bad"></span><span><b>' + r.issueCount + '</b> 个问题<br><span style="color:#9aa0aa">' + lines.join(' · ') + '</span></span>'
    }).catch(function () { })
    api('/api/knowledge/audit?mode=open').then(function (list) {
      var el = document.getElementById('kb-audits')
      if (!el) return
      var audits = list || []
      if (!audits.length) { el.innerHTML = ''; return }
      el.innerHTML = audits.slice(0, 8).map(function (a) {
        var body = (String(a.body || '').split('# Comment')[1] || '').split('# Resolution')[0]
        var text = body.split('\n').filter(function (x) { return x.trim() }).slice(0, 2).join(' ')
        return '<div class="kb-audit"><div class="h"><span>' + esc(a.target_title || a.target) + '</span>' +
          '<span class="kb-audit-acts">' +
          '<button data-kb-act="resolveAudit" data-id="' + esc(a.id) + '" title="标记已处理">✓</button>' +
          '<button data-kb-act="deleteAudit" data-id="' + esc(a.id) + '" title="永久删除这条纠错">✕</button></span></div>' +
          esc(text) + '</div>'
      }).join('')
    }).catch(function () { })
  }
  function kbResolveAudit(id) {
    api('/api/knowledge/audit/' + encodeURIComponent(id) + '/resolve', 'POST', {}).then(function () {
      showToast('已处理'); kbFillHealth()
    }).catch(function (e) { showToast('处理失败: ' + e.message) })
  }
  function kbDeleteAudit(id) {
    api('/api/knowledge/audit/' + encodeURIComponent(id), 'DELETE').then(function () {
      showToast('已删除'); kbFillHealth()
    }).catch(function (e) { showToast('删除失败: ' + e.message) })
  }
  var _relAll = null, _relAt = 0
  // 关联不再读 [[双链]]：按元类型/属性相似度自动吸附（与思维框架同一套逻辑）
  function kbFillRelated(p) {
    var box = document.getElementById('kb-related')
    if (!box) return
    function paint(list) {
      var el = document.getElementById('kb-related')
      if (!el) return
      if (!list.length) { el.innerHTML = '<div style="font-size:11px;color:#666a74;padding:2px 0">暂无相似页面</div>'; return }
      el.innerHTML = list.map(function (r) {
        var pg = r.page
        var ln = (window.YuanLinks && window.YuanLinks.layerName) ? window.YuanLinks.layerName(pg) : ''
        var flat = function (s) { return String(s || '').replace(/[\s·]/g, '') }
        if (flat(ln) === flat(pg.title)) ln = ''
        return '<button class="kb-lnk" data-kb-act="open" data-id="' + esc(pg.id) + '" title="相似度 ' + r.score.toFixed(1) + '">' + esc(pg.title) +
          (ln ? '<span style="color:#666a74;font-size:10px;margin-left:6px">' + esc(ln) + '</span>' : '') + '</button>'
      }).join('')
    }
    if (!window.YuanLinks) { box.innerHTML = '<div style="font-size:11px;color:#666a74;padding:2px 0">关联引擎未加载</div>'; return }
    if (_relAll && Date.now() - _relAt < 15000) { paint(window.YuanLinks.related(_relAll, p, 8)); return }
    api('/api/knowledge/pages').then(function (all) {
      _relAll = all || []
      _relAt = Date.now()
      paint(window.YuanLinks.related(_relAll, p, 8))
    }).catch(function () { box.innerHTML = '<div style="font-size:11px;color:#666a74;padding:2px 0">关联加载失败</div>' })
  }
  window.kbAddTagInline = kbAddTag

  /* ---------- 自动分类管理 ---------- */
  function kbClassifyPanel() {
    var modal = document.getElementById('kb-classify-modal')
    if (!modal) {
      modal = document.createElement('div')
      modal.id = 'kb-classify-modal'
      modal.className = 'kb-modal'
      document.body.appendChild(modal)
    }
    function render(rules) {
      var rows = rules.map(function (r) {
        return '<div class="kb-crule"><span class="kb-crule-name">' + esc(r.name) + '</span>' +
          '<span class="kb-crule-match">含「' + esc((r.match.contains || []).join('、')) + '」→' +
          (r.apply.tags && r.apply.tags.length ? (' 标签 ' + esc(r.apply.tags.join(','))) : '') +
          (r.apply.kind ? (' · 类型 ' + esc(r.apply.kind)) : '') + '</span>' +
          '<span class="kb-crule-state' + (r.enabled ? ' on' : '') + '" data-kb-act="classifyToggle" data-id="' + esc(r.id) + '" title="启用/停用">' + (r.enabled ? '开' : '关') + '</span>' +
          '<button class="kb-btn sm" data-kb-act="classifyDel" data-id="' + esc(r.id) + '">删除</button></div>'
      }).join('') || '<div style="color:#8a8f98;font-size:12px;padding:8px 2px">暂无规则。添加「关键词 → 自动标签/类型」规则，新建或编辑笔记时自动分类。</div>'
      modal.innerHTML = '<div class="kb-modal-box kb-cbox">' +
        '<div class="kb-ghead"><b class="kb-gtitle">自动分类</b><button class="kb-btn sm" id="kb-capply">应用到全部</button><button class="kb-btn sm" id="kb-cclose">关闭</button></div>' +
        '<div class="kb-crules">' + rows + '</div>' +
        '<div class="kb-cform">' +
        '<input id="kb-cname" class="kb-gsearch" placeholder="规则名（可空）" spellcheck="false">' +
        '<input id="kb-ccontains" class="kb-gsearch" placeholder="关键词（逗号分隔，全部命中才生效）" spellcheck="false">' +
        '<input id="kb-ctags" class="kb-gsearch" placeholder="自动加标签（逗号分隔）" spellcheck="false">' +
        '<input id="kb-ckind" class="kb-gsearch" placeholder="设类型 wiki/note/book-summary（可空）" spellcheck="false">' +
        '<button class="kb-btn sm primary" data-kb-act="classifyAdd">添加规则</button>' +
        '</div></div>'
      modal.classList.add('show')
      var close = function () { modal.classList.remove('show') }
      modal.onclick = function (e) {
        if (e.target === modal) { close(); return }
        var t = e.target.closest ? e.target.closest('[data-kb-act]') : null
        if (t) onShellClick({ target: t })
      }
      var cb = document.getElementById('kb-cclose'); if (cb) cb.onclick = close
      var ca = document.getElementById('kb-capply'); if (ca) ca.onclick = kbClassifyApply
    }
    api('/api/knowledge/classify').then(function (j) { render(j.rules || []) })
      .catch(function (e) { showToast('加载失败: ' + e.message) })
  }
  function kbClassifyAdd() {
    function v(id) { var el = document.getElementById(id); return el ? el.value.trim() : '' }
    var name = v('kb-cname'), contains = v('kb-ccontains'), tags = v('kb-ctags'), kind = v('kb-ckind')
    if (!contains) { showToast('至少填一个关键词'); return }
    var kindVal = /^(wiki|note|book-summary)$/.test(kind) ? kind : undefined
    api('/api/knowledge/classify/rules', 'POST', {
      name: name || '未命名',
      match: { contains: contains.split(',').map(function (s) { return s.trim() }).filter(Boolean), kind: kindVal },
      apply: { tags: tags.split(',').map(function (s) { return s.trim() }).filter(Boolean), kind: kindVal },
    }).then(function () { kbClassifyPanel(); showToast('已添加规则') })
      .catch(function (e) { showToast('添加失败: ' + e.message) })
  }
  function kbClassifyDel(id) {
    if (!window.confirm('删除该自动分类规则？')) return
    api('/api/knowledge/classify/rules/' + encodeURIComponent(id), 'DELETE')
      .then(function () { kbClassifyPanel() })
      .catch(function (e) { showToast(e.message) })
  }
  function kbClassifyToggle(id) {
    api('/api/knowledge/classify').then(function (j) {
      var r = (j.rules || []).filter(function (x) { return x.id === id })[0]
      if (!r) return
      api('/api/knowledge/classify/rules/' + encodeURIComponent(id), 'PUT', { enabled: !r.enabled })
        .then(function () { kbClassifyPanel() })
    })
  }
  function kbClassifyApply() {
    api('/api/knowledge/classify/apply', 'POST', {}).then(function (j) {
      showToast('已自动分类 ' + j.updated + ' 个页面')
      kbLoad()
    }).catch(function (e) { showToast(e.message) })
  }

})()


