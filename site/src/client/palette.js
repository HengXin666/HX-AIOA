// ⌘K 面板: Ctrl / ⌘ + K 打开, 搜页面, 文档标题, 章节与正文 (正文命中给片段并标亮), ↑↓ 选择, Enter 打开, Esc 关
const pal = document.querySelector("[data-palette]");
if (pal) {
  const { base, reduce } = window.HX;
  const input = pal.querySelector("[data-palette-input]");
  const box = pal.querySelector("[data-palette-results]");
  const defaults = box.innerHTML;
  const MAX = 24;
  const SNIP = 36;
  const icDoc = pal.querySelector("[data-ic-doc]").innerHTML;
  const icH = pal.querySelector("[data-ic-h]").innerHTML;
  let index = null;
  let loading = null;
  let sel = 0;
  let last = null;
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const load = () => (loading ??= fetch(`${base}assets/search.json`).then((r) => r.json()).then((j) => (index = j)).catch(() => (index = [])));
  const mark = (text, words) => {
    let out = esc(text);
    for (const w of words) if (w) out = out.replace(new RegExp(esc(w).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), (m) => `<mark>${m}</mark>`);
    return out;
  };
  const items = () => [...box.querySelectorAll(".pal-i")];
  const pick = (i) => {
    const list = items();
    if (!list.length) return;
    sel = (i + list.length) % list.length;
    list.forEach((x, k) => x.setAttribute("aria-selected", String(k === sel)));
    list[sel].scrollIntoView({ block: "nearest" });
  };
  const search = () => {
    const q = input.value.trim().toLowerCase();
    if (!q) {
      box.innerHTML = defaults;
      return pick(0);
    }
    if (!index) {
      box.innerHTML = '<div class="pal-e">正在加载索引…</div>';
      return load().then(search);
    }
    const words = q.split(/\s+/);
    const has = (s) => words.every((w) => s.toLowerCase().includes(w));
    const res = [];
    for (const d of index) {
      if (has(d.t)) res.push({ s: 3, u: d.u, t: d.t, g: `文档 · ${d.g}` });
      for (const [id, h] of d.h) if (has(h)) res.push({ s: 2, u: `${d.u}#${id}`, t: h, g: d.t });
      if (!has(d.t) && has(d.b)) {
        const i = d.b.toLowerCase().indexOf(words[0]);
        const snip = (i > SNIP ? "…" : "") + d.b.slice(Math.max(0, i - SNIP), i + SNIP * 2) + "…";
        res.push({ s: 1, u: d.u, t: d.t, g: "正文", snip });
      }
    }
    res.sort((a, b) => b.s - a.s);
    const pages = [...new DOMParser().parseFromString(defaults, "text/html").querySelectorAll(".pal-i")].filter((a) => has(a.textContent)).map((a) => a.outerHTML).join("");
    const html = res.slice(0, MAX).map((r) => `<a class="pal-i" role="option" href="${base}${r.u}">${r.s === 2 ? icH : icDoc}<span class="pal-t">${mark(r.t, words)}${r.snip ? `<span class="pal-s">${mark(r.snip, words)}</span>` : ""}</span><span class="pal-g">${esc(r.g)}</span></a>`).join("");
    box.innerHTML = pages + html || `<div class="pal-e">没有找到 "${esc(input.value.trim())}"</div>`;
    pick(0);
  };
  const open = (q = "") => {
    last = document.activeElement;
    pal.hidden = false;
    document.body.classList.add("lock");
    requestAnimationFrame(() => pal.classList.add("on"));
    input.value = q;
    load();
    search();
    input.focus();
  };
  const close = () => {
    pal.classList.remove("on");
    document.body.classList.remove("lock");
    setTimeout(() => (pal.hidden = true), reduce ? 0 : 160);
    last?.focus?.();
  };
  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      pal.hidden ? open() : close();
    }
  });
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-palette-open]");
    if (b) {
      e.preventDefault();
      open(b.dataset.q ?? "");
    }
  });
  pal.querySelector("[data-palette-close]").addEventListener("click", close);
  let t = 0;
  input.addEventListener("input", () => {
    clearTimeout(t);
    t = setTimeout(search, 60);
  });
  pal.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      close();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      pick(sel + (e.key === "ArrowDown" ? 1 : -1));
    } else if (e.key === "Enter") {
      const a = items()[sel];
      if (a) {
        e.preventDefault();
        location.href = a.href;
        if (a.pathname === location.pathname) close();
      }
    } else if (e.key === "Tab") {
      e.preventDefault();
      input.focus();
    }
  });
  box.addEventListener("mousemove", (e) => {
    const a = e.target.closest(".pal-i");
    if (a) pick(items().indexOf(a));
  });
}
