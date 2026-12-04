import { checkPrompt, promptPreview, type PromptItem, type PromptVar } from "@hx-aioa/protocol";
import { CodeBlock } from "@hx/ui/agent";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { Field } from "@hx/ui/ui/field";
import { Textarea } from "@hx/ui/ui/textarea";
import { useState } from "react";
import { toast } from "sonner";
import { link } from "../../app/router";
import { LOCALE, TXT_LOADING } from "../../core/constants";
import { diffCount, diffText, lineDiff } from "../../core/prompt-diff";
import { prompts, useAssembled } from "../../core/prompts";
import { KitActions, KitBlock, KitFacts, KitFold, KitQuiet, KitSection, KitTable } from "../kit";
import { errText } from "./parts";
import { FULL_SEG } from "./PromptMap";

// 一份提示词: 变量 (分节文档按节列), 正文, 与默认的差异, 示例值预览; 拼进专属指令的几份再给拼好的全文
const TXT_CHANGED = "已改";
const MAX_CODE = 360;
const IN_GUIDE = new Set(["guide", "feed-format", "plugin-task"]);
const SYNTAX = "正文里写 {{变量}}, 发出时换成实际值; 小差别用 {{#if 变量}} ... {{/if}} (取反写 {{#if !变量}}), 空值算没有; 必填的删了功能就坏。";

function VarTable({ vars }: { vars: readonly PromptVar[] }) {
  if (!vars.length) return <KitQuiet>没有变量</KitQuiet>;
  return (
    <KitTable
      cols={["变量", "说明", "示例"]}
      rows={vars.map((v) => [
        <span key="n" className="flex items-center gap-1.5 font-mono text-xs">
          {`{{${v.name}}}`}
          {v.required && <Badge variant="secondary">必填</Badge>}
        </span>,
        v.desc,
        <span key="s" className="line-clamp-2 font-mono text-xs text-muted-foreground">
          {v.sample || "(空)"}
        </span>,
      ])}
    />
  );
}

function Vars({ item }: { item: PromptItem }) {
  const { def } = item;
  if (!def.sections) return <VarTable vars={def.vars} />;
  return (
    <>
      {def.sections.map((s) => (
        <KitSection key={s.key} title={`## ${s.key} ${s.title}`} summary={s.reader}>
          <VarTable vars={s.vars} />
        </KitSection>
      ))}
    </>
  );
}

function Assembled() {
  const { data, error } = useAssembled(null);
  return (
    <KitFold title="拼好的专属指令 (示例群, 按已保存的正文)" summary={<a href={link("me", "prompts", FULL_SEG)}>换真实的群或插件看</a>}>
      {data ? <CodeBlock code={data.guide} language="markdown" theme="auto" wrap maxHeight={MAX_CODE} /> : <KitQuiet>{error || TXT_LOADING}</KitQuiet>}
    </KitFold>
  );
}

export function PromptEditor({ item }: { item: PromptItem }) {
  const { def } = item;
  const [draft, setDraft] = useState(item.effective);
  const [busy, setBusy] = useState(false);
  const error = checkPrompt(draft, def);
  const dirty = draft !== item.effective;
  const diff = lineDiff(item.default, draft);
  const { add, del } = diffCount(diff);
  const save = async () => {
    setBusy(true);
    try {
      await prompts.save(def.id, draft);
      toast.success("已保存, 立即生效");
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const facts = [
    { label: "id", value: def.id },
    { label: "场景", value: def.group },
    ...(def.sections ? [{ label: "节", value: def.sections.length }] : []),
    ...(item.override ? [{ label: "改于", value: new Date(item.override.at).toLocaleString(LOCALE) }] : []),
  ];
  return (
    <KitBlock
      title={def.title}
      hint={def.reader}
      action={
        <Badge variant="outline" dot={item.override ? "warning" : "muted"}>
          {item.override ? TXT_CHANGED : "默认"}
        </Badge>
      }
    >
      <KitFacts items={facts} />
      <KitSection title="变量" summary={SYNTAX}>
        <Vars item={item} />
      </KitSection>
      <KitSection title="正文" summary={def.sections ? "每节以 \"## <key> 标题\" 开头, 节名不能改, 各节分开发出" : undefined}>
        <Field error={error ?? undefined}>
          <Textarea value={draft} onChange={(e) => setDraft(e.target.value)} className="max-h-[32rem] font-mono text-xs" aria-label="正文" spellCheck={false} />
        </Field>
        <KitActions>
          <Button size="sm" disabled={!dirty || !!error || busy} onClick={() => void save()}>
            保存
          </Button>
          {dirty && (
            <Button size="sm" variant="ghost" onClick={() => setDraft(item.effective)}>
              撤销修改
            </Button>
          )}
          <ConfirmDialog
            trigger={
              <Button size="sm" variant="outline" disabled={!item.override}>
                恢复默认
              </Button>
            }
            title="恢复默认?"
            description="这份提示词回到仓库里的默认正文, 你的改写不再保留。"
            confirmLabel="恢复默认"
            tone="destructive"
            onConfirm={() => prompts.reset(def.id).catch((e) => toast.error(errText(e)))}
          />
        </KitActions>
      </KitSection>
      <KitFold title="与默认的差异" summary={add || del ? `+${add} -${del} 行` : "与默认一致"}>
        <CodeBlock code={diffText(diff)} language="diff" theme="auto" wrap maxHeight={MAX_CODE} />
      </KitFold>
      <KitFold title="预览" summary="用示例值代入变量与条件" defaultOpen>
        <CodeBlock code={promptPreview(draft, def)} language="markdown" theme="auto" wrap maxHeight={MAX_CODE} />
      </KitFold>
      {IN_GUIDE.has(def.id) && <Assembled />}
    </KitBlock>
  );
}
