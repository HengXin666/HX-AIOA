import type { Bridge } from "../src/ctx/store";
import type { CtxService } from "../src/ctx/service";

// 桥接转发是 onSaved 里 void 出去的 (hear → route → forward), 网关收下才回填 mid (service.ts store.bridge({...row, mid}))。
// 测试发完 @ 后睡固定 20/30ms 再读回合/mid, 负载下等不到 (#2469 #2471): 改成轮询这一条 @ 的转发行落定。
const nap = (ms: number) => new Promise<void>((res) => setTimeout(res, ms));
const settledRow = (b: Bridge | null) => !!b && (b.mid !== "" || b.state !== "forwarded");

/**
 * 等令牌 gid 对这条 @ (seq) 的转发落定: 拿到 mid, 或已排队/失败等不再等网关的状态。返回落定的转发行。
 */
export async function forwarded(ctx: CtxService, gid: string, seq: number, ms = 5000): Promise<Bridge> {
  for (const end = Date.now() + ms; ; await nap(5)) {
    const b = ctx.store.bridgeOf(gid, seq);
    if (b && settledRow(b)) return (await nap(0), b); // 让同一轮回填后的收尾 (卡片, 盯梢登记) 跑完
    if (Date.now() > end) throw new Error(`${ms}ms 内 ${gid}#${seq} 的桥接转发没落定 (${b ? b.state : "没登记"})`);
  }
}

/** 同 forwarded, 只要 mid (必须真转发出去了)。 */
export async function sentMid(ctx: CtxService, gid: string, seq: number, ms = 5000): Promise<string> {
  const b = await forwarded(ctx, gid, seq, ms);
  if (!b.mid) throw new Error(`${gid}#${seq} 转发没拿到 mid (${b.state}: ${b.reason})`);
  return b.mid;
}
