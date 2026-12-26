import { SPEC_PREVIEW_ROUTES, SPEC_STEPS, type SpecModel, type SpecModelsState, type SpecPreview } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { CodeEditor } from "@hx/ui/ui/code-editor";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { Layers, Plus } from "lucide-react";
import { useState } from "react";
import { promptModels, useModelPreview, usePromptModels } from "../../core/prompt-models";
import { kitToast } from "../kit/feedback";
import { KitActions, KitBlock, KitConfirm, KitError, KitFacts, KitLoading, KitNameDialog, KitNotice, KitQuiet, KitRow, KitRowGroup, KitSection, KitTabs } from "../kit";
import { errText } from "./parts";
import { PROMPT_DECOR, PROMPT_LANG, PromptText } from "./PromptText";

// 提示词特化模型 (#1780): 下拉看预设与我的模型, 预览按接法拼好的接入语, 一键设为生效; 新增 B 模型 (继承当前看的), 只重写一步, 还原一步回到父模型
const TXT_ACTIVE = "生效中";
const EDIT_LINES = { min: 6, max: 20 };

const nameOf = (st: SpecModelsState, id: string) => [...st.presets, ...st.models].find((m) => m.id === id)?.name ?? id;
const run = (p: Promise<unknown>, ok?: string) => p.then(() => ok && kitToast.success(ok), (e) => kitToast.error(errText(e)));

function ModelSelect({ st, value, onChange }: { st: SpecModelsState; value: string; onChange: (id: string) => void }) {
  const item = (m: SpecModel) => (
    <SelectItem key={m.id} value={m.id}>
      {m.name}
      {m.id === st.active ? ` · ${TXT_ACTIVE}` : ""}
    </SelectItem>
  );
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger size="sm" className="w-56" aria-label="特化模型">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          <SelectLabel>内置预设</SelectLabel>
          {st.presets.map(item)}
        </SelectGroup>
        {!!st.models.length && (
          <SelectGroup>
            <SelectLabel>我的模型</SelectLabel>
            {st.models.map(item)}
          </SelectGroup>
        )}
      </SelectContent>
    </Select>
  );
}

function Preview({ data }: { data: SpecPreview }) {
  return (
    <KitTabs
      items={data.routes.map((r) => ({ id: r.route, title: r.title, content: <PromptText text={r.text} label={`${r.title} 接入语预览`} maxLines={18} /> }))}
    />
  );
}

/** 改了的步: 来自哪个模型; 自己模型的步能改能还原, 继承来的只能看。 */
function Changed({ model, data, onEdit }: { model: SpecModel; data: SpecPreview; onEdit: (step: string) => void }) {
  if (!data.changed.length) return <KitQuiet>没有改动, 每一步都继承默认</KitQuiet>;
  return (
    <KitRowGroup inset={false} empty={false}>
      {data.changed.map((c) => {
        const mine = !!model.steps[c.step];
        const own = !model.builtin && mine;
        return (
          <KitRow
            key={c.step}
            size="sm"
            title={c.title}
            sub={<span className="font-mono">{c.step}</span>}
            badges={[{ text: mine ? (model.builtin ? "本预设改写" : "本模型改写") : `继承自 ${c.from}`, tone: mine ? "warning" : "muted" }]}
            arrow={false}
            actions={
              !model.builtin && (
                <span className="flex gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => onEdit(c.step)}>
                    {own ? "改" : "重写"}
                  </Button>
                  {own && (
                    <Button size="sm" variant="ghost" onClick={() => void run(promptModels.resetStep(model.id, c.step), "已还原, 回到父模型")}>
                      还原
                    </Button>
                  )}
                </span>
              )
            }
          />
        );
      })}
    </KitRowGroup>
  );
}

