// 贡献者页: 人 / Agent 页签, 搜索, 显示全部; 带锚点打开时先展开再定位
const grid = document.querySelector("[data-cb-grid]");
if (grid) {
  const cards = [...grid.querySelectorAll("[data-item]")];
  const input = document.querySelector("[data-cb-search]");
  const tabs = [...document.querySelectorAll("[data-kind-tab]")];
  const more = document.querySelector("[data-cb-more]");
  const empty = document.querySelector("[data-cb-empty]");
  let kind = "";
  const apply = () => {
    const q = input.value.trim().toLowerCase();
    const filtering = !!(kind || q);
    let shown = 0;
    cards.forEach((c) => {
      const ok = (!kind || c.dataset.kind === kind) && (!q || c.dataset.text.includes(q));
      c.hidden = !ok;
      if (ok) shown++;
    });
    grid.classList.toggle("all", filtering || grid.classList.contains("expanded"));
    if (more) more.parentElement.hidden = filtering || grid.classList.contains("expanded");
    tabs.forEach((t) => t.setAttribute("aria-selected", String(t.dataset.kindTab === kind)));
    empty.hidden = shown > 0;
  };
  tabs.forEach((t) => t.addEventListener("click", () => {
    kind = t.dataset.kindTab;
    apply();
  }));
  input.addEventListener("input", apply);
  document.querySelector("[data-cb-clear]").addEventListener("click", () => {
    kind = "";
    input.value = "";
    apply();
  });
  more?.addEventListener("click", () => {
    grid.classList.add("expanded");
    apply();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName)) {
      e.preventDefault();
      input.focus();
    }
  });
  const hit = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
  if (hit && grid.contains(hit)) {
    grid.classList.add("expanded");
    apply();
    hit.classList.add("hit");
    hit.scrollIntoView({ block: "center" });
  } else apply();
}
