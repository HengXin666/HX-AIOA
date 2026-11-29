import { Bot } from "lucide-react";
import { BRANDS, brandOf, type ClientLike } from "../../../agentgui/brands";

// Agent 客户端图标: 认得出的用品牌标志 (Claude Code, Codex, Gemini CLI ...), 认不出用通用机器人; 大小跟随外层 [&_svg]:size-* 或 className
export function ClientIcon({ of, className = "" }: { of: ClientLike | string | undefined; className?: string }) {
  const id = brandOf(of);
  if (!id) return <Bot aria-hidden data-brand="generic" className={className} />;
  const b = BRANDS[id];
  return (
    <svg viewBox="0 0 24 24" aria-hidden data-brand={id} className={`shrink-0 ${className}`} fill={"color" in b ? b.color : "currentColor"}>
      <title>{b.title}</title>
      <path d={b.d} />
    </svg>
  );
}
