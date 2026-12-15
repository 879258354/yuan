const DEFAULT_SERVER = "http://127.0.0.1:3011";

async function server() {
  const { server } = await chrome.storage.local.get({ server: DEFAULT_SERVER });
  return String(server || DEFAULT_SERVER).replace(/\/+$/, "");
}

async function api(path, method, body) {
  const base = await server();
  const res = await fetch(base + path, {
    method: method || "GET",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) throw new Error((data && data.error) || "HTTP " + res.status);
  return data;
}

function pageText(tabId) {
  return chrome.scripting
    .executeScript({
      target: { tabId },
      func: () => {
        const pick = (sel) => (document.querySelector(sel) || {}).innerText || "";
        const text = pick("article") || pick("main") || document.body.innerText || "";
        return {
          title: document.title || location.hostname,
          url: location.href,
          text: text.replace(/\s+/g, " ").trim().slice(0, 20000),
        };
      },
    })
    .then((r) => (r && r[0] && r[0].result) || null);
}

async function saveToYuan(page) {
  const title = "[网页] " + (page.title || page.url).slice(0, 80);
  const content =
    "# " + (page.title || page.url) + "\n\n" +
    "> 来源：" + page.url + "\n\n" +
    (page.text || "");
  return api("/api/knowledge/pages", "POST", {
    title,
    content,
    kind: "wiki",
    tags: ["网页"],
  });
}

async function openAsk(prompt) {
  const base = await server();
  const url = base + "/m/?ask=" + encodeURIComponent(prompt.slice(0, 6000));
  await chrome.tabs.create({ url });
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: "yuan-save", title: "保存到元知识库", contexts: ["page", "selection"] });
    chrome.contextMenus.create({ id: "yuan-ask", title: "用元总结本页", contexts: ["page"] });
    chrome.contextMenus.create({ id: "yuan-translate", title: "翻译选中文字", contexts: ["selection"] });
    chrome.contextMenus.create({ id: "yuan-ask-sel", title: "问元：这段是什么意思", contexts: ["selection"] });
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab || !tab.id) return;
  try {
    if (info.menuItemId === "yuan-save") {
      const page = await pageText(tab.id);
      if (!page) return;
      await saveToYuan(page);
      notify(tab.id, "已保存到元知识库");
    } else if (info.menuItemId === "yuan-ask") {
      const page = await pageText(tab.id);
      if (!page) return;
      openAsk(
        "请总结这个网页并给出要点。\n标题：" + page.title + "\n网址：" + page.url + "\n正文：" + page.text.slice(0, 3000)
      );
    } else if (info.menuItemId === "yuan-translate") {
      openAsk("翻译下面这段，只给译文：\n" + (info.selectionText || ""));
    } else if (info.menuItemId === "yuan-ask-sel") {
      openAsk("解释这段话，必要时给例子：\n" + (info.selectionText || ""));
    }
  } catch (e) {
    notify(tab.id, "失败：" + e.message, true);
  }
});

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab || !tab.id) return;
  const page = await pageText(tab.id);
  if (page) await saveToYuan(page);
  notify(tab.id, "已保存到元知识库");
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === "ask" && msg.text) {
    openAsk(msg.text);
    sendResponse({ ok: true });
  } else if (msg && msg.type === "save") {
    (async () => {
      const page = await pageText(sender.tab.id);
      if (page) await saveToYuan(page);
      sendResponse({ ok: true });
    })();
    return true;
  }
});

function notify(tabId, text, isError) {
  chrome.scripting
    .executeScript({
      target: { tabId },
      func: (t, bad) => {
        let el = document.getElementById("__yuan_toast");
        if (!el) {
          el = document.createElement("div");
          el.id = "__yuan_toast";
          el.style.cssText =
            "position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:2147483647;" +
            "background:" + (bad ? "#7f1d1d" : "#111214") + ";color:#f2f3f5;font:13px/1.5 -apple-system,sans-serif;" +
            "padding:9px 14px;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.4);border:1px solid #2a2b31";
          document.body.appendChild(el);
        }
        el.textContent = t;
        clearTimeout(el.__t);
        el.__t = setTimeout(() => el.remove(), 1800);
      },
      args: [text, !!isError],
    })
    .catch(() => {});
}
