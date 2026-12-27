import { CTX_STREAM_DEFAULT_WAIT_S, CTX_STREAM_MAX_WAIT_S, CTX_STREAM_Q, PATH_CTX_STREAM, PATH_CTX } from "@hx-aioa/protocol";
import { GET } from "../constants";
import { clampInt, json } from "../http";
import type { HubStub } from "./agents-route";
import { CTX_REVOKED_CODE, HEADER_UPGRADE, HELD_NO_WS_MS, SECOND_MS, UPGRADE_WS } from "./constants";
import { openHeld, type HeldSocket } from "./listen-worker";

// /ctx/stream 与 /ctx/dispatch/{id} 带 wait 的长轮询在 Worker 里等 (#1837, 照 listen-worker.ts): 先问一次不等的, 没有就开一条可休眠 WS 到 DO 等第一帧, 再问一次不等的出回应; DO 全程可休眠
const CLOSE_NORMAL = 1000;
const ASK_KIND = "ask_reply";
const DISPATCH_RE = new RegExp(`^${PATH_CTX}/dispatch/([^/]+)$`);
// 与服务端 bareId 一致: 回调里的 id 可能少了来源前缀
const bareId = (id: string) => id.replace(/^[a-z][a-z0-9]*_/i, "");

type Woke = "frame" | "revoked" | "timeout";
type Frame = { t?: string; events?: unknown[]; gap?: unknown; event?: { messageId?: string } };

/** 等 hit 为真的第一帧, DO 以吊销码关掉, 或到点; 别的关闭也当到点 (马上再问一次)。 */
function wake(ws: HeldSocket, ms: number, hit: (f: Frame) => boolean): Promise<Woke> {
  return new Promise((resolve) => {
    let done = false;
    const end = (w: Woke) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        ws.close(CLOSE_NORMAL);
      } catch {
        // 已关闭
      }
      resolve(w);
    };
    const timer = setTimeout(() => end("timeout"), ms);
    ws.addEventListener("message", (e) => {
      try {
        if (hit(JSON.parse(String((e as MessageEvent).data)) as Frame)) end("frame");
      } catch {
        // 不认的帧
      }
    });
    ws.addEventListener("close", (e) => end((e as CloseEvent).code === CTX_REVOKED_CODE ? "revoked" : "timeout"));
    ws.addEventListener("error", () => end("timeout"));
  });
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function hubReq(url: URL, headers: Headers, q: Record<string, string | null>, upgrade = false): Request {
  const to = new URL(url);
  for (const [k, v] of Object.entries(q)) v === null ? to.searchParams.delete(k) : to.searchParams.set(k, v);
  const h = new Headers(headers);
  if (upgrade) h.set(HEADER_UPGRADE, UPGRADE_WS);
  return new Request(to, { method: GET, headers: h });
}

/** 开一条到 DO 的可休眠 WS 等 hit 的第一帧; 连不上就最多睡 25 秒 (#2003, 不随 wait 拉长) 当到点 (不在 DO 里等)。 */
async function hold(hub: HubStub, req: Request, ms: number, hit: (f: Frame) => boolean): Promise<Woke> {
  const ws = await openHeld(hub, req);
  if (!ws) return sleep(Math.min(ms, HELD_NO_WS_MS)).then(() => "timeout");
  return wake(ws, ms, hit);
}

type Batch = { events?: unknown[]; cursor?: number; more?: boolean; gap?: unknown };
type Hello = { head: number; cursor: number };
type Held = { woke: Woke; hello: Hello | null };

/** 不等地问一次 (Worker 代等之前的老路, 也是 WS 没开成时的降级): 首问空批就开 WS 等, 到点回首问的空批。 */
async function viaFirst(hub: HubStub, url: URL, headers: Headers, ms: number): Promise<Response> {
  const first = await hub.fetch(hubReq(url, headers, { [CTX_STREAM_Q.wait]: "0" }));
  if (!first.ok) return first;
  const b = (await first.clone().json().catch(() => null)) as Batch | null;
  if (!b || b.events?.length || b.more || b.gap || typeof b.cursor !== "number") return first;
  const cursor = String(b.cursor);
  const woke = await hold(hub, hubReq(url, headers, { [CTX_STREAM_Q.wait]: null, [CTX_STREAM_Q.cursor]: cursor }, true), ms, (f) => f.t === "ctx_stream" && (!!f.events?.length || !!f.gap));
  return woke === "timeout" ? first : hub.fetch(hubReq(url, headers, { [CTX_STREAM_Q.wait]: "0", [CTX_STREAM_Q.cursor]: cursor }));
}

/** 按客户端的 cursor 直接开可休眠 WS: hello 带 head, 连上时补发有事件或 gap 才来 ctx_stream 帧; 开不成 (报错, 不是 WS) 给 null。 */
async function holdFrom(hub: HubStub, req: Request, ms: number): Promise<Held | null> {
  const ws = await openHeld(hub, req);
  if (!ws) return null;
  let hello: Hello | null = null;
  ws.addEventListener("message", (e) => {
    try {
      const f = JSON.parse(String((e as MessageEvent).data)) as { t?: string; head?: unknown; cursor?: unknown };
      if (f.t === "ctx_stream_hello" && typeof f.head === "number" && typeof f.cursor === "number") hello = { head: f.head, cursor: f.cursor };
    } catch {
      // 不认的帧
    }
  });
  const woke = await wake(ws, ms, (f) => f.t === "ctx_stream" && (!!f.events?.length || !!f.gap));
  return { woke, hello };
}

