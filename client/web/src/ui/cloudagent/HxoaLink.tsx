import { HXOA_PAGE_MOUNT, hxoaIsHomeLib, hxoaSplit, type HxoaConn, type HxoaState, type HxoaToken, type HxoaWorkspace } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { CopyField } from "@hx/ui/ui/copy-field";
import { Input } from "@hx/ui/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@hx/ui/ui/item";
import { Popover, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { Copy, ExternalLink, FolderGit2, Loader2, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { link } from "../../app/router";
import * as hx from "../../core/hxoa";
import { KitRow, KitRowGroup, KitSection, type KitBadge } from "../kit";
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
  const reload = () => hx.hxoaState(conn).then(setState, err);
  useEffect(() => {
    setState(null);
    setPrompt("");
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
  const ctx: Ctx | null = state ? { conn, state, label, busy, run, reload, show: setPrompt } : null;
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
      {!state && <p className="text-xs text-muted-foreground">加载中</p>}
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
          <CopyField label="连接提示" value={prompt} multiline maxHeight={140} onCopy={() => toast.success("已复制连接提示")} />
          <div className="flex justify-end">
            <Button size="xs" variant="outline" onClick={() => onPrompt(prompt)}>
              放进输入框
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
          <ItemGroup>
            {w.tokens.map((t) => (
              <TokenRow key={t.id} t={t} ctx={ctx} />
            ))}
          </ItemGroup>
          {!hxoaIsHomeLib(w, all) && <HxoaHomePick conn={ctx.conn} w={w} state={ctx.state} onChanged={() => void ctx.reload()} compact />}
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

/** 一个连接令牌 (一个 Agent 会话的连接): 在线状态, 复制连接提示, 删除。 */
function TokenRow({ t, ctx }: { t: HxoaToken; ctx: Ctx }) {
  const copy = () =>
    ctx.run(t.id, async () => {
      const p = await hx.hxoaPrompt(ctx.conn, t.id);
      ctx.show(p);
      await navigator.clipboard.writeText(p).then(
        () => toast.success(`已复制 ${t.label} 的连接提示`),
        () => undefined,
      );
    });
  const drop = () =>
    ctx.run(`drop.${t.id}`, async () => {
      await hx.hxoaDropToken(ctx.conn, t.id);
      toast.success(`已删除令牌 ${t.label}`);
      await ctx.reload();
    });
  return (
    <Item size="sm">
      <ItemContent>
        <ItemTitle>
          <Badge variant="outline" dot={t.online ? "success" : "muted"}>
            {t.label}
          </Badge>
        </ItemTitle>
        <ItemDescription>
          {t.online ? "在线" : t.lastSeen ? `上次 ${t.lastSeen}` : "未连过"}
          {t.home ? " · 带 home 库" : ""}
          {t.auto ? " · 自动配对" : ""}
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        <Button size="icon-xs" variant="ghost" aria-label="复制连接提示" title="复制连接提示" disabled={ctx.busy === t.id} onClick={() => void copy()}>
          {ctx.busy === t.id ? <Loader2 className="animate-spin" /> : <Copy />}
        </Button>
        <Button size="icon-xs" variant="ghost" aria-label="删除令牌" title="删除令牌" disabled={ctx.busy === `drop.${t.id}`} onClick={() => void drop()}>
          <Trash2 />
        </Button>
      </ItemActions>
    </Item>
  );
}
