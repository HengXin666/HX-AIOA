import { Button } from "@hx/ui/ui/button";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Switch } from "@hx/ui/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { Textarea } from "@hx/ui/ui/textarea";
import { AG_INSTANCE_KINDS } from "@hx-aioa/protocol";
import { useState } from "react";
import { kitToast } from "../../../kit/feedback";
import { conn } from "../../../../agentgui/conns";
import type { Instance } from "../../../../agentgui/types";
import { KitConfirm } from "../../../kit";
import { ClientIcon } from "../ClientIcon";
import { ClientGuide } from "./ClientGuide";
import { Section } from "./Row";

// 预设: 首次启动探针也会写入, 这里方便再加一个同类实例
const PRESETS: Omit<Instance, "id">[] = [
  { name: "Claude Code", kind: "claude", cmd: "npx", args: ["-y", "@agentclientprotocol/claude-agent-acp"] },
  { name: "Codex", kind: "codex", cmd: "npx", args: ["-y", "@agentclientprotocol/codex-acp"] },
  { name: "DSH", kind: "dsh", cmd: "npx", args: ["-y", "@openma/deepseek-harness-acp"] },
  { name: "OMP", kind: "omp", cmd: "omp", args: ["acp"] },
];
const blank = (): Instance => ({ id: "", name: "", kind: "custom", cmd: "", args: [] });
// 实例的能力开关 (没写 = 开): 探针按它声明 fs / terminal, 关掉的请求也不接
const CAPS: { key: "fs" | "terminal"; label: string }[] = [
  { key: "fs", label: "读写文件 (fs)" },
  { key: "terminal", label: "终端 (terminal)" },
];

export function Instances({ host, list }: { host: string; list: Instance[] }) {
  const c = conn(host);
  const [edit, setEdit] = useState<Instance | null>(null);
  const save = (it: Instance) =>
    void c
      .hx<Instance[]>("instances/save", it)
      .then((l) => {
        c.setInstances(l);
        setEdit(null);
      })
      .catch((e: Error) => kitToast.error(e.message));
  const del = (id: string) =>
    void c
      .hx<Instance[]>("instances/delete", { id })
      .then((l) => c.setInstances(l))
      .catch((e: Error) => kitToast.error(e.message));
  return (
    <Section title="Agent 实例" sub="ACP 启动命令 + 参数 + 环境变量; 同一种 Agent 可建多个实例" action={<ClientGuide />}>
      {list.map((it) => (
        <div key={it.id} className="flex items-center gap-2 text-sm">
          <ClientIcon of={it} className="size-5" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-foreground">{it.name}</span>
            <span className="block truncate font-mono text-xs text-muted-foreground">{[it.cmd, ...it.args].join(" ")}</span>
          </span>
          <Button size="sm" variant="ghost" onClick={() => setEdit(it)}>
            编辑
          </Button>
          <KitConfirm
            trigger={
              <Button size="sm" variant="ghost">
                删除
              </Button>
            }
            title={`删除实例 "${it.name}"?`}
            description="启动命令, 参数与环境变量一起删掉, 用它开的会话保留。"
            action="删除"
            danger
            onConfirm={() => del(it.id)}
          />
        </div>
      ))}
      {edit ? (
        <InstanceForm init={edit} onSave={save} onCancel={() => setEdit(null)} />
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => setEdit(blank())}>
            自定义命令
          </Button>
          {PRESETS.map((p) => (
            <Button key={p.name} size="sm" variant="outline" onClick={() => setEdit({ ...p, id: "" })}>
              + {p.name}
            </Button>
          ))}
        </div>
      )}
    </Section>
  );
}

function InstanceForm({ init, onSave, onCancel }: { init: Instance; onSave: (i: Instance) => void; onCancel: () => void }) {
  const [it, setIt] = useState(init);
  const [args, setArgs] = useState(init.args.join(" "));
  const [env, setEnv] = useState(Object.entries(init.env ?? {}).map(([k, v]) => `${k}=${v}`).join("\n"));
  const submit = () => {
    const envObj: Record<string, string> = {};
    for (const line of env.split("\n")) {
      const k = line.indexOf("=");
      if (k > 0) envObj[line.slice(0, k).trim()] = line.slice(k + 1).trim();
    }
    const id = it.id || `${it.kind}-${Date.now().toString(36)}`;
    onSave({ ...it, id, args: args.split(/\s+/).filter(Boolean), env: Object.keys(envObj).length ? envObj : undefined, model: it.model || undefined, mode: it.mode || undefined });
  };
  const set = (p: Partial<Instance>) => setIt({ ...it, ...p });
  return (
    <div className="grid grid-cols-2 gap-3 rounded-lg border border-border p-3">
      <Field label="显示名">
        <Input value={it.name} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <Field label="种类">
        <Select value={it.kind} onValueChange={(v) => set({ kind: v as Instance["kind"] })}>
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {AG_INSTANCE_KINDS.map((k) => (
              <SelectItem key={k} value={k}>
                {k}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field label="命令">
        <Input className="font-mono" value={it.cmd} onChange={(e) => set({ cmd: e.target.value })} />
      </Field>
      <Field label="参数 (空格分隔)">
        <Input className="font-mono" value={args} onChange={(e) => setArgs(e.target.value)} />
      </Field>
      <Field label="默认模型">
        <Input value={it.model ?? ""} onChange={(e) => set({ model: e.target.value })} />
      </Field>
      <Field label="默认权限模式">
        <Input value={it.mode ?? ""} onChange={(e) => set({ mode: e.target.value })} />
      </Field>
      <Field label="环境变量 (每行 KEY=值)" className="col-span-2">
        <Textarea className="font-mono" rows={3} value={env} onChange={(e) => setEnv(e.target.value)} />
      </Field>
      <Field label="交给 Agent 的能力 (ACP clientCapabilities)" className="col-span-2">
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-foreground">
            {CAPS.map((c) => (
              <label key={c.key} className="flex items-center gap-2">
                <Switch aria-label={c.label} checked={it[c.key] !== false} onCheckedChange={(v) => set({ [c.key]: v ? undefined : false })} />
                {c.label}
              </label>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">关掉的不再声明给 Agent, 它改用自己的工具读写文件 / 跑命令; 新建或恢复会话时生效</p>
        </div>
      </Field>
      <div className="col-span-2 flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          取消
        </Button>
        <Button onClick={submit} disabled={!it.name.trim() || !it.cmd.trim()}>
          保存
        </Button>
      </div>
    </div>
  );
}

