import type { NoticeLevel, SourceRef } from "@hx-aioa/protocol";
import type { Core } from "./core";
import { emitNotice } from "./notice/emit";

/**
 * 没有所属群的系统提醒 (CF 额度, GitHub 授权到期, 插件自动放行) 给部署主人, 经切点 notice.emit 定档 (#1743):
 * 要主人处理的进 "系统通知" 收件箱并推送; 只是记账的 (log) 不生成消息, 记录留在各自的存处。
 */
export async function systemNotice(core: Core, level: NoticeLevel, via: SourceRef, text: string): Promise<void> {
  await emitNotice(core, { uid: core.users.ownerId(), via, kind: via.id, level, text });
}
