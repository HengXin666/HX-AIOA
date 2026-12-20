import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { kitToast } from "../../kit/feedback";
import { matchCommand, type Command } from "../../../agentgui/keybindings";
import { useTurnNotify } from "../../../agentgui/notify";
import { agPrefs, key as prefKey, useAgPrefs } from "../../../agentgui/prefs";
import { Emitter } from "../../../core/emitter";
import { setTitleCount } from "../../../core/title";
import { ShortcutsDialog } from "./Keys";
import { Palette } from "./Palette";
import { FileFinder } from "./FileFinder";
import {
  BP_RIGHT_DOCK,
  STORAGE_AG_HOST,
  STORAGE_AG_RIGHT,
} from "../../../agentgui/constants";
import { conn, knownConn, startConns } from "../../../agentgui/conns";
import {
  useAgHub,
  useConn,
  useConnsVersion,
  useInbox,
  usePairs,
} from "../../../agentgui/hooks";
import { allPairs } from "../../../agentgui/pairs";
import { BP_MID } from "../../../core/constants";
import type { AreaProps } from "../../Shell";
import { Ctx, type GuiCtx, type RightTab } from "./ctx";
import { SidebarButton, useWide } from "./layout";
import { Inbox } from "./Inbox";
import { NewSession } from "./NewSession";
import { GuidePage } from "./Guide";
import { EDIT_SEG } from "../../../agentgui/workflow-edit";
import {
  GUIDE,
  guiLink,
  guiMode,
  INBOX,
  ISSUES,
  SETTINGS,
  sessionLink,
  USAGE,
  WORKFLOWS,
} from "./parts";
import { RightPane } from "./RightPane";
import { SessionView } from "./Session";
import { SettingsPage } from "./Settings";
import { useAppearance } from "./settings/hooks";
import { UsagePage } from "./Usage";
import { IssuesPage } from "./issue/IssuesPage";
import { WorkflowsPage } from "./workflow/WorkflowsPage";
import { Sidebar } from "./Sidebar";
import { HostPicker, TopSlot, useOwnTopBar } from "./TopSlot";
import { useSession } from "../../../agentgui/hooks";
import { useTheme, type ThemeMode } from "@hx/ui/theme";

const THEME_CYCLE: ThemeMode[] = ["light", "dark", "system"];
const THEME_ZH: Record<ThemeMode, string> = {
  light: "亮",
  dark: "暗",
  system: "跟随系统",
};

let booted: Promise<void> | null = null;
// dev 下可挂一台内存模拟主机 (设置里开), 生产包不带 dev-mock
function boot(): Promise<void> {
  booted ??= (async () => {
    if (import.meta.env.DEV) {
      const m = await import("../../../agentgui/dev-mock");
      if (m.mockWanted()) m.installMock();
    }
  })();
  return booted;
}

function useBoot(): boolean {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    let stop: (() => void) | undefined;
    let live = true;
    void boot().then(() => {
      if (!live) return;
      stop = startConns();
      setOk(true);
    });
    return () => {
      live = false;
      stop?.();
    };
  }, []);
  return ok;
}

const TITLE_KEY = "agent";
// 等你: 页标题前加 (n), 与聊天提醒数合起来写 (core/title.ts)
function useTitleCount(n: number): void {
  useEffect(() => setTitleCount(TITLE_KEY, n), [n]);
  useEffect(() => () => setTitleCount(TITLE_KEY, 0), []);
}

