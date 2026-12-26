// hxoad 推送回放 (#1812): 用 hxoad 令牌审计与事件日志重建每一拍的心跳, 按 hxoad 的发送规则推给 Worker 侧 push-worker, 数进主 DO 次数
// 用法 (仓库根目录): node --import tsx tools/hxoa-push-replay.ts --audit a.jsonl --ops o.jsonl --from <ISO> [--hours 1] [--keepalive 600] [--worker <push-worker 模块>] [--json]
// 输入: a.jsonl 每行取 hxoad token-audit.jsonl 的 at, event, tok, label, ws, ws_name; o.jsonl 每行取 hxoad 事件日志的 at (毫秒), tok, label, agent, ws (名字), ckpt ("阶段: 决定")
import { createHmac, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

type Audit = { at: number; event: string; tok: string; label: string; ws: string; ws_name: string };
type Op = { at: number; tok: string; label: string; agent?: string; ws: string; ckpt?: string };
type Lane = { tok: string; label: string; agent: string; ws: string; last: number; ckpt: string };
type Worker = { PushWorkerCache: new () => unknown; hxoaPushViaWorker: (hub: { fetch(r: Request): Promise<Response> }, req: Request, url: URL, h: Headers, cache: unknown, now: number) => Promise<Response | null> };

// Workers 才有 crypto.subtle.timingSafeEqual, node 里补一个 (同 server/test/hxoa-push-harness.ts)
const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean };
subtle.timingSafeEqual ??= (a, b) => timingSafeEqual(a, b);

const MIN = 60_000;
const TICK_MS = MIN;
// hxoad 的保活秒数; 0 = 推送登记早于保活 (#1426) 的 hxoad, 每拍都推且心跳不带 keepalive
const KEEPALIVE_DEF = "600";
const WORKING_MS = 2 * MIN;
const QUIET_MS = 30 * MIN;
const LANE_KEEP_MS = 180 * MIN;
// DO 收完请求没有定时器与未完成 I/O 时 10 秒休眠; 一次推送在主 Hub 里自身活跃约 0.55 秒 (hxaioa ctx cf 12-26 全天 push 入口 ms / 次数), --active-ms 可换
const HIBERNATE_MS = 10_000;
const ACTIVE_MS_DEF = "550";
const CONN = "replay";
const SECRET = "replay-secret";
const ORIGIN = "https://replay.invalid";
const HEADER_NEXT = "X-Aioa-Hxoa-Next";
const ONLINE_EVENTS = new Set(["connected", "offline", "bye"]);
const OFF_EVENTS = new Set(["offline", "bye", "deleted"]);
const DEFAULT_WORKER = "server/src/hxoa/push-worker.ts";

const arg = (k: string, d?: string): string | undefined => {
  const i = process.argv.indexOf(`--${k}`);
  return i >= 0 ? process.argv[i + 1] : d;
};
const lines = <T>(p: string): T[] =>
  readFileSync(p, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as T)
    .sort((a, b) => (a as { at: number }).at - (b as { at: number }).at);
const iso = (ms: number) => new Date(ms).toISOString();

/** hxoad 的拍点: 同一拍发出的上下线事件共用一个时刻, 取它们对 60 秒取模的众数。 */
function phaseOf(audit: Audit[]): number {
  const c = new Map<number, number>();
  for (const a of audit) if (ONLINE_EVENTS.has(a.event)) c.set(a.at % TICK_MS, (c.get(a.at % TICK_MS) ?? 0) + 1);
  return [...c].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
}

/** 按事件推进到 t 时刻的 hxoad 状态: 名单, 在线, 各条 lane。 */
class State {
  roster = new Map<string, { ws: string; label: string }>();
  online = new Set<string>();
  wsName = new Map<string, string>();
  lanes = new Map<string, Lane>();
  private ai = 0;
  private oi = 0;
  constructor(
    private readonly audit: Audit[],
    private readonly ops: Op[],
  ) {}
  advance(t: number): Audit[] {
    const fired: Audit[] = [];
    for (; this.ai < this.audit.length && this.audit[this.ai]!.at <= t; this.ai++) {
      const a = this.audit[this.ai]!;
      fired.push(a);
      this.wsName.set(a.ws, a.ws_name);
      if (a.event === "deleted") this.roster.delete(a.tok);
      else this.roster.set(a.tok, { ws: a.ws, label: a.label });
      if (a.event === "connected") this.online.add(a.tok);
      if (OFF_EVENTS.has(a.event)) this.online.delete(a.tok);
    }
    const idOf = new Map([...this.wsName].map(([id, name]) => [name, id]));
    for (; this.oi < this.ops.length && this.ops[this.oi]!.at <= t; this.oi++) {
      const o = this.ops[this.oi]!;
      const ws = idOf.get(o.ws) ?? o.ws;
      const k = `${o.tok}\n${ws}`;
      const was = this.lanes.get(k);
      this.lanes.set(k, { tok: o.tok, label: o.label, agent: o.agent ?? was?.agent ?? "", ws, last: o.at, ckpt: o.ckpt ?? was?.ckpt ?? "" });
    }
    return fired;
  }
  beat(t: number, keepalive: number) {
    const ws = [...this.wsName].map(([id, name]) => {
      const toks = [...this.roster].filter(([, r]) => r.ws === id).map(([tok]) => tok);
      return { id, name, tokens: toks.length, online_tokens: toks.filter((x) => this.online.has(x)).sort() };
    });
    const lanes = [...this.lanes.values()]
      .filter((l) => t - l.last <= LANE_KEEP_MS)
      .map((l) => ({ tok: l.tok, label: l.label, agent: l.agent, ws: l.ws, state: t - l.last < WORKING_MS ? "working" : t - l.last < QUIET_MS ? "idle" : "quiet", last: iso(l.last), ...(l.ckpt ? { ckpt: l.ckpt } : {}) }))
      .sort((a, b) => (a.tok + a.ws < b.tok + b.ws ? -1 : 1));
    return { type: "heartbeat", at: iso(t), server: "hxoad/replay", public_url: ORIGIN, ...(keepalive ? { keepalive } : {}), workspaces: ws, activity: { lanes } };
  }
}

