import { ICON_IMG_PREFIX, grantHolder, type AvatarHolder } from "@hx-aioa/protocol";
import type { KitPicked } from "../ui/kit/image-pick-model";
import { patchDomain, patchProject, patchWorkspace } from "../ui/project/api";
import { patchMe, putAvatar } from "./account";
import { avatarState } from "./avatar-state";
import { holderOfSource } from "./avatar-state-model";
import { chats } from "./chats";

// 换头像的唯一管线 (#535, 与安卓 ui/FaceSave.kt 同): 上传裁好的图换 id, 再改对象资料; KitAvatarEdit 的 onSave 与行菜单 "更换头像" 都调它
export type FaceTarget =
  | { kind: "account" }
  | { kind: "workspace"; id: string }
  | { kind: "project"; id: string }
  | { kind: "domain"; project: string; id: string }
  | { kind: "group"; channel: string }
  | { kind: "sender"; sid: string }
  // 接入人给自己接入的 Agent 换头像 (#711): id 是外接令牌 id, channel 是正在看的群
  | { kind: "bot"; channel: string; id: string }
  // 头像统一 (#2123): 接入 Agent, 网关账号, 定时巡群与系统发送者都写 avatar-state 的一行 (服务端过渡期回写老字段, 推 chat_sync avatars 各处重读)
  | { kind: "holder"; holder: AvatarHolder };

const icon = (id: string) => ICON_IMG_PREFIX + id;
// 失败由调用方 (KitAvatarEdit, 换头像窗口) 报, 状态层只退回
const QUIET = { quiet: true };

const APPLY: { [K in FaceTarget["kind"]]: (t: Extract<FaceTarget, { kind: K }>, id: string) => Promise<unknown> } = {
  account: (_, id) => patchMe({ avatar: id }),
  workspace: (t, id) => patchWorkspace(t.id, { icon: icon(id) }),
  project: (t, id) => patchProject(t.id, { icon: icon(id) }),
  domain: (t, id) => patchDomain(t.project, t.id, { icon: icon(id) }),
  group: (t, id) => chats.patch(t.channel, { avatar: id }),
  sender: (t, id) => avatarState.setRef(holderOfSource(t.sid), { photo: id }, QUIET),
  bot: (t, id) => avatarState.setRef(grantHolder(t.id), { photo: id }, QUIET),
  holder: (t, id) => avatarState.setRef(t.holder, { photo: id }, QUIET),
};

export async function saveFace(target: FaceTarget, img: KitPicked): Promise<void> {
  const id = await putAvatar(img.blob);
  await (APPLY[target.kind] as (t: FaceTarget, id: string) => Promise<unknown>)(target, id);
}
