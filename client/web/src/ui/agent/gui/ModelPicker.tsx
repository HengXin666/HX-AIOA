import { ComposerSheet, EffortBadge, EffortTrack, effortsOf, findModel, modelName, resolveModelSelection, type AgentClientOption, type AgentModelSelection, type ReasoningEffort } from "@hx/ui/agent";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@hx/ui/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@hx/ui/ui/tooltip";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Clock, Star } from "lucide-react";
import { forwardRef, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { formatKey, keyFor } from "../../../agentgui/keybindings";
import { activeOf, currentModelOf } from "../../../agentgui/model-current";
import { FAV_TAB, modelPicks, pickerSections, pickerTabs, pickKey, stepTab, useModelPicks, type PickRow } from "../../../agentgui/model-picks";

// 待 HengXin666/HX-UI#78 并入 AgentModelPicker 后删掉本文件
// 模型选择器 (照 t3code ProviderModelPicker + ModelPickerContent, 用 HX-UI 的 Popover / Command / ComposerSheet / EffortTrack 拼):
//   触发器: [Agent 品牌图标] 模型名 [强度柱] ⌄  —— 一眼看出用的是哪个 Agent CLI
//   宽屏弹层 (尺寸同 t3code: 列表宽 360, 高最多 416 (底部是拖动的强度轨道), 输入框在页面中间时向下开, 贴底时向上开): 左边一列 Agent, 中间搜索 + 分组模型, 当前模型能调强度时底部是 HX-UI 的渐变拖动轨道 (EffortTrack, 档位越高越亮越快)
//   手机: 底部弹层, 单列逐级进入 (Agent 列表 -> 它的模型), 搜索跨全部 Agent
//   键盘: 打开即聚焦搜索, 打字过滤, ↑↓ 选, Enter 确认, ←/→ (搜索框为空时) 或 mod+shift+↑↓ 换 Agent
type Props = {
  host: string;
  clients: readonly AgentClientOption[];
  value: AgentModelSelection;
  onValueChange: (v: AgentModelSelection) => void;
  sheet?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** 每次打开时 (预读其余 Agent 的模型) */
  onOpen?: () => void;
  /** 某个 Agent 读不到模型时的 "重试" */
  onRetry?: (client: string) => void;
  /** 输入框贴在底部 (会话页): 向上开; 否则 (新会话页输入框在中间) 按空间自动, 默认向下 */
  docked?: boolean;
  disabled?: boolean;
  className?: string;
};

const CHIP =
  "inline-flex h-7 min-w-0 shrink items-center gap-1.5 rounded-full px-2 text-[13px] text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50 data-[state=open]:bg-accent data-[state=open]:text-foreground [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5";
const STICKY = "overflow-visible px-1 py-0 [&_[cmdk-group-heading]]:sticky [&_[cmdk-group-heading]]:top-0 [&_[cmdk-group-heading]]:z-10 [&_[cmdk-group-heading]]:bg-popover [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5";
const TXT_TITLE = "选择模型";
const TXT_SEARCH = "搜索全部 Agent 的模型";

export function ModelPicker(p: Props) {
  const [own, setOwn] = useState(false);
  const open = p.open ?? own;
  const setOpen = (v: boolean) => (p.onOpenChange ? p.onOpenChange(v) : setOwn(v));
  const onOpen = p.onOpen;
  useEffect(() => {
    if (open) onOpen?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const { client, model } = findModel(p.clients, p.value.client, p.value.model);
  const trigger = (
    <ModelChip client={client} name={model ? modelName(model) : client?.unavailable ? "读不到模型" : p.value.model} effort={p.value.effort} disabled={p.disabled} className={p.className} onClick={p.sheet ? () => setOpen(true) : undefined} />
  );
  const body = <PickerBody {...p} sheet={Boolean(p.sheet)} onDone={() => setOpen(false)} />;
  if (p.sheet)
    return (
      <>
        {trigger}
        <ComposerSheet open={open} onOpenChange={setOpen} title={TXT_TITLE} maxHeight="88dvh">
          {open && body}
        </ComposerSheet>
      </>
    );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align="end" side={p.docked ? "top" : "bottom"} sideOffset={6} className="w-auto max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-xl p-0" onOpenAutoFocus={(e) => e.preventDefault()}>
        {body}
      </PopoverContent>
    </Popover>
  );
}

// 触发器: Agent 图标 + 模型名 (截断, 悬停看全名) + 强度徽标
type ChipProps = { client?: AgentClientOption; name: string; effort?: ReasoningEffort; disabled?: boolean; className?: string; onClick?: () => void };
const ModelChip = forwardRef<HTMLButtonElement, ChipProps & React.ComponentPropsWithoutRef<"button">>(function ModelChip({ client, name, effort, disabled, className = "", onClick, ...rest }, ref) {
  const full = client ? `${client.name} · ${name}` : name;
  return (
    <button ref={ref} type="button" data-agent-model={client?.id ?? ""} aria-label={`模型: ${full} (${formatKey(keyFor("modelPicker.toggle") ?? "").join(" ")})`} title={full} disabled={disabled} onClick={onClick} className={`${CHIP} ${className}`} {...rest}>
      <span data-slot="model-chip-icon" className="grid size-4 shrink-0 place-items-center [&_svg]:size-3.5">
        {client?.icon}
      </span>
      <span className="min-w-0 max-w-44 truncate text-foreground">{name}</span>
      {effort && <EffortBadge effort={effort} glyph={false} className="shrink-0" />}
      <ChevronDown className="size-3.5 opacity-70" />
    </button>
  );
});

function PickerBody({ host, clients, value, onValueChange, sheet, onDone, onRetry }: Props & { sheet: boolean; onDone: () => void }) {
  const picks = useModelPicks(host);
  const hasPinned = picks.favs.length + picks.recents.length > 0;
  const tabs = useMemo(() => pickerTabs(clients, hasPinned), [clients, hasPinned]);
  // 打开时停在当前 Agent (在它里面换模型最常见); 收藏与最近在左栏第一格, 一键可达
  const [tab, setTab] = useState<string>(() => (clients.some((c) => c.id === value.client) ? value.client : hasPinned ? FAV_TAB : (clients[0]?.id ?? FAV_TAB)));
  // 手机: null = 第一层 (收藏与最近 + Agent 列表)
  const [drill, setDrill] = useState<string | null>(() => (sheet && clients.some((c) => c.id === value.client) ? value.client : null));
  const [query, setQuery] = useState("");
  const root = useRef<HTMLDivElement>(null);
  // 当前模型打勾: id 对不上时 (如带 [1m] 这类后缀) 按 currentModelOf 宽松匹配
  const curKey = pickKey(value.client, currentModelOf(clients.find((c) => c.id === value.client)?.models ?? [], value.model));
  const listTab = sheet ? (drill ?? FAV_TAB) : tab;
  const sections = useMemo(() => pickerSections(clients, { tab: listTab, query, favs: picks.favs, recents: picks.recents }), [clients, listTab, query, picks]);
  // 打开时高亮当前模型 (不是第一项), 并滚到它
  const [active, setActive] = useState(() => activeOf(sections, curKey));
  useEffect(() => {
    const id = requestAnimationFrame(() => root.current?.querySelector("[data-current]")?.scrollIntoView({ block: "center" }));
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listTab]);
  const { model: curModel } = findModel(clients, value.client, value.model);
  const tabClient = clients.find((c) => c.id === listTab);
  const levels = effortsOf(curModel);

  const choose = (r: PickRow) => {
    // 点的就是当前模型: 只关菜单, 不发切换 (否则会按解析出的默认强度记一条 "已切换推理强度")
    if (r.key === curKey) return onDone();
    const next = resolveModelSelection(clients, { client: r.client.id, model: r.model.id, effort: value.effort });
    if (!next) return;
    modelPicks.recent(host, r.key);
    onValueChange(next);
    onDone();
  };
  const focusSearch = () => root.current?.querySelector<HTMLInputElement>("[cmdk-input]")?.focus();
  const go = (t: string) => {
    setTab(t);
    setActive(activeOf(pickerSections(clients, { tab: t, query: "", favs: picks.favs, recents: picks.recents }), curKey));
    focusSearch();
  };
  const keys = (e: KeyboardEvent) => {
    const mod = e.metaKey || e.ctrlKey;
    const side = !sheet && !query && !mod && (e.key === "ArrowLeft" || e.key === "ArrowRight");
    const jump = !sheet && mod && e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown");
    if (side || jump) {
      e.preventDefault();
      go(stepTab(tabs, tab, e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1));
    } else if (sheet && drill && !query && e.key === "Backspace") setDrill(null);
  };
  // 焦点在左栏 / 星标上时打字也进搜索框 (t3code: 打开即可打字过滤)
  const typeAnywhere = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey && t.tagName !== "INPUT") focusSearch();
  };

  const rows = (
    <>
      <CommandEmpty>
        {query ? (
          `没有匹配 "${query}" 的模型`
        ) : listTab === FAV_TAB ? (
          "还没有收藏或最近用过的模型, 点模型右边的星标收藏"
        ) : tabClient?.unavailable ? (
          <span className="flex flex-col items-center gap-2 px-4">
            <span className="break-all text-destructive">{tabClient.unavailable}</span>
            {onRetry && (
              <button type="button" onClick={() => onRetry(tabClient.id)} className="rounded-md border px-2 py-1 text-xs text-foreground hover:bg-accent">
                重试
              </button>
            )}
          </span>
        ) : (
          "这个 Agent 没有公布模型"
        )}
      </CommandEmpty>
      {sections.map((s) => (
        <CommandGroup key={s.id} heading={<SectionHead icon={s.id === "recent" ? <Clock /> : s.id === "fav" ? <Star /> : s.client?.icon} title={s.title} />} className={STICKY}>
          {s.rows.map((r) => (
            <ModelRow key={`${s.id}|${r.key}`} value={`${s.id}|${r.key}`} r={r} current={r.key === curKey} showClient={s.id === "fav" || s.id === "recent"} host={host} sheet={sheet} onPick={() => choose(r)} />
          ))}
        </CommandGroup>
      ))}
      {sheet && !drill && !query && (
        <CommandGroup heading={<SectionHead title="Agent" />} className={STICKY}>
          {clients.map((c) => (
            <CommandItem key={c.id} value={`agent|${c.id}`} onSelect={() => setDrill(c.id)} className="min-h-11 gap-3 px-3 text-[15px]">
              <span className="grid size-5 place-items-center [&_svg]:size-4">{c.icon}</span>
              <span className="min-w-0 flex-1 truncate">{c.name}</span>
              <span className="text-xs text-muted-foreground">{c.unavailable ?? `${c.models.length} 个模型`}</span>
              {c.id === value.client && <Check className="size-4 text-brand" />}
              <ChevronRight className="size-4 text-muted-foreground" />
            </CommandItem>
          ))}
        </CommandGroup>
      )}
    </>
  );

  const effort = levels.length > 0 && (
    <div className="border-t px-3 pt-1 pb-2" data-slot="model-effort">
      <EffortTrack levels={levels} value={value.effort} onValueChange={(effort) => onValueChange({ ...value, effort })} size={sheet ? "lg" : "md"} />
    </div>
  );

  const search = <CommandInput autoFocus value={query} onValueChange={setQuery} placeholder={TXT_SEARCH} aria-label={TXT_SEARCH} />;
  const cmd = (list: ReactNode) => (
    <Command shouldFilter={false} loop value={active} onValueChange={setActive} onKeyDown={keys} className="min-w-0 flex-1 rounded-none" label={TXT_TITLE}>
      {search}
      {list}
    </Command>
  );

  if (sheet)
    return (
      <div ref={root} className="flex min-h-0 flex-col" data-slot="model-sheet">
        {cmd(
          <>
            {drill && !query && (
              <button type="button" onClick={() => setDrill(null)} className="flex h-10 w-full items-center gap-1 px-3 text-sm text-muted-foreground active:bg-accent">
                <ChevronLeft className="size-4" />
                全部 Agent
              </button>
            )}
            <CommandList className="max-h-[52dvh] overscroll-contain">{rows}</CommandList>
          </>,
        )}
        {effort}
      </div>
    );

  return (
    <TooltipProvider delayDuration={400}>
      <div ref={root} onKeyDown={typeAnywhere} className="flex h-[min(26rem,calc(var(--radix-popover-content-available-height,70dvh)-0.5rem))] min-h-0" data-slot="model-picker">
        <nav aria-label="Agent" className="flex w-12 shrink-0 flex-col items-center gap-1 overflow-y-auto border-r bg-muted/30 py-1.5">
          {tabs.map((t) => {
            const c = clients.find((x) => x.id === t);
            const label = c ? (c.unavailable ? `${c.name}: ${c.unavailable}` : c.name) : "收藏与最近";
            const on = !query && t === tab;
            return (
              <Tooltip key={t}>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label={label}
                    aria-pressed={on}
                    onClick={() => (setQuery(""), go(t))}
                    className={`relative grid size-9 place-items-center rounded-md transition-colors hover:bg-foreground/10 [&_svg]:size-4 ${on ? "bg-foreground/10 text-foreground" : "text-muted-foreground"} ${c?.unavailable ? "opacity-50" : ""}`}
                  >
                    {c ? c.icon : <Star />}
                    {c?.id === value.client && <span aria-hidden className="absolute top-1 right-1 size-1.5 rounded-full bg-brand" />}
                  </button>
                </TooltipTrigger>
                <TooltipContent side="left">{label}</TooltipContent>
              </Tooltip>
            );
          })}
        </nav>
        <div className="flex w-[min(22.5rem,calc(100vw-4.5rem))] min-w-0 flex-col">
          {cmd(<CommandList className="max-h-none min-h-0 flex-1">{rows}</CommandList>)}
          {effort}
        </div>
      </div>
    </TooltipProvider>
  );
}

