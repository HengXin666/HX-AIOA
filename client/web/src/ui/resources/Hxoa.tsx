import type { HxoaBrowse, HxoaConn, HxoaState } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Card } from "@hx/ui/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@hx/ui/ui/collapsible";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemMeta, ItemTitle, ItemTrigger } from "@hx/ui/ui/item";
import { Label } from "@hx/ui/ui/label";
import { Switch } from "@hx/ui/ui/switch";
import { CornerLeftUp, Folder, Plus, RefreshCw } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { ApiError } from "../../core/auth";
import { TXT_LOADING } from "../../core/constants";
import * as hx from "../../core/hxoa";
import { KitChevron as Chevron } from "../kit";
import { err, WorkspaceRow } from "./HxoaWorkspace";

const MUTED = "text-xs text-muted-foreground";

// hxoa 分组 (对照安卓 ui/hxoa, #144; #206 起在资源页): 工作区, worker, 连接令牌; 插件没启用 (接口 403 / 404) 时不显示, 作为整页时给一句说明
export function HxoaSection({ page = false }: { page?: boolean }) {
  const [conns, setConns] = useState<HxoaConn[] | null>(null);
  const [hidden, setHidden] = useState(false);
  const [adding, setAdding] = useState(false);
  const reload = () =>
    void hx.hxoaConns().then(setConns, (e) => (e instanceof ApiError && (e.status === 403 || e.status === 404) ? setHidden(true) : err(e)));
  useEffect(reload, []);
  if (hidden) return page ? <p className="text-sm text-muted-foreground">hxoa 插件没有启用。在 "插件" 页启用 hengxin666.hxoa 后, 这里管理本机工作区, worker 与连接令牌。</p> : null;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="flex items-center text-sm font-medium text-muted-foreground">
        <span className="flex-1">hxoa</span>
        <Button size="xs" variant="ghost" onClick={() => setAdding(true)}>
          <Plus />
          接入 hxoa
        </Button>
      </h3>
      {!conns && <p className={MUTED}>{TXT_LOADING}</p>}
      {conns?.length === 0 && <p className={MUTED}>还没有接入, 在 hxoa 面板 "远程管理" 里建管理令牌 (hxadm_ 开头)。</p>}
      {conns?.map((c) => <Conn key={c.id} c={c} onChanged={reload} />)}
      {adding && <AddConn onClose={() => setAdding(false)} onDone={reload} />}
    </section>
  );
}

