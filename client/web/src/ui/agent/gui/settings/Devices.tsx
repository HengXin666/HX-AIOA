import { Button } from "@hx/ui/ui/button";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { useEffect, useState, type ReactNode } from "react";
import { kitToast } from "../../../kit/feedback";
import { useResources } from "../../../../app/hooks";
import { conn } from "../../../../agentgui/conns";
import { useAgHub, usePairs } from "../../../../agentgui/hooks";
import { allPairs, pairHost, removePair, routeBlock } from "../../../../agentgui/pairs";
import type { Device } from "../../../../agentgui/types";
import { KitConfirm } from "../../../kit";
import { ago } from "../parts";
import { Section } from "./Row";
import { KitLoading } from "../../../kit";

// 设备与配对: 经 Hub 配对这台浏览器, 以及主机上已配对的设备 (存主机)
function Bare({ children }: { title: string; sub?: string; children: ReactNode }) {
  return <div className="flex flex-col gap-3">{children}</div>;
}

// bare: 放进使用指引时不再套一层卡片; initial: 预选的主机
export function PairSection({ bare, initial = "" }: { bare?: boolean; initial?: string } = {}) {
  const Wrap = bare ? Bare : Section;
  usePairs();
  const hub = useAgHub();
  const { probes, hosts } = useResources();
  const candidates = [...new Set([...hub.hosts.map((h) => h.subject), ...probes, ...hosts.map((h) => h.subject)])].sort();
  const [subject, setSubject] = useState(initial);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!subject || !password) return;
    setBusy(true);
    try {
      const p = await pairHost(subject, password);
      kitToast.success(`已配对 ${p.host}`);
      setPassword("");
      conn(p.host).kick();
    } catch (e) {
      kitToast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Wrap title="配对这台主机" sub="经 Hub 一次, 要主账号密码; 之后浏览器直连探针, 不再经过 Hub">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="主机" className="w-56">
          <Select value={subject} onValueChange={setSubject}>
            <SelectTrigger>
              <SelectValue placeholder="选择主机" />
            </SelectTrigger>
            <SelectContent>
              {candidates.map((h) => (
                <SelectItem key={h} value={h}>
                  {h}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="密码" className="w-56">
          <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void go()} />
        </Field>
        <Button onClick={() => void go()} disabled={busy || !subject || !password}>
          {busy ? "配对中" : "配对"}
        </Button>
      </div>
      {allPairs().map((p) => (
        <div key={p.host} className="flex items-center gap-2 text-sm">
          <span className="min-w-0 flex-1 truncate text-foreground">{p.host}</span>
          <span className="truncate text-xs text-muted-foreground">{p.routes.map((r) => (routeBlock(r) ? `${r.url} (此设备不可用: ${routeBlock(r)})` : r.url)).join(", ") || "没有直连路线"}</span>
          <Button size="sm" variant="ghost" onClick={() => removePair(p.host)}>
            忘记
          </Button>
        </div>
      ))}
    </Wrap>
  );
}

export function Devices({ host }: { host: string }) {
  const c = conn(host);
  const [list, setList] = useState<Device[] | null>(null);
  useEffect(() => {
    void c.hx<Device[]>("devices/list").then(setList).catch((e: Error) => kitToast.error(e.message));
  }, [c]);
  const remove = (id: string) =>
    void c
      .hx<Device[]>("devices/remove", { id })
      .then(setList)
      .catch((e: Error) => kitToast.error(e.message));
  return (
    <Section title="已配对设备" sub="删掉后那台设备不能再直连这台主机">
      {list === null && <KitLoading />}
      {list?.map((d) => (
        <div key={d.id} className="flex items-center gap-2 text-sm">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-foreground">{d.name}</span>
            <span className="block text-xs text-muted-foreground">
              {d.id} · 配对于 {ago(d.added)}前{d.last ? ` · 最近 ${ago(d.last)}前` : ""}
            </span>
          </span>
          <KitConfirm
            trigger={
              <Button size="sm" variant="ghost">
                删除
              </Button>
            }
            title={`删除设备 "${d.name}"?`}
            description="那台设备不能再直连这台主机, 要重新配对。"
            action="删除"
            danger
            onConfirm={() => remove(d.id)}
          />
        </div>
      ))}
    </Section>
  );
}

