import { BRANDS, brandOf, type ClientLike } from "../../../agentgui/brands";
import { mascotOf } from "../../kit";

// Agent 客户端图标: 认得出的用品牌标志 (Claude Code, Codex, Gemini CLI ...), 认不出用吉祥物 (圆形, 不画通用机器人); 大小跟随外层 [&_svg]:size-* 或 className
export function ClientIcon({ of, className = "" }: { of: ClientLike | string | undefined; className?: string }) {
  const id = brandOf(of);
  if (!id) {
    const seed = typeof of === "string" ? of : (of?.id ?? of?.name ?? of?.kind ?? "");
    return <img src={mascotOf(seed)} alt="" aria-hidden data-brand="mascot" draggable={false} className={`shrink-0 rounded-full object-cover ${className || "size-4"}`} />;
  }
  const b = BRANDS[id];
  return (
    <svg viewBox="0 0 24 24" aria-hidden data-brand={id} className={`shrink-0 ${className}`} fill={"color" in b ? b.color : "currentColor"}>
      <title>{b.title}</title>
      <path d={b.d} />
    </svg>
  );
}
