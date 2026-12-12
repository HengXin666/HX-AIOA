import { HXOA_DROP_NOTE, HXOA_LOAD_FAIL, HXOA_LOAD_FIX, HXOA_PAGE_MOUNT, HXOA_REACH_TEXT, hxoaDropTitle, hxoaIsHomeLib, hxoaSplit, type HxoaConn, type HxoaReach, type HxoaState, type HxoaToken, type HxoaWorkspace } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Input } from "@hx/ui/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { Spin } from "@hx/ui/ui/spin";
import { CircleCheck, ExternalLink, FolderGit2, Loader2, Plus, ScrollText, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { KitCopy, kitToast } from "../kit/feedback";
import { link } from "../../app/router";
import * as hx from "../../core/hxoa";
import { type KitBadge, KitConfirm, KitError, KitLoading, KitNotice, KitRow, KitRowGroup, KitSection } from "../kit";
import { HxoaHomePick, hxoaHomeNote } from "./HxoaHome";
import { err } from "./util";

const LABEL_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,31}$/;
const LABEL_MAX = 32;
const LABEL_FALLBACK = "cloud-agent";
const labelOf = (name: string) => {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .slice(0, LABEL_MAX);
  return LABEL_RE.test(s) ? s : LABEL_FALLBACK;
};

/** 工作区行收起时就标出 home 关系: 关联了哪个 home 库, 或它自己是 home 库 (几个项目在用)。 */
export function homeBadges(w: HxoaWorkspace, all: HxoaWorkspace[]): KitBadge[] {
  if (hxoaIsHomeLib(w, all)) {
    const n = all.filter((x) => x.home === w.id).length;
    return [{ text: n ? `home 库 · ${n} 个项目` : "home 库", tone: "muted" }];
  }
  const home = w.home ? all.find((x) => x.id === w.home) : undefined;
  return home ? [{ text: `home: ${home.name}`, tone: "primary" }] : [];
}

// 与 hxoa 联动 (#187): 输入框下的浮窗, 不往输入框里塞东西。
// 工作区排成一列 (与 hxoa 面板一样, 项目与 home 库分开), 收起时就看得到 home 关系; 点开是令牌 (各个 Agent 会话的连接), 新建令牌与关联 home 库
export function HxoaLink({ agent, onPrompt }: { agent: string; onPrompt: (prompt: string) => void }) {
  const [conns, setConns] = useState<HxoaConn[] | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    // hxoa 插件没启用 (403 / 404) 或没有接入时不显示按钮
    void hx.hxoaConns().then(setConns, () => setConns([]));
  }, []);
  const ready = conns?.filter((c) => c.hello) ?? [];
  if (!ready.length) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="xs" variant="ghost">
          <FolderGit2 />
          本机工作区
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" side="top" className="max-h-[70vh] w-[26rem] overflow-y-auto p-3">
        {open && <Panel conns={ready} agent={agent} onPrompt={(p) => (onPrompt(p), setOpen(false))} />}
      </PopoverContent>
    </Popover>
  );
}

type Ctx = { conn: string; state: HxoaState; label: string; busy: string; run: (key: string, fn: () => Promise<void>) => Promise<void>; reload: () => Promise<void>; show: (p: string) => void };

