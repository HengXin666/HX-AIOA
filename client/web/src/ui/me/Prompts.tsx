import { PROMPT_GROUPS, type PromptItem, type PromptStale } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ArrowLeft, FolderGit2, Workflow } from "lucide-react";
import type { ReactNode } from "react";
import { kitToast } from "../kit/feedback";
import { link, useLoc } from "../../app/router";
import { prompts, usePrompts } from "../../core/prompts";
import { KitBlock, KitLoading, KitNotice, KitQuiet, KitRow, KitRowGroup, KitTree, type KitTreeGroup } from "../kit";
import { errText } from "./parts";
import { PromptEditor } from "./PromptEditor";
import { fullSel, PromptFull } from "./PromptFull";
import { FULL_SEG, PromptMap } from "./PromptMap";
import { PromptModels } from "./PromptModels";
import { RepoPrompt } from "./RepoPrompt";
import { REPO_FILES, REPO_GROUPS, REPO_HOW, REPO_SEG, repoFilesOf, repoName } from "./repo-prompts";

// 提示词 (#313, 仅主账号): #/me/prompts 是地图, #/me/prompts/<id> 改一份, #/me/prompts/_full/... 看拼好的全文, #/me/prompts/_repo/<仓库路径> 只读看随仓库发布的文件; 都在地址里, 后退回到地图
const TXT_CHANGED = "已改";
const changedBadge = (n: number) => (n ? [{ text: `${TXT_CHANGED} ${n}`, tone: "warning" as const }] : []);

export default function Prompts() {
  const seg = useLoc().path.slice(1);
  const state = usePrompts();
  if (!state) return <KitLoading />;
  const { items, stale } = state;
  if (!seg[0]) return <Landing items={items} stale={stale} />;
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
          <a href={link("me", "prompts")}>
            <ArrowLeft />
            回到地图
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