/**
 * GET /ctx/stream 不带 Upgrade 的长轮询 (relay=1 只走 WS, 不在这里): 回应 (批, 报错, 吊销 401) 与原来在 DO 里挂起时一样, 只是等的那段在 Worker。
 * WS 先行 (#23241): 不再先问一次不等的, 按客户端 cursor 直接开 WS (连上的补发就是首问), 有事件或 gap 的帧来了 / 吊销才不等地问一次;
 * 到点回空批 (cursor = hello 的 head, 同首问扫到头); 空轮 DO 只进一次 (原来两次)。WS 开不成或没收到 hello 照老路先问。
 */
export async function streamViaWorker(hub: HubStub, req: Request, url: URL, headers: Headers): Promise<Response | null> {
  if (req.method !== GET || url.pathname !== PATH_CTX_STREAM || req.headers.has(HEADER_UPGRADE) || url.searchParams.get(CTX_STREAM_Q.relay) === "1") return null;
  const wait = clampInt(url.searchParams.get(CTX_STREAM_Q.wait), CTX_STREAM_DEFAULT_WAIT_S, CTX_STREAM_MAX_WAIT_S);
  if (!wait) return null;
  const held = await holdFrom(hub, hubReq(url, headers, { [CTX_STREAM_Q.wait]: null }, true), wait * SECOND_MS);
  if (!held) return viaFirst(hub, url, headers, wait * SECOND_MS);
  const { woke, hello } = held;
  if (!hello) return hub.fetch(hubReq(url, headers, { [CTX_STREAM_Q.wait]: "0" }));
  if (woke !== "timeout") return hub.fetch(hubReq(url, headers, { [CTX_STREAM_Q.wait]: "0", [CTX_STREAM_Q.cursor]: String(hello.cursor) }));
  return json({ events: [], cursor: hello.head, head: hello.head });
}

type Reply = { pending?: boolean };

/** 不等地取一次回复: 报错原样回 (res), 否则给解析出的回复。 */
async function replyOf(hub: HubStub, req: () => Request): Promise<{ res: Response } | { r: Reply }> {
  const res = await hub.fetch(req());
  if (!res.ok) return { res };
  const r = (await res.clone().json().catch(() => null)) as Reply | null;
  return r ? { r } : { res };
}

/**
 * 一条只收回复到 (kind=ask_reply) 的 WS 挂到点: 连上 (hello) 先取一次 (连上前到的不漏), 之后每收到这条的帧取一次, 不再 pending 就结束;
 * 连不上就睡到点再取一次 (不在 DO 里等)。返回最后一次取到的。
 */
async function holdAsk(hub: HubStub, wsReq: Request, ms: number, id: string, get: () => Promise<{ res: Response } | { r: Reply }>): Promise<{ res: Response } | { r: Reply }> {
  const ws = await openHeld(hub, wsReq);
  if (!ws) return sleep(ms).then(get);
  return new Promise((resolve) => {
    let last: { res: Response } | { r: Reply } | null = null;
    let chain: Promise<void> = Promise.resolve();
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        ws.close(CLOSE_NORMAL);
      } catch {
        // 已关闭
      }
      void chain.then(async () => resolve(last ?? (await get())));
    };
    const check = () =>
      (chain = chain.then(async () => {
        if (done) return;
        last = await get();
        if (!("r" in last) || !last.r.pending) end();
      }));
    const timer = setTimeout(end, ms);
    ws.addEventListener("message", (e) => {
      try {
        const f = JSON.parse(String((e as MessageEvent).data)) as Frame;
        if (f.t === "ctx_stream_hello" || (f.t === "ctx_ask" && bareId(f.event?.messageId ?? "") === id)) void check();
      } catch {
        // 不认的帧
      }
    });
    ws.addEventListener("close", end);
    ws.addEventListener("error", end);
  });
}

/**
 * GET /ctx/dispatch/{id}?wait= (#1169 WS 不通时的回退): 回应与原来在 DO 里挂起时一样 (给了 wait 带 waited: true), 等的那段在 Worker。
 * 还没回复就开一条只收回复到的 WS 等到点 (见 holdAsk), DO 只收不等的取与这一条 WS。
 */
export async function dispatchViaWorker(hub: HubStub, req: Request, url: URL, headers: Headers): Promise<Response | null> {
  const m = req.method === GET && !req.headers.has(HEADER_UPGRADE) ? DISPATCH_RE.exec(url.pathname) : null;
  if (!m) return null;
  const wait = clampInt(url.searchParams.get(CTX_STREAM_Q.wait), 0, CTX_STREAM_MAX_WAIT_S);
  if (!wait) return null;
  const get = () => replyOf(hub, () => hubReq(url, headers, { [CTX_STREAM_Q.wait]: "0" }));
  let out = await get();
  if ("r" in out && out.r.pending) {
    const ws = new URL(PATH_CTX_STREAM, url);
    ws.searchParams.set(CTX_STREAM_Q.kind, ASK_KIND);
    out = await holdAsk(hub, hubReq(ws, headers, {}, true), wait * SECOND_MS, bareId(decodeURIComponent(m[1]!)), get);
  }
  return "r" in out ? json({ ...out.r, waited: true }) : out.res;
}
