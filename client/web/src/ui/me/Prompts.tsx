import {
  AGENT_FAMILY_LABEL,
  FEATURED_PRODUCTS,
  parseVendor,
  promptDef,
  PROMPT_GROUPS,
  SPEC_DEFAULT,
  specStep,
  vendorChanged,
  vendorKey,
  vendorList,
  vendorModel,
  vendorName,
  vendorSteps,
  type PromptItem,
  type PromptStale,
  type SpecModelsState,
  type SpecSaved,
} from "@hx-aioa/protocol";
import { countDiff, diffLines } from "@hx/ui/agent";
import { Button } from "@hx/ui/ui/button";
import { CodeEditor } from "@hx/ui/ui/code-editor";
import { ArrowLeft, FolderGit2, SquareTerminal, Workflow } from "lucide-react";
import { useState, type ReactNode } from "react";
import { kitToast } from "../kit/feedback";
import { link, useLoc } from "../../app/router";
import { promptModels, useModelPreview, usePromptModels } from "../../core/prompt-models";
import { prompts, usePrompts } from "../../core/prompts";
import { productBrand } from "../chat/connect/connect-model";
import { KitActions, KitAvatar, KitBlock, KitConfirm, KitError, KitFold, KitLoading, KitNotice, KitQuiet, KitRow, KitRowGroup, KitTree, type KitTreeGroup } from "../kit";
import { errText } from "./parts";
import { PromptEditor } from "./PromptEditor";
import { fullSel, PromptFull } from "./PromptFull";
import { FULL_SEG, PromptMap } from "./PromptMap";
import { PromptModels } from "./PromptModels";
import { PROMPT_DECOR, PROMPT_LANG } from "./PromptText";
import { RepoPrompt } from "./RepoPrompt";
import { REPO_FILES, REPO_GROUPS, REPO_HOW, REPO_SEG, repoFilesOf, repoName } from "./repo-prompts";

// 提示词 (#313, 仅主账号): #/me/prompts 是按厂商的两栏 (#2049 方案 C: 左边选厂商, 右边只列这个厂商会收到的提示词, 改过的排最前; #/me/prompts/_vendor/<厂商>/<步> 只对它改一步),
// #/me/prompts/_all 是原来的地图与全部提示词 (不分厂商), #/me/prompts/<id> 改一份, #/me/prompts/_full/... 看拼好的全文, #/me/prompts/_repo/<仓库路径> 只读看随仓库发布的文件; 都在地址里, 后退回到地图
const TXT_CHANGED = "已改";
const changedBadge = (n: number) => (n ? [{ text: `${TXT_CHANGED} ${n}`, tone: "warning" as const }] : []);

const VENDOR_SEG = "_vendor";
const ALL_SEG = "_all";
const DEFAULT_VENDOR = vendorKey("cloud", "hark");
const EDIT_LINES = { min: 10, max: 30 };
const DIFF_CONTEXT = 3;

export default function Prompts() {
  const seg = useLoc().path.slice(1);
  const state = usePrompts();
  const st = usePromptModels();
  if (!state || !st) return <KitLoading />;
  const { items, stale } = state;
  if (!seg[0] || seg[0] === VENDOR_SEG) return <Vendors st={st} vendor={seg[1] && parseVendor(seg[1]) ? seg[1] : DEFAULT_VENDOR} step={seg[2] ?? ""} />;
  if (seg[0] === ALL_SEG) return <Landing items={items} stale={stale} />;
  if (seg[0] === FULL_SEG)
    return (
      <Frame items={items} sel={FULL_SEG}>
        <PromptFull sel={fullSel(seg.slice(1))} />
      </Frame>
    );
  if (seg[0] === REPO_SEG) {
    const path = seg.slice(1).join("/");
    return (
      <Frame items={items} sel={`${REPO_SEG}/${path}`}>
        <RepoPrompt path={path} />
      </Frame>
    );
  }
  const cur = items.find((i) => i.def.id === seg[0]);
  return <Frame items={items} sel={seg[0]}>{cur ? <PromptEditor key={`${cur.def.id}:${cur.override?.at ?? 0}`} item={cur} /> : <KitQuiet>没有这份提示词, 可能已合并或改名; 回地图看看</KitQuiet>}</Frame>;
}

