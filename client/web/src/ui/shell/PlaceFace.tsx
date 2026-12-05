import type { ProjectView, WorkspaceView } from "@hx-aioa/protocol";
import { Building2, Layers, type LucideIcon } from "lucide-react";
import { AVATARS } from "../cloudagent/Avatar";
import { mascotOf } from "../kit";
import { patchProject, patchWorkspace } from "../project/api";
import { IconPicker } from "./IconPicker";
import { NavIcon } from "./NavIcon";

// 工作区 (#399) 与项目 (#411) 的图标: 自选的 (图标名 / 上传图片) 优先, 没设按 id 固定一张看板娘头像, 不画首字母; 看板娘头像与别处头像一样是圆形
const FACE = "size-5 shrink-0";

function PlaceFace({ id, icon, fallback, className }: { id: string; icon?: string; fallback: LucideIcon; className: string }) {
  if (icon) return <NavIcon icon={icon} fallback={fallback} className={`${className} rounded-md`} />;
  return <img src={mascotOf(id)} alt="" draggable={false} className={`${className} rounded-full object-cover`} />;
}

export function WorkspaceFace({ ws, className = FACE }: { ws: Pick<WorkspaceView, "id" | "icon">; className?: string }) {
  return <PlaceFace id={ws.id} icon={ws.icon} fallback={Building2} className={className} />;
}

export function ProjectFace({ p, className = FACE }: { p: Pick<ProjectView, "id" | "icon">; className?: string }) {
  return <PlaceFace id={p.id} icon={p.icon} fallback={Layers} className={className} />;
}

// 换图标弹层的对象: 工作区或项目共用一个 IconPicker, 存到服务端, 随 projects 帧同步到手机
export type PlaceTarget = { id: string; name: string; icon?: string; fallback: LucideIcon; note: string; save: (icon: string | null) => Promise<void> };

export const workspaceTarget = (w: WorkspaceView): PlaceTarget => ({ id: w.id, name: w.name, icon: w.icon, fallback: Building2, note: "工作区里的人都看得到, 手机同步。", save: (icon) => patchWorkspace(w.id, { icon }) });

export const projectTarget = (p: ProjectView): PlaceTarget => ({
  id: p.id,
  name: p.name,
  icon: p.icon,
  fallback: Layers,
  note: "看得到这个项目的人都看得到, 手机同步。",
  save: async (icon) => {
    await patchProject(p.id, { icon });
  },
});

export function PlaceIconPicker({ target, onClose }: { target: PlaceTarget; onClose: () => void }) {
  return <IconPicker id={target.id} title={target.name} current={target.icon} fallback={target.fallback} presets={AVATARS} note={target.note} save={target.save} onClose={onClose} />;
}
