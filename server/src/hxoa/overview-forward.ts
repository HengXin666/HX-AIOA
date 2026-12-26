import { HXOA_PUSH_SIG_HEADER, OVERVIEW_EVENTS_PATH, OVERVIEW_FORWARD_MIN_MS, type OverviewEvent } from "@hx-aioa/protocol";
import type { GrantAdvices } from "../ctx/grant-points";
import type { HxoaHub } from "./plugin";
import { hxoaNet } from "./net";
import { pushSign } from "./push";

const FORWARD_TIMEOUT_MS = 5_000;

/** 同一行状态没变时 OVERVIEW_FORWARD_MIN_MS 内不重复推 (只在内存, DO 重启后第一次照推)。 */
export class ForwardGate {
  private last = new Map<string, { state: string; title: string; at: number }>();
  pass(e: OverviewEvent, now: number): boolean {
    const p = this.last.get(e.id);
    const title = e.step_title ?? "";
    if (p && p.state === e.state && p.title === title && now - p.at < OVERVIEW_FORWARD_MIN_MS) return false;
    this.last.set(e.id, { state: e.state, title, at: now });
    return true;
  }
}

/**
 * 切点 overview.event.forward 的 hxoa 一侧 (#1115 P3): 推给交过总览公钥的 hxoad (POST /v1/overview/events, 推送密钥签名, at 防重放)。
 * 是 Hub 出站请求, 不加闹钟不加轮询; hxoad 连不上就丢 (下一个事件补上), 不重试。
 */
export async function forwardOverview(hub: HxoaHub, events: OverviewEvent[], now = Date.now()): Promise<number> {
  const evs = events.filter((e) => hub.ovGate.pass(e, now));
  if (!evs.length) return 0;
  const raw = new TextEncoder().encode(JSON.stringify({ at: new Date(now).toISOString(), events: evs }));
  let sent = 0;
  for (const row of hub.push.withOv()) {
    const svc = hub.of(row.u);
    const c = svc.bases().find((b) => b.id === row.conn);
    if (!c) continue;
    try {
      const res = await hxoaNet.fetch(c.base.replace(/\/+$/, "") + OVERVIEW_EVENTS_PATH, {
        method: "POST",
        headers: { "content-type": "application/json", [HXOA_PUSH_SIG_HEADER]: await pushSign(await svc.openText(row.secret), raw) },
        body: raw,
        signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
      });
      if (res.ok) sent++;
    } catch {
      // 连不上就丢, 下一个事件补
    }
  }
  return sent;
}

export const OVERVIEW_ASPECTS: GrantAdvices<HxoaHub> = {
  "overview.event.forward": async (hub, jp, next) => {
    await next();
    await forwardOverview(hub, jp.input.events);
  },
};