function Landing({ items, stale }: { items: PromptItem[]; stale: PromptStale[] }) {
  const changed = items.filter((i) => i.override).length;
  return (
    <>
      <PromptModels />
      <KitBlock title="提示词地图" icon={<Workflow />} count={items.length} hint={`谁在哪个时刻收到哪份提示词; 点提示词进去改, 后退回到这里。${changed ? `改过 ${changed} 份 (橙点)` : "全部是默认正文"}`}>
        <PromptMap items={items} />
      </KitBlock>
      {!!stale.length && <StaleNotice stale={stale} />}
      <KitBlock title="全部提示词" count={items.length} hint="按场景分组, 业务说明见 docs/features/prompts.md">
        <PromptNav items={items} />
      </KitBlock>
      <KitBlock title="随仓库发布的提示词 (只读)" icon={<FolderGit2 />} count={REPO_FILES.length} hint={`skill, 插件 skill 与 prompt.md, 接入文档; 本页改不了, 每份标着仓库路径, ${REPO_HOW}`}>
        <RepoNav sel="" wide />
      </KitBlock>
    </>
  );
}

function StaleNotice({ stale }: { stale: PromptStale[] }) {
  return (
    <KitNotice tone="warning" title={`已失效的改写 ${stale.length} 条`}>
      <span className="flex flex-col gap-1">
        {stale.map((s) => (
          <span key={s.id} className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs">{s.id}</span>
            <span className="text-xs">{s.reason}</span>
            <Button size="sm" variant="outline" onClick={() => prompts.drop(s.id).catch((e) => kitToast.error(errText(e)))}>
              清掉
            </Button>
          </span>
        ))}
      </span>
    </KitNotice>
  );
}

function Frame({ items, sel, children }: { items: PromptItem[]; sel: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      <span>
        <Button size="sm" variant="ghost" asChild>
          <a href={link("me", "prompts", ALL_SEG)}>
            <ArrowLeft />
            回到全部提示词
          </a>
        </Button>
      </span>
      <div className="grid grid-cols-[15rem_minmax(0,1fr)] items-start gap-4">
        <div className="flex flex-col gap-3">
          <KitBlock title="提示词" count={items.length}>
            <PromptNav items={items} sel={sel} />
          </KitBlock>
          <KitBlock title="仓库文件 (只读)" count={REPO_FILES.length}>
            <RepoNav sel={sel} />
          </KitBlock>
        </div>
        {children}
      </div>
    </div>
  );
}

function NavRow({ href, title, active, mark, sub }: { href: string; title: string; active: boolean; mark?: string; sub?: string }) {
  return (
    <KitRow
      size="sm"
      title={title}
      href={href}
      arrow={false}
      active={active}
      sub={sub && <span className="font-mono">{sub}</span>}
      lines={1}
      badges={mark ? [{ text: mark, tone: mark === TXT_CHANGED ? "warning" : "muted" }] : undefined}
    />
  );
}

function PromptNav({ items, sel }: { items: PromptItem[]; sel?: string }) {
  const groups: KitTreeGroup[] = PROMPT_GROUPS.map((g, gi) => {
    const list = items.filter((i) => i.def.group === g);
    return {
      id: g,
      title: g,
      summary: [{ label: "共", value: list.length }],
      badges: changedBadge(list.filter((i) => i.override).length),
      rows: (
        <KitRowGroup inset={false} empty={false}>
          {list.map((i) => (
            <NavRow key={i.def.id} href={link("me", "prompts", i.def.id)} title={i.def.title} active={i.def.id === sel} mark={i.override ? TXT_CHANGED : undefined} />
          ))}
          {gi === 0 && <NavRow href={link("me", "prompts", FULL_SEG)} title="拼好的全文" active={sel === FULL_SEG} />}
        </KitRowGroup>
      ),
    };
  });
  return <KitTree groups={groups} />;
}

