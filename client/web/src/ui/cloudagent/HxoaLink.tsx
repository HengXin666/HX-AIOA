import type { HxoaConn, HxoaState, HxoaToken } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { CopyField } from "@hx/ui/ui/copy-field";
import { Input } from "@hx/ui/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { Copy, ExternalLink, FolderGit2, Loader2, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { link } from "../../app/router";
import * as hx from "../../core/hxoa";
import { HxoaHomePick, hxoaHomeNote } from "../resources/HxoaHome";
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

// 与 hxoa 联动 (#187): 输入框下的浮窗, 不往输入框里塞东西。
// 能看本机工作区与已有令牌 (在线与否), 取已有令牌的连接提示, 新建令牌, 删令牌; 提示默认是复制, 要放进输入框再点一下
// 工作区的 home 库 (hxoa 2.9.0+) 在这里也能看和配: 关联后新建令牌的连接提示同时带上 home 库登录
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
      <PopoverContent align="start" side="top" className="w-96 p-3">
        {open && <Panel conns={ready} agent={agent} onPrompt={(p) => (onPrompt(p), setOpen(false))} />}
      </PopoverContent>
    </Popover>
  );
}

function Panel({ conns, agent, onPrompt }: { conns: HxoaConn[]; agent: string; onPrompt: (p: string) => void }) {
  const [conn, setConn] = useState(conns[0]!.id);
  const [state, setState] = useState<HxoaState | null>(null);
  const [ws, setWs] = useState("");
  const [label, setLabel] = useState(() => labelOf(agent));
  const [busy, setBusy] = useState("");
  const [prompt, setPrompt] = useState("");
  const reload = () =>
    hx.hxoaState(conn).then((s) => {
      setState(s);
      setWs((w) => (s.workspaces.some((x) => x.id === w) ? w : (s.workspaces[0]?.id ?? "")));
    }, err);
  useEffect(() => {
    setState(null);
    setPrompt("");
    void reload();
  }, [conn]);
  const cur = state?.workspaces.find((w) => w.id === ws);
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
  const make = () =>
    run("new", async () => {
      const r = await hx.hxoaAddToken(conn, ws, label);
      setPrompt(r.prompt);
      await reload();
    });
  const copyOf = (t: HxoaToken) =>
    run(t.id, async () => {
      const p = await hx.hxoaPrompt(conn, t.id);
      setPrompt(p);
      await navigator.clipboard.writeText(p).then(
        () => toast.success(`已复制 ${t.label} 的连接提示`),
        () => undefined,
      );
    });
  const drop = (t: HxoaToken) =>
    run(`drop.${t.id}`, async () => {
      await hx.hxoaDropToken(conn, t.id);
      toast.success(`已删除令牌 ${t.label}`);
      await reload();
    });
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <span className="text-sm font-semibold">连接本机工作区</span>
        {state?.tunnel && (
          <span
            className={`ml-auto rounded px-1.5 py-0.5 text-[11px] ${state.tunnel.state === "up" || state.tunnel.state === "ok" ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" : "bg-muted text-muted-foreground"}`}
          >
            隧道 {state.tunnel.state}
          </span>
        )}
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
        <Select value={ws} onValueChange={(v) => (setWs(v), setPrompt(""))} disabled={!state?.workspaces.length}>
          <SelectTrigger size="sm" className="min-w-0 flex-1">
            <SelectValue placeholder={state ? "没有工作区" : "加载中"} />
          </SelectTrigger>
          <SelectContent>
            {state?.workspaces.map((w) => (
              <SelectItem key={w.id} value={w.id}>
                {w.name}
                {w.online ? ` · ${w.online} 在线` : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {cur && state && (
        <div className="flex flex-col gap-1">
          {cur.home && hxoaHomeNote(cur, state.workspaces) && <p className="text-[11px] text-muted-foreground">{hxoaHomeNote(cur, state.workspaces)}</p>}
          <HxoaHomePick conn={conn} w={cur} state={state} onChanged={() => void reload()} compact />
        </div>
      )}
      {cur && cur.tokens.length > 0 && (
        <div className="flex max-h-40 flex-col gap-0.5 overflow-y-auto rounded-lg bg-muted/50 p-1">
          {cur.tokens.map((t) => (
            <div key={t.id} className="group/tk flex items-center gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-muted">
              <span className={`size-1.5 shrink-0 rounded-full ${t.online ? "bg-emerald-500" : "bg-muted-foreground/40"}`} />
              <span className="min-w-0 flex-1 truncate font-medium">{t.label}</span>
              {t.auto && <span className="text-[11px] text-muted-foreground">自动配对</span>}
              {t.home && <span className="text-[11px] text-muted-foreground">带 home 库</span>}
              <span className="text-muted-foreground">{t.online ? "在线" : t.lastSeen ? `上次 ${t.lastSeen}` : "未连过"}</span>
              <Button size="icon-xs" variant="ghost" aria-label="复制连接提示" title="复制连接提示" disabled={busy === t.id} onClick={() => void copyOf(t)}>
                {busy === t.id ? <Loader2 className="animate-spin" /> : <Copy />}
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="删除令牌"
                title="删除令牌"
                className="text-muted-foreground hover:text-destructive"
                disabled={busy === `drop.${t.id}`}
                onClick={() => void drop(t)}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <Input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={LABEL_MAX} placeholder="身份名" className="h-8 min-w-0 flex-1 text-sm" />
        <Button size="sm" disabled={!ws || !LABEL_RE.test(label) || busy === "new"} onClick={() => void make()}>
          {busy === "new" ? <Loader2 className="animate-spin" /> : <Plus />}
          新建令牌
        </Button>
      </div>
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
      <a href={link("res", "hxoa")} className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground">
        <ExternalLink className="size-3" />在 资源 → hxoa 管理工作区与权限
      </a>
    </div>
  );
}
