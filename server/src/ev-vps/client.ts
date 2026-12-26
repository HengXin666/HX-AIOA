import { PATH_CALL, PATH_FILL, type EvCall, type EvResult } from "./wire";
import type { FillRow } from "../store-fill";

const TIMEOUT_MS = 2500;
const FILL_TIMEOUT_MS = 10_000;
const BAD_GATEWAY = 500;

/** VPS 不通: 超时, 连不上, 5xx (含 cloudflared 的 502 / 530), 令牌不对; 调用方落回 CF。 */
export class EvDown extends Error {}

type Pending = { call: EvCall; ok: (r: EvResult & { out: unknown }) => void; no: (e: unknown) => void };

/** ev-store 的客户端: 同一时刻 (一个微任务内) 的调用合成一个请求, 服务端按先后跑; 结果按先后同步交给 seen, 再逐个兑现。 */
export class EvClient {
  private queue: Pending[] = [];
  seen: (calls: readonly EvCall[], results: readonly EvResult[]) => void = () => undefined;

  constructor(
    private readonly base: string,
    private readonly token: string,
    private readonly hub: string,
    private readonly f: typeof fetch,
  ) {}

  call(point: string, input: unknown, min?: number): Promise<{ out: unknown }> {
    return new Promise((ok, no) => {
      if (!this.queue.length) queueMicrotask(() => void this.flush());
      this.queue.push({ call: min ? { point, in: input, min } : { point, in: input }, ok, no });
    });
  }

  private async flush(): Promise<void> {
    const batch = this.queue;
    this.queue = [];
    try {
      const { results } = (await this.post(PATH_CALL, { hub: this.hub, calls: batch.map((b) => b.call) }, TIMEOUT_MS)) as { results: EvResult[] };
      if (!Array.isArray(results) || results.length !== batch.length) throw new EvDown("ev-store 回的条数不对");
      this.seen(
        batch.map((b) => b.call),
        results,
      );
      results.forEach((r, i) => ("err" in r ? batch[i]!.no(new Error(r.err)) : batch[i]!.ok(r)));
    } catch (e) {
      for (const b of batch) b.no(e);
    }
  }

  async fill(rows: readonly FillRow[]): Promise<{ filled: number; seq: number }> {
    return (await this.post(PATH_FILL, { hub: this.hub, rows }, FILL_TIMEOUT_MS)) as { filled: number; seq: number };
  }

  private async post(path: string, body: unknown, ms: number): Promise<unknown> {
    let res: Response;
    try {
      res = await this.f(this.base + path, { method: "POST", headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
    } catch (e) {
      throw new EvDown(`ev-store 连不上: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!res.ok) {
      const why = (await res.text().catch(() => "")).slice(0, 200);
      throw res.status >= BAD_GATEWAY || res.status === 401 ? new EvDown(`ev-store 回 ${res.status}: ${why}`) : new Error(`ev-store 回 ${res.status}: ${why}`);
    }
    return res.json();
  }
}