// Agent GUI 工作台: #/agent/gui (新会话), #/agent/gui/<主机>/<会话>, #/agent/gui/inbox (审批), #/agent/gui/settings, #/agent/gui/guide (使用指引)
export default function AgentGui({ loc }: AreaProps) {
  const ok = useBoot();
  // 进 Agent GUI 才补拉收件箱
  const hub = useInbox();
  useConnsVersion();
  // 直连会话里的待审批 (Hub 不可达时也要计数) 与 Hub 收件箱取大的
  const direct = allPairs().reduce(
    (n, p) =>
      n +
      (knownConn(p.host)
        ?.snapshot()
        .sessions.reduce((m, s) => m + (s.pending || 0), 0) ?? 0),
    0,
  );
  useTitleCount(Math.max(hub.cards.length, direct));
  const path = loc.path.slice(1);
  const page =
    path[0] === INBOX
      ? "inbox"
      : path[0] === SETTINGS
        ? "settings"
        : path[0] === GUIDE
          ? "guide"
          : path[0] === USAGE
            ? "usage"
            : path[0] === ISSUES
              ? "issues"
              : path[0] === WORKFLOWS
                ? "workflows"
                : path.length >= 2
                  ? "session"
                  : "new";

  // 从 Agent 栏首页进来时按上次的模式开
  useEffect(() => {
    if (page === "new" && guiMode() === "approve")
      location.replace(guiLink(INBOX));
  }, [page]);

  if (!ok) return null;
  if (page === "inbox") return <Inbox />;
  return (
    <Workbench
      page={page}
      sub={path[1]}
      sub2={path[2]}
      routeHost={page === "session" ? path[0] : undefined}
      sid={page === "session" ? path[1] : undefined}
    />
  );
}

