import { Button } from "@hx/ui/ui/button";
import { Spin } from "@hx/ui/ui/spin";
import { Suspense, useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { lazyPreload } from "../core/cache";
import { useLayout, type Layout } from "../app/hooks";
import { useLoc, type AreaId, type Loc } from "../app/router";
import { SHELL_INSET } from "../core/constants";
import { newVersion, reloadFresh } from "../core/version";
import { SidebarInset, SidebarProvider } from "@hx/ui/ui/sidebar";
import { PageAlerts } from "./shell/PageAlerts";
import { AppSidebar, TopBar } from "./shell/Sidebar";

export type AreaProps = { loc: Loc; layout: Layout };

// 每个栏一个包, 登录后空闲时全部预载 (#738), 切栏不再等包; 栏内的列表 / 详情 / 检查栏由栏自己排 (见 ui/kit/Panes.tsx)
const PAGES: Record<AreaId, ComponentType<AreaProps>> = {
  overview: lazyPreload(() => import("./overview")),
  chat: lazyPreload(() => import("./chat")),
  agent: lazyPreload(() => import("./agent")),
  res: lazyPreload(() => import("./res")),
  plugins: lazyPreload(() => import("./space")),
  me: lazyPreload(() => import("./me")),
};
const CommandPalette = lazyPreload(() => import("./CommandPalette"));

// 电脑: HX-UI 侧栏 + 顶栏 + 栏内容; 手机宽度在 App 层就换成了下载页 (AppGate)
export function Shell() {
  const layout = useLayout();
  const loc = useLoc();
  const [palette, setPalette] = useState(false);
  usePaletteKey(() => setPalette(true));
  const Page = PAGES[loc.area];
  // Agent 工作台自带会话栏 (同 t3code 只有一列侧栏): 进 Agent 栏时外壳侧栏收成图标条, 离开时恢复用户在别处的开关
  const [open, setOpen] = useState(layout === "wide");
  const keep = useRef(open);
  useEffect(
    () => setOpen(loc.area === "agent" ? false : keep.current),
    [loc.area],
  );
  const onOpen = (v: boolean) => {
    setOpen(v);
    if (loc.area !== "agent") keep.current = v;
  };
  return (
    <SidebarProvider
      open={open}
      onOpenChange={onOpen}
      className="h-full min-h-0"
    >
      <AppSidebar area={loc.area} />
      <SidebarInset
        className={`min-h-0 min-w-0 overflow-hidden ${SHELL_INSET}`}
      >
        <UpdateBar />
        <TopBar area={loc.area} onSearch={() => setPalette(true)} />
        <div className="flex min-h-0 flex-1">
          <Lazy>
            {/* 切栏直接换内容, 不从透明淡入 (#738: 淡入就是先空后有) */}
            <div key={loc.area} className="flex min-h-0 min-w-0 flex-1">
              <Page loc={loc} layout={layout} />
            </div>
          </Lazy>
        </div>
      </SidebarInset>
      <PageAlerts />
      <Suspense fallback={null}>
        {palette && <CommandPalette open={palette} onOpenChange={setPalette} />}
      </Suspense>
    </SidebarProvider>
  );
}

function usePaletteKey(open: () => void): void {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        e.key.toLowerCase() === "k"
      ) {
        e.preventDefault();
        open();
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [open]);
}

function Lazy({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="flex flex-1 items-center justify-center">
          <Spin mode="fixed" />
        </div>
      }
    >
      {children}
    </Suspense>
  );
}

function UpdateBar() {
  const [show, setShow] = useState(false);
  useEffect(() => newVersion.on(() => setShow(true)), []);
  if (!show) return null;
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border bg-muted px-4 py-2 text-sm">
      <span className="text-foreground">有新版本</span>
      <Button size="sm" onClick={() => void reloadFresh()}>
        刷新
      </Button>
    </div>
  );
}
