import { BRANDS, brandOf, type ClientLike } from "../../../agentgui/brands";
import { FaceGlyph } from "../../kit";

// Agent 客户端图标: 认得出的用品牌标志 (Claude Code, Codex, Gemini CLI ...), 认不出用头像件的中性人形 (#462, 圆形, 不按哈希配吉祥物); 大小跟随外层 [&_svg]:size-* 或 className
export function ClientIcon({ of, className = "" }: { of: ClientLike | string | undefined; className?: string }) {
  const id = brandOf(of);
  if (!id) {
    return (
      <span aria-hidden data-brand="face" className={`inline-block shrink-0 rounded-full ${className || "size-4"}`}>
        <FaceGlyph />
      </span>
    );
  }
  const b = BRANDS[id];
  return (
    <svg viewBox="0 0 24 24" aria-hidden data-brand={id} className={`shrink-0 ${className}`} fill={"color" in b ? b.color : "currentColor"}>
      <title>{b.title}</title>
      <path d={b.d} fillRule={"evenodd" in b ? "evenodd" : undefined} />
    </svg>
  );
}
