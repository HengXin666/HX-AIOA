// 更新日志: 端 / 功能区筛选 (写进查询串, 刷新与分享都保留), 计数跟着另一项筛选变, 版本轨道跟随滚动, 展开折叠
const box = document.querySelector("[data-cl-filter]");
if (box) {
  const { reduce } = window.HX;
  const versions = [...document.querySelectorAll("[data-version]")];
  const items = [...document.querySelectorAll("[data-version] [data-item]")];
  const empty = document.querySelector("[data-cl-empty]");
  const cChips = [...box.querySelectorAll("[data-client-chip]")];
  const aChips = [...box.querySelectorAll("[data-area-chip]")];
  const q = new URLSearchParams(location.search);
  let client = q.get("client") ?? "";
  let area = q.get("area") ?? "";
  if (!cChips.some((x) => x.dataset.clientChip === client)) client = "";
  if (!aChips.some((x) => x.dataset.areaChip === area)) area = "";
  const okC = (it, c) => !c || !it.dataset.client || it.dataset.client === c;
  const okA = (it, a) => !a || it.dataset.area === a;

  const apply = (push) => {
    const filtering = !!(client || area);
    let shown = 0;
    items.forEach((it) => {
      const ok = okC(it, client) && okA(it, area);
      it.hidden = !ok;
      if (ok) shown++;
    });
    versions.forEach((v) => {
      let n = 0;
      v.querySelectorAll("[data-group]").forEach((g) => {
        const k = g.querySelectorAll("[data-item]:not([hidden])").length;
        g.hidden = k === 0;
        g.querySelector("[data-gcount]").textContent = k;
        n += k;
      });
      v.hidden = n === 0;
      v.querySelector("[data-vcount]").textContent = n;
      const body = v.querySelector("[data-body]");
      const more = v.querySelector("[data-unfold]");
      if (filtering) body.classList.remove("folded");
      else if (more && !more.dataset.open) body.classList.add("folded");
      if (more) more.hidden = filtering || !!more.dataset.open;
      document.querySelector(`[data-rail="${v.id}"]`)?.toggleAttribute("hidden", n === 0);
    });
    cChips.forEach((ch) => {
      const k = ch.dataset.clientChip;
      ch.setAttribute("aria-pressed", String(k === client));
      ch.querySelector("[data-n]").textContent = items.filter((it) => okC(it, k) && okA(it, area)).length;
    });
    aChips.forEach((ch) => {
      const k = ch.dataset.areaChip;
      ch.setAttribute("aria-pressed", String(k === area));
      const n = ch.querySelector("[data-n]");
      const cnt = items.filter((it) => okC(it, client) && okA(it, k)).length;
      if (n) n.textContent = cnt;
      ch.classList.toggle("zero", !!k && cnt === 0);
    });
    empty.hidden = shown > 0;
    document.querySelector(".cl-main").classList.remove("flash");
    void document.querySelector(".cl-main").offsetWidth;
    if (!reduce && push) document.querySelector(".cl-main").classList.add("flash");
    if (push) {
      const u = new URL(location.href);
      client ? u.searchParams.set("client", client) : u.searchParams.delete("client");
      area ? u.searchParams.set("area", area) : u.searchParams.delete("area");
      history.replaceState(null, "", u);
    }
    spy();
  };
  cChips.forEach((ch) => ch.addEventListener("click", () => {
    client = ch.dataset.clientChip;
    apply(true);
  }));
  aChips.forEach((ch) => ch.addEventListener("click", () => {
    area = ch.dataset.areaChip === area ? "" : ch.dataset.areaChip;
    apply(true);
  }));
  document.querySelector("[data-cl-clear]").addEventListener("click", () => {
    client = "";
    area = "";
    apply(true);
  });
  document.querySelectorAll("[data-unfold]").forEach((b) => b.addEventListener("click", () => {
    b.dataset.open = "1";
    b.hidden = true;
    b.closest("[data-version]").querySelector("[data-body]").classList.remove("folded");
  }));

  // 轨道: 当前版本 = 视口上沿以下第一个可见版本; 轨道自己滚到让它露出来
  const list = document.querySelector("[data-rail-list]");
  const links = [...document.querySelectorAll("[data-rail]")];
  let active = "";
  function spy() {
    const y = 120;
    let cur = versions.find((v) => !v.hidden);
    for (const v of versions) {
      if (v.hidden) continue;
      if (v.getBoundingClientRect().top - y <= 0) cur = v;
      else break;
    }
    if (!cur || cur.id === active) return;
    active = cur.id;
    links.forEach((a) => a.classList.toggle("on", a.dataset.rail === active));
    const on = links.find((a) => a.dataset.rail === active);
    if (on && list.scrollHeight > list.clientHeight) {
      const top = on.offsetTop - list.clientHeight / 2;
      list.scrollTo({ top, behavior: reduce ? "auto" : "smooth" });
    }
  }
  let raf = 0;
  addEventListener("scroll", () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(spy);
  }, { passive: true });
  apply(false);
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
}
