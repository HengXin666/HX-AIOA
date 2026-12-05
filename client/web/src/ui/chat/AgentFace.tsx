import { faces } from "../../core/faces";
import { KitAvatar } from "../kit";

// Agent 头像 (对照安卓 GiParts AgentGlyph): 主人给发送者设过头像就用它, 否则认品牌 (Claude, Codex ...), 再没有是吉祥物; 圆形
const SIZE = { sm: "default", md: "lg" } as const;

export function AgentFace({ sourceId, name, size = "md" }: { sourceId: string; name?: string; size?: keyof typeof SIZE | number }) {
  const s = faces.sender(sourceId);
  const label = s?.alias ?? name ?? s?.name ?? sourceId;
  return <KitAvatar id={s?.avatar} name={label} seed={sourceId} agent={`${label} ${s?.name ?? ""} ${sourceId}`} size={typeof size === "number" ? size : SIZE[size]} />;
}