// wide: 地图页上每行写全仓库路径并标 "改仓库文件"; 窄的导航栏只写文件名, 选中的那组展开
function RepoNav({ sel, wide }: { sel: string; wide?: boolean }) {
  const groups: KitTreeGroup[] = REPO_GROUPS.map((g) => {
    const list = repoFilesOf(g);
    const at = (path: string) => sel === `${REPO_SEG}/${path}`;
    return {
      id: `${REPO_SEG}:${g.id}`,
      title: g.title,
      summary: [{ label: "共", value: list.length }],
      open: wide || list.some((f) => at(f.path)),
      rows: (
        <KitRowGroup inset={false} empty={false}>
          {list.map((f) => (
            <NavRow key={f.path} href={link("me", "prompts", REPO_SEG, ...f.path.split("/"))} title={repoName(f)} sub={wide ? f.path : undefined} mark={wide ? REPO_HOW : undefined} active={at(f.path)} />
          ))}
        </KitRowGroup>
      ),
    };
  });
  return <KitTree groups={groups} />;
}

// ---- 按厂商 (#2049 方案 C) ----

const savedOf = (st: SpecModelsState): SpecSaved => ({ active: st.active, models: st.models, vendors: st.vendors });
const modelName = (st: SpecModelsState, id: string) => [...st.presets, ...st.models].find((m) => m.id === id)?.name ?? id;
const ownOf = (st: SpecModelsState, vendor: string) => st.models.find((m) => m.vendor === vendor && st.vendors[vendor] === m.id);
const vendorHref = (vendor: string, ...rest: string[]) => link("me", "prompts", VENDOR_SEG, vendor, ...rest);

function VendorIcon({ vendor }: { vendor: string }) {
  const brand = productBrand(parseVendor(vendor)!.product);
  return brand ? <KitAvatar face={{ kind: "agent", brand }} name={vendorName(vendor)} size={18} /> : <SquareTerminal className="size-4" />;
}

function Vendors({ st, vendor, step }: { st: SpecModelsState; vendor: string; step: string }) {
  const saved = savedOf(st);
  const groups = vendorList(FEATURED_PRODUCTS, Object.keys(st.vendors));
  const label = (text: string) => <span className="px-2 text-xs text-muted-foreground">{text}</span>;
  return (
    <div className="grid grid-cols-[15rem_minmax(0,1fr)] items-start gap-4">
      <KitBlock title="厂商">
        {groups.map((g) => (
          <div key={g.family} className="flex flex-col gap-1">
            {label(AGENT_FAMILY_LABEL[g.family])}
            <KitRowGroup inset={false} empty={false}>
              {g.keys.map((k) => {
                const n = vendorChanged(saved, k).filter((c) => vendorSteps(k).includes(c.step)).length;
                return <KitRow key={k} size="sm" title={vendorName(k)} media={<VendorIcon vendor={k} />} href={vendorHref(k)} active={k === vendor} arrow={false} badges={n ? [{ text: `已改 ${n}`, tone: "warning" }] : undefined} />;
              })}
            </KitRowGroup>
          </div>
        ))}
        <div className="flex flex-col gap-1">
          {label("不分厂商")}
          <KitRowGroup inset={false} empty={false}>
            <KitRow size="sm" title="全部提示词与地图" media={<Workflow className="size-4" />} href={link("me", "prompts", ALL_SEG)} arrow={false} />
          </KitRowGroup>
        </div>
      </KitBlock>
      {step && vendorSteps(vendor).includes(step) ? <VendorStep st={st} vendor={vendor} step={step} /> : <VendorPrompts st={st} vendor={vendor} />}
    </div>
  );
}