/** 一台 hxoa: 收起是一行 (名字, 版本与地址, 在线), 点开是它的工作区列表。 */
function Conn({ c, onChanged }: { c: HxoaConn; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<HxoaState | null>(null);
  const [addWs, setAddWs] = useState(false);
  const load = () => void hx.hxoaState(c.id).then(setState, err);
  useEffect(() => {
    if (open) load();
  }, [open]);
  const online = Boolean(c.hello);
  return (
    <Card className="gap-0 py-1">
      <Collapsible open={open} onOpenChange={setOpen} className="min-w-0">
        <ItemGroup className="px-1">
          <Item>
            <ItemContent>
              <ItemTitle title={c.name}>
                <CollapsibleTrigger asChild>
                  <ItemTrigger>{c.name}</ItemTrigger>
                </CollapsibleTrigger>
              </ItemTitle>
              <ItemDescription>{c.hello ? `${c.hello.server} · ${c.hello.publicUrl || c.base}` : (c.error ?? c.base)}</ItemDescription>
            </ItemContent>
            <ItemMeta>
              <span className="flex items-center gap-1">
                <Badge variant="outline" dot={online ? "success" : c.kind === "agent" ? "destructive" : "muted"}>
                  {online ? "在线" : c.kind === "agent" ? "旧版, 需重接" : "离线"}
                </Badge>
                <Chevron open={open} />
              </span>
            </ItemMeta>
          </Item>
        </ItemGroup>
        <CollapsibleContent>
          <div className="flex flex-col gap-2 border-t border-border px-3 py-2">
            {!state && <p className={MUTED}>{TXT_LOADING}</p>}
            {state?.tunnel && <p className={MUTED}>隧道 {[state.tunnel.mode, state.tunnel.state, state.tunnel.error].filter(Boolean).join(" · ")}</p>}
            {state && (
              <ItemGroup className="-mx-2">
                {state.workspaces.map((w) => (
                  <WorkspaceRow key={w.id} id={c.id} w={w} state={state} onChanged={load} />
                ))}
              </ItemGroup>
            )}
            {state?.workspaces.length === 0 && <p className={MUTED}>还没有工作区。</p>}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={!online} onClick={() => setAddWs(true)}>
                <Plus />
                添加工作区
              </Button>
              <Button size="sm" variant="ghost" onClick={load}>
                <RefreshCw />
                刷新
              </Button>
              <ConfirmDialog
                trigger={<Button size="sm" variant="ghost">移除接入</Button>}
                title={`移除 ${c.name}?`}
                description="只删除这里保存的管理令牌, hxoa 那边不受影响。"
                confirmLabel="移除"
                tone="destructive"
                onConfirm={() => hx.hxoaRemove(c.id).then(onChanged)}
              />
            </div>
          </div>
        </CollapsibleContent>
      </Collapsible>
      {addWs && <AddWorkspace id={c.id} onClose={() => setAddWs(false)} onDone={load} />}
    </Card>
  );
}

function AddConn({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState("");
  const [base, setBase] = useState("https://");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      await hx.hxoaAdd({ name: name.trim(), base: base.trim(), token: token.trim() });
      onDone();
      onClose();
    } catch (e) {
      err(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>接入 hxoa</DialogTitle>
          <DialogDescription>在 hxoa 面板 "远程管理" 里建管理令牌 (需 2.4.1+)。令牌只存在服务端, 加密保存。</DialogDescription>
        </DialogHeader>
        <Field label="名字">
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="服务地址">
          <Input value={base} onChange={(e) => setBase(e.target.value)} />
        </Field>
        <Field label="管理令牌 (hxadm_ 开头)">
          <Input type="password" value={token} onChange={(e) => setToken(e.target.value)} />
        </Field>
        <Button disabled={busy || !name.trim() || !token.trim()} onClick={() => void submit()}>
          {busy ? "验证中" : "接入"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}

// 选目录: 从 hxoa 那台机器的家目录开始逐级点进去
function AddWorkspace({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => void }) {
  const [dir, setDir] = useState<HxoaBrowse | null>(null);
  const [name, setName] = useState("");
  const [workers, setWorkers] = useState(false);
  const [exec, setExec] = useState(true);
  const go = (path: string) => void hx.hxoaBrowse(id, path).then(setDir, err);
  useEffect(() => go(""), []);
  const submit = async () => {
    if (!dir) return;
    try {
      await hx.hxoaAddWs(id, { name: name.trim(), path: dir.path, workers: workers && dir.git, exec });
      onDone();
      onClose();
    } catch (e) {
      err(e);
    }
  };
  const join = (p: string, d: string) => `${p.replace(/\/+$/, "")}/${d}`;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[85vh] flex-col">
        <DialogHeader>
          <DialogTitle>添加工作区</DialogTitle>
          <DialogDescription className="font-mono break-all">{dir?.path ?? TXT_LOADING}</DialogDescription>
        </DialogHeader>
        <ItemGroup size="sm" className="min-h-0 flex-1 overflow-y-auto rounded-md border border-border p-1">
          {dir && dir.parent && dir.parent !== dir.path && <DirRow icon={<CornerLeftUp />} name=".." onOpen={() => go(dir.parent)} />}
          {dir?.dirs.map((d) => <DirRow key={d} icon={<Folder />} name={d} onOpen={() => go(join(dir.path, d))} />)}
          {dir?.dirs.length === 0 && <p className={`px-2 py-1 ${MUTED}`}>没有子目录</p>}
        </ItemGroup>
        <Field label="名字 (可选)">
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Label className="flex items-center gap-2 text-sm">
          <Switch size="sm" checked={workers && Boolean(dir?.git)} disabled={!dir?.git} onCheckedChange={setWorkers} />
          workers (每个连接独立 git 工作树){dir && !dir.git ? ", 这里不是 git 仓库" : ""}
        </Label>
        <Label className="flex items-center gap-2 text-sm">
          <Switch size="sm" checked={exec} onCheckedChange={setExec} />
          允许执行命令
        </Label>
        <Button disabled={!dir} onClick={() => void submit()}>
          用这个目录
        </Button>
      </DialogContent>
    </Dialog>
  );
}

function DirRow({ icon, name, onOpen }: { icon: ReactNode; name: string; onOpen: () => void }) {
  return (
    <Item size="sm">
      <ItemMedia variant="icon" className="text-muted-foreground">
        {icon}
      </ItemMedia>
      <ItemContent>
        <ItemTitle className="font-normal">
          <ItemTrigger onClick={onOpen}>{name}</ItemTrigger>
        </ItemTitle>
      </ItemContent>
    </Item>
  );
}