function Panel({ conns, agent, onPrompt }: { conns: HxoaConn[]; agent: string; onPrompt: (p: string) => void }) {
  const [conn, setConn] = useState(conns[0]!.id);
  const [state, setState] = useState<HxoaState | null>(null);
  const [label, setLabel] = useState(() => labelOf(agent));
  const [busy, setBusy] = useState("");
  const [prompt, setPrompt] = useState("");
  const [reach, setReach] = useState<HxoaReach | null>(null);
  const [loadErr, setLoadErr] = useState("");
  // 只认最后一次出的连接提示的探测结果, 先发的慢探测回来不覆盖
  const probe = useRef(0);
  // 读失败不留旧列表, 给出错态与重试 (同安卓)
  const reload = () =>
    hx.hxoaState(conn).then(
      (s) => (setState(s), setLoadErr("")),
      (e: unknown) => (setState(null), setPrompt(""), setReach(null), setLoadErr(e instanceof Error ? e.message : String(e))),
    );
  // 每次出连接提示都重新验公网 (同 hxoa 本机面板), 不通也能复制或放进输入框, 但两个按钮都写 仍然...; 验证中两个按钮先不能点
  const show = (p: string) => {
    const n = ++probe.current;
    setPrompt(p);
    if (!state) return;
    setReach({ state: "checking" });
    void hx.hxoaReach(state).then((r) => probe.current === n && setReach(r));
  };
  useEffect(() => {
    probe.current++;
    setState(null);
    setLoadErr("");
    setPrompt("");
    setReach(null);
    void reload();
  }, [conn]);
  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      err(e);
    } finally {
      setBusy("");
    }
  };
  const split = state ? hxoaSplit(state.workspaces) : null;
  const checking = reach?.state === "checking";
  const ctx: Ctx | null = state ? { conn, state, label, busy, run, reload, show } : null;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <span className="flex-1 text-sm font-semibold">连接本机工作区</span>
        {state?.tunnel && <Badge variant="outline" dot={state.tunnel.state === "up" || state.tunnel.state === "ok" || state.tunnel.state === "running" ? "success" : "muted"}>隧道 {state.tunnel.state}</Badge>}
      </div>
      <div className="flex gap-2">
        {conns.length > 1 && (
          <Select value={conn} onValueChange={setConn}>
            <SelectTrigger size="sm" className="w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {conns.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={LABEL_MAX} placeholder="新令牌的身份名" className="h-8 min-w-0 flex-1 text-sm" />
      </div>
      {!state && (loadErr ? <KitError title={HXOA_LOAD_FAIL} reason={loadErr} onRetry={() => (setLoadErr(""), void reload())}>{HXOA_LOAD_FIX}</KitError> : <KitLoading />)}
      {ctx && split && (
        <>
          <KitRowGroup empty="没有项目工作区">{split.projects.map((w) => <WsRow key={w.id} w={w} ctx={ctx} />)}</KitRowGroup>
          {split.libs.length > 0 && (
            <KitSection title="home 库">
              <KitRowGroup>{split.libs.map((w) => <WsRow key={w.id} w={w} ctx={ctx} />)}</KitRowGroup>
            </KitSection>
          )}
        </>
      )}
      {prompt && (
        <div className="flex flex-col gap-2">
          {reach && <ReachLine r={reach} />}
          <KitCopy field title="连接提示" value={prompt} multiline maxHeight={140} disabled={checking} label={reach?.state === "bad" ? HXOA_REACH_TEXT.copyAnyway : HXOA_REACH_TEXT.copy} />
          <div className="flex justify-end">
            <Button size="xs" variant="outline" disabled={checking} onClick={() => onPrompt(prompt)} data-hxoa-put="">
              {reach?.state === "bad" ? HXOA_REACH_TEXT.putAnyway : HXOA_REACH_TEXT.put}
            </Button>
          </div>
        </div>
      )}
      <a href={link("plugins", "_page", HXOA_PAGE_MOUNT)} className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        <ExternalLink className="size-3" />在 hxoa 页面管理工作区, home 库与权限
      </a>
    </div>
  );
}

