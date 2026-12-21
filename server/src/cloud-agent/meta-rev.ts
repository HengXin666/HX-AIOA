import { ApiFail } from "../http";

// 写分组树的乐观并发 (#975, botark#77): 读到的 groupsRev 作 baseRev 带上, 远端回 409 stale_rev 说明别处在我们读后改过树

/** 远端错误码: 基线 rev 落后 */
export const STALE_REV = "stale_rev";

/** 远端有 rev 才带 baseRev; 老 BotArk 没有就照旧不带, 它也不检查 */
export const withBase = <T extends object>(body: T, rev: number | undefined): T & { baseRev?: number } => (rev === undefined ? body : { ...body, baseRev: rev });

export const isStale = (e: unknown): boolean => e instanceof ApiFail && e.status === 409 && e.code === STALE_REV;

/**
 * 读-算-写包一层: 落后时重读, 同一改动在最新树上重算再写, 只重放一次;
 * 再落后照原样抛 409, 不拿旧快照覆盖别人的改动。其它错误不重试。
 */
export async function retryStale<R>(attempt: () => Promise<R>): Promise<R> {
  try {
    return await attempt();
  } catch (e) {
    if (!isStale(e)) throw e;
    return attempt();
  }
}
