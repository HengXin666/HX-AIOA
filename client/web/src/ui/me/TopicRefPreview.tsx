import type { TopicRef, TopicRefLook } from "@hx-aioa/protocol";
import { KitTopicRef } from "../kit";

// 外观 → 议题引用 的预览 (#1782): 用示例议题按选中的版式画一条别人的消息和一条自己的, 进行中 / 已结 / 放弃各一个; 只看不跳转
const SAMPLE: Record<"open" | "done" | "dropped", TopicRef> = {
  open: { id: 24890, room: "", title: "议题引用可点击跳转+状态图标·格式先图例", status: "open" },
  done: { id: 24685, room: "", title: "Agent 工作中控件统一", status: "done" },
  dropped: { id: 24102, room: "", title: "旧版待办同步", status: "dropped" },
};
const stay = (e: { preventDefault(): void }) => e.preventDefault();

export function TopicRefPreview({ look }: { look: TopicRefLook }) {
  const ref = (k: keyof typeof SAMPLE) => <KitTopicRef value={SAMPLE[k]} look={look} href="#" onOpen={stay} />;
  return (
    <div className="flex flex-col gap-2 rounded-md border border-sem-border p-3 text-sm" data-testid="topicref-preview">
      <div className="w-fit max-w-[85%] rounded-lg bg-muted px-3 py-2 leading-relaxed text-foreground">
        这个先看 {ref("open")}, 跟 {ref("done")} 是一类问题; {ref("dropped")} 已经放弃
      </div>
      <div className="ml-auto w-fit max-w-[85%] rounded-lg bg-primary px-3 py-2 leading-relaxed text-primary-foreground">收到, {ref("open")} 图例今晚出</div>
    </div>
  );
}
