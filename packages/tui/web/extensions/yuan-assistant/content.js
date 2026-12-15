(function () {
  if (window.top !== window) return;
  if (document.getElementById("__yuan_bubble")) return;

  const bubble = document.createElement("div");
  bubble.id = "__yuan_bubble";
  bubble.textContent = "元";
  bubble.style.display = "none";
  document.documentElement.appendChild(bubble);

  let lastText = "";

  function hide() {
    bubble.style.display = "none";
  }

  function place(rect) {
    const top = Math.min(window.innerHeight - 56, rect.bottom + 10);
    const left = Math.min(window.innerWidth - 56, Math.max(8, rect.left));
    bubble.style.top = top + "px";
    bubble.style.left = left + "px";
  }

  document.addEventListener("mouseup", function () {
    setTimeout(function () {
      const sel = window.getSelection();
      const text = sel ? String(sel).trim() : "";
      if (!text) { hide(); return; }
      lastText = text.slice(0, 4000);
      let rect = null;
      try { rect = sel.getRangeAt(0).getBoundingClientRect(); } catch (e) {}
      place(rect || { bottom: 80, left: 24 });
      bubble.style.display = "flex";
    }, 10);
  });

  document.addEventListener("mousedown", function (e) {
    if (e.target !== bubble) hide();
  });

  bubble.addEventListener("click", function (e) {
    e.stopPropagation();
    if (!lastText) return;
    hide();
    try {
      chrome.runtime.sendMessage({ type: "ask", text: "解释或处理这段内容：\n" + lastText });
    } catch (err) {}
  });
})();
