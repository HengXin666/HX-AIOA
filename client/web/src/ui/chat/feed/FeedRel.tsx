import { FEED_BASIS_TEXT, FEED_REL_KIND_TEXT, FEED_REL_STRENGTH_TEXT, FEED_REL_WRONG, feedRelBasisLabel, feedRelStrength, type FeedBasis, type FeedRel } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { CircleDot, ExternalLink, FileText, Target, ThumbsUp, Undo2, Unlink } from "lucide-react";
import { EXTERNAL } from "../../../core/constants";
import { TONE, tint } from "../../kit";

// 关联与依据 (切点 ui.feed.rel 的 core:, #732): 标签 "关联 事 · 子域 · 强 / 可能相关 · 依据 N" + 一句为什么 + 依据一行一条平铺 (#851 盲审: 卡片外面直接看全, 没有下拉),
// 底部 "关联错了" 写反馈信号 (feed.signal.rel); 标了之后胶囊划掉, 强弱徽标去掉, 前面标出; 同安卓 FeedRelView.kt
// 组里 (grouped) 组头已写了事的名字, 胶囊只留 "子域 · 依据 N" 这个入口
const BASIS_ICON = { repo: FileText, issue: CircleDot, signal: ThumbsUp, src: ExternalLink } as const;
const STRENGTH_TINT = 16;
const PANEL_TINT = 6;
export const REL_WRONG_HINT = "依据不成立时告诉推送方, 下一轮不再按这条关联";
export const REL_WRONG_UNDO = `撤回${FEED_REL_WRONG}`;
export const REL_WRONG_TOAST = `已标${FEED_REL_WRONG}, 下一轮不按这条关联`;
export const REL_PANEL_TITLE = "为什么说和你有关 · 推送方读了你的项目与反馈";

type Props = { rel: FeedRel; wrong: boolean; grouped?: boolean; onWrong?: () => void };

export function FeedRelBlock({ rel, wrong, grouped, onWrong }: Props) {
  const strong = feedRelStrength(rel) === "strong";
  const tone = strong ? TONE.success : TONE.muted;
  return (
    <div className="flex flex-col gap-1.5">
      <span title={`${FEED_REL_KIND_TEXT[rel.kind]}: ${rel.goal}`} data-feed-rel="" className="inline-flex w-fit max-w-full items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-xs [&_svg]:size-3.5 [&_svg]:shrink-0">
        <Target className={wrong ? "text-muted-foreground" : "text-sem-info"} />
        {grouped ? (
          rel.area && <span className="truncate text-muted-foreground">{rel.area} ·</span>
        ) : (
          <>
            <span className="text-muted-foreground">关联</span>
            <span className={`truncate font-medium text-foreground ${wrong ? "line-through decoration-muted-foreground" : ""}`}>
              {rel.goal}
              {rel.area && <span className="font-normal text-muted-foreground"> · {rel.area}</span>}
            </span>
            {!wrong && (
              <span className={`rounded px-1 text-[11px] ${strong ? "text-sem-success" : "text-muted-foreground"}`} style={{ background: tint(tone, STRENGTH_TINT) }}>
                {FEED_REL_STRENGTH_TEXT[feedRelStrength(rel)]}
              </span>
            )}
          </>
        )}
        <span className="text-muted-foreground">{feedRelBasisLabel(rel)}</span>
      </span>
      <p className={`text-sm break-words ${wrong ? "text-muted-foreground" : "text-foreground"}`}>
        {wrong && <Badge variant="outline" className="mr-1.5 align-text-bottom">{FEED_REL_WRONG}</Badge>}
        {rel.because}
      </p>
      {(rel.basis.length > 0 || onWrong) && (
        <div className="flex flex-col gap-2 rounded-md border border-border p-2.5" style={{ background: tint(TONE.info, PANEL_TINT) }} data-feed-basis="">
          <p className="text-xs text-muted-foreground">{REL_PANEL_TITLE}</p>
          {rel.basis.map((b, i) => (
            <BasisRow key={`${i}:${b.label}`} b={b} />
          ))}
          {onWrong && (
            <div className="flex items-center gap-1 border-t border-border pt-2">
              <span className="flex-1 text-xs text-muted-foreground">{REL_WRONG_HINT}</span>
              <Button size="xs" variant="ghost" aria-pressed={wrong} onClick={onWrong}>
                {wrong ? <Undo2 /> : <Unlink />}
                {wrong ? REL_WRONG_UNDO : FEED_REL_WRONG}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function BasisRow({ b }: { b: FeedBasis }) {
  const Icon = BASIS_ICON[b.kind];
  return (
    <div className="flex gap-2 text-sm [&_svg]:mt-0.5 [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-muted-foreground">
      <Icon />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium break-words text-foreground">{b.label}</span>
          <Badge variant="outline">{FEED_BASIS_TEXT[b.kind]}</Badge>
          {/* "打开" 紧跟条目 (#851 盲审), 不隔一整行 */}
          {b.url && (
            <a href={b.url} {...EXTERNAL} className="text-xs text-brand hover:underline">
              打开
            </a>
          )}
        </span>
        {b.text && <span className="text-xs break-words text-muted-foreground">"{b.text}"</span>}
      </div>
    </div>
  );
}
