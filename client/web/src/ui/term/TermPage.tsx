import { Button } from "@hx/ui/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyMedia, EmptyTitle } from "@hx/ui/ui/empty";
import { Popover, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup, type ResizablePanelHandle } from "@hx/ui/ui/resizable";
import { Sheet, SheetContent, SheetTitle } from "@hx/ui/ui/sheet";
import { Columns2, FolderTree, Minus, PanelLeft, Plus, SquareTerminal, Type } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useResources } from "../../app/hooks";
import { nav } from "../../app/router";
import { TERM_FONT_SIZE, TXT_NO_HOST } from "../../term/constants";
import { loadTermFonts } from "../../term/engine";
import { termTabs, type Tab } from "../../term/tabs";
import { FileTree } from "./FileTree";
import { useFontSize, useTabs, useVisualHeight } from "./hooks";
import { KeyBar } from "./KeyBar";
import { TabStrip, type HostOpt } from "./TabStrip";
import { TermView, type Slot } from "./TermView";
import { HostStats } from "./HostStats";
import { resources } from "../../core/resources";
import { TicketDialog } from "./TicketDialog";
import { TipButton } from "./TipButton";
import { TransferPanel } from "./Transfers";
import { KitQuiet } from "../kit";
import { execCommand } from "../../term/docker";