/** hxoad push.go 的指纹: 去掉 at 与各条 last。 */
const hxoadFp = (b: ReturnType<State["beat"]>) => JSON.stringify({ ...b, at: "", activity: { lanes: b.activity.lanes.map(({ last: _, ...l }) => l) } });

/** 只有推送这一个入口时主 DO 醒着的秒数: 每次进 Hub 醒 [t, t + 活跃 + 10 秒], 取并集。 */
function residency(at: number[], activeMs: number): number {
  let total = 0;
  let end = -Infinity;
  for (const t of at) {
    const e = t + activeMs + HIBERNATE_MS;
    total += t >= end ? e - t : Math.max(0, e - end);
    end = Math.max(end, e);
  }
  return Math.round(total / 1000);
}

async function run(audit: Audit[], ops: Op[], from: number, to: number, worker: Worker | null, activeMs: number, keepalive: number) {
  const cache = worker ? new worker.PushWorkerCache() : null;
  let clock = 0;
  const hubAt: number[] = [];
  const hub = {
    async fetch(req: Request): Promise<Response> {
      hubAt.push(clock);
      const res = Response.json({ ok: true });
      if (req.headers.get(HEADER_NEXT) === "1") res.headers.set(HEADER_NEXT, JSON.stringify({ s: SECRET }));
      return res;
    },
  };
  const post = async (body: object, at: number): Promise<number> => {
    clock = at;
    const raw = JSON.stringify(body);
    const url = new URL(`${ORIGIN}/api/v1/hxoa/${CONN}/push`);
    const headers = { "X-Hxoa-Signature": "sha256=" + createHmac("sha256", SECRET).update(raw).digest("hex"), "X-Hxoa-Event": (body as { type: string }).type };
    const req = new Request(url, { method: "POST", body: raw, headers });
    if (!worker) return (await hub.fetch(req)).status;
    return (await worker.hxoaPushViaWorker(hub, req, url, new Headers(headers), cache, at))!.status;
  };
  const st = new State(audit, ops);
  const phase = phaseOf(audit);
  let t = Math.floor(audit[0]!.at / TICK_MS) * TICK_MS + phase;
  let fp = "";
  let fpAt = 0;
  const stat = { sent: 0, beats: 0, tokens: 0, held: 0 };
  const onlineSeen = new Map<string, number>();
  const delays: number[] = [];
  let hubOnline = "";
  for (; t < to; t += TICK_MS) {
    const fired = st.advance(t);
    const live = t >= from;
    for (const a of fired) {
      if (!live) continue;
      const body = { type: "token", at: iso(a.at), server: "hxoad/replay", event: a.event, token: { id: a.tok, workspace: a.ws, label: a.label }, workspace: { id: a.ws, name: a.ws_name } };
      stat.sent++;
      stat.tokens++;
      await post(body, a.at);
    }
    const b = st.beat(t, keepalive);
    const f = hxoadFp(b);
    const flips = fired.some((a) => ONLINE_EVENTS.has(a.event));
    if (keepalive && !flips && f === fp && t - fpAt < keepalive * 1000) continue;
    fp = f;
    fpAt = t;
    if (!live) continue;
    const online = JSON.stringify(b.workspaces.map((w) => w.online_tokens));
    if (!onlineSeen.has(online)) onlineSeen.set(online, t);
    stat.sent++;
    stat.beats++;
    const n = hubAt.length;
    const status = await post(b, t);
    if (status >= 300) {
      stat.held++;
      fp = "";
    }
    if (hubAt.length > n && online !== hubOnline) {
      delays.push(t - (onlineSeen.get(online) ?? t));
      hubOnline = online;
      onlineSeen.clear();
    }
  }
  const into = hubAt.filter((x) => x >= from);
  return { ...stat, hub_entries: into.length, push_only_awake_s: residency(into, activeMs), max_online_delay_s: Math.max(0, ...delays) / 1000 };
}

async function main() {
  const audit = lines<Audit>(arg("audit")!);
  const ops = lines<Op>(arg("ops")!);
  const from = Date.parse(arg("from")!);
  const to = from + Number(arg("hours", "1")) * 60 * MIN;
  const path = resolve(arg("worker", DEFAULT_WORKER)!);
  const worker = (await import(pathToFileURL(path).href)) as Worker;
  const activeMs = Number(arg("active-ms", ACTIVE_MS_DEF));
  const keepalive = Number(arg("keepalive", KEEPALIVE_DEF));
  const out = { window: [iso(from), iso(to)], worker: arg("worker", DEFAULT_WORKER), keepalive, noWorker: await run(audit, ops, from, to, null, activeMs, keepalive), viaWorker: await run(audit, ops, from, to, worker, activeMs, keepalive) };
  console.log(process.argv.includes("--json") ? JSON.stringify(out) : JSON.stringify(out, null, 2));
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
