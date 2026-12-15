const DEFAULT_SERVER = "http://127.0.0.1:3011";
const input = document.getElementById("server");
const tip = document.getElementById("tip");

chrome.storage.local.get({ server: DEFAULT_SERVER }).then((v) => {
  input.value = v.server;
});

document.getElementById("save").addEventListener("click", async () => {
  const server = (input.value || "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\//.test(server)) { tip.textContent = "地址要以 http:// 或 https:// 开头"; return; }
  await chrome.storage.local.set({ server });
  tip.textContent = "已保存";
});

document.getElementById("test").addEventListener("click", async () => {
  const server = (input.value || "").trim().replace(/\/+$/, "");
  tip.textContent = "测试中…";
  try {
    const r = await fetch(server + "/api/settings");
    tip.textContent = r.ok ? "连接成功" : "连接失败：HTTP " + r.status;
  } catch (e) {
    tip.textContent = "连接失败：" + e.message;
  }
});
