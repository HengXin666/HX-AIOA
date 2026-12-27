import type { HxoaState } from "@hx-aioa/protocol";

/** 读一台 /state 的结果: 读到的状态, 或没读到的原因 (给离线提示)。 */
export type StateRead = { ok: HxoaState } | { why: string };

// 记号最多管这么久 (#1980), 过了照原路等满一次: 回来了但 /state 慢过短探的那台, 最多晚这么久才认出
export const STATE_DOWN_HOLD_MS = 10 * 60_000;

export async function within<T>(p: Promise<T>, ms: number, why = `读状态超过 ${ms / 1000} 秒没回`): Promise<{ ok: T } | { why: string }> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const late = new Promise<{ why: string }>((ok) => (timer = setTimeout(() => ok({ why }), ms)));
  const got = p.then(
    (v) => ({ ok: v }),
    (e: unknown) => ({ why: e instanceof Error ? e.message : String(e) }),
  );
  return Promise.race([got, late]).finally(() => clearTimeout(timer));
}

/**
 * 读 /state 没读到的机器 (#1980): 接入 id → 时刻与原因, 只在 Hub 内存 (重启清空, 第一次照原路等)。
 * 线上一台长期离线时, 列工作区每次在 DO 里干等满 stateMs; 记着它就只短探 probeMs, 没回时提示文字与超时那次一样。
 */
export class StateDown {
  private readonly at = new Map<string, { at: number; why: string }>();

  /** 记着没读到, 这台不在线 (读副本 WS 没开, 心跳不新鲜), 记号没过期: 只等 probe; 其余照等 ms。读到清掉记号; 等满 ms 没读到记下, 短探没回不顺延。 */
  async read(conn: string, t: { ms: number; probe: number }, state: (ms: number) => Promise<HxoaState>, online: boolean, now = Date.now()): Promise<StateRead> {
    const d = this.at.get(conn);
    const held = d && !online && now - d.at < STATE_DOWN_HOLD_MS && t.probe < t.ms ? d : undefined;
    if (d && !held) this.at.delete(conn);
    const r = held ? await within(state(t.probe), t.probe, held.why) : await within(state(t.ms), t.ms);
    if ("ok" in r) this.at.delete(conn);
    else if (!held) this.at.set(conn, { at: now, why: r.why });
    return r;
  }
}
