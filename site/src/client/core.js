// 全站交互: 导航 (滚动底边, 下拉键盘, 手机菜单), 复制 1.5 秒复原 (同 KitCopy), 滚动显现, FAQ 高度动效, 回到顶部
const COPIED_MS = 1500;
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const nav = document.getElementById("nav");
const burger = nav.querySelector("[data-burger]");
const setMenu = (open) => {
  nav.classList.toggle("open", open);
  burger.setAttribute("aria-expanded", String(open));
  burger.setAttribute("aria-label", open ? "关闭菜单" : "打开菜单");
  document.body.classList.toggle("lock", open);
};
burger.addEventListener("click", () => setMenu(!nav.classList.contains("open")));
nav.querySelectorAll(".links a").forEach((a) => a.addEventListener("click", () => setMenu(false)));

const dds = [...nav.querySelectorAll(".dd")];
const setDd = (dd, open) => {
  dd.classList.toggle("open", open);
  dd.querySelector("button").setAttribute("aria-expanded", String(open));
};
const hover = matchMedia("(hover: hover) and (min-width: 961px)");
dds.forEach((dd) => {
  const b = dd.querySelector("button");
  const items = () => [...dd.querySelectorAll(".mi")];
  let t = 0;
  dd.addEventListener("mouseenter", () => {
    clearTimeout(t);
    if (hover.matches) setDd(dd, true);
  });
  dd.addEventListener("mouseleave", () => {
    if (hover.matches) t = setTimeout(() => setDd(dd, false), 120);
  });
  // 悬停设备上鼠标点击只会打开 (悬停已打开时不被点回去); 键盘 Enter 的 click detail 为 0, 照常开合
  b.addEventListener("click", (e) => setDd(dd, hover.matches && e.detail > 0 ? true : !dd.classList.contains("open")));
  b.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setDd(dd, true);
      items()[0]?.focus();
    }
  });
  dd.addEventListener("keydown", (e) => {
    const list = items();
    const i = list.indexOf(document.activeElement);
    if (e.key === "Escape") {
      e.stopPropagation();
      setDd(dd, false);
      b.focus();
    } else if (i >= 0 && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      list[(i + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length].focus();
    }
  });
  dd.addEventListener("focusout", (e) => !dd.contains(e.relatedTarget) && setDd(dd, false));
});
document.addEventListener("click", (e) => dds.forEach((dd) => !dd.contains(e.target) && setDd(dd, false)));
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (nav.classList.contains("open")) {
    setMenu(false);
    burger.focus();
  }
  dds.forEach((dd) => setDd(dd, false));
});

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const t = document.createElement("textarea");
    t.value = text;
    document.body.append(t);
    t.select();
    document.execCommand("copy");
    t.remove();
  }
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-copy]");
  if (!b) return;
  const label = b.querySelector("span");
  b.dataset.label ??= label ? label.textContent : "";
  await copyText(b.dataset.copy);
  b.classList.add("done");
  if (label) label.textContent = "已复制";
  clearTimeout(b._t);
  b._t = setTimeout(() => {
    b.classList.remove("done");
    if (label) label.textContent = b.dataset.label;
  }, COPIED_MS);
});

const io = "IntersectionObserver" in window && !reduce
  ? new IntersectionObserver((es) => es.forEach((en) => {
      if (en.isIntersecting) {
        en.target.classList.add("in");
        io.unobserve(en.target);
      }
    }), { rootMargin: "0px 0px -8% 0px" })
  : null;
document.querySelectorAll(".reveal").forEach((el) => (io ? io.observe(el) : el.classList.add("in")));

document.querySelectorAll(".faq details").forEach((d) => {
  const s = d.querySelector("summary");
  const body = d.querySelector(".a");
  s.addEventListener("click", (e) => {
    if (reduce || !body.animate) return;
    e.preventDefault();
    const opening = !d.open;
    if (opening) d.open = true;
    d.classList.toggle("opening", opening);
    const h = body.scrollHeight;
    const a = body.animate(opening ? [{ height: "0px", opacity: 0 }, { height: `${h}px`, opacity: 1 }] : [{ height: `${h}px`, opacity: 1 }, { height: "0px", opacity: 0 }], { duration: 260, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
    a.onfinish = () => {
      if (!opening) d.open = false;
    };
  });
});

const top = document.querySelector("[data-totop]");
const onScroll = () => {
  nav.classList.toggle("scrolled", scrollY > 8);
  top.classList.toggle("show", scrollY > innerHeight);
};
addEventListener("scroll", onScroll, { passive: true });
onScroll();
top.addEventListener("click", () => scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" }));

window.HX = { reduce, copyText, base: document.body.dataset.base };