function VendorPrompts({ st, vendor }: { st: SpecModelsState; vendor: string }) {
  const steps = vendorSteps(vendor);
  const changed = new Map(vendorChanged(savedOf(st), vendor).map((c) => [c.step, c.from]));
  const own = ownOf(st, vendor);
  const rows = [...steps.filter((s) => changed.has(s)), ...steps.filter((s) => !changed.has(s))];
  const name = vendorName(vendor);
  return (
    <KitBlock title={name} count={rows.length} hint={`${name} 会收到的提示词; 改了只对 ${name} 生效, 改过的排最前`}>
      <KitRowGroup inset={false} empty={false}>
        {rows.map((s) => {
          const from = changed.get(s);
          return (
            <KitRow
              key={s}
              size="sm"
              title={specStep(s)?.title ?? s}
              sub={<span className="font-mono">{s}</span>}
              lines={1}
              href={vendorHref(vendor, s)}
              badges={from ? [{ text: from === own?.id ? TXT_CHANGED : `${modelName(st, from)} 改`, tone: "warning" }] : undefined}
            />
          );
        })}
      </KitRowGroup>
    </KitBlock>
  );
}

/** 只对这个厂商改一步: 起始是它现在收到的正文, 差异对照默认; 还原回到它继承的 (预设或默认)。 */
function VendorStep({ st, vendor, step }: { st: SpecModelsState; vendor: string; step: string }) {
  const model = vendorModel(savedOf(st), vendor);
  const cur = useModelPreview(model, step);
  const base = useModelPreview(SPEC_DEFAULT, step);
  const now = cur.data?.step?.key === step ? cur.data.step.text : undefined;
  const orig = base.data?.step?.key === step ? base.data.step.text : undefined;
  if (cur.error || base.error) return <KitError reason={cur.error || base.error} />;
  if (now === undefined || orig === undefined) return <KitLoading />;
  return <VendorStepEdit key={`${model}:${now}`} vendor={vendor} step={step} now={now} orig={orig} mine={!!ownOf(st, vendor)?.steps[step]} />;
}

function VendorStepEdit({ vendor, step, now, orig, mine }: { vendor: string; step: string; now: string; orig: string; mine: boolean }) {
  const [draft, setDraft] = useState(now);
  const [busy, setBusy] = useState(false);
  const name = vendorName(vendor);
  const s = specStep(step);
  const dirty = draft !== now;
  const { added, removed } = countDiff(diffLines(orig, draft));
  const run = async (p: Promise<unknown>, ok: string) => {
    setBusy(true);
    await p.then(() => kitToast.success(ok), (e) => kitToast.error(errText(e)));
    setBusy(false);
  };
  return (
    <KitBlock
      title={s?.title ?? step}
      hint={`只改 ${name} 收到的这一份, 别的厂商不变。${promptDef(s?.prompt ?? "")?.reader ?? ""}`}
      action={
        <Button size="sm" variant="ghost" asChild>
          <a href={vendorHref(vendor)}>
            <ArrowLeft />
            {name} 的提示词
          </a>
        </Button>
      }
    >
      <CodeEditor value={draft} onValueChange={setDraft} language={PROMPT_LANG} decorations={PROMPT_DECOR} wrap minLines={EDIT_LINES.min} maxLines={EDIT_LINES.max} aria-label="正文" />
      <KitActions>
        <Button size="sm" disabled={!dirty || busy || !draft.trim()} onClick={() => void run(promptModels.putVendorStep(vendor, step, draft), `已保存, 只对 ${name} 生效`)}>
          保存
        </Button>
        {dirty && (
          <Button size="sm" variant="ghost" onClick={() => setDraft(now)}>
            撤销修改
          </Button>
        )}
        <KitConfirm
          trigger={
            <Button size="sm" variant="outline" disabled={!mine || busy}>
              还原
            </Button>
          }
          title={`还原 ${name} 的这一份?`}
          description="去掉你给这个厂商的改写, 回到它继承的正文 (预设或默认)。"
          action="还原"
          danger
          onConfirm={() => run(promptModels.resetVendorStep(vendor, step), "已还原")}
        />
      </KitActions>
      <KitFold title="与默认的差异" summary={added || removed ? `+${added} -${removed} 行` : "与默认一致"}>
        <CodeEditor original={orig} value={draft} language={PROMPT_LANG} decorations={PROMPT_DECOR} wrap diffContext={DIFF_CONTEXT} diffEmptyText="与默认一致" maxLines={EDIT_LINES.max} aria-label="与默认的差异" />
      </KitFold>
    </KitBlock>
  );
}
