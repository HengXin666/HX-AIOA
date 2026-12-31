import { Button } from "@hx/ui/ui/button";
import { Spin } from "@hx/ui/ui/spin";
import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { useLayout, type Layout } from "../app/hooks";
import { useLoc, type AreaId, type Loc } from "../app/router";
import { hxRegion, SHELL_INSET } from "../core/constants";
import { newVersion, reloadFresh, updateState } from "../core/version";
import { SidebarInset, SidebarProvider } from "@hx/ui/ui/sidebar";
import { ShellBackdrop } from "@hx/ui/ui/shell-backdrop";
import { useShellLook } from "../core/appearance";
import { PageAlerts } from "./shell/PageAlerts";
import { ReleaseNotesDialog } from "./ReleaseNotesDialog";
import { AppSidebar, TopBar, useSidebarWidth } from "./shell/Sidebar";
import { KitError } from "./kit";

export type AreaProps = { loc: Loc; layout: Layout };

// 每个栏一个包, 进栏才加载; 栏内的列表 / 详情 / 检查栏由栏自己排 (见 ui/kit/Panes.tsx)
const PAGES: Record<AreaId, ComponentType<AreaProps>> = {
  overview: lazy(() => import("./overview")),
  chat: lazy(() => import("./chat")),
  agent: lazy(() => import("./agent")),
  res: lazy(() => import("./res")),
  plugins: lazy(() => import("./space")),
  me: lazy(() => import("./me")),
  updates: lazy(() => import("./updates/Updates")),
  docs: lazy(() => import("./docs")),
};
const CommandPalette = lazy(() => import("./CommandPalette"));
// 插件界面回的待办详情地址就地开抽屉 (#1311)
const TodoSheetHost = lazy(() => import("./todo/TodoSheetHost").then((m) => ({ default: m.TodoSheetHost })));

// 电脑: HX-UI 侧栏 + 顶栏 + 栏内容; 手机宽度在 App 层就换成了下载页 (AppGate)
export function Shell() {
  const layout = useLayout();
  const loc = useLoc();
  const [palette, setPalette] = useState(false);
  usePaletteKey(() => setPalette(true));
  const Page = PAGES[loc.area];
  // Agent 工作台自带会话栏 (同 t3code 只有一列侧栏): 进 Agent 栏时外壳侧栏收成图标条, 离开时恢复用户在别处的开关
  const [open, setOpen] = useState(layout === "wide");
  const width = useSidebarWidth();
  const look = useShellLook();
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
      className={`h-full min-h-0 ${look === "wallpaper" ? "isolate" : ""} ${width.className}`}
      style={width.style}
      {...hxRegion("window")}
    >
      {/* 外观 → 材质 选壁纸时铺壁纸层 (HX-UI glass 材质让侧栏与内容面透出来; isolate 让 -z-10 的壁纸层压在 body 底色之上); 主题自带壁纸图等资源代理接上后再换 */}
      {look === "wallpaper" && <ShellBackdrop variant="aurora" calm="start" />}
      <AppSidebar area={loc.area} resize={width.resize} />
      <SidebarInset
        className={`min-h-0 min-w-0 overflow-hidden ${SHELL_INSET}`}
        {...hxRegion("sheet")}
      >
        <UpdateBar />
        <ReleaseNotesDialog />
        <TopBar area={loc.area} onSearch={() => setPalette(true)} />
        <div className="flex min-h-0 flex-1">
          <AreaBoundary key={loc.area}>
            <Lazy>
              {/* 切栏淡入 (#175) */}
              <div className="aioa-fade flex min-h-0 min-w-0 flex-1">
                <Page loc={loc} layout={layout} />
              </div>
            </Lazy>
          </AreaBoundary>
        </div>
      </SidebarInset>
      <PageAlerts />
      <Suspense fallback={null}>
        <TodoSheetHost />
      </Suspense>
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

// 栏内出错只换掉这个栏, 侧栏和顶栏照常可用 (#1289); 切栏时 key 变了自动复位
class AreaBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <KitError size="page" title="这个页面没加载出来" reason={this.state.error.message} onRetry={() => void reloadFresh()}>
        可能是刚更新了版本, 刷新后就能打开
      </KitError>
    );
  }
}

function UpdateBar() {
  // 切点 web.update.notice (#760): auto = 空闲时会自己换, 否则只能手动刷新
  const [auto, setAuto] = useState<boolean | null>(updateState);
  useEffect(() => newVersion.on(setAuto), []);
  if (auto === null) return null;
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border bg-muted px-4 py-2 text-sm">
      <span className="text-foreground">{auto ? "新版本已就绪, 空闲时自动更新" : "有新版本"}</span>
      <Button size="sm" onClick={() => void reloadFresh()}>
        {auto ? "立即更新" : "刷新"}
      </Button>
    </div>
  );
}
