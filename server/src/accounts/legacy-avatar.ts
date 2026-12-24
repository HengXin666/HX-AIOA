import type { UserPublic } from "@hx-aioa/protocol";
import { AVATAR_ID } from "./constants";

const SETTING_AVATAR = "avatar";

export type Acct = { dir: { owner(): UserPublic | null; saveUser(u: UserPublic): void }; onProfile?: (uid: string) => void };

/**
 * 旧版客户端只把主人头像写进设置 avatar (#142), 账号上没有: 主人自己的页面读得到, 成员列表, 资料卡, 发言者, 单聊对方读账号上的, 只能画兜底 (#462)。
 * 启动时搬到账号上, 之后两端都只认 user.avatar; 账号上已有就不动, 重复跑结果一样。返回 false = 还没有母号, 下次唤醒再跑。
 */
export async function adoptSettingsAvatar(a: Acct, settings: () => Promise<Record<string, unknown>>): Promise<boolean> {
  const owner = a.dir.owner();
  if (!owner) return false;
  if (owner.avatar) return true;
  const id = (await settings())[SETTING_AVATAR];
  if (typeof id !== "string" || !AVATAR_ID.test(id)) return true;
  a.dir.saveUser({ ...owner, avatar: id });
  a.onProfile?.(owner.id);
  return true;
}
