import { CircleCheck, GitMerge } from "lucide-react";
import { Badge } from "@hx/ui/ui/badge";
import type { ChatInfoLook } from "./look";

// 外观 → 群聊信息 的预览 (#25810, 同 TopicRefPreview 的做法): 一张示例已结议题卡按选中版式画, 只看不跳转; 真卡在群流里由 KitTopicResult 画
const HEAD = "额度未知 664/697→152/697，pool/--pick 可选 1→397 人";
const REST = "PR #1817 门禁全绿合入部署，小享 #25425 实证；大头是整份/quota 恢复，#1817 治退避 + 队首堵塞";
export function InfoLookPreview({ look }: { look: ChatInfoLook }) {
  const chip = (
    <span className="inline-flex items-baseline gap-1 rounded-full border border-sem-border bg-sem-card px-1.5 text-[0.92em]">
      <GitMerge className="size-[1.05em] self-center text-sem-success" />
      <span className="font-medium">PR #1817</span>
    </span>
  );
  return (
    <div className="flex flex-col gap-2 rounded-md border border-sem-border p-3 text-sm" data-testid="infolook-preview" data-info-look={look}>
      <div className="flex items-center gap-2">
        <span className="truncate font-semibold">无人工作自动提醒+额度未知根治</span>
        <Badge variant="outline" dot="success" className="shrink-0">
          已结
        </Badge>
      </div>
      <p className="font-medium">{HEAD}</p>
      <div className="flex items-center gap-1 text-sm">
        <span className="mr-1 text-xs text-muted-foreground">关联</span>
        {chip}
        <span className="inline-flex items-baseline gap-1 rounded-full border border-sem-border bg-sem-card px-1.5 text-[0.92em]">
          <CircleCheck className="size-[1.05em] self-center text-sem-success" />
          <span className="font-medium">#25425</span>
        </span>
      </div>
      {look === "full" && <p className="text-muted-foreground">{REST}</p>}
      {look === "card" && <span className="text-xs text-muted-foreground">› 结论全文 (折叠)</span>}
      {look === "compact" && <span className="text-xs text-muted-foreground">细节进议题看</span>}
    </div>
  );
}
