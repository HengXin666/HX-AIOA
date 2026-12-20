import { messageInput } from "../api-events";
import type { Core } from "../core";
import { ApiFail } from "../http";
import { systemNotice } from "../system-notice";
import type { GhService } from "./service";

const KEY_GH_NOTICE = "gh_expiry_notice";

/**
 * GitHub 授权到了本地记的到期时间又不能自动续时, 实际探一次; GitHub 真拒绝了才提醒 (每个到期时间一条)。
 * 系统通知群只有主人看得到, 所以只提醒主人自己的授权; 子号的到期在它自己的 GitHub 授权页上显示 (#200)。
 */
export async function ghExpiryCheck(core: Core, gh: GhService, storage: DurableObjectStorage): Promise<void> {
  if (gh.uid !== core.users.ownerId()) return;
  const a = gh.auth();
  if (!a?.expires || a.renewable || a.expires > Date.now()) return;
  if ((await storage.get<number>(KEY_GH_NOTICE)) === a.expires) return;
  const dead = await gh.call("/user").then(
    () => false,
    (e: unknown) => e instanceof ApiFail && e.code === "gh_expired",
  );
  if (!dead) return;
  const text = `GitHub 授权 (${a.login}) 已被 GitHub 拒绝 (过期或撤销), 不能自动续期。请在 App 的 GitHub 授权插件里重新授权。`;
  const input = messageInput({ text });
  if (typeof input === "string") return;
  await systemNotice(core, input, { id: "system:gh-auth", name: "GitHub 授权", icon: "key-round" });
  // 发成功才记, 发失败下次 cron 再提醒
  await storage.put(KEY_GH_NOTICE, a.expires);
}
