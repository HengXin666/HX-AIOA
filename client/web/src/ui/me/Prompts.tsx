import { PROMPT_GROUPS, type PromptItem, type PromptStale } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Item, ItemContent, ItemGroup, ItemMeta, ItemTitle } from "@hx/ui/ui/item";
import { ArrowLeft, Workflow } from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { link, useLoc } from "../../app/router";
import { TXT_LOADING } from "../../core/constants";
import { prompts, usePrompts } from "../../core/prompts";
import { KitBlock, KitNotice, KitQuiet, KitTree, type KitTreeGroup } from "../kit";
import { errText } from "./parts";
import { PromptEditor } from "./PromptEditor";
import { fullSel, PromptFull } from "./PromptFull";
import { FULL_SEG, PromptMap } from "./PromptMap";

// 提示词 (#313, 仅主账号): #/me/prompts 是地图, #/me/prompts/<id> 改一份, #/me/prompts/_full/... 看拼好的全文; 都在地址里, 后退回到地图
const TXT_CHANGED = "已改";
const changedBadge = (n: number) => (n ? [{ text: `${TXT_CHANGED} ${n}`, tone: "warning" as const }] : []);

export default function Prompts() {
  const seg = useLoc().path.slice(1);
  const state = usePrompts();
  if (!state) return <KitQuiet>{TXT_LOADING}</KitQuiet>;
  const { items, stale } = state;
  if (!seg[0]) return <Landing items={items} stale={stale} />;
  if (seg[0] === FULL_SEG)
    return (
      <Frame items={items} sel={FULL_SEG}>
        <PromptFull sel={fullSel(seg.slice(1))} />
      </Frame>
    );
  const cur = items.find((i) => i.def.id === seg[0]);
  return <Frame items={items} sel={seg[0]}>{cur ? <PromptEditor key={`${cur.def.id}:${cur.override?.at ?? 0}`} item={cur} /> : <KitQuiet>没有这份提示词, 可能已合并或改名; 回地图看看</KitQuiet>}</Frame>;
}

function Landing({ items, stale }: { items: PromptItem[]; stale: PromptStale[] }) {
  const changed = items.filter((i) => i.override).length;
  return (
    <>
      <KitBlock title="提示词地图" icon={<Workflow />} count={items.length} hint={`谁在哪个时刻收到哪份提示词; 点提示词进去改, 后退回到这里。${changed ? `改过 ${changed} 份 (橙点)` : "全部是默认正文"}`}>
        <PromptMap items={items} />
      </KitBlock>
      {!!stale.length && <StaleNotice stale={stale} />}
      <KitBlock title="全部提示词" count={items.length} hint="按场景分组, 业务说明见 docs/features/prompts.md">
        <PromptNav items={items} />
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
            <Button size="sm" variant="outline" onClick={() => prompts.drop(s.id).catch((e) => toast.error(errText(e)))}>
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
        <KitBlock title="提示词" count={items.length}>
          <PromptNav items={items} sel={sel} />
        </KitBlock>
        {children}
      </div>
    </div>
  );
}

function NavRow({ href, title, active, changed }: { href: string; title: string; active: boolean; changed?: boolean }) {
  return (
    <Item asChild size="sm" active={active}>
      <a href={href}>
        <ItemContent>
          <ItemTitle>{title}</ItemTitle>
        </ItemContent>
        {changed && (
          <ItemMeta>
            <Badge variant="outline" dot="warning">
              {TXT_CHANGED}
            </Badge>
          </ItemMeta>
        )}
      </a>
    </Item>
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
        <ItemGroup>
          {list.map((i) => (
            <NavRow key={i.def.id} href={link("me", "prompts", i.def.id)} title={i.def.title} active={i.def.id === sel} changed={!!i.override} />
          ))}
          {gi === 0 && <NavRow href={link("me", "prompts", FULL_SEG)} title="拼好的全文" active={sel === FULL_SEG} />}
        </ItemGroup>
      ),
    };
  });
  return <KitTree groups={groups} />;
}