/** 只重写一步: 选步骤, 起始正文是父模型这一步的生效正文, 存了只存这一步。 */
function StepEditor({ model, data, step, onStep }: { model: SpecModel; data: SpecPreview; step: string; onStep: (s: string) => void }) {
  const own = model.steps[step] ? data.changed.find((c) => c.step === step)?.text : undefined;
  const cur = data.step?.key === step ? data.step.text : own;
  const [draft, setDraft] = useState<{ step: string; text: string } | null>(null);
  const text = draft?.step === step ? draft.text : (cur ?? "");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    await run(promptModels.putStep(model.id, step, text), "已保存这一步, 其余继承");
    setBusy(false);
  };
  return (
    <KitSection title="重写一步" summary="只存这一步的改写 (diff), 其余步继承父模型; 还原即删掉这一步">
      <Select value={step} onValueChange={(s) => (onStep(s), setDraft(null))}>
        <SelectTrigger size="sm" className="w-80" aria-label="步骤">
          <SelectValue placeholder="选一步" />
        </SelectTrigger>
        <SelectContent>
          {SPEC_STEPS.map((s) => (
            <SelectItem key={s.key} value={s.key}>
              {s.title}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {step && (
        <>
          {own === undefined && <KitQuiet>这一步本模型还没改过: 起始是继承来的正文, 改了保存才覆盖父模型 (分节步只写这一节)</KitQuiet>}
          <CodeEditor value={text} onValueChange={(t) => setDraft({ step, text: t })} language={PROMPT_LANG} decorations={PROMPT_DECOR} wrap minLines={EDIT_LINES.min} maxLines={EDIT_LINES.max} aria-label="这一步的正文" />
          <KitActions>
            <Button size="sm" disabled={busy || !text.trim() || text === cur} onClick={() => void save()}>
              保存这一步
            </Button>
          </KitActions>
        </>
      )}
    </KitSection>
  );
}

export function PromptModels() {
  const st = usePromptModels();
  const [view, setView] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const [step, setStep] = useState("");
  const id = view && st && [...st.presets, ...st.models].some((m) => m.id === view) ? view : (st?.active ?? "default");
  const { data, error } = useModelPreview(id, step);
  if (!st) return <KitLoading />;
  const model = [...st.presets, ...st.models].find((m) => m.id === id)!;
  const stale = st.stale.filter((s) => s.model === id);
  const facts = [
    { label: "继承", value: data ? data.chain.map((c) => nameOf(st, c)).join(" → ") : "…" },
    { label: "改了", value: `${Object.keys(model.steps).length} 步` },
    { label: "类型", value: model.builtin ? "内置预设 (只读)" : "我的模型" },
  ];
  return (
    <KitBlock
      title="特化模型"
      icon={<Layers />}
      count={st.presets.length + st.models.length}
      hint={`选一个模型看它拼出的接入语, 设为生效后所有提示词按它的模型链取正文; 现在生效: ${nameOf(st, st.active)}`}
      action={
        <Button size="sm" variant="outline" onClick={() => setNaming(true)}>
          <Plus />
          新增 B 模型
        </Button>
      }
    >
      <KitActions>
        <ModelSelect st={st} value={id} onChange={(v) => (setView(v), setStep(""))} />
        {id === st.active ? (
          <Badge variant="outline" dot="success">
            {TXT_ACTIVE}
          </Badge>
        ) : (
          <Button size="sm" onClick={() => void run(promptModels.activate(id), `已切到 ${model.name}, 立即生效`)}>
            设为生效
          </Button>
        )}
        {!model.builtin && (
          <KitConfirm
            trigger={
              <Button size="sm" variant="ghost">
                删除模型
              </Button>
            }
            title={`删除 ${model.name}?`}
            description="只删这个模型存的几步改写; 继承它的模型改挂到它的父模型, 生效中的回到父模型。"
            action="删除"
            danger
            onConfirm={() => run(promptModels.remove(id).then(() => setView(model.extends)), "已删除")}
          />
        )}
      </KitActions>
      {model.note && <span className="text-xs text-muted-foreground">{model.note}</span>}
      <KitFacts items={facts} />
      {!!stale.length && (
        <KitNotice tone="warning" title={`失效的改写 ${stale.length} 步`}>
          {stale.map((s) => `${s.step}: ${s.reason}`).join("\n")}
        </KitNotice>
      )}
      <KitSection title="预览" summary={`按接法拼好的接入语 (${SPEC_PREVIEW_ROUTES.length} 种), 示例值代入`}>{data ? <Preview data={data} /> : error ? <KitError reason={error} /> : <KitLoading />}</KitSection>
      <KitSection title="改了的步" summary="模型只存改了的步, 其余沿继承链取">
        {data ? <Changed model={model} data={data} onEdit={setStep} /> : <KitLoading />}
      </KitSection>
      {!model.builtin && data && <StepEditor model={model} data={data} step={step} onStep={setStep} />}
      <KitNameDialog
        open={naming}
        onClose={() => setNaming(false)}
        title="新增 B 模型"
        description={`继承 ${model.name}, 一步不改; 之后只重写想改的那一步`}
        placeholder="比如: 我的 Hark"
        confirm="新增"
        onSubmit={async (name) => {
          const m = await promptModels.create(name, id).catch((e) => void kitToast.error(errText(e)));
          if (m) (setView(m.id), setStep(""), kitToast.success(`已新增 ${m.name}, 继承 ${model.name}`));
        }}
      />
    </KitBlock>
  );
}
