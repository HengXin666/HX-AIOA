// 视图状态放 iframe 自己的地址: #/subject/<id> 是详情, 其余是主页; 前进后退与刷新都认它。
// 切换时用 View Transitions 让点中的海报飞到详情封面 (浏览器不支持或减弱动效时直接切)。
import { createContext, useContext, useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { posterVt } from "./Poster";

export type Route = { view: "home" } | { view: "subject"; id: number };

const SUBJECT_RE = /^#\/subject\/(\d+)$/;

export function parseRoute(hash = location.hash): Route {
  const m = hash.match(SUBJECT_RE);
  return m ? { view: "subject", id: Number(m[1]) } : { view: "home" };
}

type VtDoc = Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } };
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// 主页滚动位置与点开的那张海报, 返回时用
let homeScroll = 0;
let lastPoster: { id: number; el: HTMLElement } | null = null;
// 详情是从主页点进来的 (历史里有主页那一条), 返回就 history.back()
let pushed = false;
if ("scrollRestoration" in history) history.scrollRestoration = "manual";

function transition(update: () => void, named: HTMLElement | null, name: string) {
  const doc = document as VtDoc;
  if (!doc.startViewTransition || reduced()) {
    flushSync(update);
    return;
  }
  if (named) named.style.viewTransitionName = name;
  const t = doc.startViewTransition(() => {
    if (named) named.style.viewTransitionName = "";
    flushSync(update);
  });
  void t.finished.finally(() => {
    for (const el of document.querySelectorAll<HTMLElement>("[data-vt-temp]")) {
      el.style.viewTransitionName = "";
      delete el.dataset.vtTemp;
    }
  });
}

export function useRoute(): [Route, (r: Route) => void] {
  const [route, setRoute] = useState(parseRoute);
  useEffect(() => {
    const onPop = () => {
      pushed = false;
      const next = parseRoute();
      if (next.view === "home") backToHome(setRoute, next);
      else setRoute(next);
    };
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);
  return [route, setRoute];
}

function posterOf(el: HTMLElement) {
  return el.querySelector<HTMLElement>('[data-kit="poster"]') ?? el;
}

export function openSubject(id: number, el: HTMLElement | null, setRoute: (r: Route) => void) {
  homeScroll = scrollY;
  const poster = el ? posterOf(el) : null;
  lastPoster = poster ? { id, el: poster } : null;
  history.pushState(null, "", `#/subject/${id}`);
  pushed = true;
  transition(() => {
    setRoute({ view: "subject", id });
    scrollTo(0, 0);
  }, poster, posterVt(id));
}

function backToHome(setRoute: (r: Route) => void, next: Route) {
  const back = lastPoster;
  const cover = document.querySelector<HTMLElement>('[data-detail-cover] [data-kit="poster"]');
  transition(() => {
    setRoute(next);
    scrollTo(0, homeScroll);
    if (back?.el.isConnected) {
      back.el.style.viewTransitionName = posterVt(back.id);
      back.el.dataset.vtTemp = "1";
    }
  }, cover, back ? posterVt(back.id) : "");
}

export function goHome(setRoute: (r: Route) => void) {
  if (pushed) {
    history.back();
    return;
  }
  // 直接打开的详情 (刷新或深链接): 把这一条换成主页
  history.replaceState(null, "", location.pathname + location.search);
  backToHome(setRoute, { view: "home" });
}

export const OpenCtx = createContext<(id: number, el: HTMLElement | null) => void>(() => {});
export const useOpen = () => useContext(OpenCtx);
