// 首页演示: 工作流确认卡的状态机 (等确认 -> 已继续 / 已停止), 手机推送轮播, 工具页签 (键盘, 自动轮换), 插件横滑
const { reduce } = window.HX;
const TOAST_MS = 2000;

const demo = document.querySelector("[data-demo]");
if (demo) {
  const card = demo.querySelector("[data-fcard]");
  const state = card.querySelector("[data-fstate]");
  const line = card.querySelector("[data-fline]");
  const acts = card.querySelector("[data-facts]");
  const next = demo.querySelector("[data-next]");
  const toast = demo.querySelector("[data-toast]");
  const reset = demo.querySelector("[data-demo-reset]");
  const side = demo.querySelector('.ds-row.on .dot');
  const initial = { state: state.outerHTML, line: line.textContent };
  let timers = [];
  const later = (fn, ms) => timers.push(setTimeout(fn, reduce ? 0 : ms));
  const say = (t) => {
    toast.textContent = t;
    toast.classList.add("show");
    later(() => toast.classList.remove("show"), TOAST_MS);
  };
  const setBadge = (cls, text, live) => {
    const b = card.querySelector("[data-fstate]");
    b.className = `badge ${cls}`;
    b.innerHTML = `${live ? '<i class="live"></i>' : ""}<span>${text}</span>`;
  };
  const act = (a) => {
    if (demo.dataset.demoState !== "wait") return;
    demo.dataset.demoState = a === "continue" ? "continued" : "stopped";
    acts.hidden = true;
    if (a === "continue") {
      setBadge("ok", "已继续");
      line.textContent = "恒心 点了继续";
      say("已继续, 工作流往下走");
      side.className = "dot run";
      later(() => {
        next.hidden = false;
        later(() => next.querySelector(".bar i").classList.add("go"), 60);
      }, 600);
      later(() => {
        next.querySelector(".tr-s").hidden = true;
        next.querySelector(".tr-d").hidden = false;
        side.className = "dot idle";
        reset.hidden = false;
      }, 3400);
    } else {
      setBadge("mute", "已停止");
      line.textContent = "恒心 停止了这次运行";
      say("已停止这次运行");
      side.className = "dot idle";
      later(() => (reset.hidden = false), 900);
    }
  };
  demo.addEventListener("click", (e) => {
    const b = e.target.closest("[data-demo-act]");
    if (b) act(b.dataset.demoAct);
  });
  reset.addEventListener("click", () => {
    timers.forEach(clearTimeout);
    timers = [];
    demo.dataset.demoState = "wait";
    card.querySelector("[data-fstate]").outerHTML = initial.state;
    line.textContent = initial.line;
    acts.hidden = false;
    next.hidden = true;
    next.querySelector(".bar i").classList.remove("go");
    next.querySelector(".tr-s").hidden = false;
    next.querySelector(".tr-d").hidden = true;
    side.className = "dot wait";
    reset.hidden = true;
    toast.classList.remove("show");
  });
  // 演示在视口里时 Enter = 继续, Esc = 停止; 焦点在输入框或别的按钮上时不抢
  let visible = false;
  new IntersectionObserver(([en]) => (visible = en.intersectionRatio > 0.4), { threshold: [0, 0.4, 1] }).observe(demo);
  document.addEventListener("keydown", (e) => {
    if (!visible || demo.dataset.demoState !== "wait") return;
    const t = document.activeElement;
    if (t && t !== document.body && !demo.contains(t)) return;
    if (e.key === "Enter") {
      e.preventDefault();
      act("continue");
    } else if (e.key === "Escape") act("stop");
  });
}

// 手机锁屏的推送一条条进来, 循环
document.querySelectorAll("[data-push-cycle]").forEach((stack) => {
  const items = [...stack.children];
  stack.classList.add("js");
  if (reduce) return items.forEach((x) => x.classList.add("on"));
  let n = 0;
  const step = () => {
    if (n === items.length) {
      items.forEach((x) => x.classList.remove("on"));
      n = 0;
      return setTimeout(step, 700);
    }
    items[n++].classList.add("on");
    setTimeout(step, n === items.length ? 3600 : 1300);
  };
  new IntersectionObserver(([en], o) => {
    if (en.isIntersecting) {
      o.disconnect();
      step();
    }
  }).observe(stack);
});

