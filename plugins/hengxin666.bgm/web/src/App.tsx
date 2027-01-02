// 入口组件: 连上宿主 (SDK), 路由 (主页 / 详情), 主页常驻只藏不卸, 返回时状态与滚动都在。
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@hx/ui/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyTitle } from "@hx/ui/ui/empty";
import { Spin } from "@hx/ui/ui/spin";
import { connect, type FrameApi } from "@hx-aioa/frame-sdk";
import { bindFrame, watchChanged } from "./data";
import { Home } from "./Home";
import { Detail } from "./Detail";
import { OpenCtx, goHome, openSubject, useRoute } from "./nav";

// 开发时 StrictMode 会把 effect 跑两遍, 连接只做一次
let boot: Promise<FrameApi> | null = null;
// 只在宿主的 iframe 里能用: 单独打开没人回 init, 直接说清楚
const standalone = window.parent === window;

const layout = new URLSearchParams(location.search).get("layout") === "tabs" ? "tabs" : "board";

export function App() {
  const [frame, setFrame] = useState<FrameApi | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [route, setRoute] = useRoute();

  const start = useCallback(() => {
    if (standalone) return setError("请在 AIOA 里打开番剧记录 (本地看效果用 ?mock=frame&plugin=hengxin666.bgm)");
    setError(null);
    boot ??= connect();
    boot.then(
      (f) => {
        bindFrame(f);
        setFrame(f);
      },
      (e: unknown) => {
        boot = null;
        setError(e instanceof Error ? e.message : String(e));
      },
    );
  }, []);
  useEffect(start, [start]);
  useEffect(() => (frame ? watchChanged(() => {}) : undefined), [frame]);

  const open = useCallback((id: number, el: HTMLElement | null) => openSubject(id, el, setRoute), [setRoute]);
  const back = useCallback(() => goHome(setRoute), [setRoute]);
  const home = useMemo(() => <Home layout={layout} />, []);

  if (error)
    return (
      <Empty size="page">
        <EmptyTitle>番剧记录没打开</EmptyTitle>
        <EmptyDescription>{error}</EmptyDescription>
        <EmptyContent>
          <Button size="sm" variant="outline" onClick={start}>
            重试
          </Button>
        </EmptyContent>
      </Empty>
    );
  if (!frame)
    return (
      <div className="boot">
        <Spin label="正在连接" />
      </div>
    );
  return (
    <OpenCtx.Provider value={open}>
      <div hidden={route.view !== "home"}>{home}</div>
      {route.view === "subject" ? <Detail key={route.id} id={route.id} frame={frame} onBack={back} /> : null}
    </OpenCtx.Provider>
  );
}