/** 一个工作区: 收起是名称, 目录, 在线数与 home 标签; 点开是它的令牌, 新建令牌与 home 库设置。 */
function WsRow({ w, ctx }: { w: HxoaWorkspace; ctx: Ctx }) {
  const all = ctx.state.workspaces;
  const note = hxoaHomeNote(w, all);
  const make = () =>
    ctx.run(`new.${w.id}`, async () => {
      const r = await hx.hxoaAddToken(ctx.conn, w.id, ctx.label);
      ctx.show(r.prompt);
      await ctx.reload();
    });
  return (
    <KitRow
      title={w.name || w.path}
      sub={w.path}
      value={`${w.online} 在线`}
      tone={w.online ? "success" : "muted"}
      badges={homeBadges(w, all)}
      open={
        <div className="flex flex-col gap-2 pb-2">
          {note && <p className="text-xs text-muted-foreground">{note}</p>}
          {/* home 库是整个工作区的设置, 放令牌上面 (同安卓), 不读作新令牌的选项 */}
          {!hxoaIsHomeLib(w, all) && <HxoaHomePick conn={ctx.conn} w={w} state={ctx.state} onChanged={() => void ctx.reload()} compact />}
          <KitRowGroup empty={false} inset={false}>
            {w.tokens.map((t) => (
              <TokenRow key={t.id} t={t} ctx={ctx} />
            ))}
          </KitRowGroup>
          <div className="flex justify-end">
            <Button size="xs" variant="secondary" disabled={!LABEL_RE.test(ctx.label) || ctx.busy === `new.${w.id}`} onClick={() => void make()}>
              {ctx.busy === `new.${w.id}` ? <Loader2 className="animate-spin" /> : <Plus />}
              新建令牌 {ctx.label}
            </Button>
          </div>
        </div>
      }
    />
  );
}

/** 切点 ui.cloudagent.hxoa.prompt: 复制前的公网检查, 正在验证 / 可达 / 不通 + 原因。 */
function ReachLine({ r }: { r: HxoaReach }) {
  if (r.state === "checking")
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground" data-hxoa-reach="checking">
        <Spin size="sm" />
        {HXOA_REACH_TEXT.checking}
      </div>
    );
  if (r.state === "ok")
    return (
      <p className="flex items-center gap-1.5 text-xs text-success" data-hxoa-reach="ok">
        <CircleCheck className="size-3.5" />
        {HXOA_REACH_TEXT.ok(r.ms)}
      </p>
    );
  return (
    <KitNotice tone="danger" title={HXOA_REACH_TEXT.bad}>
      <span data-hxoa-reach="bad">
        {r.detail}。{HXOA_REACH_TEXT.fix}
      </span>
    </KitNotice>
  );
}

/** 一个连接令牌 (一个 Agent 会话的连接): 在线状态, 看连接提示 (在下方展开并先验公网, 复制在那里点; 图标不用复制图标, #630), 删除 (先确认)。 */
function TokenRow({ t, ctx }: { t: HxoaToken; ctx: Ctx }) {
  const [dropping, setDropping] = useState(false);
  const open = () => ctx.run(t.id, async () => ctx.show(await hx.hxoaPrompt(ctx.conn, t.id)));
  // 经 ctx.run: 删失败时同样就地报错, 不成未处理的拒绝
  const drop = () =>
    ctx.run(`drop.${t.id}`, async () => {
      await hx.hxoaDropToken(ctx.conn, t.id);
      kitToast.success(`已删除令牌 ${t.label}`);
      await ctx.reload();
    });
  return (
    <KitRow
      size="sm"
      title={t.label}
      badges={[{ text: t.online ? "在线" : "离线", tone: t.online ? "success" : "muted" }]}
      sub={[t.online ? "" : t.lastSeen ? `上次 ${t.lastSeen}` : "未连过", t.home ? "带 home 库" : "", t.auto ? "自动配对" : ""].filter(Boolean).join(" · ") || undefined}
      lines={1}
      actions={
        <>
          <Button size="icon-xs" variant="ghost" aria-label="看连接提示" title="看连接提示" disabled={ctx.busy === t.id} onClick={() => void open()} data-hxoa-token-prompt="">
            {ctx.busy === t.id ? <Loader2 className="animate-spin" /> : <ScrollText />}
          </Button>
          <Button size="icon-xs" variant="ghost" aria-label="删除令牌" title="删除令牌" onClick={() => setDropping(true)}>
            <Trash2 />
          </Button>
          <KitConfirm open={dropping} onOpenChange={setDropping} title={hxoaDropTitle(t.label)} description={HXOA_DROP_NOTE} action="删除" danger onConfirm={drop} />
        </>
      }
    />
  );
}
