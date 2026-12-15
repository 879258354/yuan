/* 元 · 手机端 SPA（独立，不依赖 PC 页面） */
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var LS = {
    server: "m.server",
    theme: "m.theme",
    map: "m.kernelMap",
    seen: "m.seen",
    last: "m.lastChat"
  };

  /* ---------------- 基础 ---------------- */
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function base() {
    return (localStorage.getItem(LS.server) || location.origin).replace(/\/+$/, "");
  }
  function api(path, method, body) {
    return fetch(base() + path, {
      method: method || "GET",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined
    }).then(function (r) {
      return r.text().then(function (t) {
        var data = null;
        try { data = t ? JSON.parse(t) : null; } catch (e) { data = t; }
        if (!r.ok) throw new Error((data && data.error) || ("HTTP " + r.status));
        return data;
      });
    });
  }
  var toastTimer;
  function toast(msg) {
    var el = $("toast");
    el.textContent = msg;
    el.classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove("on"); }, 2200);
  }
  function ago(ms) {
    if (!ms) return "";
    if (typeof ms === "string") ms = Date.parse(ms) || 0;
    var d = Date.now() - Number(ms);
    if (!isFinite(d) || d < 0) return "";
    if (d < 60000) return "刚刚";
    var m = Math.floor(d / 60000);
    if (m < 60) return m + " 分钟前";
    var h = Math.floor(d / 3600000);
    if (h < 24) return h + " 小时前";
    return Math.floor(h / 24) + " 天前";
  }

  var ICON = {
    chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8A8.5 8.5 0 0 1 12.5 20a8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7A8.4 8.4 0 0 1 4 11.5a8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5z"/></svg>',
    book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>',
    shelf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><path d="M12 6v9"/></svg>',
    task: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>',
    grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.6"/><circle cx="17" cy="17" r="3.4"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    brain: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z"/><path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z"/></svg>',
    folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5A2 2 0 0 1 5 5.5h3.6a2 2 0 0 1 1.5.7l1 1.3H19a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
    gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
    globe: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.4 2.6 3.6 5.6 3.6 9s-1.2 6.4-3.6 9c-2.4-2.6-3.6-5.6-3.6-9S9.6 5.6 12 3z"/></svg>',
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
    tabs: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.6"/></svg>',
    menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    arrow: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>',
    list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/></svg>',
    note: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>',
    image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="M21 16l-5-5-6 6-3-3-4 4"/></svg>'
  };

  /* ---------------- 状态 ---------------- */
  var S = {
    view: "home",
    stack: [],
    sessions: [],
    chat: null,
    CH: [],
    CT: [],
    kids: {},
    runs: 0,
    notes: [],
    note: null,
    settings: null,
    sheet: null,
    apps: [],
    webTabs: [],
    wtab: null,
    kind: "note",
    assets: [],
    assetList: [],
    issues: []
  };
  function mapLoad() {
    try { return JSON.parse(localStorage.getItem(LS.map) || "{}"); } catch (e) { return {}; }
  }
  function mapSave(m) {
    try { localStorage.setItem(LS.map, JSON.stringify(m)); } catch (e) {}
  }

  /* ---------------- 视图切换 ---------------- */
  var VIEWS = ["home", "chat", "notes", "note", "assets", "issues", "settings", "browser", "bset"];
  function show(name, push) {
    if (VIEWS.indexOf(name) < 0) name = "home";
    if (push !== false && name !== S.view) S.stack.push({ v: S.view, chat: S.chat && S.chat.id, note: S.note && S.note.id });
    S.view = name;
    VIEWS.forEach(function (v) {
      var el = $("v-" + v);
      if (el) el.classList.toggle("on", v === name);
    });
    syncBar();
    if (name === "chat") {
      var box = $("msgs");
      if (box) box.scrollTop = box.scrollHeight;
      setTimeout(function () { var i = $("cin"); }, 30);
    }
  }
  function back() {
    if (S.sheet) { closeSheet(); return true; }
    if (S.view === "home") return false;
    var prev = S.stack.pop();
    if (!prev) { openHome(); return true; }
    if (prev.v === "chat" && prev.chat) { openChat(prev.chat, true); return true; }
    if (prev.v === "note" && prev.note) { openNote(prev.note, true); return true; }
    show(prev.v, false);
    return true;
  }
  function syncBar() {
    var label = "主页";
    if (S.view === "chat") label = (S.chat && S.chat.title) || "对话";
    else if (S.view === "notes") label = S.kind === "wiki" ? "知识库" : "笔记";
    else if (S.view === "note") label = (S.note && S.note.title) || "笔记";
    else if (S.view === "assets") label = "素材";
    else if (S.view === "issues") label = "任务";
    else if (S.view === "settings") label = "设置";
    else if (S.view === "bset") label = "浏览器设置";
    else if (S.view === "browser") label = "浏览器";
    var u = $("bar-url");
    if (u) u.title = label;
    $("bar-num").textContent = S.webTabs.length;
    $("bar-back").style.opacity = S.view === "home" ? ".45" : "1";
  }

  /* ---------------- 主题 ---------------- */
  function applyTheme(mode) {
    document.documentElement.setAttribute("data-theme", mode === "light" ? "light" : "dark");
    localStorage.setItem(LS.theme, mode);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", mode === "light" ? "#f4f5f7" : "#0b0d13");
  }

  /* ---------------- 主页 ---------------- */
  var APPS_ALL = [
    { id: "recent", t: "最近对话", ic: "clock", g: "g-slate" },
    { id: "chat", t: "对话", ic: "chat", g: "g-green" },
    { id: "notes", t: "笔记", ic: "note", g: "g-blue" },
    { id: "wiki", t: "知识库", ic: "book", g: "g-indigo" },
    { id: "assets", t: "素材", ic: "image", g: "g-orange" },
    { id: "issues", t: "任务", ic: "task", g: "g-pink" },
    { id: "scheduler", t: "定时", ic: "clock", g: "g-cyan" },
    { id: "memory", t: "记忆", ic: "brain", g: "g-violet" },
    { id: "filemanager", t: "文件", ic: "folder", g: "g-amber" },
    { id: "records", t: "记录", ic: "list", g: "g-gray" },
    { id: "settings", t: "设置", ic: "gear", g: "g-gray" },
    { id: "browser", t: "浏览器", ic: "globe", g: "g-indigo" }
  ];
  var DEFAULT_APPS = ["chat", "notes", "wiki", "assets", "issues", "browser"];
  function appsLoad() {
    try {
      var v = JSON.parse(localStorage.getItem("m.homeApps") || "null");
      if (Array.isArray(v)) return v;
    } catch (e) {}
    return DEFAULT_APPS.slice();
  }
  function appsSave() {
    try { localStorage.setItem("m.homeApps", JSON.stringify(S.apps)); } catch (e) {}
  }
  function appMeta(id) {
    for (var i = 0; i < APPS_ALL.length; i++) if (APPS_ALL[i].id === id) return APPS_ALL[i];
    return null;
  }
  function renderHome() {
    var h = "";
    S.apps.forEach(function (a) {
      if (a && a.type === "bookmark") {
        h += '<button class="app-tile" data-bm="' + esc(a.url) + '">' +
          '<span class="tico g-cyan">' + ICON.globe + "</span><span>" + esc(a.title || hostOf(a.url)) + "</span></button>";
        return;
      }
      var m = appMeta(a);
      if (!m) return;
      h += '<button class="app-tile" data-a="' + m.id + '">' +
        '<span class="tico ' + m.g + '">' + ICON[m.ic] + "</span><span>" + m.t + "</span></button>";
    });
    $("home-grid").innerHTML = h;
  }
  function hostOf(u) {
    try { return new URL(u).hostname.replace(/^www\./, ""); } catch (e) { return u; }
  }
  function homeAction(a) {
    if (a === "chat" || a === "recent") { openChats(); return; }
    if (a === "notes") { openNotes("note"); return; }
    if (a === "wiki") { openNotes("wiki"); return; }
    if (a === "assets") { openAssets(); return; }
    if (a === "issues") { openIssues(); return; }
    if (a === "settings") { openSettings(); return; }
    if (a === "browser") { openBrowser(); return; }
    toast("这个模块暂时请在电脑端使用");
  }
  // 主页「最近对话」：直接续上最新几段
  function renderRecent() {
    var box = $("home-recent");
    if (!box) return;
    var list = S.sessions.filter(function (s) { return !s.archived && s.title; }).slice(0, 3);
    if (!list.length) { box.innerHTML = ""; return; }
    box.innerHTML = '<div class="recent-h"><span>最近对话</span><button data-recent-all>全部 ' + S.sessions.length + "</button></div>" +
      list.map(function (s) {
        return '<button class="rrow" data-recent="' + esc(s.id) + '"><span class="ico">' + ICON.chat + "</span>" +
          '<span class="main"><span class="t">' + esc(s.title) + '</span><span class="m">' + esc(ago(s.updatedAt || s.createdAt) || "对话") + "</span></span>" +
          '<span class="go">›</span></button>';
      }).join("");
  }
  function openHome() {
    S.view = "home";
    VIEWS.forEach(function (v) { var el = $("v-" + v); if (el) el.classList.toggle("on", v === "home"); });
    S.stack = [];
    syncBar();
    renderRecent();
  }

  /* ---------------- 会话列表 ---------------- */
  function loadSessions() {
    return api("/api/sessions").then(function (list) {
      S.sessions = Array.isArray(list) ? list : [];
      syncBar();
      renderRecent();
      return S.sessions;
    }).catch(function () { return []; });
  }
  function newSession(title) {
    return api("/api/sessions", "POST", { title: title || "新对话", messages: [], forceNew: true }).then(function (s) {
      S.sessions.unshift(s);
      renderRecent();
      return s;
    });
  }

  /* ---------------- 对话 ---------------- */
  function openChat(id, silentNav) {
    S.stack = S.stack || [];
    api("/api/sessions/" + encodeURIComponent(id)).then(function (s) {
      S.chat = s;
      S.CH = (s.messages || []).map(function (m) { return { role: m.role, text: m.text || "", attachments: m.attachments || [] }; });
      S.CT = (s.messages || []).map(function (m) { return m.meta || null; });
      localStorage.setItem(LS.last, id);
      $("chat-title").textContent = s.title || "对话";
      renderChat();
      if (!silentNav) show("chat");
      else { S.view = "chat"; VIEWS.forEach(function (v) { var el = $("v-" + v); if (el) el.classList.toggle("on", v === "chat"); }); syncBar(); }
    }).catch(function (e) {
      toast("打开会话失败：" + e.message);
      show("home");
    });
  }
  function ensureChat(title) {
    if (S.chat) return Promise.resolve(S.chat);
    return newSession(title).then(function (s) {
      S.chat = s;
      S.CH = [];
      S.CT = [];
      localStorage.setItem(LS.last, s.id);
      return s;
    });
  }
  function kernelSession(chat) {
    var key = chat.id;
    if (S.kids[key]) return Promise.resolve(S.kids[key]);
    var map = mapLoad();
    var kid = map[key];
    var check = kid
      ? api("/kernel/sessions/" + encodeURIComponent(kid)).then(function () { return kid; }).catch(function () { return null; })
      : Promise.resolve(null);
    return check.then(function (found) {
      if (found) { S.kids[key] = found; return found; }
      return api("/kernel/sessions", "POST", {
        title: chat.title || "新对话",
        projectId: chat.projectId || undefined,
        sessionId: chat.id
      }).then(function (ks) {
        map[key] = ks.id;
        map[ks.id] = ks.id;
        mapSave(map);
        S.kids[key] = ks.id;
        var chain = Promise.resolve();
        (S.CH || []).forEach(function (m) {
          if (!m || !m.text) return;
          chain = chain.then(function () {
            return api("/kernel/sessions/" + encodeURIComponent(ks.id) + "/messages", "POST", {
              role: m.role === "assistant" ? "assistant" : "user",
              parts: [{ type: "text", text: m.text }]
            }).catch(function () {});
          });
        });
        return chain.then(function () { return ks.id; });
      });
    });
  }

  var saveTimer;
  function persistChat() {
    if (!S.chat) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      var msgs = S.CH.map(function (m, i) {
        var meta = S.CT[i];
        return { role: m.role, text: m.text || "", meta: meta ? {
          steps: meta.steps || [], tools: (meta.tools || []).map(function (t) { return { id: t.id, name: t.name, label: t.label, status: t.status }; }),
          stateLabel: meta.stateLabel || "", time: meta.time || "", phase: meta.phase || "",
          stopped: !!meta.stopped, reasoning: meta.reasoning ? String(meta.reasoning).slice(0, 4000) : ""
        } : undefined };
      });
      api("/api/sessions/" + encodeURIComponent(S.chat.id), "PUT", { messages: msgs }).catch(function () {});
    }, 500);
  }

  function renderChat() {
    var box = $("msgs");
    if (!box) return;
    var h = "";
    for (var i = 0; i < S.CH.length; i++) {
      var m = S.CH[i];
      if (m.role === "user") {
        var nx = S.CH[i + 1];
        var has = !!(nx && nx.role === "assistant");
        h += renderFrame(m, has ? nx : null, has ? i + 1 : -1);
        if (has) i++;
      } else {
        h += renderFrame(null, m, i);
      }
    }
    if (!S.CH.length) h = '<div class="empty">问点什么，或直接从主页挑一个开始。</div>';
    var atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    box.innerHTML = h;
    if (atBottom) box.scrollTop = box.scrollHeight;
  }
  function fmt(text) {
    return esc(text).replace(/\n/g, "<br>");
  }
  // 一轮对话 = 一个卡片（和 PC 的 turn-frame 一致）：问题在卡头，思考/步骤/回答在卡身
  function renderFrame(qm, am, ai) {
    var t = ai >= 0 ? (S.CT[ai] || {}) : {};
    var h = '<div class="frame">';
    if (qm) {
      h += '<div class="q"><div class="qt">' + fmt(qm.text) + "</div>" +
        (t.time ? '<span class="qtime">' + esc(t.time) + "</span>" : "") + "</div>";
    }
    h += '<div class="a">';
    if (am) h += renderAI(am, t, ai);
    else if (qm) h += '<div class="ai-head"><span class="spin"></span><span class="ai-state">等待回复…</span></div>';
    h += "</div></div>";
    return h;
  }
  function renderAI(m, t, idx) {
    t = t || {};
    var running = t.phase === "running";
    var state = t.stateLabel || (running ? "思考中" : "");
    var h = "";
    if (running || state) {
      h += '<div class="ai-head">' + (running ? '<span class="spin"></span>' : "") +
        '<span class="ai-state">' + esc(state || "已完成") + "</span></div>";
    }
    if (t.queued) {
      h += '<div class="queued"><span class="k"></span>' + esc(t.queuedText || "已排队，等当前任务做完就自动开始") + "</div>";
    }
    var tools = t.tools || [];
    var steps = t.steps || [];
    var count = tools.length + steps.length;
    if (count) {
      h += '<div class="steps" data-i="' + idx + '"><button class="steps-head" data-toggle="' + idx + '">执行步骤 <span class="cnt">' + count + "</span>" + ICON.arrow + "</button>";
      h += '<div class="chips">';
      steps.forEach(function (st, si) {
        h += '<span class="chip tool done"><span class="k"></span><b>' + esc(st.label || ("步骤 " + (si + 1))) + "</b></span>";
      });
      tools.forEach(function (tl, ti) {
        h += '<span class="chip tool ' + (tl.status === "error" ? "err" : tl.status === "running" ? "live" : "done") + '" data-tool="' + idx + ":" + ti + '"><span class="k"></span><b>' + esc(tl.label || tl.name) + "</b></span>";
      });
      h += "</div>";
      if (steps.length || tools.length) {
        h += '<div class="steps-list">';
        tools.forEach(function (tl) {
          h += '<div class="sl"><span class="k" style="background:' + (tl.status === "error" ? "var(--err)" : tl.status === "running" ? "var(--warn)" : "var(--ok)") + '"></span><span><b>' + esc(tl.label || tl.name) + "</b></span></div>";
        });
        h += "</div>";
      }
      h += "</div>";
    }
    var body = m.text || "";
    if (body) h += '<div class="bubble">' + fmt(body) + "</div>";
    else if (running && !count && !t.queued) h += '<div class="bubble" style="color:var(--dim)">…</div>';
    return h;
  }
  function scrollMsgs() {
    var box = $("msgs");
    if (!box) return;
    if (box.scrollHeight - box.scrollTop - box.clientHeight < 140) box.scrollTop = box.scrollHeight;
  }
  var renderTimer;
  function rerender() {
    if (renderTimer) return;
    renderTimer = setTimeout(function () {
      renderTimer = null;
      renderChat();
      scrollMsgs();
    }, 60);
  }

  function send() {
    var inp = $("cin");
    var text = inp.value.trim();
    if (!text) return;
    inp.value = "";
    autoGrow();
    ensureChat().then(function (chat) {
      var idx = S.CH.length;
      S.CH.push({ role: "user", text: text });
      S.CT.push(null);
      S.CH.push({ role: "assistant", text: "" });
      S.CT.push({
        phase: "running", stateLabel: "思考中", steps: [], tools: [], time: "",
        startedAt: Date.now(), running: true, kid: null
      });
      var ai = idx + 1;
      renderChat();
      $("msgs").scrollTop = $("msgs").scrollHeight;
      setRunning(true);

      kernelSession(chat).then(function (kid) {
        S.kids[chat.id] = kid;
        S.CT[ai].kid = kid;
        return fetch(base() + "/kernel/sessions/" + encodeURIComponent(kid) + "/prompt/stream", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            prompt: text,
            agent: modeValue() === "direct" ? "direct" : modeValue() === "plan" ? "plan" : "build"
          })
        });
      }).then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return readSSE(res, ai, chat);
      }).catch(function (e) {
        finishTurn(ai, "出错：" + e.message, true);
      });
    });
  }

  function readSSE(res, ai, chat) {
    var reader = res.body.getReader();
    var dec = new TextDecoder();
    var buf = "";
    function pump() {
      return reader.read().then(function (r) {
        if (r.done) { finishTurn(ai); return; }
        buf += dec.decode(r.value, { stream: true });
        var parts = buf.split("\n\n");
        buf = parts.pop() || "";
        for (var i = 0; i < parts.length; i++) {
          var line = parts[i].trim();
          if (line.indexOf("data:") !== 0) continue;
          var ev;
          try { ev = JSON.parse(line.slice(5).trim()); } catch (e) { continue; }
          handleEvent(ev, ai, chat);
        }
        return pump();
      });
    }
    return pump();
  }

  function handleEvent(ev, ai, chat) {
    var t = S.CT[ai];
    if (!t) return;
    t.running = true;
    if (ev.type === "connected" || ev.type === "heartbeat") return;
    if (ev.type === "status") {
      t.stateLabel = ev.message || t.stateLabel;
    } else if (ev.type === "reasoning") {
      t.reasoning = (t.reasoning || "") + (ev.content || "");
      t.stateLabel = t.stateLabel || "思考中";
    } else if (ev.type === "text") {
      S.CH[ai].text += ev.content || "";
      t.stateLabel = "生成中";
    } else if (ev.type === "tool_start") {
      t.tools.push({ id: ev.id || ("t" + t.tools.length), name: ev.name || "tool", label: toolLabel(ev.name, ev.args), status: "running" });
      t.stateLabel = t.tools[t.tools.length - 1].label;
    } else if (ev.type === "tool_work") {
      var last = t.tools[t.tools.length - 1];
      if (last && ev.label) last.label = ev.label;
    } else if (ev.type === "tool_result") {
      var ok = findTool(t, ev.id);
      if (ok) { ok.status = "done"; ok.ms = ev.ms; }
    } else if (ev.type === "tool_error") {
      var bad = findTool(t, ev.id);
      if (bad) { bad.status = "error"; bad.ms = ev.ms; bad.label = (bad.label || bad.name) + " · 失败"; }
    } else if (ev.type === "step_start" || ev.type === "step_finish") {
      if (ev.type === "step_finish" && ev.step !== undefined) t.steps.push({ label: "步骤 " + (Number(ev.step) + 1) });
    } else if (ev.type === "run_queued") {
      t.queued = true; t.queuedText = ev.message || "已排队，等当前任务做完就自动开始";
      t.stateLabel = t.queuedText;
    } else if (ev.type === "run_queue_start") {
      t.queued = false; t.stateLabel = "开始处理…";
    } else if (ev.type === "run_queue_notice") {
      toast(ev.message || "新消息已排队");
    } else if (ev.type === "run_interrupted") {
      t.stopped = true; t.stateLabel = ev.message || "已中断（手动停止）";
    } else if (ev.type === "done") {
      if (ev.fullText) S.CH[ai].text = ev.fullText;
      finishTurn(ai);
      return;
    } else if (ev.type === "error") {
      finishTurn(ai, ev.message || "出错了", true);
      return;
    } else if (ev.type === "question" && ev.question) {
      S.CH[ai].text = ev.question;
    }
    rerender();
  }
  function findTool(t, id) {
    for (var i = (t.tools || []).length - 1; i >= 0; i--) if (t.tools[i].id === id) return t.tools[i];
    return null;
  }
  function toolLabel(name, args) {
    name = name || "tool";
    var map = {
      bash: "运行命令", read: "读取文件", write: "写入文件", patch: "修改文件",
      grep: "搜索内容", glob: "查找文件", ls: "查看目录", computer: "操作电脑",
      browser: "浏览网页", task: "子任务", skill: "调用技能", websearch: "联网搜索"
    };
    var base = map[name] || name;
    var target = args && (args.command || args.path || args.query || args.url || args.pattern || "");
    if (target) base += " · " + String(target).slice(0, 26);
    return base;
  }
  function finishTurn(ai, errText, isError) {
    var t = S.CT[ai];
    if (!t) return;
    t.running = false;
    t.phase = isError ? "error" : "done";
    if (isError) {
      if (!S.CH[ai].text) S.CH[ai].text = "";
      t.stateLabel = errText || "出错了";
      if (!S.CH[ai].text) S.CH[ai].text = "⚠️ " + (errText || "出错了");
    } else {
      t.stateLabel = t.stopped ? "已停止生成" : "生成结束";
    }
    var secs = Math.max(0, Math.round((Date.now() - (t.startedAt || Date.now())) / 1000));
    t.time = secs + " 秒";
    (t.tools || []).forEach(function (x) { if (x.status === "running") x.status = "done"; });
    // 统计仍在跑的会话
    var still = S.CH.some(function (_, i) { return S.CT[i] && S.CT[i].running; });
    setRunning(still);
    rerender();
    persistChat();
    renderRecent();
  }
  function setRunning(on) {
    document.body.classList.toggle("running", !!on);
  }

  function stop() {
    var kid = null;
    for (var i = S.CT.length - 1; i >= 0; i--) if (S.CT[i] && S.CT[i].kid) { kid = S.CT[i].kid; break; }
    if (!kid) { toast("没有正在跑的任务"); return; }
    api("/kernel/sessions/" + encodeURIComponent(kid) + "/stop", "POST", {})
      .then(function () { toast("已停止"); })
      .catch(function (e) { toast("停止失败：" + e.message); });
  }

  /* ---------------- 知识 / 笔记 ---------------- */
  function openNotes(kind) {
    if (kind) S.kind = kind;
    S.kind = S.kind || "note";
    $("notes-title").textContent = S.kind === "wiki" ? "知识库" : "笔记";
    $("notes-kind").querySelectorAll("button").forEach(function (b) {
      b.classList.toggle("on", b.dataset.kind === S.kind);
    });
    show("notes");
    loadNotes();
  }
  function loadNotes(q) {
    var url = "/api/knowledge/pages?kind=" + S.kind + (q ? "&q=" + encodeURIComponent(q) : "");
    api(url).then(function (list) {
      S.notes = Array.isArray(list) ? list : [];
      renderNotes();
    }).catch(function (e) {
      $("notes-list").innerHTML = '<div class="empty">加载失败：' + esc(e.message) + "</div>";
    });
  }
  function renderNotes() {
    var list = S.notes;
    if (!list.length) { $("notes-list").innerHTML = '<div class="empty">还没有笔记</div>'; return; }
    $("notes-list").innerHTML = list.map(function (p) {
      var snip = stripNote(String(p.content || "")).replace(/\s+/g, " ").slice(0, 60);
      return '<button class="li" data-note="' + esc(p.id) + '">' +
        '<span class="ico">' + ICON.note + "</span>" +
        '<span class="main"><span class="t">' + esc(p.title || "无标题") + "</span>" +
        '<span class="m">' + esc(snip || "空页面") + "</span></span>" +
        '<span class="x">' + ICON.arrow + "</span></button>";
    }).join("");
  }
  function stripNote(s) {
    return s
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/^#\s*[^\n]*\n+/, "")
      .trim();
  }
  function openNote(id, silent) {
    api("/api/knowledge/pages/" + encodeURIComponent(id)).then(function (p) {
      S.note = p;
      $("note-title").textContent = p.title || "笔记";
      var body = String(p.content || "").replace(/^#\s*[^\n]*\n+/, "");
      $("note-body").value = body;
      $("note-hint").textContent = "已加载 · " + (p.updatedAt ? ago(p.updatedAt) : "");
      if (!silent) show("note");
      else { S.view = "note"; VIEWS.forEach(function (v) { var el = $("v-" + v); el && el.classList.toggle("on", v === "note"); }); syncBar(); }
    }).catch(function (e) { toast("打开失败：" + e.message); });
  }
  var noteTimer;
  function saveNote(silent) {
    if (!S.note) return;
    var body = $("note-body").value;
    var content = "# " + (S.note.title || "无标题") + "\n\n" + body;
    api("/api/knowledge/pages/" + encodeURIComponent(S.note.id), "PUT", { content: content, message: "手机端编辑" })
      .then(function () {
        $("note-hint").textContent = "已保存 · " + new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
        if (!silent) toast("已保存");
      })
      .catch(function (e) { $("note-hint").textContent = "保存失败：" + e.message; });
  }
  function newNote() {
    var title = S.kind === "wiki" ? "新资料" : "新笔记";
    api("/api/knowledge/pages", "POST", { title: title, content: "# " + title + "\n\n", kind: S.kind || "note", tags: [] })
      .then(function (p) { loadNotes(); openNote(p.id); })
      .catch(function (e) { toast("新建失败：" + e.message); });
  }

  /* ---------------- 素材 ---------------- */
  function openAssets() {
    show("assets");
    loadAssets();
  }
  function loadAssets() {
    var g = $("assets-grid");
    g.innerHTML = '<div class="asset-empty">加载中…</div>';
    api("/api/fs/assets").then(function (d) {
      S.assets = (d && d.items) || [];
      renderAssets();
    }).catch(function (e) {
      g.innerHTML = '<div class="asset-empty">加载失败：' + esc(e.message) + "</div>";
    });
  }
  function renderAssets() {
    var g = $("assets-grid");
    var list = (S.assets || []).filter(function (a) { return a.type === "image" || a.type === "video"; });
    if (!list.length) { g.innerHTML = '<div class="asset-empty">还没有素材</div>'; return; }
    g.innerHTML = list.slice(0, 120).map(function (a, i) {
      var inner = a.type === "video"
        ? '<video src="' + esc(a.url) + '" preload="metadata" muted playsinline></video>'
        : '<img src="' + esc(a.url) + '" loading="lazy">';
      return '<button class="acell" data-asset="' + i + '">' + inner +
        '<span class="nm">' + esc(a.name) + "</span></button>";
    }).join("");
    S.assetList = list.slice(0, 120);
  }
  function previewAsset(i) {
    var a = (S.assetList || [])[i];
    if (!a) return;
    $("asset-stage").innerHTML = a.type === "video"
      ? '<video src="' + esc(a.url) + '" controls autoplay playsinline></video>'
      : '<img src="' + esc(a.url) + '" alt="">';
    $("asset-name").textContent = a.name + (a.size ? " · " + fmtSize(a.size) : "");
    $("asset-view").classList.add("on");
  }
  function fmtSize(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + " B";
    if (n < 1048576) return Math.round(n / 1024) + " KB";
    return (n / 1048576).toFixed(1) + " MB";
  }
  function uploadAssets(files) {
    if (!files || !files.length) return;
    var list = Array.prototype.slice.call(files);
    var chain = Promise.resolve();
    list.forEach(function (f) {
      chain = chain.then(function () {
        return new Promise(function (resolve) {
          var fr = new FileReader();
          fr.onload = function () {
            var b64 = String(fr.result || "").split(",")[1] || "";
            api("/api/upload", "POST", {
              name: f.name, mime: f.type || "application/octet-stream", data: b64, asset: true
            }).then(resolve).catch(function () { resolve(); });
          };
          fr.onerror = function () { resolve(); };
          fr.readAsDataURL(f);
        });
      });
    });
    chain.then(function () {
      toast("已上传");
      loadAssets();
    });
  }

  /* ---------------- 任务 ---------------- */
  function openIssues() {
    show("issues");
    loadIssues();
  }
  function loadIssues() {
    api("/api/issues").then(function (list) {
      S.issues = Array.isArray(list) ? list : [];
      renderIssues();
    }).catch(function (e) {
      $("tasks-list").innerHTML = '<div class="empty">加载失败：' + esc(e.message) + "</div>";
    });
  }
  function renderIssues() {
    var list = S.issues || [];
    if (!list.length) { $("tasks-list").innerHTML = '<div class="empty">还没有任务</div>'; return; }
    var order = { open: 0, in_progress: 1, done: 2 };
    list = list.slice().sort(function (a, b) { return (order[a.status] || 0) - (order[b.status] || 0); });
    $("tasks-list").innerHTML = list.map(function (x) {
      var done = x.status === "done";
      return '<div class="task-row' + (done ? " done" : "") + '" data-task="' + esc(x.id) + '">' +
        '<button class="task-check" data-toggle-task="' + esc(x.id) + '" data-done="' + (done ? 1 : 0) + '">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg></button>' +
        '<span class="task-t">' + esc(x.title || "未命名") + "</span>" +
        '<button class="task-x" data-del-task="' + esc(x.id) + '">' + ICON.close + "</button></div>";
    }).join("");
  }
  function addTask(title) {
    title = String(title || "").trim();
    if (!title) return;
    api("/api/issues", "POST", { title: title, description: "", source: "manual", sessionId: S.chat ? S.chat.id : undefined })
      .then(function () { loadIssues(); }).catch(function (e) { toast("创建失败：" + e.message); });
  }
  function toggleTask(id, done) {
    api("/api/issues/" + encodeURIComponent(id), "PUT", { status: done ? "open" : "done" })
      .then(loadIssues).catch(function (e) { toast("更新失败：" + e.message); });
  }
  function delTask(id) {
    api("/api/issues/" + encodeURIComponent(id), "DELETE")
      .then(loadIssues).catch(function (e) { toast("删除失败：" + e.message); });
  }

  /* ---------------- 设置 ---------------- */
  var MODES = [
    { v: "build", t: "代理回答", d: "自动拆解、调用工具" },
    { v: "plan", t: "先规划", d: "出方案再动手" },
    { v: "direct", t: "直接回答", d: "不调工具，纯对话" }
  ];
  var PERMS = [
    { v: "full", t: "完全访问", d: "不问，全部放行" },
    { v: "rw", t: "读写权限", d: "执行命令时确认" },
    { v: "auto", t: "自动审批", d: "自动同意，不打断" }
  ];
  function modeValue() { return localStorage.getItem("m.mode") || "build"; }
  function modeLabel(v) {
    for (var i = 0; i < MODES.length; i++) if (MODES[i].v === v) return MODES[i].t;
    return "代理回答";
  }
  function permLabel(v) {
    for (var i = 0; i < PERMS.length; i++) if (PERMS[i].v === v) return PERMS[i].t;
    return "完全访问";
  }
  function openSettings() {
    show("settings");
    $("set-mode").textContent = modeLabel(modeValue());
    var th = localStorage.getItem(LS.theme) || "dark";
    $("set-theme-v").textContent = th === "light" ? "浅色" : th === "system" ? "跟随系统" : "深色";
    $("set-server-v").textContent = base().replace(/^https?:\/\//, "");
    $("set-perm").textContent = permLabel(localStorage.getItem("m.perm") || "full");
    var m = /(?:Chromium|Chrome)\/([\d.]+)/.exec(navigator.userAgent);
    $("set-kernel").textContent = "Chromium " + (m ? m[1] : "—");
    api("/api/settings").then(function (c) {
      S.settings = c;
      var mm = c && c.llm && c.llm.model;
      $("set-model").textContent = mm || "默认";
      if (c && c.permission && c.permission.mode) {
        S.perm = c.permission.mode;
        $("set-perm").textContent = permLabel(c.permission.mode);
      }
    }).catch(function () { $("set-model").textContent = "读取失败"; });
    api("/api/sync/status").then(function (st) {
      var on = st && (st.enabled || (st.provider && st.provider !== "none"));
      $("set-sync").textContent = on ? (st.provider || "已开启") : "未配置";
    }).catch(function () { $("set-sync").textContent = "未配置"; });
  }
  function setRowAction(what) {
    if (what === "model") {
      openPick("选择模型", [{ v: "auto", t: "auto", d: "自动路由" }], (S.settings && S.settings.llm && S.settings.llm.model) || "auto", function (v) {
        var llm = (S.settings && S.settings.llm) || {};
        llm.model = v;
        api("/api/settings", "POST", { llm: llm }).then(function () {
          S.settings.llm = llm;
          $("set-model").textContent = v;
          toast("模型已切换");
        }).catch(function (e) { toast("切换失败：" + e.message); });
      });
      api("/api/models").then(function (d) {
        var list = (d && d.models) || [];
        var items = [{ v: "auto", t: "auto", d: "自动路由" }].concat(list.map(function (x) { return { v: x.id, t: x.id }; }));
        S.pick.items = items;
        if (S.sheet === "pick") $("sheet").innerHTML = pickHTML();
      }).catch(function () {
        if (S.sheet === "pick") toast("拉取模型列表失败");
      });
      return;
    }
    if (what === "mode") {
      openPick("运行模式", MODES.map(function (x) { return { v: x.v, t: x.t, d: x.d }; }), modeValue(), function (v) {
        localStorage.setItem("m.mode", v);
        $("set-mode").textContent = modeLabel(v);
      });
      return;
    }
    if (what === "perm") {
      openPick("权限", PERMS.map(function (x) { return { v: x.v, t: x.t, d: x.d }; }), localStorage.getItem("m.perm") || "full", function (v) {
        localStorage.setItem("m.perm", v);
        $("set-perm").textContent = permLabel(v);
        api("/api/settings", "POST", { permission: { mode: v } }).catch(function () {});
      });
      return;
    }
    if (what === "theme") {
      openPick("主题", [
        { v: "dark", t: "深色" },
        { v: "light", t: "浅色" },
        { v: "system", t: "跟随系统" }
      ], localStorage.getItem(LS.theme) || "dark", function (v) {
        if (v === "system") {
          localStorage.setItem(LS.theme, "system");
          v = matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
          applyTheme(v);
          localStorage.setItem(LS.theme, "system");
        } else applyTheme(v);
        $("set-theme-v").textContent = localStorage.getItem(LS.theme) === "system" ? "跟随系统" : (localStorage.getItem(LS.theme) === "light" ? "浅色" : "深色");
        api("/api/settings", "POST", { theme: { mode: v } }).catch(function () {});
      });
      return;
    }
    if (what === "browser") { openBrowserSettings(); return; }
    if (what === "server") { openServerSheet(); return; }
    if (what === "backup") {
      toast("正在备份…");
      api("/api/sync/backup", "POST", {}).then(function (r) {
        toast("已备份" + (r && r.dir ? "：" + String(r.dir).split(/[\\/]/).pop() : ""));
      }).catch(function (e) { toast("备份失败：" + e.message); });
      return;
    }
    if (what === "sync") {
      api("/api/sync/status").then(function (st) {
        openInfo("云同步", [
          ["状态", (st && (st.enabled || st.provider !== "none")) ? "已开启" : "未配置"],
          ["服务商", (st && st.provider) || "—"],
          ["上次同步", (st && st.lastRunAt) ? new Date(st.lastRunAt).toLocaleString("zh-CN") : "—"],
          ["同步内容", (st && (st.scopes || []).join("、")) || "knowledge"]
        ]);
      }).catch(function () { openInfo("云同步", [["状态", "读取失败"]]); });
      return;
    }
  }
  function openPick(title, items, current, fn) {
    S.pick = { title: title, items: items, current: current, fn: fn };
    openSheet("pick");
  }
  function pickHTML() {
    var p = S.pick || { title: "", items: [] };
    var h = '<div class="grab"></div><div class="sh-tabs-h"><b>' + esc(p.title) + "</b></div><div class=\"sh-list\">";
    if (!p.items.length) h += '<div class="empty">加载中…</div>';
    h += (p.items || []).map(function (it, i) {
      var on = it.v === p.current;
      return '<button class="pk-item" data-pick="' + i + '"><span>' + esc(it.t) + "</span>" +
        (it.d ? '<span class="pk-sub">' + esc(it.d) + "</span>" : "") +
        '<span class="ck">' + (on ? "✓" : "") + "</span></button>";
    }).join("");
    return h + "</div>";
  }
  function openInfo(title, rows) {
    var h = '<div class="grab"></div><div class="sh-tabs-h"><b>' + esc(title) + "</b></div>";
    h += rows.map(function (r) {
      return '<div class="info-row"><span>' + esc(r[0]) + "</span><b>" + esc(r[1] || "—") + "</b></div>";
    }).join("");
    $("sheet").innerHTML = h;
    S.sheet = "info";
    $("mask").classList.add("on");
    $("sheet").classList.add("on");
  }
  function openServerSheet() {
    $("sheet").innerHTML = '<div class="grab"></div><div class="sh-tabs-h"><b>服务器</b></div>' +
      '<div class="srv-box"><input id="srv-in" value="' + esc(base()) + '" autocapitalize="off" spellcheck="false">' +
      '<button id="srv-save">保存并重新连接</button></div>';
    S.sheet = "server";
    $("mask").classList.add("on");
    $("sheet").classList.add("on");
    $("srv-save").addEventListener("click", function () {
      var v = ($("srv-in").value || "").trim().replace(/\/+$/, "");
      if (!/^https?:\/\//.test(v)) { toast("地址要以 http:// 开头"); return; }
      localStorage.setItem(LS.server, v);
      if (v !== location.origin) location.href = v + "/m";
      else { closeSheet(); toast("地址未变化"); }
    });
  }

  /* ---------------- 浏览器（多标签） ---------------- */
  var BCFG_DEFAULT = { engine: "bing", home: "", restore: true, incognito: false, desktop: false, adblock: false, js: true, images: true };
  var SEARCH_URL = {
    bing: "https://www.bing.com/search?q=",
    google: "https://www.google.com/search?q=",
    baidu: "https://www.baidu.com/s?wd=",
    ddg: "https://duckduckgo.com/?q="
  };
  function bcfg() {
    var out = {};
    for (var k in BCFG_DEFAULT) out[k] = BCFG_DEFAULT[k];
    try {
      var v = JSON.parse(localStorage.getItem("m.bcfg") || "{}");
      for (var k2 in v) if (k2 in out) out[k2] = v[k2];
    } catch (e) {}
    return out;
  }
  function bcfgSave(patch) {
    var c = bcfg();
    for (var k in patch) c[k] = patch[k];
    try { localStorage.setItem("m.bcfg", JSON.stringify(c)); } catch (e) {}
    return c;
  }
  function searchUrl(q) {
    return (SEARCH_URL[bcfg().engine] || SEARCH_URL.bing) + encodeURIComponent(q);
  }
  function openBrowserSettings() {
    var c = bcfg();
    $("b-engine").value = c.engine;
    $("b-home").value = c.home || "";
    $("b-restore").checked = !!c.restore;
    $("b-incognito").checked = !!c.incognito;
    $("b-desktop").checked = !!c.desktop;
    $("b-adblock").checked = !!c.adblock;
    $("b-js").checked = !!c.js;
    $("b-images").checked = !!c.images;
    var m = /(?:Chromium|Chrome)\/([\d.]+)/.exec(navigator.userAgent);
    $("b-kernel").textContent = "WebView · Chromium " + (m ? m[1] : "—");
    show("bset");
  }
  function tabsLoad() {
    try {
      var v = JSON.parse(localStorage.getItem("m.webTabs") || "null");
      if (v && Array.isArray(v.tabs)) { S.webTabs = v.tabs; S.wtab = v.current || null; }
    } catch (e) {}
    if (!bcfg().restore) { S.webTabs = []; S.wtab = null; }
    if (!S.wtab && S.webTabs.length) S.wtab = S.webTabs[0].id;
  }
  function tabsSave() {
    try { localStorage.setItem("m.webTabs", JSON.stringify({ tabs: S.webTabs, current: S.wtab })); } catch (e) {}
  }
  function findTab(id) {
    for (var i = 0; i < S.webTabs.length; i++) if (S.webTabs[i].id === id) return S.webTabs[i];
    return null;
  }
  function openBrowser(tabId) {
    if (tabId) S.wtab = tabId;
    var t = findTab(S.wtab);
    show("browser");
    $("v-browser").classList.toggle("browsing", !!(t && t.url));
    if (t && t.url) $("frame").src = t.url;
    renderQuick();
    syncBar();
  }
  function renderTabStrip() {}
  function renderQuick() {
    var box = $("quick-links");
    if (!box) return;
    var bms = S.apps.filter(function (a) { return a && a.type === "bookmark"; }).slice(0, 8);
    if (!bms.length) { box.innerHTML = ""; return; }
    box.innerHTML = bms.map(function (b) {
      return '<a href="' + esc(b.url) + '"><span class="qi">' + ICON.globe + "</span>" + esc(b.title || hostOf(b.url)) + "</a>";
    }).join("");
    box.querySelectorAll("a").forEach(function (a) {
      a.addEventListener("click", function (e) { e.preventDefault(); navigateBrowser(a.getAttribute("href")); });
    });
  }
  function syncBrowserActions(t) {
    var has = !!(t && t.url);
    var back = $("b-back"), fwd = $("b-fwd"), star = $("b-star");
    if (back) back.style.opacity = has && (t.hi || 0) > 0 ? "1" : ".4";
    if (fwd) fwd.style.opacity = has && (t.hi || 0) < (t.hist || []).length - 1 ? "1" : ".4";
    if (star) {
      var starred = has && S.apps.some(function (a) { return a && a.type === "bookmark" && a.url === t.url; });
      star.textContent = starred ? "★" : "☆";
      star.classList.toggle("on", starred);
    }
  }
  function pushHistory(url) {
    if (bcfg().incognito) return;
    try {
      var h = JSON.parse(localStorage.getItem("m.history") || "[]");
      h = h.filter(function (x) { return x.url !== url; });
      h.unshift({ url: url, title: hostOf(url), at: Date.now() });
      localStorage.setItem("m.history", JSON.stringify(h.slice(0, 200)));
    } catch (e) {}
  }
  function navigateBrowser(raw) {
    var u = String(raw || "").trim();
    if (!u) return;
    if (!/^https?:\/\//.test(u)) u = "https://" + u;
    var t = findTab(S.wtab);
    if (!t) {
      t = { id: "t" + Date.now(), url: "", title: "新标签页", hist: [], hi: -1 };
      S.webTabs.push(t);
      S.wtab = t.id;
    }
    t.hist = t.hist || [];
    t.hist = t.hist.slice(0, (t.hi || 0) + 1);
    t.hist.push(u);
    t.hi = t.hist.length - 1;
    t.url = u;
    t.title = hostOf(u);
    tabsSave();
    pushHistory(u);
    show("browser");
    $("v-browser").classList.add("browsing");
    $("frame").src = u;
    syncBrowserActions(t);
    syncBar();
  }
  function browserHistoryStep(dir) {
    var t = findTab(S.wtab);
    if (!t || !t.hist || !t.hist.length) return;
    var i = (t.hi || 0) + dir;
    if (i < 0 || i >= t.hist.length) return;
    t.hi = i;
    t.url = t.hist[i];
    t.title = hostOf(t.url);
    tabsSave();
    $("frame").src = t.url;
    syncBrowserActions(t);
  }
  function toggleBookmark() {
    var t = findTab(S.wtab);
    if (!t || !t.url) { toast("先打开一个网页"); return; }
    var idx = -1;
    S.apps.forEach(function (a, i) { if (a && a.type === "bookmark" && a.url === t.url) idx = i; });
    if (idx >= 0) { S.apps.splice(idx, 1); toast("已取消书签"); }
    else { S.apps.push({ type: "bookmark", title: hostOf(t.url), url: t.url }); toast("已加到主页"); }
    appsSave();
    renderHome();
    syncBrowserActions(t);
  }
  function newWebTab() {
    var t = { id: "t" + Date.now(), url: "", title: "新标签页", hist: [], hi: -1 };
    S.webTabs.push(t);
    S.wtab = t.id;
    tabsSave();
    var home = bcfg().home;
    if (home) { navigateBrowser(home); return; }
    show("browser");
    $("v-browser").classList.remove("browsing");
    $("frame").removeAttribute("src");
    syncBrowserActions(null);
    syncBar();
  }
  function closeWebTab(id) {
    S.webTabs = S.webTabs.filter(function (t) { return t.id !== id; });
    if (S.wtab === id) S.wtab = S.webTabs.length ? S.webTabs[S.webTabs.length - 1].id : null;
    tabsSave();
    if (S.view === "browser") openBrowser();
    syncBar();
    if (S.sheet === "webtabs") openSheet("webtabs");
  }

  /* ---------------- 面板 ---------------- */
  function openSheet(kind) {
    S.sheet = kind;
    var html = "";
    if (kind === "menu") html = menuHTML();
    else if (kind === "chats") html = chatsHTML();
    else if (kind === "webtabs") html = webTabsHTML();
    else if (kind === "toolbox") html = toolboxHTML();
    else if (kind === "history") html = historyHTML();
    else if (kind === "pick") html = pickHTML();
    $("sheet").innerHTML = html;
    $("mask").classList.add("on");
    $("sheet").classList.add("on");
  }
  function openToolbox() { openSheet("toolbox"); }
  function openChats() { openSheet("chats"); }
  function openWebTabs() { openSheet("webtabs"); }
  function closeSheet() {
    S.sheet = null;
    $("mask").classList.remove("on");
    $("sheet").classList.remove("on");
  }
  function menuHTML() {
    var h = '<div class="grab"></div>' +
      '<div class="sh-head"><span class="sh-logo">元</span><div class="sh-id"><b>元</b><span>本机 AI 工作台</span></div></div>';
    if (S.view === "browser") {
      var acts = [
        ["back", "后退"], ["fwd", "前进"], ["reload", "刷新"], ["home", "回新标签页"],
        ["star", "收藏本页"], ["share", "分享链接"], ["tabs", "网页标签"], ["history", "浏览历史"]
      ];
      h += '<div class="sh-list">' + acts.map(function (a) {
        return '<button class="sh-row" data-bact="' + a[0] + '"><span class="rl">' + a[1] + '</span><span class="ra">›</span></button>';
      }).join("") + "</div>";
      return h;
    }
    return h +
      '<div class="sh-list">' +
      '<button class="sh-row" data-act="settings"><span class="rico">' + ICON.gear + '</span><span class="rl">设置</span><span class="rs">模型 · 主题 · 服务器</span><span class="ra">›</span></button>' +
      '<button class="sh-row" data-act="bsettings"><span class="rico">' + ICON.globe + '</span><span class="rl">浏览器</span><span class="rs">内核与设置</span><span class="ra">›</span></button>' +
      '<button class="sh-row" data-act="history"><span class="rico">' + ICON.clock + '</span><span class="rl">历史</span><span class="rs">最近访问</span><span class="ra">›</span></button>' +
      "</div>";
  }
  function chatsHTML() {
    var list = S.sessions.filter(function (s) { return !s.archived; });
    var h = '<div class="grab"></div><div class="sh-tabs-h"><b>会话</b><span class="cnt">' + list.length + " 个</span>" +
      '<button class="new" data-act="newchat">新建</button></div><div class="sh-list">';
    if (!list.length) h += '<div class="empty">还没有对话</div>';
    h += list.slice(0, 80).map(function (s) {
      var on = S.chat && s.id === S.chat.id;
      var meta = s.projectId || ago(s.updatedAt || s.createdAt) || "对话";
      return '<button class="sh-tab' + (on ? " on" : "") + '" data-sid="' + esc(s.id) + '">' +
        '<span class="ico">' + ICON.chat + "</span>" +
        '<span class="main"><span class="t">' + esc(s.title || "新对话") + '</span><span class="m">' + esc(meta) + "</span></span>" +
        '<span class="x" data-del="' + esc(s.id) + '">' + ICON.close + "</span></button>";
    }).join("");
    return h + "</div>";
  }
  function webTabsHTML() {
    var h = '<div class="grab"></div><div class="sh-tabs-h"><b>标签页</b><span class="cnt">' + S.webTabs.length + " 个</span>" +
      '<button class="new" data-act="newtab">新标签页</button></div><div class="sh-list">';
    if (!S.webTabs.length) h += '<div class="empty">还没有打开的网页</div>';
    h += S.webTabs.map(function (t) {
      var on = t.id === S.wtab;
      return '<button class="sh-tab' + (on ? " on" : "") + '" data-wtab="' + esc(t.id) + '">' +
        '<span class="ico">' + ICON.globe + "</span>" +
        '<span class="main"><span class="t">' + esc(t.title || "新标签页") + '</span><span class="m">' + esc(t.url || "") + "</span></span>" +
        '<span class="x" data-wtab-del="' + esc(t.id) + '">' + ICON.close + "</span></button>";
    }).join("");
    return h + "</div>";
  }
  function historyHTML() {
    var list = [];
    try { list = JSON.parse(localStorage.getItem("m.history") || "[]"); } catch (e) {}
    var h = '<div class="grab"></div><div class="sh-tabs-h"><b>历史</b><span class="cnt">' + list.length + " 条</span>" +
      '<button class="new" data-act="clearhist">清空</button></div><div class="sh-list">';
    if (!list.length) h += '<div class="empty">还没有浏览记录</div>';
    h += list.slice(0, 100).map(function (x) {
      return '<button class="sh-tab" data-hist="' + esc(x.url) + '"><span class="ico">' + ICON.globe + "</span>" +
        '<span class="main"><span class="t">' + esc(x.title || hostOf(x.url)) + '</span><span class="m">' + esc(x.url) + "</span></span></button>";
    }).join("");
    return h + "</div>";
  }
  function toolboxHTML() {    var inHome = {};
    S.apps.forEach(function (a) { if (a && a.type !== "bookmark") inHome[a] = 1; });
    var h = '<div class="grab"></div><div class="sh-tabs-h"><b>工具箱</b><span class="cnt">加号放到主页</span></div>';
    h += '<div class="tb-list">' + APPS_ALL.map(function (m) {
      var on = !!inHome[m.id];
      return '<button class="tb-row" data-add="' + m.id + '"><span class="tb-ico ' + m.g + '">' + ICON[m.ic] + "</span>" +
        '<span class="tb-t">' + m.t + '</span><span class="tb-pill' + (on ? " on" : "") + '">' + (on ? "移除" : "添加") + "</span></button>";
    }).join("") + "</div>";
    var bms = S.apps.filter(function (a) { return a && a.type === "bookmark"; });
    h += '<div class="tb-sec">书签</div><div class="tb-list">';
    if (!bms.length) h += '<div class="empty" style="padding:14px 8px">还没有书签</div>';
    h += bms.map(function (b) {
      return '<button class="tb-row" data-open-bm="' + esc(b.url) + '"><span class="tb-ico g-cyan">' + ICON.globe + "</span>" +
        '<span class="tb-t">' + esc(b.title || hostOf(b.url)) + '</span><span class="tb-x" data-bm-del="' + esc(b.url) + '">' + ICON.close + "</span></button>";
    }).join("");
    h += "</div>";
    h += '<div class="bm-form"><input id="bm-name" placeholder="名称"><input id="bm-url" placeholder="网址，例如 example.com" autocapitalize="off" spellcheck="false"><button data-bm-add>添加书签</button></div>';
    return h;
  }

  /* ---------------- 首次连接 ---------------- */
  function ensureServer() {
    var saved = localStorage.getItem(LS.server);
    if (saved) return true;
    return connectScreen();
  }
  function connectScreen() {
    S.view = "home";
    VIEWS.forEach(function (v) { var el = $("v-" + v); if (el) el.classList.remove("on"); });
    var box = document.createElement("div");
    box.className = "view connect on";
    box.innerHTML = '<div class="connect-box"><h1>连接元</h1>' +
      "<p>填这台电脑的服务地址。手机和电脑要在同一个局域网，地址一般是 http://电脑IP:3011。</p>" +
      '<input id="caddr" value="' + esc(location.origin) + '" autocapitalize="off" spellcheck="false">' +
      '<button id="cconnect">连接</button></div>';
    document.querySelector(".app").appendChild(box);
    $("cconnect").addEventListener("click", function () {
      var v = ($("caddr").value || "").trim().replace(/\/+$/, "");
      if (!/^https?:\/\//.test(v)) { toast("地址要以 http:// 开头"); return; }
      localStorage.setItem(LS.server, v);
      if (v !== location.origin) location.href = v + "/m";
      else location.reload();
    });
    return false;
  }

  /* ---------------- 输入 ---------------- */
  function autoGrow() {
    var ta = $("cin");
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = Math.min(132, ta.scrollHeight) + "px";
  }

  /* ---------------- 绑定 ---------------- */
  function bind() {
    $("home-grid").addEventListener("click", function (e) {
      var bm = e.target.closest("[data-bm]");
      if (bm) { navigateBrowser(bm.dataset.bm); return; }
      var b = e.target.closest("[data-a]");
      if (b) homeAction(b.dataset.a);
    });
    $("home-recent").addEventListener("click", function (e) {
      if (e.target.closest("[data-recent-all]")) { openChats(); return; }
      var r = e.target.closest("[data-recent]");
      if (r) { openChat(r.dataset.recent); return; }
    });
    $("ask-go").addEventListener("click", askFromHome);
    $("ask").addEventListener("keydown", function (e) { if (e.key === "Enter") askFromHome(); });

    $("bar-back").addEventListener("click", function () { back(); });
    $("bar-tabs").addEventListener("click", function () { openToolbox(); });
    $("bar-num").addEventListener("click", function () { openWebTabs(); });
    $("bar-menu").addEventListener("click", function () { openMenu(); });
    $("bar-url").addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); goBarUrl(); }
    });
    $("bar-url").addEventListener("focus", function () { this.select(); });

    $("mask").addEventListener("click", closeSheet);
    $("sheet").addEventListener("click", function (e) {
      var del = e.target.closest("[data-del]");
      if (del) {
        e.stopPropagation();
        var id = del.dataset.del;
        if (confirm("删除这个会话？")) {
          api("/api/sessions/" + encodeURIComponent(id), "DELETE").then(function () {
            S.sessions = S.sessions.filter(function (x) { return x.id !== id; });
            if (S.chat && S.chat.id === id) { S.chat = null; S.CH = []; S.CT = []; }
            openSheet("chats");
            syncBar();
          }).catch(function (err) { toast("删除失败：" + err.message); });
        }
        return;
      }
      var wdel = e.target.closest("[data-wtab-del]");
      if (wdel) { e.stopPropagation(); closeWebTab(wdel.dataset.wtabDel); return; }
      var wt = e.target.closest("[data-wtab]");
      if (wt) { closeSheet(); openBrowser(wt.dataset.wtab); return; }
      var hist = e.target.closest("[data-hist]");
      if (hist) { closeSheet(); navigateBrowser(hist.dataset.hist); return; }
      var pk = e.target.closest("[data-pick]");
      if (pk) {
        var p = S.pick || {};
        var item = (p.items || [])[Number(pk.dataset.pick)];
        closeSheet();
        if (item && typeof p.fn === "function") p.fn(item.v);
        return;
      }
      var bmdel = e.target.closest("[data-bm-del]");
      if (bmdel) {
        e.stopPropagation();
        var bu = bmdel.dataset.bmDel;
        S.apps = S.apps.filter(function (a) { return !(a && a.type === "bookmark" && a.url === bu); });
        appsSave(); renderHome(); openSheet("toolbox");
        return;
      }
      var bmOpen = e.target.closest("[data-open-bm]");
      if (bmOpen) { closeSheet(); navigateBrowser(bmOpen.dataset.openBm); return; }
      var add = e.target.closest("[data-add]");
      if (add) {
        var aid = add.dataset.add;
        var idx = S.apps.indexOf(aid);
        if (idx >= 0) S.apps.splice(idx, 1);
        else S.apps.push(aid);
        appsSave(); renderHome(); openSheet("toolbox");
        return;
      }
      if (e.target.closest("[data-bm-add]")) {
        var name = ($("bm-name") || {}).value || "";
        var url = ($("bm-url") || {}).value || "";
        url = url.trim();
        if (!url) { toast("先填网址"); return; }
        if (!/^https?:\/\//.test(url)) url = "https://" + url;
        S.apps.push({ type: "bookmark", title: name.trim() || hostOf(url), url: url });
        appsSave(); renderHome(); openSheet("toolbox");
        return;
      }
      var sid = e.target.closest("[data-sid]");
      if (sid) { closeSheet(); openChat(sid.dataset.sid); return; }
      var act = e.target.closest("[data-act]");
      if (act) {
        var a = act.dataset.act;
        closeSheet();
        if (a === "settings") openSettings();
        else if (a === "browser") openBrowser();
        else if (a === "bsettings") openBrowserSettings();
        else if (a === "chats") openChats();
        else if (a === "newtab") newWebTab();
        else if (a === "history") openSheet("history");
        else if (a === "clearhist") { localStorage.removeItem("m.history"); openSheet("history"); }
        else if (a === "newchat") { newSession().then(function (s) { S.chat = s; S.CH = []; S.CT = []; openChat(s.id); }); }
        return;
      }
      var bact = e.target.closest("[data-bact]");
      if (bact) {
        var b = bact.dataset.bact;
        closeSheet();
        var t = findTab(S.wtab);
        if (b === "back") browserHistoryStep(-1);
        else if (b === "fwd") browserHistoryStep(1);
        else if (b === "reload") { if (t && t.url) $("frame").src = t.url; }
        else if (b === "home") {
          $("v-browser").classList.remove("browsing");
          $("frame").removeAttribute("src");
          if (t) { t.url = ""; t.title = "新标签页"; t.hist = []; t.hi = -1; tabsSave(); }
          syncBrowserActions(null);
        } else if (b === "star") toggleBookmark();
        else if (b === "share") {
          if (!t || !t.url) { toast("先打开一个网页"); return; }
          if (navigator.share) navigator.share({ title: t.title, url: t.url }).catch(function () {});
          else if (navigator.clipboard) navigator.clipboard.writeText(t.url).then(function () { toast("链接已复制"); });
          else toast(t.url);
        } else if (b === "tabs") openSheet("webtabs");
        else if (b === "history") openSheet("history");
        return;
      }
    });

    $("msgs").addEventListener("click", function (e) {
      var tg = e.target.closest("[data-toggle]");
      if (tg) {
        var box = tg.closest(".steps");
        if (box) box.classList.toggle("open");
      }
    });

    $("csend").addEventListener("click", send);
    $("cin").addEventListener("input", autoGrow);
    $("cin").addEventListener("keydown", function (e) {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
    });
    $("cstop").addEventListener("click", stop);
    $("chat-more").addEventListener("click", function () { openMenu(); });
    document.querySelectorAll("[data-back]").forEach(function (b) {
      b.addEventListener("click", function () { back(); });
    });

    $("note-q").addEventListener("input", function () {
      clearTimeout(window.__nq);
      window.__nq = setTimeout(function () { loadNotes($("note-q").value.trim()); }, 260);
    });
    $("notes-kind").addEventListener("click", function (e) {
      var b = e.target.closest("[data-kind]");
      if (!b) return;
      S.kind = b.dataset.kind;
      openNotes(S.kind);
    });
    $("notes-list").addEventListener("click", function (e) {
      var b = e.target.closest("[data-note]");
      if (b) openNote(b.dataset.note);
    });
    $("note-new").addEventListener("click", newNote);
    $("note-save").addEventListener("click", function () { saveNote(); });
    $("note-body").addEventListener("input", function () {
      clearTimeout(noteTimer);
      $("note-hint").textContent = "编辑中…";
      noteTimer = setTimeout(function () { saveNote(true); }, 1200);
    });

    $("assets-grid").addEventListener("click", function (e) {
      var b = e.target.closest("[data-asset]");
      if (b) previewAsset(Number(b.dataset.asset));
    });
    $("asset-close").addEventListener("click", function () {
      $("asset-view").classList.remove("on");
      $("asset-stage").innerHTML = "";
    });
    $("asset-up").addEventListener("click", function () { $("asset-file").click(); });
    $("asset-file").addEventListener("change", function () {
      uploadAssets(this.files);
      this.value = "";
    });

    $("task-in").addEventListener("keydown", function (e) {
      if (e.key !== "Enter") return;
      e.preventDefault();
      addTask(this.value);
      this.value = "";
    });
    $("tasks-list").addEventListener("click", function (e) {
      var del = e.target.closest("[data-del-task]");
      if (del) { delTask(del.dataset.delTask); return; }
      var tg = e.target.closest("[data-toggle-task]");
      if (tg) { toggleTask(tg.dataset.toggleTask, tg.dataset.done === "1"); return; }
    });

    $("v-settings").addEventListener("click", function (e) {
      var r = e.target.closest("[data-set]");
      if (r) setRowAction(r.dataset.set);
    });

    function bindBcfg(id, key, isCheck) {
      var el = $(id);
      if (!el) return;
      el.addEventListener("change", function () {
        var patch = {};
        patch[key] = isCheck ? !!el.checked : el.value;
        bcfgSave(patch);
      });
    }
    bindBcfg("b-engine", "engine", false);
    bindBcfg("b-home", "home", false);
    bindBcfg("b-restore", "restore", true);
    bindBcfg("b-incognito", "incognito", true);
    bindBcfg("b-desktop", "desktop", true);
    bindBcfg("b-adblock", "adblock", true);
    bindBcfg("b-js", "js", true);
    bindBcfg("b-images", "images", true);
    $("v-bset").addEventListener("click", function (e) {
      var b = e.target.closest("[data-clear]");
      if (!b) return;
      var what = b.dataset.clear;
      if (!confirm("确定清除？")) return;
      if (what === "hist" || what === "all") localStorage.removeItem("m.history");
      if (what === "bm" || what === "all") {
        S.apps = S.apps.filter(function (a) { return !(a && a.type === "bookmark"); });
        appsSave();
        renderHome();
      }
      if (what === "all") {
        localStorage.removeItem("m.webTabs");
        S.webTabs = [];
        S.wtab = null;
      }
      toast("已清除");
    });

    $("open-external").addEventListener("click", function () {
      var t = findTab(S.wtab);
      var u = (t && t.url) || "";
      window.open(/^https?:\/\//.test(u) ? u : "https://www.bing.com", "_blank");
    });

    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && S.sheet) closeSheet();
    });
    window.addEventListener("popstate", function () {
      if (S.sheet) { closeSheet(); return; }
      back();
    });
  }

  function askFromHome() {
    var v = $("ask").value.trim();
    if (!v) return;
    $("ask").value = "";
    $("ask").blur();
    var title = v.replace(/\s+/g, " ").slice(0, 18) + (v.length > 18 ? "…" : "");
    // 主页提问 = 开一段新对话（默认工作目录由服务端按会话 id 自动建）
    S.chat = null;
    S.CH = [];
    S.CT = [];
    ensureChat(title).then(function () {
      show("chat");
      $("cin").value = v;
      autoGrow();
      send();
    });
  }

  function openMenu() { openSheet("menu"); }

  // 底部中间是地址栏（浏览器习惯）：网址直接开，其它词走搜索
  function goBarUrl() {
    var v = ($("bar-url").value || "").trim();
    if (!v) return;
    $("bar-url").blur();
    $("bar-url").value = "";
    var isUrl = /^https?:\/\//i.test(v) || /^[\w-]+(\.[\w-]+)+(\/|:|$)/.test(v);
    openBrowser();
    if (isUrl) navigateBrowser(/^https?:/i.test(v) ? v : "https://" + v);
    else navigateBrowser(searchUrl(v));
  }

  /* ---------------- 启动 ---------------- */
  function boot() {
    applyTheme(localStorage.getItem(LS.theme) || "dark");    // 从「聊天壳」升级到聚合工具：一次性把默认主页换成 笔记/知识库/素材/任务/浏览器
    if (!localStorage.getItem("m.appsV2")) {
      localStorage.setItem("m.appsV2", "1");
      try { localStorage.setItem("m.homeApps", JSON.stringify(DEFAULT_APPS)); } catch (e) {}
    }
    S.apps = appsLoad();
    tabsLoad();
    $("bar-back").innerHTML = ICON.back;
    $("bar-tabs").innerHTML = ICON.tabs;
    $("bar-menu").innerHTML = ICON.menu;
    renderHome();
    bind();
    if (!ensureServer()) return;
    loadSessions();
    history.replaceState({ v: "home" }, "");
    show("home");

    // 外部（浏览器扩展 / 分享）带问题进来：/m/?ask=...
    var ask = "";
    try { ask = (new URLSearchParams(location.search).get("ask") || "").trim(); } catch (e) {}
    if (ask) {
      setTimeout(function () { askText(ask.slice(0, 4000)); }, 500);
    } else {
      var view = "";
      try { view = (new URLSearchParams(location.search).get("view") || "").trim(); } catch (e) {}
      if (view) setTimeout(function () { homeAction(view); }, 200);
    }
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/m/sw.js", { scope: "/m" }).catch(function () {});
    }
  }

  function askText(text) {
    var title = text.replace(/\s+/g, " ").slice(0, 18) + (text.length > 18 ? "…" : "");
    S.chat = null;
    S.CH = [];
    S.CT = [];
    ensureChat(title).then(function () {
      show("chat");
      $("cin").value = text;
      autoGrow();
      send();
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();

  window.__mApp = { S: S, openChat: openChat, openNotes: openNotes, openAssets: openAssets, openIssues: openIssues, openSettings: openSettings, openMenu: openMenu, openBrowser: openBrowser, openBrowserSettings: openBrowserSettings, send: send, goBarUrl: goBarUrl, openToolbox: openToolbox, openChats: openChats, openWebTabs: openWebTabs, openHome: openHome };
})();
