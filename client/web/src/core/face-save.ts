import { ICON_IMG_PREFIX } from "@hx-aioa/protocol";
import type { KitPicked } from "../ui/kit/image-pick-model";
import { patchDomain, patchProject, patchWorkspace } from "../ui/project/api";
import { patchMe, putAvatar } from "./account";
import { chats } from "./chats";
import { ctx } from "./ctx";
import { faces } from "./faces";

// 换头像的唯一管线 (#535, 与安卓 ui/FaceSave.kt 同): 上传裁好的图换 id, 再改对象资料; KitAvatarEdit 的 onSave 与行菜单 "更换头像" 都调它
export type FaceTarget =
  | { kind: "account" }
  | { kind: "workspace"; id: string }
  | { kind: "project"; id: string }
  | { kind: "domain"; project: string; id: string }
  | { kind: "group"; channel: string }
  | { kind: "sender"; sid: string }
  // 接入人给自己接入的 Agent 换头像 (#711): id 是外接令牌 id, channel 是正在看的群 (换完重读它的在读)
  | { kind: "bot"; channel: string; id: string };

const icon = (id: string) => ICON_IMG_PREFIX + id;

const APPLY: { [K in FaceTarget["kind"]]: (t: Extract<FaceTarget, { kind: K }>, id: string) => Promise<unknown> } = {
  account: (_, id) => patchMe({ avatar: id }),
  workspace: (t, id) => patchWorkspace(t.id, { icon: icon(id) }),
  project: (t, id) => patchProject(t.id, { icon: icon(id) }),
  domain: (t, id) => patchDomain(t.project, t.id, { icon: icon(id) }),
  group: (t, id) => chats.patch(t.channel, { avatar: id }),
  sender: (t, id) => faces.patchSender(t.sid, { avatar: id }),
  bot: (t, id) => ctx.patchBot(t.channel, t.id, { avatar: id }),
};

export async function saveFace(target: FaceTarget, img: KitPicked): Promise<void> {
  const id = await putAvatar(img.blob);
  await (APPLY[target.kind] as (t: FaceTarget, id: string) => Promise<unknown>)(target, id);
}
