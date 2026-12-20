import { FLOW_KINDS, FLOW_KIND_HINT, FLOW_LOOPS_MAX, FLOW_VAR_INPUT, FLOW_VAR_TRIGGER, ctxMention, flowSpec, type CtxChatBot, type FlowNodeType, type FlowSession, type FlowSpec, type FlowTriggerMode } from "@hx-aioa/protocol";
import type { BlueprintNode } from "@hx/ui/blueprint";
import type { BlueprintHandle } from "@hx/ui/blueprint/ui";
import { Button } from "@hx/ui/ui/button";
import { CodeEditor, TEMPLATE_DECORATIONS } from "@hx/ui/ui/code-editor";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { useRef, type ReactNode } from "react";
import { KitQuiet, KitSegment } from "../kit";
import { SESSION_TEXT, TRIGGER_TEXT } from "./flow-model";

// 编排器右侧的节点详情 (#819): 选中节点的参数按种类排, 改动经蓝图 setValue 进历史 (Ctrl+Z 撤回), 同一字段连续输入并成一步
const TRIGGERS: FlowTriggerMode[] = ["manual", "keyword"];
const SESSIONS: FlowSession[] = ["resume", "fresh"];
const PROMPT_LINES = 8;
const VARS = [
  { v: FLOW_VAR_INPUT, hint: "上一步的输出" },
  { v: FLOW_VAR_TRIGGER, hint: "触发那句话" },
];

type Put = (key: string, value: unknown) => void;

/** 多行模板框: 下方按钮把 {{输入}} / {{触发}} 插在光标处。 */
function Template({ label, value, put, field, readOnly, hint }: { label: string; value: string; put: Put; field: string; readOnly: boolean; hint?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const insert = (v: string) => {
    const el = ref.current;
    const at = el ? el.selectionStart : value.length;
    const end = el ? el.selectionEnd : value.length;
    put(field, value.slice(0, at) + v + value.slice(end));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + v.length, at + v.length);
    });
  };
  return (
    <Field label={label} description={hint}>
      <CodeEditor ref={ref} value={value} onValueChange={(v) => put(field, v)} language="markdown" decorations={TEMPLATE_DECORATIONS} wrap minLines={PROMPT_LINES} maxLines={PROMPT_LINES * 2} readOnly={readOnly} aria-label={label} />
      {!readOnly && (
        <div className="flex flex-wrap gap-1.5">
          {VARS.map((x) => (
            <Button key={x.v} size="xs" variant="outline" title={x.hint} onClick={() => insert(x.v)}>
              插入 {x.v}
            </Button>
          ))}
        </div>
      )}
    </Field>
  );
}

function AgentPick({ value, bots, put, readOnly }: { value: string; bots: CtxChatBot[]; put: Put; readOnly: boolean }) {
  const bridged = bots.filter((b) => b.mode === "bridge" && b.joined);
  const known = !value || bridged.some((b) => b.id === ctxMention(value));
  return (
    <Field label="Agent" description={!known ? "选的 Agent 已不在本群, 重选一个" : bridged.length ? "只列本群经网关接入的云 Agent" : "本群还没有经网关接入的云 Agent, 先在群资料里接入"}>
      <Select value={value ? ctxMention(value) : ""} onValueChange={(v) => put("agent", v.replace(/^ctx:/, ""))} disabled={readOnly}>
        <SelectTrigger aria-label="Agent">
          <SelectValue placeholder="选本群的云 Agent" />
        </SelectTrigger>
        <SelectContent>
          {bridged.map((b) => (
            <SelectItem key={b.id} value={b.id}>
              {b.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

function Body({ spec, put, bots, readOnly }: { spec: FlowSpec; put: Put; bots: CtxChatBot[]; readOnly: boolean }): ReactNode {
  switch (spec.kind) {
    case "trigger":
      return (
        <>
          <KitSegment label="怎么触发" options={TRIGGERS.map((t) => ({ value: t, label: TRIGGER_TEXT[t] }))} value={spec.mode} onChange={(v) => !readOnly && put("mode", v)} fill />
          {spec.mode === "keyword" && (
            <Field label="关键词">
              <Input value={spec.keyword} placeholder="群里有人说这个词就跑" readOnly={readOnly} onChange={(e) => put("keyword", e.target.value)} />
            </Field>
          )}
        </>
      );
    case "agent":
      return (
        <>
          <AgentPick value={spec.agent} bots={bots} put={put} readOnly={readOnly} />
          <Template label="提示词" field="prompt" value={spec.prompt} put={put} readOnly={readOnly} hint="跑的时候以工作流的身份在群里 @ 它, 带上这段" />
          <KitSegment label="对话" options={SESSIONS.map((s) => ({ value: s, label: SESSION_TEXT[s] }))} value={spec.session} onChange={(v) => !readOnly && put("session", v)} fill />
        </>
      );
    case "judge":
      return (
        <>
          <Field label="算通过的词">
            <Input value={spec.pass} readOnly={readOnly} onChange={(e) => put("pass", e.target.value)} />
          </Field>
          <Field label="算需改的词" description="两个词都出现时按最后出现的那个">
            <Input value={spec.changes} readOnly={readOnly} onChange={(e) => put("changes", e.target.value)} />
          </Field>
          <Field label="需改最多回线几次" description="超过就停下, 在群里说明">
            <Input type="number" min={0} max={FLOW_LOOPS_MAX} value={spec.maxLoops} readOnly={readOnly} onChange={(e) => put("maxLoops", Number(e.target.value))} />
          </Field>
        </>
      );
    case "post":
      return <Template label="发到群的文字" field="text" value={spec.text} put={put} readOnly={readOnly} />;
    case "confirm":
      return <Template label="确认时说什么" field="text" value={spec.text} put={put} readOnly={readOnly} hint="跑到这里停住, 群里出一张卡, 你在卡上点 继续 或 停止 (运行记录里也能点); 可写 {{输入}} 带上上一步的输出" />;
  }
}

/** 右侧详情: 没选节点时提示; 选了显示名称与按种类的参数。 */
export function FlowDetails({ bp, bots, readOnly }: { bp: BlueprintHandle; bots: CtxChatBot[]; readOnly: boolean }) {
  const id = bp.selection.nodes.length === 1 ? bp.selection.nodes[0] : undefined;
  const node = id ? (bp.graph.nodes.find((n) => n.id === id) as BlueprintNode | undefined) : undefined;
  if (!node || !(node.type in FLOW_KINDS)) return <KitQuiet hint="点画布上的节点, 在这里改 Agent 与提示词">选一个节点</KitQuiet>;
  const type = node.type as FlowNodeType;
  const put: Put = (key, value) => bp.apply([{ op: "setValue", node: node.id, key, value }], { tag: `${node.id}:${key}`, label: "改节点参数" });
  return (
    <div className="flex flex-col gap-4" data-testid="flow-details">
      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium">{FLOW_KINDS[type].title}</span>
        <span className="text-xs text-muted-foreground">{FLOW_KIND_HINT[type]}</span>
      </div>
      <Field label="名称">
        <Input value={node.title ?? ""} placeholder={FLOW_KINDS[type].title} readOnly={readOnly} onChange={(e) => bp.apply([{ op: "updateNode", id: node.id, title: e.target.value || null }], { tag: `${node.id}:title`, label: "改名称" })} />
      </Field>
      <Body spec={flowSpec({ type, values: node.values as Record<string, unknown> | undefined })} put={put} bots={bots} readOnly={readOnly} />
    </div>
  );
}