function Workbench({
  page,
  sub,
  sub2,
  routeHost,
  sid,
}: {
  page:
    "new" | "settings" | "guide" | "usage" | "issues" | "workflows" | "session";
  sub?: string;
  sub2?: string;
  routeHost?: string;
  sid?: string;
}) {
  usePairs();
  const prefs = useAgPrefs();
  const [palette, setPalette] = useState(false);
  const [keys, setKeys] = useState(false);
  const [finder, setFinder] = useState(false);
  const [cmd] = useState(() => new Emitter<Command>());
  useTurnNotify(sessionLink);
  useAppearance();
  const hub = useAgHub();
  const [picked, setPicked] = useState(
    () => localStorage.getItem(STORAGE_AG_HOST) ?? "",
  );
  const fallback = allPairs()[0]?.host ?? hub.hosts[0]?.subject ?? "";
  const host = routeHost ?? (picked || fallback);
  const wide = useWide(BP_RIGHT_DOCK);
  // 窄屏: 左栏改成盖在上面的抽屉, 切会话后自动收起
  const narrow = !useWide(BP_MID);
  const [sheet, setSheet] = useState(false);
  useEffect(() => setSheet(false), [sid, page]);
  const [rightOn, setRightOn] = useState(
    localStorage.getItem(STORAGE_AG_RIGHT) !== "0",
  );
  const [rightTab, setRightTab] = useState<RightTab>("changes");
  const [rightPath, setRightPath] = useState<string | undefined>();
  const [rightForced, setRightForced] = useState(false);
  // 右栏最大化 (t3code rightPanel.toggleMaximized, mod+alt+e): 盖住会话区, 再按还原
  const [rightMax, setRightMax] = useState(false);
  useEffect(() => setRightMax(false), [sid]);
  const { mode: themeMode, setMode: setTheme } = useTheme();
  const draft = useRef<((t: string) => void) | null>(null);
  const c = useConn(host);
  const showRight = page === "session" && (wide ? rightOn : rightForced);
  const openPalette = useCallback(() => setPalette(true), []);
  useOwnTopBar(openPalette);

  const onHost = (h: string) => {
    localStorage.setItem(STORAGE_AG_HOST, h);
    setPicked(h);
    conn(h).kick();
    if (page === "session") location.hash = guiLink();
  };
  const toggleRight = () => {
    if (!wide) return setRightForced(!rightForced);
    localStorage.setItem(STORAGE_AG_RIGHT, rightOn ? "0" : "1");
    setRightOn(!rightOn);
  };

  const ctx = useMemo<GuiCtx>(
    () => ({
      host,
      sid: sid ?? "",
      conn: c.c,
      openRight: (tab, p) => {
        setRightTab(tab);
        setRightPath(p);
        if (wide) setRightOn(true);
        else setRightForced(true);
      },
      insert: (t) => draft.current?.(t),
      cmd,
      toggleSidebar: () =>
        narrow ? setSheet((v) => !v) : agPrefs.toggleSidebar(),
    }),
    [host, sid, c.c, wide, cmd, narrow],
  );

  // 侧栏顺序: 置顶在前, 其余按最近; 上下一个与 mod+数字都按它走
  const order = [...c.sessions]
    .filter((s) => !agPrefs.settled(prefKey(host, s.id)) || s.id === sid)
    .sort(
      (a, b) =>
        Number(agPrefs.pinned(prefKey(host, b.id))) -
          Number(agPrefs.pinned(prefKey(host, a.id))) || b.updated - a.updated,
    )
    .map((s) => s.id);
  const run = (k: Command) => {
    const go = (id?: string) => id && (location.hash = sessionLink(host, id));
    const at = sid ? order.indexOf(sid) : -1;
    if (k.startsWith("thread.jump."))
      return go(order[Number(k.slice("thread.jump.".length)) - 1]);
    switch (k) {
      case "commandPalette.toggle":
        return setPalette((v) => !v);
      case "shortcuts.open":
        return setKeys(true);
      case "sidebar.toggle":
        return ctx.toggleSidebar();
      case "chat.new":
        return void (location.hash = guiLink());
      case "usage.open":
        return void (location.hash = guiLink(USAGE));
      // 会话里是会话内查找 (Session 收), 别处仍开命令面板搜会话
      case "chat.find":
        return page === "session" && sid ? cmd.emit(k) : setPalette(true);
      case "rightPanel.toggle":
        return toggleRight();
      case "rightPanel.toggleMaximized":
        if (!showRight) toggleRight();
        return setRightMax((v) => !showRight || !v);
      // mod+alt+shift+a: 亮 -> 暗 -> 跟随系统 (t3code appearance.cycle)
      case "appearance.cycle": {
        const next =
          THEME_CYCLE[
            (THEME_CYCLE.indexOf(themeMode) + 1) % THEME_CYCLE.length
          ]!;
        setTheme(next);
        return void kitToast.info(`外观: ${THEME_ZH[next]}`);
      }
      case "diff.toggle":
        return showRight && rightTab === "changes"
          ? toggleRight()
          : ctx.openRight("changes");
      case "preview.toggle":
        return showRight && rightTab === "preview"
          ? toggleRight()
          : ctx.openRight("preview");
      // 文件模糊搜索 (对齐 t3code 的 mod+p 文件选择器), 回车仍在右栏文件页打开
      case "projectSearch.toggle":
        return ctx.openRight("search");
      case "filePicker.toggle":
        return sid && setFinder((v) => !v);
      case "thread.previous":
      case "thread.next":
        return (
          order.length > 0 &&
          go(
            order[
              (at +
                (k === "thread.next" ? 1 : order.length - 1) +
                order.length) %
                order.length
            ],
          )
        );
      case "thread.pin":
        return sid && agPrefs.togglePin(prefKey(host, sid));
      case "thread.settle":
        return sid && agPrefs.toggleSettle(prefKey(host, sid));
      case "thread.copyReference":
        return (
          sid &&
          void navigator.clipboard
            .writeText(
              location.origin + location.pathname + sessionLink(host, sid),
            )
            .then(() => kitToast.success("已复制会话链接"))
        );
      default:
        return cmd.emit(k);
    }
  };
  const runRef = useRef(run);
  runRef.current = run;
  useCommandKeys(page === "session", runRef);

  return (
    <Ctx.Provider value={ctx}>
      <div className="relative flex h-full min-h-0 w-full">
        {narrow
          ? sheet && (
              <>
                <button
                  type="button"
                  aria-label="收起左栏"
                  className="absolute inset-0 z-30 bg-(--hx-overlay-bg)"
                  onClick={() => setSheet(false)}
                />
                <div className="absolute inset-y-0 left-0 z-40 shadow-float">
                  <Sidebar host={host} sid={sid} />
                </div>
              </>
            )
          : !prefs.sidebarOff && <Sidebar host={host} sid={sid} />}
        <main
          className={`min-w-0 flex-1 flex-col ${showRight && rightMax && wide ? "hidden" : "flex"}`}
        >
          {page === "session" && sid ? (
            <>
              <TopSlot>
                <SidebarButton />
                <HostPicker host={host} onHost={onHost} />
              </TopSlot>
              <SessionView
                key={`${host}/${sid}`}
                right={showRight}
                toggleRight={toggleRight}
                draft={draft}
              />
            </>
          ) : (
            <>
              <TopSlot>
                <SidebarButton />
                <HostPicker host={host} onHost={onHost} />
                <h2 className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                  {page === "settings"
                    ? "设置"
                    : page === "guide"
                      ? "使用指引"
                      : page === "usage"
                        ? "用量"
                        : page === "issues"
                          ? "Issue"
                          : page === "workflows"
                            ? "工作流"
                            : "新会话"}
                </h2>
              </TopSlot>
              {page === "settings" ? (
                <SettingsPage host={host} focus={sub} />
              ) : page === "guide" ? (
                <GuidePage host={host} />
              ) : page === "usage" ? (
                <UsagePage host={host} />
              ) : page === "issues" ? (
                <IssuesPage host={host} focus={sub} />
              ) : page === "workflows" ? (
                <WorkflowsPage
                  host={host}
                  focus={sub}
                  edit={sub === EDIT_SEG ? (sub2 ?? "") : undefined}
                />
              ) : (
                <NewSession host={host} />
              )}
            </>
          )}
        </main>
        {showRight && sid && (
          <aside
            className={`flex h-full max-w-full flex-col border-l bg-background ${rightMax ? (wide ? "min-w-0 flex-1" : "absolute inset-0 z-20") : wide ? "w-96 shrink-0" : "absolute inset-y-0 right-0 z-20 w-96 shadow-float"}`}
          >
            <RightBody
              host={host}
              sid={sid}
              tab={rightTab}
              setTab={setRightTab}
              path={rightPath}
              onClose={toggleRight}
              max={rightMax}
              onMax={() => setRightMax((v) => !v)}
            />
          </aside>
        )}
      </div>
      {palette && (
        <Palette
          open={palette}
          onOpenChange={setPalette}
          inSession={page === "session"}
          run={run}
          onHost={onHost}
        />
      )}
      <ShortcutsDialog open={keys} onOpenChange={setKeys} />
      {finder && sid && <FileFinder open={finder} onOpenChange={setFinder} />}
    </Ctx.Provider>
  );
}