function SectionHead({ icon, title }: { icon?: ReactNode; title: string }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 [&_svg]:size-3.5">
      {icon}
      <span className="truncate">{title}</span>
    </span>
  );
}

function ModelRow({ r, value, current, showClient, host, sheet, onPick }: { r: PickRow; value: string; current: boolean; showClient: boolean; host: string; sheet: boolean; onPick: () => void }) {
  const name = modelName(r.model);
  const full = name === r.model.id ? name : `${name} (${r.model.id})`;
  return (
    <CommandItem value={value} disabled={r.model.disabled || Boolean(r.client.unavailable)} onSelect={onPick} data-current={current || undefined} className={`group/row gap-2 ${sheet ? "min-h-11 px-3 text-[15px]" : "min-h-9 px-2.5"}`}>
      {showClient && <span className="grid size-4 shrink-0 place-items-center [&_svg]:size-3.5">{r.client.icon}</span>}
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate">{name}</span>
            {r.model.description && <span className="truncate text-xs text-muted-foreground">{r.model.description}</span>}
          </span>
        </TooltipTrigger>
        <TooltipContent side="top" className="max-w-96 break-all">
          {showClient ? `${r.client.name} · ${full}` : full}
        </TooltipContent>
      </Tooltip>
      {r.model.badge && <span className="shrink-0 rounded bg-accent px-1 text-[10px] text-muted-foreground">{r.model.badge}</span>}
      {current && <Check className="size-4 text-brand" />}
      <button
        type="button"
        aria-label={r.fav ? `取消收藏 ${name}` : `收藏 ${name}`}
        aria-pressed={r.fav}
        onPointerDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation();
          modelPicks.toggleFav(host, r.key);
        }}
        className={`grid size-6 shrink-0 place-items-center rounded hover:bg-foreground/10 [&_svg]:size-3.5 ${r.fav ? "text-warning" : "text-muted-foreground opacity-0 group-hover/row:opacity-100 group-data-[selected=true]/row:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"}`}
      >
        <Star className={r.fav ? "fill-current" : undefined} />
      </button>
    </CommandItem>
  );
}
