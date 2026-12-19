import { FLOW_KINDS, flowRunOpen, type FlowGraph, type FlowNodeType, type FlowResp, type FlowRun } from "@hx-aioa/protocol";
import { Blueprint, useBlueprint } from "@hx/ui/blueprint/ui";
import { Button } from "@hx/ui/ui/button";
import { Switch } from "@hx/ui/ui/switch";
import { Play, ScrollText, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { nav } from "../../app/router";
import { chats, titleOf } from "../../core/chats";
import { useChatBots } from "../../core/ctx";
import { deleteFlow, readFlow, saveFlow, startFlow } from "../../core/flows";
import { KitConfirm, KitError, KitInlineEdit, KitLoading, kitToast } from "../kit";
import { FlowDetails } from "./FlowDetails";
import { FlowRuns } from "./FlowRuns";
import { FLOW_REGISTRY, PALETTE, PALETTE_HINT, RUNS_PARAM, fromBlueprint, sameGraph, toBlueprint } from "./flow-model";

// 编排器 (#819, #/me/workflows/<id>): 左节点库, 中间 HX-UI 蓝图画布, 右节点详情; 顶栏 名字, 群, 开关, 运行记录, 删除, 保存 (未保存标点), 运行
// 运行记录抽屉开着记在查询串 ?runs=1; 只有创建者能改, 别人看到的是只读画布
const NODE_GAP = 260;
const URL_EVENT = "aioa:flow-runs";
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const onUrl = (fn: () => void) => {
  window.addEventListener("popstate", fn);
  window.addEventListener(URL_EVENT, fn);
  return () => {
    window.removeEventListener("popstate", fn);
    window.removeEventListener(URL_EVENT, fn);
  };
};
const readRuns = () => new URLSearchParams(location.search).get(RUNS_PARAM) === "1";
function setRuns(on: boolean): void {
  const url = new URL(location.href);
  if (on) url.searchParams.set(RUNS_PARAM, "1");
  else url.searchParams.delete(RUNS_PARAM);
  history.pushState(history.state, "", url);
  window.dispatchEvent(new Event(URL_EVENT));
}

function Editor({ resp, onResp }: { resp: FlowResp; onResp: (r: FlowResp) => void }) {
  const flow = resp.flow;
  const canEdit = flow.canEdit;
  const [saved, setSaved] = useState<FlowGraph>(flow.graph);
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState(false);
  const runsOpen = useSyncExternalStore(onUrl, readRuns);
  const bots = useChatBots(flow.channel) ?? [];
  const bp = useBlueprint({ registry: FLOW_REGISTRY, initial: toBlueprint(flow.graph) });
  const graph = fromBlueprint(bp.graph);
  const dirty = canEdit && !sameGraph(graph, saved);
  const meta = chats.meta(flow.channel);

  const save = async (): Promise<boolean> => {
    if (!dirty) return true;
    try {
      const r = await saveFlow(flow.id, { graph });
      setSaved(r.flow.graph);
      onResp(r);
      return true;
    } catch (e) {
      kitToast.error(errText(e));
      return false;
    }
  };
  const run = async () => {
    setBusy(true);
    try {
      if (!(await save())) return;
      await startFlow(flow.id);
      kitToast("开始运行, 群里会一步步出现");
      onResp(await readFlow(flow.id));
    } catch (e) {
      kitToast.error(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const patch = (p: { name?: string; enabled?: boolean }) => saveFlow(flow.id, p).then(onResp);
  const add = (type: FlowNodeType) => {
    const xs = bp.graph.nodes.map((n) => n.x);
    const r = bp.apply([{ op: "addNode", type, at: [xs.length ? Math.max(...xs) + NODE_GAP : 0, 0] }], { label: `加 ${FLOW_KINDS[type].title}` });
    const id = r && Object.values(r.created)[0];
    if (id) bp.select([id]);
  };
  const changeRun = (r: FlowRun) => onResp({ ...resp, runs: resp.runs.map((x) => (x.id === r.id ? r : x)) });
  const open = resp.runs.some(flowRunOpen);

  return (
    <div className="flex h-[calc(100dvh-7rem)] min-h-[520px] flex-col gap-3" data-testid="flow-editor">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex min-w-0 flex-1 items-baseline gap-2">
          <KitInlineEdit label="工作流名字" value={flow.name} maxLength={40} disabled={!canEdit} onSave={(name) => patch({ name })} className="text-base font-medium" />
          <span className="truncate text-xs text-muted-foreground">在「{meta ? titleOf(meta) : flow.channel}」跑{canEdit ? "" : " · 只有创建者能改"}</span>
        </div>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <Switch checked={flow.enabled} disabled={!canEdit} onCheckedChange={(on) => void patch({ enabled: on }).catch((e: unknown) => kitToast.error(errText(e)))} aria-label="开关" />
          {flow.enabled ? "开着" : "关着"}
        </label>
        <Button size="sm" variant="ghost" onClick={() => setRuns(true)} data-testid="flow-runs-open">
          <ScrollText />
          运行记录{open ? " · 进行中" : ""}
        </Button>
        {canEdit && (
          <Button size="icon-sm" variant="ghost" aria-label="删除工作流" title="删除工作流" onClick={() => setDel(true)}>
            <Trash2 />
          </Button>
        )}
        {canEdit && (
          <Button size="sm" variant="outline" disabled={!dirty} onClick={() => void save()} data-testid="flow-save">
            {dirty && <span aria-label="未保存" className="size-1.5 rounded-full bg-primary" />}
            保存
          </Button>
        )}
        {canEdit && (
          <Button size="sm" disabled={busy || !flow.enabled} onClick={() => void run()} title={flow.enabled ? "手动运行一次" : "先打开开关"} data-testid="flow-run-now">
            <Play />
            运行
          </Button>
        )}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[176px_minmax(0,1fr)_300px] gap-3">
        <aside className="flex flex-col gap-1.5 overflow-y-auto" aria-label="节点库">
          <span className="px-1 text-xs text-muted-foreground">节点库 · 点一下放到画布</span>
          {PALETTE.map((t) => (
            <Button key={t} variant="outline" className="h-auto flex-col items-start gap-0.5 py-2 text-left whitespace-normal" disabled={!canEdit} onClick={() => add(t)} data-testid={`flow-add-${t}`}>
              <span className="text-sm">{FLOW_KINDS[t].title}</span>
              <span className="text-xs font-normal text-muted-foreground">{PALETTE_HINT[t]}</span>
            </Button>
          ))}
        </aside>
        <div className="min-h-0 overflow-hidden rounded-xl border border-border">
          <Blueprint editor={bp} readOnly={!canEdit} minimap={false} placeKeys={false} breadcrumb={false} wheel="zoom" className="h-full" aria-label="工作流画布" />
        </div>
        <aside className="min-h-0 overflow-y-auto rounded-xl border border-border p-4" aria-label="节点详情">
          <FlowDetails bp={bp} bots={bots} readOnly={!canEdit} />
        </aside>
      </div>
      <FlowRuns open={runsOpen} onClose={() => setRuns(false)} runs={resp.runs} canEdit={canEdit} onChange={changeRun} />
      <KitConfirm
        open={del}
        onOpenChange={setDel}
        title={`删除工作流「${flow.name}」?`}
        description="画布与运行记录一起删掉, 群里已发的消息不动"
        action="删除"
        danger
        onConfirm={() =>
          deleteFlow(flow.id).then(
            () => nav("me", "workflows"),
            (e: unknown) => kitToast.error(errText(e)),
          )
        }
      />
    </div>
  );
}

export function FlowEditor({ id }: { id: string }) {
  const [resp, setResp] = useState<FlowResp | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(() => {
    setErr("");
    readFlow(id).then(setResp, (e: unknown) => setErr(errText(e)));
  }, [id]);
  useEffect(load, [load]);
  if (err) return <KitError reason={err} onRetry={load} />;
  if (!resp) return <KitLoading rows={4} />;
  return <Editor key={resp.flow.id} resp={resp} onResp={setResp} />;
}
