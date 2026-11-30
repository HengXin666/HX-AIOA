import { selfOwnerOf } from "@hx-aioa/protocol";
import { deleteGroup } from "../api-chat-delete";
import type { Core } from "../core";
import { dropShareAccount } from "./share-svc";
import { syncWidgets } from "./widgets";

/**
 * 删号 (#200): 插件按账号独享, 账号删了它在每个插件下的数据一起删: pdata, 插件设置, 服务端插件的自有数据
 * (GitHub 接入带账号后缀的表与 KV, GitHub 授权的 gh_u 行, hxoa 与云 Agent 的 u 行), 启用与改选, 共享授权, 以及它自己的通知群。
 * 不看现在启没启用 (停用时没带 purge 的数据也还在); 主人的账号删不掉, 这里也不碰。返回删掉的行数。
 */
export async function forgetAccount(core: Core, uid: string): Promise<number> {
  if (uid === core.users.ownerId()) return 0;
  // 共享 (#204): 他拥有的与他收到的授权; 先删, 插件收到 core.share.changed 时他的数据还在
  let n = dropShareAccount(core, uid) + core.pdata.dropAccount(uid) + core.psettings.dropAccount(uid);
  for (const id of core.l2a.ids()) {
    try {
      n += await core.l2a.forget(uid, id);
    } catch (e) {
      console.error(`插件 ${id} 删号清理失败:`, e);
    }
  }
  // 组件空间按 "有账号启用" 落成, 这个账号可能是最后一个
  for (const id of core.kernel.forget(uid)) await syncWidgets(core, id).catch((e) => console.error(`插件 ${id} 组件同步失败:`, e));
  for (const m of core.chats.chats()) if (selfOwnerOf(m.channel) === uid && !m.deleted) await deleteGroup(core, m.channel);
  return n;
}
