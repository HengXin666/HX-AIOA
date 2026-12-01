import { HXOA_HOME_SINCE, hxoaAtLeast, hxoaHomeChoices, type HxoaState, type HxoaToken, type HxoaWorkspace } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@hx/ui/ui/collapsible";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMeta, ItemTitle, ItemTrigger } from "@hx/ui/ui/item";
import { Label } from "@hx/ui/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { Switch } from "@hx/ui/ui/switch";
import { Copy, GitMerge, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import * as hx from "../../core/hxoa";
import { KitChevron as Chevron } from "../kit";

const MUTED = "text-xs text-muted-foreground";

export const err = (e: unknown) => toast.error(e instanceof Error ? e.message : String(e));
export const copy = (t: string, ok = "已复制") => void navigator.clipboard.writeText(t).then(() => toast.success(ok));
const LABEL_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,31}$/;
// Select 的值不能是空串, 用它表示 "不关联"
const NO_HOME = "-";

const workerText = (t: HxoaToken) => {
  const w = t.worker;
  if (!w?.exists) return "";
  return [w.branch, w.ahead && `领先 ${w.ahead}`, w.behind && `落后 ${w.behind}`, w.dirty?.length && `${w.dirty.length} 个未提交`].filter(Boolean).join(" · ");
};

/** 一个工作区 (一行, 点开看开关, home 库与连接): 次行是路径与分支, 右侧在线数与 home 库标签。 */
export function WorkspaceRow({ id, w, state, onChanged }: { id: string; w: HxoaWorkspace; state: HxoaState; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const byId = new Map(state.workspaces.map((x) => [x.id, x]));
  const { usedBy } = hxoaHomeChoices(state.workspaces, w.id);
  const home = w.home ? byId.get(w.home) : undefined;
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="min-w-0">
      <Item className="items-start">
        <ItemContent>
          <ItemTitle title={w.name}>
            <CollapsibleTrigger asChild>
              <ItemTrigger>{w.name}</ItemTrigger>
            </CollapsibleTrigger>
          </ItemTitle>
          <ItemDescription className="font-mono">{[w.path, w.branch].filter(Boolean).join(" · ")}</ItemDescription>
        </ItemContent>
        <ItemMeta>
          <span className="flex items-center gap-1">
            <span className="text-xs tabular-nums text-muted-foreground">
              {w.online}/{w.tokens.length} 在线
            </span>
            <Chevron open={open} />
          </span>
          {home && <Badge variant="outline">home: {home.name}</Badge>}
          {usedBy.length > 0 && <Badge variant="secondary">home 库</Badge>}
        </ItemMeta>
      </Item>
      <CollapsibleContent>
        <WorkspaceOpen id={id} w={w} state={state} onChanged={onChanged} />
      </CollapsibleContent>
    </Collapsible>
  );
}

function WorkspaceOpen({ id, w, state, onChanged }: { id: string; w: HxoaWorkspace; state: HxoaState; onChanged: () => void }) {
  const [label, setLabel] = useState("");
  const patch = (p: { workers?: boolean; exec?: boolean; home?: string }) => void hx.hxoaPatchWs(id, w.id, p).then(onChanged, err);
  const newToken = async () => {
    try {
      const r = await hx.hxoaAddToken(id, w.id, label.trim());
      copy(r.prompt, "连接提示已复制, 原样发给 AI");
      setLabel("");
      onChanged();
    } catch (e) {
      err(e);
    }
  };
  const tokenById = new Map(state.workspaces.flatMap((x) => x.tokens.map((t) => [t.id, t] as const)));
  return (
    <div className="flex min-w-0 flex-col gap-3 px-2 pb-3">
      <div className="flex flex-wrap items-center gap-4 text-xs text-foreground">
        <Label className="flex items-center gap-2">
          <Switch size="sm" checked={w.workers} disabled={!w.git} onCheckedChange={(v) => patch({ workers: v })} />
          workers{!w.git ? " (需要 git)" : ""}
        </Label>
        <Label className="flex items-center gap-2">
          <Switch size="sm" checked={w.exec} onCheckedChange={(v) => patch({ exec: v })} />
          允许执行命令
        </Label>
      </div>
      {hxoaAtLeast(state.server, HXOA_HOME_SINCE) ? <HomePick w={w} state={state} onPick={(home) => patch({ home })} /> : <p className={MUTED}>关联 home 库需要 hxoa {HXOA_HOME_SINCE}+, 在 hxoa 面板一键升级后可用。</p>}
      <ItemGroup size="sm" className="-mx-2">
        {w.tokens.map((t) => (
          <TokenRow key={t.id} id={id} t={t} pair={t.home ? tokenById.get(t.home) : undefined} onChanged={onChanged} />
        ))}
      </ItemGroup>
      {w.tokens.length === 0 && <p className={MUTED}>还没有连接。新建一个, 连接提示会复制好, 原样发给 AI。</p>}
      <div className="flex gap-2">
        <Input size="sm" placeholder="新连接的身份名, 如 hark" value={label} onChange={(e) => setLabel(e.target.value)} />
        <Button size="sm" disabled={!LABEL_RE.test(label.trim())} onClick={() => void newToken()}>
          新建连接
        </Button>
      </div>
      <div>
        <ConfirmDialog
          trigger={
            <Button size="xs" variant="ghost">
              <Trash2 />
              删除工作区
            </Button>
          }
          title={`删除工作区 ${w.name}?`}
          description="会吊销它的所有连接令牌; 目录本身不动。"
          confirmLabel="删除"
          tone="destructive"
          onConfirm={() => hx.hxoaDropWs(id, w.id).then(onChanged)}
        />
      </div>
    </div>
  );
}

