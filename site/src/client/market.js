// 插件市场: 分类页签, 搜索, 排序 (位置变化用 FLIP 过渡), 筛选写进查询串; 按 / 聚焦搜索框
const grid = document.querySelector("[data-mk-grid]");
if (grid) {
  const { reduce } = window.HX;
  const cards = [...grid.querySelectorAll("[data-item]")];
  const input = document.querySelector("[data-mk-search]");
  const tabs = [...document.querySelectorAll("[data-cat]")];
  const sorts = [...document.querySelectorAll("[data-sort]")];
  const empty = document.querySelector("[data-mk-empty]");
  const q0 = new URLSearchParams(location.search);
  let cat = tabs.some((t) => t.dataset.cat === q0.get("cat")) ? q0.get("cat") : "";
  let sort = sorts.some((s) => s.dataset.sort === q0.get("sort")) ? q0.get("sort") : "rec";
  input.value = q0.get("q") ?? "";
  const cmp = {
    rec: (a, b) => a.dataset.order - b.dataset.order,
    updated: (a, b) => (b.dataset.updated || "").localeCompare(a.dataset.updated || "") || a.dataset.order - b.dataset.order,
    name: (a, b) => a.dataset.name.localeCompare(b.dataset.name, "zh-CN"),
  };
  const apply = (push) => {
    const first = new Map(cards.map((c) => [c, c.getBoundingClientRect()]));
    const q = input.value.trim().toLowerCase();
    let shown = 0;
    cards.forEach((c) => {
      const ok = (!cat || c.dataset.cats.split("|").includes(cat)) && (!q || q.split(/\s+/).every((w) => c.dataset.text.includes(w)));
      c.hidden = !ok;
      if (ok) shown++;
    });
    [...cards].sort(cmp[sort]).forEach((c) => grid.append(c));
    tabs.forEach((t) => t.setAttribute("aria-selected", String(t.dataset.cat === cat)));
    sorts.forEach((s) => s.setAttribute("aria-pressed", String(s.dataset.sort === sort)));
    empty.hidden = shown > 0;
    if (!reduce) {
      cards.forEach((c) => {
        if (c.hidden) return;
        const a = first.get(c);
        const b = c.getBoundingClientRect();
        if (!a.width) return c.animate([{ opacity: 0, transform: "scale(0.96)" }, { opacity: 1, transform: "none" }], { duration: 220, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
        const dx = a.left - b.left;
        const dy = a.top - b.top;
        if (dx || dy) c.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: 300, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
      });
    }
    if (push) {
      const u = new URL(location.href);
      const set = (k, v, def) => (v && v !== def ? u.searchParams.set(k, v) : u.searchParams.delete(k));
      set("cat", cat, "");
      set("sort", sort, "rec");
      set("q", input.value.trim(), "");
      history.replaceState(null, "", u);
    }
  };
  tabs.forEach((t) => t.addEventListener("click", () => {
    cat = t.dataset.cat;
    apply(true);
  }));
  sorts.forEach((s) => s.addEventListener("click", () => {
    sort = s.dataset.sort;
    apply(true);
  }));
  let timer = 0;
  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => apply(true), 120);
  });
  document.querySelector("[data-mk-clear]").addEventListener("click", () => {
    cat = "";
    input.value = "";
    apply(true);
    input.focus();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName)) {
      e.preventDefault();
      input.focus();
    }
  });
  apply(false);
}
