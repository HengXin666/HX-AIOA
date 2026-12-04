import type { AssembledPrompt } from "@hx-aioa/protocol";
import { CodeBlock } from "@hx/ui/agent";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { link, nav } from "../../app/router";
import { TXT_LOADING } from "../../core/constants";
import { useAssembled, type AssembleSel } from "../../core/prompts";
import { KitBlock, KitFold, KitNotice, KitQuiet, KitSection, KitTabs } from "../kit";
import { FULL_SEG } from "./PromptMap";

// 拼好的全文 (#313): 群 Agent 真正收到的专属指令与重新设置用的接入语; 选哪个群记在地址 #/me/prompts/_full/<群>/<key> 或 _full/plugin/<插件>
const PLUGIN_SEG = "plugin";
const SAMPLE = "sample";
const MAX_CODE = 520;

export function fullSel(seg: string[]): AssembleSel {
  if (seg[0] === PLUGIN_SEG && seg[1]) return { plugin: seg[1] };
  return seg[0] && seg[1] ? { channel: seg[0], key: seg[1] } : null;
}

const selKey = (s: AssembleSel) => (!s ? SAMPLE : "plugin" in s ? `${PLUGIN_SEG}/${s.plugin}` : `${s.channel}/${s.key}`);

function go(value: string): void {
  nav("me", "prompts", FULL_SEG, ...(value === SAMPLE ? [] : value.split("/")));
}

function Picker({ data, sel }: { data: AssembledPrompt; sel: AssembleSel }) {
  const how = (skill: boolean, mode?: string) => (mode === "push" ? "仅推送" : skill ? "skill" : "老接法");
  return (
    <Select value={selKey(sel)} onValueChange={go}>
      <SelectTrigger size="sm" className="w-80" aria-label="看哪个群">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={SAMPLE}>示例群 (信息流)</SelectItem>
        {data.plugins.map((p) => (
          <SelectItem key={p.id} value={`${PLUGIN_SEG}/${p.id}`}>{`示例群 + 插件 ${p.name}`}</SelectItem>
        ))}
        {data.targets.map((t) => (
          <SelectItem key={`${t.channel}/${t.key}`} value={`${t.channel}/${t.key}`}>{`${t.title} · ${t.name} (${how(t.skill, t.mode)})`}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function Parts({ data }: { data: AssembledPrompt }) {
  return (
    <KitSection title="用到的文档" summary="点开改; 插件自带的 prompt.md 归插件维护, 这里只读">
      <span className="flex flex-wrap gap-2">
        {data.parts.map((p) =>
          p.kind === "prompt" ? (
            <Button key={p.id} size="sm" variant="outline" asChild>
              <a href={link("me", "prompts", p.id)}>{p.title}</a>
            </Button>
          ) : (
            <Badge key={p.id} variant="secondary">{`${p.name} 的 prompt.md (只读)`}</Badge>
          ),
        )}
      </span>
      {data.parts.map((p) =>
        p.kind === "plugin" ? (
          <KitFold key={p.id} title={`插件 ${p.name} 自带的 prompt.md (只读)`} summary={p.source}>
            <CodeBlock code={p.text} language="markdown" theme="auto" wrap maxHeight={MAX_CODE} />
          </KitFold>
        ) : null,
      )}
    </KitSection>
  );
}

export function PromptFull({ sel }: { sel: AssembleSel }) {
  const { data, error } = useAssembled(sel);
  if (!data) return <KitBlock title="拼好的全文">{error ? <KitNotice tone="danger">{error}</KitNotice> : <KitQuiet>{TXT_LOADING}</KitQuiet>}</KitBlock>;
  const target = sel && !("plugin" in sel) ? data.targets.find((t) => t.channel === sel.channel && t.key === sel.key) : undefined;
  return (
    <KitBlock title="拼好的全文" hint={`${data.label}; 按已保存的正文现拼, 与 Agent 收到的一字不差`} action={<Picker data={data} sel={sel} />}>
      {target?.skill && <KitNotice tone="primary">这个 Agent 装了 skill, 每轮读 skill, 不拉专属指令; 专属指令只在它退回老接法时用。</KitNotice>}
      <Parts data={data} />
      <KitTabs
        items={[
          { id: "guide", title: "专属指令", content: <CodeBlock code={data.guide} language="markdown" theme="auto" wrap maxHeight={MAX_CODE} /> },
          { id: "setup", title: "接入语 (重新设置)", content: <CodeBlock code={data.setup} language="markdown" theme="auto" wrap maxHeight={MAX_CODE} /> },
        ]}
      />
    </KitBlock>
  );
}