function RightBody({
  host,
  sid,
  tab,
  setTab,
  path,
  onClose,
  max,
  onMax,
}: {
  host: string;
  sid: string;
  tab: RightTab;
  setTab: (t: RightTab) => void;
  path?: string;
  onClose: () => void;
  max: boolean;
  onMax: () => void;
}) {
  const s = useSession(host, sid);
  return (
    <RightPane
      tab={tab}
      setTab={setTab}
      path={path}
      view={s.view}
      onClose={onClose}
      max={max}
      onMax={onMax}
    />
  );
}

// 工作台快捷键: 捕获阶段先于全局的 Ctrl+K 命令面板, 认领了就不再往外传
function useCommandKeys(
  inSession: boolean,
  run: React.MutableRefObject<(c: Command) => void>,
): void {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const editable = Boolean(
        t &&
        (t.isContentEditable ||
          t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA"),
      );
      // 焦点在终端 (xterm) 里: 带 !terminalFocus 的键不认领, 留给终端 (xterm 处理后自己拦下, 外壳的 Ctrl+K 也收不到)
      const terminalFocus = Boolean(t?.closest?.(".xterm"));
      // 设置 -> 键位 正在录新组合, 不认领
      if (t?.closest?.("[data-key-capture]")) return;
      const c = matchCommand(e, {
        inSession,
        terminalFocus,
        editableFocus: editable && !terminalFocus,
        composerFocus: t?.getAttribute("aria-label") === "消息",
      });
      if (!c) return;
      e.preventDefault();
      e.stopPropagation();
      run.current(c);
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, [inSession, run]);
}
