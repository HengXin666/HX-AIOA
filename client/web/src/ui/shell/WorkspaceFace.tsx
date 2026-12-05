import type { WorkspaceView } from "@hx-aioa/protocol";
import { Building2 } from "lucide-react";
import { AVATARS } from "../cloudagent/Avatar";
import { NavIcon } from "./NavIcon";

// 工作区图标 (#399): 自选的 (图标名 / 上传图片) 优先, 没设按工作区 id 固定一张看板娘头像, 不画首字母
const FACE = "size-5 shrink-0 rounded-md";

function pick(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return AVATARS[h % AVATARS.length]!;
}

export function WorkspaceFace({ ws, className = FACE }: { ws: Pick<WorkspaceView, "id" | "icon">; className?: string }) {
  if (ws.icon) return <NavIcon icon={ws.icon} fallback={Building2} className={className} />;
  return <img src={pick(ws.id)} alt="" draggable={false} className={`${className} object-cover`} />;
}