/** 关联 home 库: 被别人当 home 库时只说明是谁在用; 否则从可选的工作区里挑一个, 或不关联。 */
function HomePick({ w, state, onPick }: { w: HxoaWorkspace; state: HxoaState; onPick: (home: string) => void }) {
  const { usedBy, choices } = hxoaHomeChoices(state.workspaces, w.id);
  if (usedBy.length) return <p className={MUTED}>是 {usedBy.map((x) => x.name).join(", ")} 的 home 库; 它们的连接在这里自动配了同名令牌。</p>;
  return (
    <Field label="关联 home 库" description="共享的架构说明, 接口契约放 home 库; 关联后这里每个连接的连接提示同时带上 home 库登录。">
      <Select value={w.home || NO_HOME} onValueChange={(v) => onPick(v === NO_HOME ? "" : v)}>
        <SelectTrigger size="sm" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NO_HOME}>不关联</SelectItem>
          {choices.map((x) => (
            <SelectItem key={x.id} value={x.id}>
              {x.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

/** 一个连接: 身份名与在线点, 次行操作数与 worker 分支; 自动配对的标出来, 配了 home 库的写在次行。 */
function TokenRow({ id, t, pair, onChanged }: { id: string; t: HxoaToken; pair?: HxoaToken; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const merge = async () => {
    setBusy(true);
    try {
      const out = await hx.hxoaMerge(id, t.id);
      toast.success("已合并", { description: out.slice(0, 300) });
      onChanged();
    } catch (e) {
      err(e);
    } finally {
      setBusy(false);
    }
  };
  const sub = [`${t.ops} 次操作`, workerText(t), pair && "带 home 库登录", t.auto && "随项目库的连接自动配对"].filter(Boolean).join(" · ");
  return (
    <Item size="sm">
      <ItemContent>
        <ItemTitle className="flex items-center gap-2">
          <Badge variant="outline" dot={t.online ? "success" : "muted"}>
            {t.label}
          </Badge>
          {t.auto && <Badge variant="secondary">自动</Badge>}
        </ItemTitle>
        <ItemDescription>{sub}</ItemDescription>
      </ItemContent>
      <ItemActions reveal="always">
        <Button size="icon-xs" variant="ghost" aria-label="复制连接提示" title="复制连接提示" onClick={() => void hx.hxoaPrompt(id, t.id).then((p) => copy(p, "连接提示已复制"), err)}>
          <Copy />
        </Button>
        {t.worker?.exists && (
          <Button size="icon-xs" variant="ghost" aria-label="合并" title="合并到当前分支" disabled={busy || !t.worker.ahead} onClick={() => void merge()}>
            <GitMerge />
          </Button>
        )}
        <ConfirmDialog
          trigger={
            <Button size="icon-xs" variant="ghost" aria-label="删除连接">
              <Trash2 />
            </Button>
          }
          title={`删除连接 ${t.label}?`}
          description={t.auto ? "下次取配对连接的连接提示时会重新建一个。" : "它立刻失去访问权; 已全部合并的分支和干净的工作树一起删掉。"}
          confirmLabel="删除"
          tone="destructive"
          onConfirm={() => hx.hxoaDropToken(id, t.id).then(onChanged)}
        />
      </ItemActions>
    </Item>
  );
}
