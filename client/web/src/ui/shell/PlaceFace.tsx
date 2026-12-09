import type { DomainView, ProjectView, WorkspaceView } from "@hx-aioa/protocol";
import { saveFace } from "../../core/face-save";
import { KitAvatar, KitAvatarEdit, type KitAvatarSize } from "../kit";

// 工作区 (#399), 项目 (#411), 域 (#457) 的头像: 只画用户设的那张, 没设两端同一个中性图形 (协议 PLACE_GLYPH), 不按 id 配看板娘。
// 列表行里的小头像用 *Face (手势归整行); 页头, 设置页, 切换器当前对象用 *FaceEdit: 点看大图, 能管理时长按更换 (#535)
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

export function WorkspaceFaceEdit({ ws, size }: { ws: Pick<WorkspaceView, "id" | "name" | "icon" | "manage">; size?: KitAvatarSize }) {
  return (
    <KitAvatarEdit
      face={{ kind: "place", place: "workspace", icon: ws.icon }}
      name={ws.name}
      label="工作区头像"
      size={size}
      onSave={ws.manage ? (img) => saveFace({ kind: "workspace", id: ws.id }, img) : undefined}
    />
  );
}

export function ProjectFaceEdit({ p, size }: { p: Pick<ProjectView, "id" | "name" | "icon" | "manage">; size?: KitAvatarSize }) {
  return (
    <KitAvatarEdit
      face={{ kind: "place", place: "project", icon: p.icon }}
      name={p.name}
      label="项目头像"
      size={size}
      onSave={p.manage ? (img) => saveFace({ kind: "project", id: p.id }, img) : undefined}
    />
  );
}
