import { CircleCheck, CircleDot, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from "lucide-react";
import { EXTERNAL } from "../../kit/data";
import { KIT_TEXT } from "../../kit/tone";
import type { LinkRef } from "./refs";

// #25810 提案 HX-UI KitLinkRef (安卓同名): issue / PR 胶囊, 与 KitTopicRef 胶囊同一套尺寸 (圆角满, 1px 边, 0.92em, 左右 6px);
// 图标与颜色跟 GitHub 状态: PR 已合 = 合并图标 + 成功色, 进行中 = PR 图标 + 信息色, 草稿 / 已关 = 弱色; issue 开着 = 圆点, 关了 = 勾
// 点开新标签页到 GitHub; 悬停写 "PR #1817 · 已合入 · 标题"
const STATE_TEXT = { open: "进行中", merged: "已合入", closed: "已关闭", draft: "草稿" } as const;
const PILL =
  "aioa-topicref mx-0.5 inline-flex max-w-full items-baseline gap-1 rounded-full border border-sem-border bg-sem-card px-1.5 align-baseline text-[0.92em] leading-snug no-underline hover:bg-sem-muted";

export function KitLinkRef({ value: r, point }: { value: LinkRef; point?: string }) {
  const s = r.state;
  const Icon = r.kind === "pr" ? (s === "merged" ? GitMerge : s === "closed" ? GitPullRequestClosed : s === "draft" ? GitPullRequestDraft : GitPullRequest) : s === "closed" ? CircleCheck : CircleDot;
  const tone = s === "merged" || (r.kind === "issue" && s === "closed") ? KIT_TEXT.success : s === "open" ? KIT_TEXT.primary : KIT_TEXT.muted;
  const label = `${r.kind === "pr" ? "PR" : "issue"} #${r.n}${s ? ` · ${STATE_TEXT[s]}` : ""}${r.title ? ` · ${r.title}` : ""}`;
  return (
    <a href={r.url} {...EXTERNAL} className={PILL} title={label} aria-label={label} data-point={point ?? "ui.chat.ref.link"} data-ref-kind={r.kind}>
      <Icon className={`size-[1.05em] shrink-0 self-center ${tone}`} />
      <span className="font-medium text-sem-text">
        {r.kind === "pr" ? "PR" : "issue"} #{r.n}
      </span>
    </a>
  );
}
