import type { DomainView, ProjectView, WorkspaceView } from "@hx-aioa/protocol";
import { Image } from "lucide-react";
import { AVATARS } from "../cloudagent/Avatar";
import { KitAvatar } from "../kit";
import { patchDomain, patchProject, patchWorkspace } from "../project/api";
import { IconPicker } from "./IconPicker";

// 工作区 (#399), 项目 (#411), 域 (#457) 的头像: 只画用户设的那张 (上传图片, 或早先选的图标库名字), 没设两端同一个中性图形 (协议 PLACE_GLYPH), 不按 id 配看板娘
const FACE = 20;

export function WorkspaceFace({ ws, size = FACE }: { ws: Pick<WorkspaceView, "name" | "icon">; size?: number }) {
  return <KitAvatar face={{ kind: "place", place: "workspace", icon: ws.icon }} name={ws.name} size={size} />;
}

export function ProjectFace({ p, size = FACE }: { p: Pick<ProjectView, "name" | "icon">; size?: number }) {
  return <KitAvatar face={{ kind: "place", place: "project", icon: p.icon }} name={p.name} size={size} />;
}

export function DomainFace({ d, size = FACE }: { d: Pick<DomainView, "name" | "icon">; size?: number }) {
  return <KitAvatar face={{ kind: "place", place: "domain", icon: d.icon }} name={d.name} size={size} />;
}

// 换头像弹层的对象: 工作区, 项目, 域共用一个 IconPicker (只收图片), 存到服务端, 随 projects 帧同步到手机
export type PlaceTarget = { id: string; name: string; icon?: string; note: string; save: (icon: string | null) => Promise<void> };

export const workspaceTarget = (w: WorkspaceView): PlaceTarget => ({ id: w.id, name: w.name, icon: w.icon, note: "工作区里的人都看得到, 手机同步。", save: (icon) => patchWorkspace(w.id, { icon }) });

export const projectTarget = (p: ProjectView): PlaceTarget => ({
  id: p.id,
  name: p.name,
  icon: p.icon,
  note: "看得到这个项目的人都看得到, 手机同步。",
  save: async (icon) => {
    await patchProject(p.id, { icon });
  },
});

export const domainFaceTarget = (p: Pick<ProjectView, "id">, d: DomainView): PlaceTarget => ({
  id: d.id,
  name: d.name,
  icon: d.icon,
  note: "项目里的人都看得到, 手机同步。",
  save: async (icon) => {
    await patchDomain(p.id, d.id, { icon });
  },
});

export function PlaceIconPicker({ target, onClose }: { target: PlaceTarget; onClose: () => void }) {
  return <IconPicker id={target.id} title={target.name} current={target.icon} fallback={Image} presets={AVATARS} glyphs={false} note={target.note} save={target.save} onClose={onClose} />;
}