const quote = (p: string) => `'${p.replace(/'/g, `'\\''`)}'`;

// 终端页 (#126): 跨主机多标签; 电脑宽度 = 左侧文件树 + 标签 + 终端 (可拖宽), 窄屏 = 单栏 + 抽屉文件树 + 快捷键行
// openExec (#206): Docker 页 "进入终端" 带来的容器名, 新标签开好后在里面跑 docker exec -it
export default function TermPage({ narrow = false, openSubject, openExec }: { narrow?: boolean; openSubject?: string; openExec?: string }) {
  const { tabs, active: left, split, focus } = useTabs();
  // 分栏时 "当前标签" 是获得焦点那一栏的; 文件树, 快捷键行, 标签高亮都跟它
  const active = focus === 1 && split ? split : left;
  const slotOf = (id: string): Slot => (split ? (id === left ? "left" : id === split ? "right" : null) : id === left ? "full" : null);
  const res = useResources();
  const [font, setFont] = useFontSize();
  const [asking, setAsking] = useState<{ host: HostOpt; init?: string } | null>(null);
  const [drawer, setDrawer] = useState(false);
  const side = useRef<ResizablePanelHandle>(null);
  const vh = useVisualHeight();
  useEffect(() => termTabs.attach(), []);
  // 进页面就开始下字体 (约 1 MB), 输完密码时多半已经到了
  useEffect(() => void loadTermFonts(), []);
  // 左下角的 CPU / 内存 / 网络: 让开着标签的主机实时推指标
  const watchKey = [...new Set(tabs.map((t) => t.subject))].sort().join("\n");
  useEffect(() => {
    resources.watch(watchKey ? watchKey.split("\n") : []);
    return () => resources.watch([]);
  }, [watchKey]);

  const hosts = useMemo<HostOpt[]>(() => res.hosts.filter((h) => h.info.shell && h.online !== false).map((h) => ({ subject: h.subject, name: h.info.hostname ?? h.subject })), [res.hosts]);
  // init: 标签开好后先输入的一行 (排队到会话接上才发)
  const openTab = (h: HostOpt, init?: string) => {
    const tab = termTabs.open(h.subject, init ? `${h.name} · ${init}` : h.name);
    if (tab && init) tab.session.input(execCommand(init));
  };
  const start = (h: HostOpt, init?: string) => {
    if (termTabs.hasTicket(h.subject)) openTab(h, init);
    else setAsking({ host: h, init });
  };
  // 主机卡片的 "打开终端": #/res/term/<主体>; Docker 页的 "进入终端": #/res/term/<主体>/exec/<容器名>; 用一次就去掉
  useEffect(() => {
    if (!openSubject) return;
    const h = hosts.find((x) => x.subject === openSubject) ?? { subject: openSubject, name: openSubject };
    start(h, openExec);
    nav("res", "term");
  }, [openSubject, openExec]);

  const cur = tabs.find((t) => t.id === active);
  const reopen = (t: Tab) => {
    termTabs.close(t.id);
    start({ subject: t.subject, name: t.title.split(" · ")[0] ?? t.title });
  };
  const tools = (
    <>
      <FontSize size={font} onSize={setFont} />
      {narrow ? (
        <Button size="icon-sm" variant="ghost" aria-label="文件" onClick={() => setDrawer(true)} disabled={!cur}>
          <FolderTree />
        </Button>
      ) : (
        <>
          <TipButton
            variant={split ? "secondary" : "ghost"}
            tip={split ? "取消分栏" : "向右分栏 (至少两个标签)"}
            aria-pressed={!!split}
            disabled={!split && tabs.length < 2}
            onClick={() => termTabs.toggleSplit()}
          >
            <Columns2 />
          </TipButton>
          <TipButton variant="ghost" tip="文件树" onClick={() => side.current?.toggle()}>
            <PanelLeft />
          </TipButton>
        </>
      )}
    </>
  );
  const terms = (
    <div className="relative min-h-0 flex-1 bg-background">
      {tabs.map((t) => (
        <TermView
          key={t.id}
          tab={t}
          slot={narrow ? (t.id === active ? "full" : null) : slotOf(t.id)}
          active={t.id === active}
          fontSize={font}
          onClose={() => termTabs.close(t.id)}
          onReopen={() => reopen(t)}
        />
      ))}
      {!tabs.length && <Welcome hosts={hosts} onPick={start} />}
    </div>
  );
  // 左栏只有文件 (Docker 是独立的大页 #/res/docker, #206); 文件树每个标签各一棵常驻 (保留展开状态)
  const trees = (
    <>
      {tabs.map((t) => (
        <div key={t.id} hidden={t.id !== active} className="flex min-h-0 flex-1 flex-col">
          <FileTree tab={t} onCd={(dir) => (t.session.input(`cd ${quote(dir)}\r`), setDrawer(false))} />
        </div>
      ))}
    </>
  );
  const strip = <TabStrip tabs={tabs} active={active} hosts={hosts} onNew={start} trailing={tools} />;
  const dialog = <TicketDialog host={asking?.host ?? null} onClose={() => setAsking(null)} onOk={(h) => (openTab(h, asking?.init), setAsking(null))} />;

  if (narrow) {
    return (
      <div className="flex w-full flex-col overflow-hidden bg-background" style={{ height: vh ?? "100%" }}>
        {strip}
        {terms}
        {cur && <KeyBar onKey={(seq) => cur.session.input(seq)} />}
        <Sheet open={drawer} onOpenChange={setDrawer}>
          <SheetContent side="left" className="flex w-[86vw] max-w-sm flex-col gap-0 p-0">
            <SheetTitle className="sr-only">文件</SheetTitle>
            {trees}
            <TransferPanel />
            {cur && <HostStats subject={cur.subject} />}
          </SheetContent>
        </Sheet>
        {dialog}
      </div>
    );
  }
  return (
    <ResizablePanelGroup direction="horizontal" autoSaveId="aioa.term.split" className="h-full min-h-0 w-full">
      <ResizablePanel panelRef={side} defaultSize="280px" minSize="200px" maxSize="50%" collapsible collapsedSize={0} className="flex min-h-0 flex-col border-r bg-sidebar/40">
        {cur ? trees : <KitQuiet icon={<SquareTerminal />}>开一个终端后这里显示那台主机的文件</KitQuiet>}
        <TransferPanel />
        {cur && <HostStats subject={cur.subject} />}
      </ResizablePanel>
      <ResizableHandle />
      <ResizablePanel className="flex min-h-0 min-w-0 flex-col">
        {strip}
        {terms}
      </ResizablePanel>
      {dialog}
    </ResizablePanelGroup>
  );
}

function Welcome({ hosts, onPick }: { hosts: HostOpt[]; onPick: (h: HostOpt) => void }) {
  return (
    <Empty className="h-full border-0">
      <EmptyMedia variant="icon">
        <SquareTerminal />
      </EmptyMedia>
      <EmptyTitle>终端</EmptyTitle>
      <EmptyDescription>{hosts.length ? "选一台主机开始。断网或刷新页面后会自动接回, 会话在主机上保留 30 分钟。" : TXT_NO_HOST}</EmptyDescription>
      {hosts.length > 0 && (
        <EmptyContent className="flex-row flex-wrap justify-center">
          {hosts.map((h) => (
            <Button key={h.subject} variant="outline" onClick={() => onPick(h)}>
              <SquareTerminal />
              {h.name}
            </Button>
          ))}
        </EmptyContent>
      )}
    </Empty>
  );
}

function FontSize({ size, onSize }: { size: number; onSize: (n: number) => void }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <TipButton variant="ghost" tip="字号">
          <Type />
        </TipButton>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-auto items-center gap-2 p-2 text-sm">
        <span className="text-muted-foreground">字号</span>
        <Button size="icon-sm" variant="outline" aria-label="减小字号" disabled={size <= TERM_FONT_SIZE.min} onClick={() => onSize(size - 1)}>
          <Minus />
        </Button>
        <span className="w-8 text-center tabular-nums">{size}</span>
        <Button size="icon-sm" variant="outline" aria-label="增大字号" disabled={size >= TERM_FONT_SIZE.max} onClick={() => onSize(size + 1)}>
          <Plus />
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onSize(TERM_FONT_SIZE.base)}>
          默认
        </Button>
      </PopoverContent>
    </Popover>
  );
}
