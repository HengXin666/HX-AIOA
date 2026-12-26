import { TAIL_REPLIED, TURN_LAYOUT_NOTE, TURN_LAYOUT_RECOMMENDED, TURN_LAYOUT_TEXT, TURN_LAYOUT_DEFAULT, TURN_LAYOUTS, TURN_LOCATE, turnMovedLine, turnPillLine, type TurnLayout } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { LocateFixed } from "lucide-react";
import type { ReactNode } from "react";

// 外观 → 云 Agent 消息 的预览 (#1835): 两种版式各画一小段示意群聊 (图例 #1777 的 A 与 B), 选中的描边; 只看, 不跳转
const AGENT = "Hark";
const other = (who: string, text: ReactNode) => (
  <div className="flex flex-col gap-0.5">
    <span className="text-xs text-sem-text-muted">{who}</span>
    <div className="w-fit max-w-[90%] rounded-lg bg-muted px-2.5 py-1.5 text-xs text-foreground">{text}</div>
  </div>
);
const mine = (text: string) => <div className="ml-auto w-fit max-w-[90%] rounded-lg bg-primary px-2.5 py-1.5 text-xs text-primary-foreground">{text}</div>;
const card = (flash: boolean) =>
  other(
    AGENT,
    <div className={`flex flex-col gap-1.5 ${flash ? "rounded-md ring-2 ring-sem-info ring-offset-2 ring-offset-muted" : ""}`}>
      <span>收到, 开始做。三家各配一张图</span>
      <span className="rounded-md border border-sem-border px-2 py-1 text-xs text-sem-text-muted">
        工作中 · 正在执行 generate_image · 刚刚
        <br />
        14:40 {TAIL_REPLIED} "首页调研"
      </span>
    </div>,
  );
const quiet = (text: ReactNode) => <div className="flex justify-center text-xs text-sem-text-muted">{text}</div>;

const SCENE: Record<TurnLayout, ReactNode> = {
  latest: (
    <>
      {other("林", "首页先调研一下再定稿")}
      {quiet(turnMovedLine(AGENT, "14:52"))}
      {mine("@Hark 再补一张 Unraid 的")}
      {card(false)}
    </>
  ),
  locate: (
    <>
      {card(true)}
      {other("林", "好, 晚点一起看")}
      {other(
        AGENT,
        <span className="flex items-center gap-2">
          还在画, 快好了
          <span className="flex items-center gap-1 rounded-md border border-sem-border px-1.5 text-xs text-sem-text-muted">
            <LocateFixed aria-hidden className="size-3" />
            {TURN_LOCATE}
          </span>
        </span>,
      )}
      <div className="mx-auto w-fit rounded-full border border-sem-border px-3 py-1 text-xs text-foreground">{turnPillLine(AGENT)}</div>
    </>
  ),
};

export function TurnLayoutPreview({ value }: { value: TurnLayout }) {
  return (
    <div className="grid grid-cols-2 gap-3" data-testid="turn-layout-preview">
      {TURN_LAYOUTS.map((k) => (
        <figure key={k} data-layout={k} data-on={k === value ? "" : undefined} className={`flex min-w-0 flex-col gap-2 rounded-md border p-3 ${k === value ? "border-sem-info" : "border-sem-border"}`}>
          <figcaption className="flex items-center gap-2 text-sm text-foreground">
            {TURN_LAYOUT_TEXT[k]}
            {k === TURN_LAYOUT_DEFAULT && <Badge variant="outline">{TURN_LAYOUT_RECOMMENDED}</Badge>}
          </figcaption>
          <p className="text-xs text-sem-text-muted">{TURN_LAYOUT_NOTE[k]}</p>
          <div className="flex flex-col gap-2 rounded-md bg-sem-background p-2.5">{SCENE[k]}</div>
        </figure>
      ))}
    </div>
  );
}
