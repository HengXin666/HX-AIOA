import type { TopicRef, TopicRefBody, TopicRefLook } from "@hx-aioa/protocol";
import { KitTopicRef, KitTopicRefCard } from "../kit";

// 外观 → 议题引用 的预览 (#1782; #1838 分类 + 短标题, 悬浮卡): 用真实议题标题按选中的版式画一条别人的消息和一条自己的, 新增 / 改进 / 修复 / 放弃各一个;
// 悬浮任一个看悬浮卡 (内容段按 "悬浮卡里的内容" 的选择); 只看不跳转
const SAMPLE: Record<"open" | "done" | "fix" | "dropped", TopicRef> = {
  open: { id: 25914, room: "", title: "议题引用胶囊优化·悬浮看标题状态·分类Tag自定义·不悬浮加载", status: "open" },
  done: { id: 24890, room: "", title: "feat(topic): 议题引用聊天里可点击跳转+状态图标, 输入格式防冲突先出图例", status: "done" },
  fix: { id: 25102, room: "", title: "fix(web): 群聊与云 Agent 消息单个换行被吞, 长消息挤成一段", status: "done" },
  dropped: { id: 25702, room: "", title: "hxoad 推送移出主 Hub: 推送效果都落在主 Hub, 方案待定", status: "dropped" },
};
const BODY = { goal: "悬浮看到标题与状态, 主分类可自定义, 悬浮不额外请求", now: "实现中, Web 与安卓一起" };
const stay = (e: { preventDefault(): void }) => e.preventDefault();

export function TopicRefPreview({ look, body = "off" }: { look: TopicRefLook; body?: TopicRefBody }) {
  const card = (v: TopicRef) => (
    <KitTopicRefCard
      value={v}
      room="UI/UX产研大群"
      body={
        body === "local" ? (
          <span>
            目标: {BODY.goal}
            <br />
            现在: {BODY.now}
          </span>
        ) : undefined
      }
    />
  );
  const ref = (k: keyof typeof SAMPLE) => <KitTopicRef value={SAMPLE[k]} look={look} href="#" onOpen={stay} card={card(SAMPLE[k])} />;
  return (
    <div className="flex flex-col gap-2 rounded-md border border-sem-border p-3 text-sm" data-testid="topicref-preview">
      <div className="w-fit max-w-[85%] rounded-lg bg-muted px-3 py-2 leading-relaxed text-foreground">
        这个跟 {ref("done")} 是一回事, 先看完 {ref("open")} 的图; 换行 {ref("fix")} 修好了, {ref("dropped")} 已经放弃
      </div>
      <div className="ml-auto w-fit max-w-[85%] rounded-lg bg-primary px-3 py-2 leading-relaxed text-primary-foreground">收到, {ref("open")} 今晚出图</div>
      <span className="text-xs text-sem-text-muted">悬浮任一个看悬浮卡; 悬浮不发请求</span>
    </div>
  );
}
