import { isGroupId, type FlowItem } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { Plus, Workflow } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useChats } from "../../app/hooks";
import { link, nav } from "../../app/router";
import { chats, titleOf } from "../../core/chats";
import { createFlow, listFlows } from "../../core/flows";
import { KitError, KitLoading, KitNameDialog, KitOverlay, KitQuiet, KitRow, KitRowGroup, kitToast } from "../kit";
import { FLOW_POINT, RUN_TEXT, TRIGGER_TEXT, when } from "./flow-model";

// 工作流列表 (#819): 群资料 → 工作流 (channel 给了: 本群的), 设置 → 工作流 (我建的全部); 点一条进编排器 #/me/workflows/<id>
const NAME_MAX = 40;
const open = (id: string) => nav("me", "workflows", id);
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function Row({ f, showRoom }: { f: FlowItem; showRoom: boolean }) {
  const meta = chats.meta(f.channel);
  const sub = [showRoom ? (meta ? titleOf(meta) : f.channel) : "", f.trigger === "keyword" ? `说「${f.keyword ?? ""}」触发` : TRIGGER_TEXT.manual, f.last ? `最近 ${when(f.last.at)} ${RUN_TEXT[f.last.state]}` : "还没运行过"].filter(Boolean).join(" · ");
  const badges = f.last && f.last.state !== "done" ? [{ text: RUN_TEXT[f.last.state], tone: f.last.state === "failed" ? ("danger" as const) : ("primary" as const) }] : [];
  return <KitRow title={f.name} sub={sub} media={<Workflow />} icon badges={badges} value={<Badge variant={f.enabled ? "default" : "outline"}>{f.enabled ? "开着" : "关着"}</Badge>} href={link("me", "workflows", f.id)} />;
}

/** 新建并选群 (设置里): 名字 + 群, 群只列我在的群。 */
function NewWithRoom({ onClose }: { onClose: () => void }) {
  const list = useChats();
  const rooms = list.chats.filter((c) => isGroupId(c.channel));
  const [name, setName] = useState("");
  const [room, setRoom] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = () => {
    if (!name.trim() || !room || busy) return;
    setBusy(true);
    createFlow(name.trim(), room).then(
      (r) => open(r.flow.id),
      (e: unknown) => (setBusy(false), kitToast.error(errText(e))),
    );
  };
  return (
    <KitOverlay open onClose={onClose} title="新建工作流" description="跑起来时在选的群里一步步 @ 云 Agent" action={{ label: "新建", disabled: !name.trim() || !room || busy }} onSubmit={submit}>
      <div className="flex flex-col gap-4">
        <Field label="名字">
          <Input value={name} maxLength={NAME_MAX} placeholder="如 需求到 PR" onChange={(e) => setName(e.target.value)} autoFocus />
        </Field>
        <Field label="在哪个群跑">
          <Select value={room} onValueChange={setRoom}>
            <SelectTrigger aria-label="在哪个群跑">
              <SelectValue placeholder="选一个群" />
            </SelectTrigger>
            <SelectContent>
              {rooms.map((c) => (
                <SelectItem key={c.channel} value={c.channel}>
                  {titleOf(c)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
    </KitOverlay>
  );
}

export function FlowList({ channel }: { channel?: string }) {
  const [flows, setFlows] = useState<FlowItem[] | null>(null);
  const [err, setErr] = useState("");
  const [adding, setAdding] = useState(false);
  const load = useCallback(() => {
    setErr("");
    listFlows(channel).then(setFlows, (e: unknown) => setErr(errText(e)));
  }, [channel]);
  useEffect(load, [load]);
  const add = (
    <Button size="sm" variant="outline" onClick={() => setAdding(true)} data-testid="flow-new">
      <Plus />
      新建
    </Button>
  );
  return (
    <div className="flex flex-col gap-3" data-testid="flow-list" data-point={FLOW_POINT.list}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{channel ? "本群的工作流: 跑起来在群里一步步 @ 云 Agent, 上一步的回复传给下一步" : "我建的全部工作流, 每个在选的群里跑"}</p>
        {add}
      </div>
      {err ? <KitError reason={err} onRetry={load} /> : !flows ? <KitLoading rows={3} /> : flows.length ? (
        <KitRowGroup>
          {flows.map((f) => (
            <Row key={f.id} f={f} showRoom={!channel} />
          ))}
        </KitRowGroup>
      ) : (
        <KitQuiet icon={<Workflow />} hint="新建一个, 在画布上放 Agent 节点并连线">还没有工作流</KitQuiet>
      )}
      {adding && channel && <KitNameDialog open onClose={() => setAdding(false)} title="新建工作流" description="跑起来时在本群一步步 @ 云 Agent" placeholder="如 需求到 PR" confirm="新建" maxLength={NAME_MAX} onSubmit={(name) => createFlow(name, channel).then((r) => open(r.flow.id))} />}
      {adding && !channel && <NewWithRoom onClose={() => setAdding(false)} />}
    </div>
  );
}
