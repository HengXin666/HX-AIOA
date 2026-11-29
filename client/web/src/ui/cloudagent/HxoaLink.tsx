import type { HxoaConn, HxoaState } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { FolderGit2 } from "lucide-react";
import { useEffect, useState } from "react";
import * as hx from "../../core/hxoa";
import { err } from "./util";

const LABEL_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,31}$/;
const LABEL_MAX = 32;
const LABEL_FALLBACK = "cloud-agent";
const labelOf = (name: string) => {
  const s = name.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[^a-z0-9]+/, "").slice(0, LABEL_MAX);
  return LABEL_RE.test(s) ? s : LABEL_FALLBACK;
};

// 与 hxoa 联动: 给云 Agent 发一个本机工作区的连接提示 (在 hxoa 新建连接令牌, 提示放进输入框, 主人看过再发)
export function HxoaLink({ agent, onPrompt }: { agent: string; onPrompt: (prompt: string) => void }) {
  const [conns, setConns] = useState<HxoaConn[] | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    // hxoa 插件没启用 (403 / 404) 或没有接入时不显示按钮
    void hx.hxoaConns().then(setConns, () => setConns([]));
  }, []);
  if (!conns?.some((c) => c.hello)) return null;
  return (
    <>
      <Button size="xs" variant="ghost" onClick={() => setOpen(true)}>
        <FolderGit2 />
        本机工作区
      </Button>
      {open && <Pick conns={conns.filter((c) => c.hello)} agent={agent} onClose={() => setOpen(false)} onPrompt={onPrompt} />}
    </>
  );
}

function Pick({ conns, agent, onClose, onPrompt }: { conns: HxoaConn[]; agent: string; onClose: () => void; onPrompt: (p: string) => void }) {
  const [conn, setConn] = useState(conns[0]!.id);
  const [state, setState] = useState<HxoaState | null>(null);
  const [ws, setWs] = useState("");
  const [label, setLabel] = useState(() => labelOf(agent));
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setState(null);
    setWs("");
    void hx.hxoaState(conn).then((s) => {
      setState(s);
      setWs(s.workspaces[0]?.id ?? "");
    }, err);
  }, [conn]);
  const ok = Boolean(ws) && LABEL_RE.test(label);
  const make = async () => {
    setBusy(true);
    try {
      const r = await hx.hxoaAddToken(conn, ws, label);
      onPrompt(r.prompt);
      onClose();
    } catch (e) {
      err(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>连接本机工作区</DialogTitle>
          <DialogDescription>在 hxoa 新建一个连接令牌, 连接提示放进输入框, 看过再发给 Agent; 不用了在 hxoa 里删掉令牌即可。</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {conns.length > 1 && (
            <Field label="hxoa">
              <Select value={conn} onValueChange={setConn}>
                <SelectTrigger>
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
            </Field>
          )}
          <Field label="工作区">
            <Select value={ws} onValueChange={setWs} disabled={!state?.workspaces.length}>
              <SelectTrigger>
                <SelectValue placeholder={state ? "没有工作区" : "加载中"} />
              </SelectTrigger>
              <SelectContent>
                {state?.workspaces.map((w) => (
                  <SelectItem key={w.id} value={w.id}>
                    {w.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="身份名" description="字母或数字开头, 只含字母, 数字, . _ -">
            <Input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={LABEL_MAX} />
          </Field>
          <Button disabled={!ok || busy} onClick={() => void make()}>
            生成连接提示
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
