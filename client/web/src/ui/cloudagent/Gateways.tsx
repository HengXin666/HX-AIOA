import type { CloudRegistryGateway } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { HeartPulse, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { kitToast } from "../kit/feedback";
import { type CaGatewayHealth, caGatewayHealth, caRegistry, caRegistryAdd, caRegistryRemove, caRegistryRename } from "../../core/ca-registry";
import { TXT_CA_ADD, TXT_CA_MANAGE } from "./constants";
import { err } from "./util";
import { KitConfirm, KitError, KitInlineEdit, KitLoading, KitOverlay } from "../kit";
import { msgOf } from "./errors";

const NAME_MAX = 40;

// 接入管理: 新增 (先验证健康与令牌), 改名, 删除, 健康检查; 令牌只提交不回显; 列表读本机清单, 健康直探网关 (#1737 P1)
export function Gateways({ onClose, onChanged, adding: startAdding = false }: { onClose: () => void; onChanged: () => void; adding?: boolean }) {
  const [list, setList] = useState<CloudRegistryGateway[] | null>(null);
  const [fail, setFail] = useState("");
  const [adding, setAdding] = useState(startAdding);
  // 取失败不再停在 "检查中" (p12): 画出错块, 原因原样, 可重试
  const load = () => {
    setFail("");
    void caRegistry().then(setList, (e) => setFail(msgOf(e)));
  };
  useEffect(load, []);
  const changed = () => {
    load();
    onChanged();
  };
  return (
    <KitOverlay open onClose={onClose} title={TXT_CA_MANAGE} description="每条接入是一台云 Agent 服务的地址与访问令牌, 令牌加密存服务端, 不会再显示。">
      <div className="flex max-h-[60vh] flex-col gap-2 overflow-y-auto">
        {list === null && (fail ? <KitError title="接入列表取不到" reason={fail} onRetry={load} /> : <KitLoading rows={2} />)}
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
    </KitOverlay>
  );
}

function Row({ g, onChanged }: { g: CloudRegistryGateway; onChanged: () => void }) {
  const [h, setH] = useState<CaGatewayHealth | null>(null);
  useEffect(() => {
    let live = true;
    void caGatewayHealth(g).then((r) => live && setH(r));
    return () => {
      live = false;
    };
  }, [g.id, g.base]);
  const ok = h?.ok !== false;
  const check = () =>
    void caGatewayHealth(g).then((r) => {
      setH(r);
      if (r.ok) kitToast.success(`${g.name} 连通${r.version ? ` · ${r.version}` : ""}`);
      else kitToast.error(`${g.name} 连不上`);
    }, err);
  return (
    <div className="flex items-center gap-2 rounded-lg bg-muted/50 p-2">
      <span className="min-w-0 flex-1">
        <KitInlineEdit label="接入名称" value={g.name} maxLength={NAME_MAX} onSave={(v) => caRegistryRename(g.id, v).then(onChanged)} className="block truncate text-sm font-medium text-foreground" />
        <span className="block truncate font-mono text-xs text-muted-foreground">{h?.error ?? g.base}</span>
      </span>
      <Badge variant="outline" dot={h === null ? undefined : ok ? "success" : "destructive"}>
        {h === null ? "检查中" : ok ? (h.version ?? "在线") : "连不上"}
      </Badge>
      <Button size="icon-xs" variant="ghost" aria-label="健康检查" onClick={check}>
        <HeartPulse />
      </Button>
      <KitConfirm
        trigger={
          <Button size="icon-xs" variant="ghost" aria-label="删除接入">
            <Trash2 />
          </Button>
        }
        title={`删除接入 ${g.name}?`}
        description="只删除这里保存的地址与令牌, 远端服务不受影响。"
        action="删除"
        danger
        onConfirm={() => caRegistryRemove(g.id).then(onChanged)}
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
      await caRegistryAdd({ name: name.trim(), base: base.trim(), token: token.trim() });
      kitToast.success("已接入");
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
