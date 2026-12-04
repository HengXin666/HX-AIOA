import { checkPrompt, promptPreview, PROMPT_GROUPS, type PromptItem } from "@hx-aioa/protocol";
import { CodeBlock } from "@hx/ui/agent";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { Field } from "@hx/ui/ui/field";
import { Item, ItemContent, ItemGroup, ItemMeta, ItemTitle } from "@hx/ui/ui/item";
import { Textarea } from "@hx/ui/ui/textarea";
import { useState } from "react";
import { toast } from "sonner";
import { link } from "../../app/router";
import { LOCALE, TXT_LOADING } from "../../core/constants";
import { diffCount, diffText, lineDiff } from "../../core/prompt-diff";
import { prompts, usePrompts } from "../../core/prompts";
import { KitActions, KitBlock, KitFacts, KitFold, KitQuiet, KitSection, KitTable, KitTree, type KitTreeGroup } from "../kit";
import { errText } from "./parts";

// 提示词 (#313, 仅主账号): 左边按组列出全部提示词, 右边看变量, 改正文, 对比默认, 预览; 选中哪条记在地址 #/me/prompts/<id>
const TXT_CHANGED = "已改";
const MAX_CODE = 360;
const changedBadge = (n: number) => (n ? [{ text: `${TXT_CHANGED} ${n}`, tone: "warning" as const }] : []);

export default function Prompts({ arg }: { arg?: string }) {
  const items = usePrompts();
  if (!items) return <KitQuiet>{TXT_LOADING}</KitQuiet>;
  const cur = items.find((i) => i.def.id === arg) ?? items[0];
  return (
    <div className="grid grid-cols-[17rem_minmax(0,1fr)] items-start gap-4">
      <PromptNav items={items} sel={cur?.def.id} />
      {cur ? <PromptEditor key={`${cur.def.id}:${cur.override?.at ?? 0}`} item={cur} /> : <KitQuiet>没有提示词</KitQuiet>}
    </div>
  );
}

function PromptNav({ items, sel }: { items: PromptItem[]; sel?: string }) {
  const groups: KitTreeGroup[] = PROMPT_GROUPS.map((g) => {
    const list = items.filter((i) => i.def.group === g);
    return {
      id: g,
      title: g,
      summary: [{ label: "共", value: list.length }],
      badges: changedBadge(list.filter((i) => i.override).length),
      rows: (
        <ItemGroup>
          {list.map((i) => (
            <Item key={i.def.id} asChild size="sm" active={i.def.id === sel}>
              <a href={link("me", "prompts", i.def.id)}>
                <ItemContent>
                  <ItemTitle>{i.def.title}</ItemTitle>
                </ItemContent>
                {i.override && (
                  <ItemMeta>
                    <Badge variant="outline" dot="warning">
                      {TXT_CHANGED}
                    </Badge>
                  </ItemMeta>
                )}
              </a>
            </Item>
          ))}
        </ItemGroup>
      ),
    };
  });
  const changed = items.filter((i) => i.override).length;
  return (
    <KitBlock title="提示词" count={items.length} hint={changed ? `主账号改过 ${changed} 条` : "全部是默认正文"}>
      <KitTree groups={groups} />
    </KitBlock>
  );
}

function PromptEditor({ item }: { item: PromptItem }) {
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
    { label: "组", value: def.group },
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
      <KitSection title="变量" summary={def.vars.length ? "正文里写 {{变量}}, 发给 Agent 时换成实际值; 必填的删了功能就坏。" : "这条没有变量。"}>
        {!!def.vars.length && (
          <KitTable
            cols={["变量", "说明", "示例"]}
            rows={def.vars.map((v) => [
              <span key="n" className="flex items-center gap-1.5 font-mono text-xs">
                {`{{${v.name}}}`}
                {v.required && <Badge variant="secondary">必填</Badge>}
              </span>,
              v.desc,
              <span key="s" className="line-clamp-2 font-mono text-xs text-muted-foreground">
                {v.sample}
              </span>,
            ])}
          />
        )}
      </KitSection>
      <KitSection title="正文">
        <Field error={error ?? undefined}>
          <Textarea value={draft} onChange={(e) => setDraft(e.target.value)} className="max-h-[28rem] font-mono" aria-label="正文" />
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
            description="这条提示词回到仓库里的默认正文, 你的改写不再保留。"
            confirmLabel="恢复默认"
            tone="destructive"
            onConfirm={() => prompts.reset(def.id).catch((e) => toast.error(errText(e)))}
          />
        </KitActions>
      </KitSection>
      <KitFold title="与默认的差异" summary={add || del ? `+${add} -${del} 行` : "与默认一致"}>
        <CodeBlock code={diffText(diff)} language="diff" theme="auto" wrap maxHeight={MAX_CODE} />
      </KitFold>
      <KitFold title="预览" summary="用示例值代入变量" defaultOpen>
        <CodeBlock code={promptPreview(draft, def)} language="markdown" theme="auto" wrap maxHeight={MAX_CODE} />
      </KitFold>
    </KitBlock>
  );
}