// 页签: 方向键切换, 自动轮换 (悬停 / 聚焦时暂停, 减弱动效时不轮换); 宽屏五格同时显示, 不轮换
const wide = matchMedia("(min-width: 961px)");
document.querySelectorAll("[data-tabs]").forEach((box) => {
  const bento = () => wide.matches && !!box.closest(".tools");
  const tabs = [...box.querySelectorAll('[role="tab"]')];
  const AUTO = Number(box.dataset.auto) || 0;
  let timer = 0;
  let cur = 0;
  const show = (i, focus) => {
    cur = (i + tabs.length) % tabs.length;
    tabs.forEach((t, k) => {
      const on = k === cur;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
    });
    if (focus) tabs[cur].focus();
    typeTerm(document.getElementById(tabs[cur].getAttribute("aria-controls")));
    arm();
  };
  const arm = () => {
    clearTimeout(timer);
    if (!AUTO || reduce || bento() || box.classList.contains("paused") || !box.classList.contains("auto")) return;
    timer = setTimeout(() => show(cur + 1), AUTO);
  };
  box.style.setProperty("--auto", `${AUTO}ms`);
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => {
      box.dataset.started = "1";
      box.classList.remove("auto");
      show(i);
    });
    t.addEventListener("keydown", (e) => {
      const d = { ArrowRight: 1, ArrowLeft: -1, Home: -cur, End: tabs.length - 1 - cur }[e.key];
      if (d === undefined) return;
      e.preventDefault();
      box.classList.remove("auto");
      show(cur + d, true);
    });
  });
  const pause = (on) => {
    box.classList.toggle("paused", on);
    arm();
  };
  box.addEventListener("mouseenter", () => pause(true));
  box.addEventListener("mouseleave", () => pause(false));
  box.addEventListener("focusin", () => pause(true));
  box.addEventListener("focusout", (e) => !box.contains(e.relatedTarget) && pause(false));
  // 地址带某个面板里的锚点 (如 /download/#cli) 时切到那个页签
  const fromHash = () => {
    const el = location.hash ? document.getElementById(decodeURIComponent(location.hash.slice(1))) : null;
    const p = el?.closest('[role="tabpanel"]');
    const k = p ? tabs.findIndex((t) => t.getAttribute("aria-controls") === p.id) : -1;
    if (k >= 0) {
      box.dataset.started = "1";
      box.classList.remove("auto");
      show(k);
      box.scrollIntoView({ block: "start" });
    }
  };
  addEventListener("hashchange", fromHash);
  fromHash();
  new IntersectionObserver(([en]) => {
    if (en.isIntersecting && bento()) box.querySelectorAll('[role="tabpanel"]').forEach(typeTerm);
    if (en.isIntersecting && AUTO && !reduce) {
      if (!box.dataset.started) {
        box.dataset.started = "1";
        box.classList.add("auto");
      }
      arm();
    } else clearTimeout(timer);
  }, { threshold: 0.35 }).observe(box);
});

// 终端面板: 第一次露面时逐字打出来
function typeTerm(panel) {
  const pre = panel?.querySelector("[data-type]");
  if (!pre || pre.dataset.done || reduce) return;
  pre.dataset.done = "1";
  const caret = pre.querySelector(".caret-b");
  const full = pre.firstChild.textContent;
  pre.firstChild.textContent = "";
  let i = 0;
  const tick = () => {
    pre.firstChild.textContent = full.slice(0, i);
    i += full[i] === "\n" ? 1 : 2;
    if (i <= full.length + 1) setTimeout(tick, full[i - 1] === "\n" ? 180 : 18);
  };
  caret.before(pre.firstChild);
  tick();
}

document.querySelectorAll("[data-strip]").forEach((b) => {
  const track = b.closest("section").querySelector("[data-strip-track]");
  b.addEventListener("click", () => track.scrollBy({ left: Number(b.dataset.strip) * track.clientWidth * 0.9, behavior: reduce ? "auto" : "smooth" }));
});
