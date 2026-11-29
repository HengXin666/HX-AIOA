import type { CloudAgentGateway } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Check, HeartPulse, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import * as ca from "../../core/cloud-agent";
import { TXT_CA_ADD, TXT_CA_MANAGE } from "./constants";
import { err } from "./util";

const NAME_MAX = 40;

// 接入管理: 新增 (先验证健康与令牌), 改名, 删除, 健康检查; 令牌只提交不回显
export function Gateways({ onClose, onChanged, adding: startAdding = false }: { onClose: () => void; onChanged: () => void; adding?: boolean }) {
  const [list, setList] = useState<CloudAgentGateway[] | null>(null);
  const [adding, setAdding] = useState(startAdding);
  const load = () => void ca.caGateways(true).then(setList, err);
  useEffect(load, []);
  const changed = () => {
    load();
    onChanged();
  };
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{TXT_CA_MANAGE}</DialogTitle>
          <DialogDescription>每条接入是一台云 Agent 服务的地址与访问令牌, 令牌加密存服务端, 不会再显示。</DialogDescription>
        </DialogHeader>
        <div className="flex max-h-[60vh] flex-col gap-2 overflow-y-auto">
          {list === null && <p className="text-sm text-muted-foreground">检查中</p>}
          {list?.length === 0 && !adding && <p className="text-sm text-muted-foreground">还没有接入</p>}
          {list?.map((g) => <Row key={g.id} g={g} onChanged={changed} />)}
          {adding ? (
            <Add onDone={() => (setAdding(false), changed())} onCancel={() => setAdding(false)} />
          ) : (
            <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
              <Plus />
              {TXT_CA_ADD}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Row({ g, onChanged }: { g: CloudAgentGateway; onChanged: () => void }) {
  const [name, setName] = useState<string | null>(null);
  const ok = !g.error;
  const check = () =>
    void ca.caHealth(g.id).then(
      (r) => (r.ok ? toast.success(`${g.name} 连通${r.version ? ` · ${r.version}` : ""}`) : toast.error(`${g.name} 连不上`)),
      err,
    );
  const save = () => {
    const v = (name ?? "").trim();
    if (!v || v === g.name) return setName(null);
    void ca.caRenameGateway(g.id, v).then(() => (setName(null), onChanged()), err);
  };
  return (
    <div className="flex items-center gap-2 rounded-lg bg-muted/50 p-2">
      <span className="min-w-0 flex-1">
        {name === null ? (
          <span className="block truncate text-sm font-medium text-foreground">{g.name}</span>
        ) : (
          <Input size="sm" autoFocus value={name} maxLength={NAME_MAX} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} />
        )}
        <span className="block truncate font-mono text-xs text-muted-foreground">{g.error ?? g.base}</span>
      </span>
      <Badge variant="outline" dot={ok ? "success" : "destructive"}>
        {ok ? (g.health?.version ?? "在线") : "连不上"}
      </Badge>
      {name === null ? (
        <Button size="icon-xs" variant="ghost" aria-label="改名" onClick={() => setName(g.name)}>
          <Pencil />
        </Button>
      ) : (
        <Button size="icon-xs" variant="ghost" aria-label="保存" onClick={save}>
          <Check />
        </Button>
      )}
      <Button size="icon-xs" variant="ghost" aria-label="健康检查" onClick={check}>
        <HeartPulse />
      </Button>
      <ConfirmDialog
        trigger={
          <Button size="icon-xs" variant="ghost" aria-label="删除接入">
            <Trash2 />
          </Button>
        }
        title={`删除接入 ${g.name}?`}
        description="只删除这里保存的地址与令牌, 远端服务不受影响。"
        confirmLabel="删除"
        tone="destructive"
        onConfirm={() => ca.caDropGateway(g.id).then(onChanged)}
      />
    </div>
  );
}

function Add({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [base, setBase] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      await ca.caAddGateway({ name: name.trim(), base: base.trim(), token: token.trim() });
      toast.success("已接入");
      onDone();
    } catch (e) {
      err(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border p-3">
      <Field label="名字">
        <Input value={name} maxLength={NAME_MAX} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="服务地址" description="https 地址, 可以带路径前缀">
        <Input value={base} placeholder="https://" onChange={(e) => setBase(e.target.value)} />
      </Field>
      <Field label="访问令牌">
        <Input type="password" value={token} autoComplete="off" onChange={(e) => setToken(e.target.value)} />
      </Field>
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onCancel}>
          取消
        </Button>
        <Button size="sm" disabled={busy || !name.trim() || !base.trim() || !token.trim()} onClick={() => void submit()}>
          {busy ? "验证中" : "接入"}
        </Button>
      </div>
    </div>
  );
}
