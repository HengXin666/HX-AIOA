import { FLOW_IN, FLOW_KINDS, flowPalette, flowRunOpen, type CtxChatBot, type FlowGraph, type FlowNodeType, type FlowResp, type FlowRun } from "@hx-aioa/protocol";
import { boundsOf, nodeBox } from "@hx/ui/blueprint";
import { Blueprint, useBlueprint, type BlueprintHandle } from "@hx/ui/blueprint/ui";
import { Button } from "@hx/ui/ui/button";
import { Switch } from "@hx/ui/ui/switch";
import { Play, ScrollText, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { nav } from "../../app/router";
import { chats, titleOf } from "../../core/chats";
import { useChatBots, useTemplates } from "../../core/ctx";
import { deleteFlow, readFlow, saveFlow, startFlow } from "../../core/flows";
import { KitConfirm, KitError, KitInlineEdit, KitLoading, kitToast } from "../kit";
import { FlowDetails } from "./FlowDetails";
import { FlowRuns } from "./FlowRuns";
import { FlowPalette } from "./FlowPalette";
import { FLOW_POINT, RUNS_PARAM, flowRegistry, fromBlueprint, sameGraph, toBlueprint } from "./flow-model";
import { freshId, placeClick, placeDrop, type Place } from "./flow-place";

// 编排器 (#819, #/me/workflows/<id>): 左节点库, 中间 HX-UI 蓝图画布, 右节点详情; 顶栏 名字, 群, 开关, 运行记录, 删除, 保存 (未保存标点), 运行
// 运行记录抽屉开着记在查询串 ?runs=1; 只有创建者能改, 别人看到的是只读画布
// 打开时缩放不低于这个 (再小节点字就看不清), 放不下就从最左边的节点看起
const READ_Z = 0.85;
const EDGE_PAD = 32;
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

/** 新节点不在画布可见区里就平移过去 (不改缩放)。 */
function reveal(bp: BlueprintHandle, id: string): void {
  const n = bp.graph.nodes.find((x) => x.id === id);
  const el = bp.el;
  if (!n || !el) return;
  const b = nodeBox(n, bp.registry, bp.graph);
  const v = bp.viewport;
  const [l, t, r, d] = [b.x * v.z + v.x, b.y * v.z + v.y, (b.x + b.w) * v.z + v.x, (b.y + b.h) * v.z + v.y];
  if (l >= 0 && t >= 0 && r <= el.clientWidth && d <= el.clientHeight) return;
  bp.setViewport({ x: el.clientWidth / 2 - (b.x + b.w / 2) * v.z, y: el.clientHeight / 2 - (b.y + b.h / 2) * v.z, z: v.z });
}

/** 打开时蓝图按全图缩放; 太小就放大到 READ_Z, 从最左边的节点看起。 */
function readable(bp: BlueprintHandle): void {
  const el = bp.el;
  if (!el || bp.viewport.z >= READ_Z || !bp.graph.nodes.length) return;
  const b = boundsOf(bp.graph.nodes.map((n) => nodeBox(n, bp.registry, bp.graph)));
  bp.setViewport({ x: EDGE_PAD - b.x * READ_Z, y: Math.max(EDGE_PAD - b.y * READ_Z, el.clientHeight / 2 - (b.y + b.h / 2) * READ_Z), z: READ_Z });
}

function Editor({ resp, onResp, bots }: { resp: FlowResp; onResp: (r: FlowResp) => void; bots: CtxChatBot[] }) {
  const flow = resp.flow;
  const canEdit = flow.canEdit;
  const [saved, setSaved] = useState<FlowGraph>(flow.graph);
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState(false);
  const runsOpen = useSyncExternalStore(onUrl, readRuns);
  const registry = useMemo(() => flowRegistry(bots), [bots]);
  const bp = useBlueprint({ registry, initial: toBlueprint(flow.graph) });
  const canvas = useRef<HTMLDivElement>(null);
  useEffect(() => readable(bp), [bp]);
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
  const put = (type: FlowNodeType, p: Place) => {
    const id = freshId(bp.graph);
    const r = bp.apply([{ op: "addNode", id, type, at: p.at, values: { ...FLOW_KINDS[type].values } }, ...(p.from ? [{ op: "connect" as const, from: p.from, to: { node: id, pin: FLOW_IN } }] : [])], { label: `加 ${FLOW_KINDS[type].title}` });
    const made = r?.created[id] ?? id;
    bp.select([made]);
    reveal(bp, made);
  };
  // 点一下: 接在选中的节点后面, 没选放视口中央
  const add = (type: FlowNodeType) => {
    const el = bp.el;
    const center = el ? bp.toGraph(el.clientWidth / 2, el.clientHeight / 2) : { x: 0, y: 0 };
    put(type, placeClick(bp.graph, bp.registry, type, bp.selection.nodes, center));
  };
  // 拖进来: 松手在画布里才收, 放在松手处
  const drop = (type: FlowNodeType, cx: number, cy: number): boolean => {
    const box = canvas.current?.getBoundingClientRect();
    const el = bp.el;
    if (!box || !el || cx < box.left || cx > box.right || cy < box.top || cy > box.bottom) return false;
    const r = el.getBoundingClientRect();
    put(type, placeDrop(bp.graph, bp.registry, type, bp.toGraph(cx - r.left, cy - r.top)));
    return true;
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
        <FlowPalette kinds={resp.kinds ?? flowPalette()} disabled={!canEdit} onAdd={add} onDrop={drop} />
        <div ref={canvas} className="min-h-0 overflow-hidden rounded-xl border border-border" data-point={FLOW_POINT.canvas}>
          <Blueprint editor={bp} readOnly={!canEdit} minimap={false} placeKeys={false} breadcrumb={false} wheel="zoom" className="h-full" aria-label="工作流画布" />
        </div>
        <aside className="min-h-0 overflow-y-auto rounded-xl border border-border p-4" aria-label="节点详情" data-point={FLOW_POINT.details}>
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

const NO_BOTS: CtxChatBot[] = [];

/** 节点体上的 Agent 下拉照本群在读的 Agent 列: 读到 (或读失败) 才建画布。 */
function Gate({ resp, onResp }: { resp: FlowResp; onResp: (r: FlowResp) => void }) {
  const bots = useChatBots(resp.flow.channel);
  const failed = useTemplates(resp.flow.channel).error !== undefined;
  if (!bots && !failed) return <KitLoading rows={4} />;
  return <Editor resp={resp} onResp={onResp} bots={bots ?? NO_BOTS} />;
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
  return <Gate key={resp.flow.id} resp={resp} onResp={setResp} />;
}
