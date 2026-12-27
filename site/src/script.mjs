// 全站交互 (#2220): 原生 JS, 零依赖; 下拉键盘, 手机菜单, 复制复原 (同 KitCopy 1.5 秒), 筛选 + 搜索, FAQ 动效, 导航底边, 回到顶部
const COPIED_MS = 1500;

function client(COPIED_MS) {
  const nav = document.getElementById("nav");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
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
  const hover = matchMedia("(hover: hover) and (min-width: 901px)");
  dds.forEach((dd) => {
    const b = dd.querySelector("button");
    const items = () => [...dd.querySelectorAll(".mi")];
    dd.addEventListener("mouseenter", () => hover.matches && setDd(dd, true));
    dd.addEventListener("mouseleave", () => hover.matches && setDd(dd, false));
    b.addEventListener("click", () => setDd(dd, !dd.classList.contains("open")));
    b.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        setDd(dd, true);
        items()[0]?.focus();
      }
    });
    dd.addEventListener("keydown", (e) => {
      const list = items();
      const i = list.indexOf(document.activeElement);
      if (e.key === "Escape") {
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

  document.querySelectorAll("[data-copy]").forEach((b) => {
    const label = b.querySelector("span");
    const text = label ? label.textContent : "";
    let timer = 0;
    b.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(b.dataset.copy);
      } catch {
        const t = document.createElement("textarea");
        t.value = b.dataset.copy;
        document.body.append(t);
        t.select();
        document.execCommand("copy");
        t.remove();
      }
      b.classList.add("done");
      if (label) label.textContent = "已复制";
      clearTimeout(timer);
      timer = setTimeout(() => {
        b.classList.remove("done");
        if (label) label.textContent = text;
      }, COPIED_MS);
    });
  });

  document.querySelectorAll("[data-filter]").forEach((box) => {
    const scope = document.getElementById(box.dataset.filter);
    const chips = [...box.querySelectorAll("[data-chip]")];
    const input = box.querySelector("[data-search]");
    const empty = scope.querySelector("[data-empty]");
    const items = [...scope.querySelectorAll("[data-item]")];
    let tag = "";
    const apply = () => {
      const q = (input?.value || "").trim().toLowerCase();
      let shown = 0;
      items.forEach((it) => {
        const ok = (!tag || it.dataset.tags.split(" ").includes(tag)) && (!q || it.dataset.text.includes(q));
        it.hidden = !ok;
        shown += ok ? 1 : 0;
      });
      chips.forEach((c) => c.setAttribute("aria-pressed", String(c.dataset.chip === tag)));
      if (empty) empty.hidden = shown > 0;
    };
    chips.forEach((c) => c.addEventListener("click", () => {
      tag = c.dataset.chip === tag ? "" : c.dataset.chip;
      apply();
    }));
    input?.addEventListener("input", apply);
    empty?.querySelector("button")?.addEventListener("click", () => {
      tag = "";
      if (input) input.value = "";
      apply();
    });
    apply();
  });

  document.querySelectorAll(".faq details").forEach((d) => {
    const s = d.querySelector("summary");
    const body = d.querySelector("p");
    s.addEventListener("click", (e) => {
      if (reduce) return;
      e.preventDefault();
      const opening = !d.open;
      if (opening) d.open = true;
      const h = body.scrollHeight;
      const a = body.animate(opening ? [{ height: "0px", opacity: 0 }, { height: `${h}px`, opacity: 1 }] : [{ height: `${h}px`, opacity: 1 }, { height: "0px", opacity: 0 }], { duration: 250, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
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
}

export const SCRIPT = `<script>(${client.toString()})(${COPIED_MS});</script>`;
