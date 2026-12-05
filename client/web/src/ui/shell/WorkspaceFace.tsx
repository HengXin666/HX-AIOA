import type { WorkspaceView } from "@hx-aioa/protocol";
import { Building2 } from "lucide-react";
import { mascotOf } from "../kit";
import { NavIcon } from "./NavIcon";

// 工作区图标 (#399): 自选的 (图标名 / 上传图片) 优先, 没设按工作区 id 固定一张看板娘头像, 不画首字母; 看板娘头像与别处头像一样是圆形
const FACE = "size-5 shrink-0";

export function WorkspaceFace({ ws, className = FACE }: { ws: Pick<WorkspaceView, "id" | "icon">; className?: string }) {
  if (ws.icon) return <NavIcon icon={ws.icon} fallback={Building2} className={`${className} rounded-md`} />;
  return <img src={mascotOf(ws.id)} alt="" draggable={false} className={`${className} rounded-full object-cover`} />;
}
