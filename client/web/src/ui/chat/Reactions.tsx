// 消息下的表情条 (#999 片2, 对标 Telegram 消息反应): 每种表情一个胶囊 "👍 3", 我贴过的高亮;
// 悬停 / 长按看谁贴了, 点一下贴上或取消; 新贴的胶囊弹出, 自己点时表情往上飘一下 (减少动态时不动)
import { Button } from "@hx/ui/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@hx/ui/ui/tooltip";
import { X } from "lucide-react";
import { useState } from "react";
import { currentUser } from "../../core/auth";
import { MAX_SHOWN, QUICK_EMOJI, mineIn, whoLine, type Reaction } from "../../core/react-model";
import { reactions, useReactions } from "../../core/reactions";
import { kitToast } from "../kit/feedback";

type Props = {
  seq: number;
  // 消息自带的 reactions (服务端下发), 本地改动由 core/reactions 叠上
  own: unknown;
  mine: boolean;
  // 选表情的那一排开着 (快捷条 / 菜单 "贴表情")
  picking: boolean;
  onPicked: () => void;
};

const toggle = (seq: number, own: unknown, emoji: string) =>
  void reactions.toggle(seq, own, emoji).then((r) => {
    if (!r.ok) kitToast.error(r.reason);
  });

function Chip({ r, me, seq, own, fly }: { r: Reaction; me?: string; seq: number; own: unknown; fly: (e: string) => void }) {
  const on = mineIn(r, me);
  const who = whoLine(r, me);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant={on ? "secondary" : "outline"}
          size="xs"
          aria-pressed={on}
          aria-label={who}
          data-react={r.emoji}
          onClick={() => {
            if (!on) fly(r.emoji);
            toggle(seq, own, r.emoji);
          }}
          className={`aioa-react-pop relative h-6 gap-1 rounded-full px-2 text-xs ${
            on ? "border border-primary/70 font-semibold ring-1 ring-primary/30" : "text-muted-foreground"
          }`}
        >
          <span className="text-sm leading-none">{r.emoji}</span>
          {/* key 换了就重放一次跳动: 人数变了看得出来 */}
          <span key={r.users.length} className="num aioa-react-bump font-medium">
            {r.users.length}
          </span>
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-64">
        {who}
      </TooltipContent>
    </Tooltip>
  );
}

export function ReactionBar({ seq, own, mine, picking, onPicked }: Props) {
  const list = useReactions(seq, own);
  const me = currentUser()?.id;
  // 正在飘的表情: nonce 让同一个表情连点也重放
  const [burst, setBurst] = useState<{ emoji: string; n: number } | null>(null);
  const fly = (emoji: string) => setBurst((b) => ({ emoji, n: (b?.n ?? 0) + 1 }));
  if (!list.length && !picking) return null;
  const shown = list.slice(0, MAX_SHOWN);
  const more = list.length - shown.length;
  return (
    <div className={`relative mt-1 flex flex-wrap items-center gap-1 ${mine ? "justify-end" : ""}`} data-reactions={seq}>
      {shown.map((r) => (
        <Chip key={r.emoji} r={r} me={me} seq={seq} own={own} fly={fly} />
      ))}
      {more > 0 && (
        <span className="text-xs text-muted-foreground" title={list.slice(MAX_SHOWN).map((r) => `${r.emoji} ${r.users.length}`).join("  ")}>
          +{more}
        </span>
      )}
      {picking && (
        <span role="toolbar" aria-label="贴表情" className="aioa-drop inline-flex items-center gap-0.5 rounded-full border border-border bg-popover px-1 py-0.5 shadow-sm">
          {QUICK_EMOJI.map((e) => (
            <Button
              key={e}
              variant="ghost"
              size="icon-sm"
              aria-label={`贴 ${e}`}
              onClick={() => {
                if (!list.some((r) => r.emoji === e && mineIn(r, me))) fly(e);
                toggle(seq, own, e);
                onPicked();
              }}
              className="size-7 rounded-full text-base transition-transform hover:scale-125"
            >
              {e}
            </Button>
          ))}
          <Button variant="ghost" size="icon-xs" aria-label="收起" onClick={onPicked} className="rounded-full text-muted-foreground">
            <X />
          </Button>
        </span>
      )}
      {burst && (
        <span key={burst.n} aria-hidden className="aioa-react-fly pointer-events-none absolute -top-2 left-2 text-xl" onAnimationEnd={() => setBurst(null)}>
          {burst.emoji}
        </span>
      )}
    </div>
  );
}
