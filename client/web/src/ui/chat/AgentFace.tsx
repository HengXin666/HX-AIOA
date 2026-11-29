import { Bot } from "lucide-react";
import { useAvatar } from "../../core/avatars";
import { faces } from "../../core/faces";

// Agent 头像 (对照安卓 groupinfo/AgentGlyph): 发送者设过头像就用它, 否则是按顺序轮换颜色的圆角方块加机器人图标
const TONES = ["bg-chart-2/20 text-chart-2", "bg-chart-3/20 text-chart-3", "bg-chart-4/20 text-chart-4", "bg-chart-5/20 text-chart-5"];
const SIZE = { sm: "size-8 rounded-lg [&_svg]:size-4", md: "size-10 rounded-xl [&_svg]:size-5" } as const;

export function AgentFace({ sourceId, index, size = "md" }: { sourceId: string; index: number; size?: keyof typeof SIZE }) {
  const url = useAvatar(faces.sender(sourceId)?.avatar);
  if (url) return <img src={url} alt="" className={`${SIZE[size]} shrink-0 object-cover`} />;
  return (
    <span className={`${SIZE[size]} grid shrink-0 place-items-center ${TONES[index % TONES.length]}`}>
      <Bot />
    </span>
  );
}
