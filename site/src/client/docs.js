// 文档页: 本页目录跟随滚动, 窄屏目录树开合, 当前篇在目录树里滚到可见
const toc = document.querySelector("[data-toc]");
const prose = document.querySelector("[data-prose]");
if (prose) {
  const links = toc ? [...toc.querySelectorAll("[data-toc-link]")] : [];
  const heads = links.map((a) => document.getElementById(a.dataset.tocLink)).filter(Boolean);
  let active = "";
  const spy = () => {
    let cur = heads[0];
    for (const h of heads) {
      if (h.getBoundingClientRect().top < 140) cur = h;
      else break;
    }
    if (innerHeight + scrollY >= document.documentElement.scrollHeight - 4) cur = heads.at(-1);
    if (!cur || cur.id === active) return;
    active = cur.id;
    links.forEach((a) => a.classList.toggle("on", a.dataset.tocLink === active));
  };
  let raf = 0;
  addEventListener("scroll", () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(spy);
  }, { passive: true });
  spy();
  const t = document.querySelector("[data-tree-toggle]");
  const tree = document.querySelector("[data-tree]");
  t?.addEventListener("click", () => {
    const open = !tree.classList.contains("open");
    tree.classList.toggle("open", open);
    t.setAttribute("aria-expanded", String(open));
  });
  const on = tree?.querySelector("a.on");
  if (on) tree.scrollTop = on.offsetTop - tree.clientHeight / 2;
  if (location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
  document.querySelector("[data-totop-link]")?.addEventListener("click", (e) => {
    e.preventDefault();
    scrollTo({ top: 0, behavior: window.HX.reduce ? "auto" : "smooth" });
  });
}

// 能力页的分组导航: 当前分组跟随滚动, 横向滚到可见
const spyNav = document.querySelector("[data-spy]");
if (spyNav) {
  const links = [...spyNav.querySelectorAll("[data-spy-link]")];
  const secs = [...document.querySelectorAll("[data-spy-sec]")];
  const row = spyNav.querySelector(".ftoc-l");
  let cur = "";
  const spy = () => {
    let hit = null;
    for (const s of secs) if (s.getBoundingClientRect().top < 160) hit = s;
    const id = hit?.id ?? "";
    if (id === cur) return;
    cur = id;
    links.forEach((a) => a.classList.toggle("on", a.dataset.spyLink === id));
    const on = links.find((a) => a.dataset.spyLink === id);
    if (on) row.scrollTo({ left: on.offsetLeft - row.clientWidth / 2 + on.clientWidth / 2, behavior: window.HX.reduce ? "auto" : "smooth" });
  };
  addEventListener("scroll", () => requestAnimationFrame(spy), { passive: true });
  spy();
}
