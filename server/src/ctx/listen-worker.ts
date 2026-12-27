import { CTX_DEFAULT_WAIT_S, CTX_HEADER_CURSOR, CTX_MAX_WAIT_S, CTX_Q, PATH_CTX_LISTEN } from "@hx-aioa/protocol";
import { GET } from "../constants";
import { clampInt } from "../http";
import type { HubStub } from "./agents-route";
import { CTX_REVOKED_CODE, HEADER_UPGRADE, HELD_NO_WS_MS, SECOND_MS, UPGRADE_WS } from "./constants";
import { HEADER_CTX_GAP, HEADER_CTX_HELD, heldValue, type HeldPoll } from "./listen";

// /ctx/listen 的长轮询在 Worker 里等 (DO 时长): Worker 先问一次不等的, 没有触发就开一条可休眠 WS 到 DO 等第一帧, 再问一次不等的出回应; DO 全程可休眠
const NO_CONTENT = 204;
const JSON_TYPE = "application/json";
const CLOSE_NORMAL = 1000;

type Idle = { cursor: number; gap: boolean };
type Woke = { kind: "trigger"; seq: number } | { kind: "revoked" } | { kind: "timeout" };
export type HeldSocket = Pick<WebSocket, "accept" | "addEventListener" | "close">;

/** Worker 侧开一条到 DO 的可休眠 WS 并收下客户端那头 (#1837 与 stream-worker 共用): 不休眠的 accept() 只许在这个文件 (check-do-bus ACCEPT_OK); 连不上给 null。 */
export async function openHeld(hub: HubStub, req: Request): Promise<WebSocket | null> {
  const ws = await hub.fetch(req).then((r) => r.webSocket ?? null, () => null);
  ws?.accept();
  return ws;
}

/** 不等的那一问回的是空闲吗: 文本 204 (游标在头里), json {idle}; 触发包与报错给 null。 */
async function idleOf(res: Response): Promise<Idle | null> {
  if (res.status === NO_CONTENT) return { cursor: Number(res.headers.get(CTX_HEADER_CURSOR) ?? 0), gap: res.headers.has(HEADER_CTX_GAP) };
  if (!res.ok || !res.headers.get("Content-Type")?.includes(JSON_TYPE)) return null;
  const b = (await res.clone().json().catch(() => null)) as { idle?: boolean; cursor?: number; gap?: boolean } | null;
  return b?.idle ? { cursor: b.cursor ?? 0, gap: !!b.gap } : null;
}

/** 等第一条触发帧, DO 以吊销码关掉, 或到点; 别的关闭也当到点 (马上再问一次)。 */
function wake(ws: HeldSocket, ms: number): Promise<Woke> {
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
    const timer = setTimeout(() => end({ kind: "timeout" }), ms);
    ws.addEventListener("message", (e) => {
      try {
        const f = JSON.parse(String((e as MessageEvent).data)) as { t?: string; packet?: { cursor?: number } };
        if (f.t === "ctx_trigger" && typeof f.packet?.cursor === "number") end({ kind: "trigger", seq: f.packet.cursor });
      } catch {
        // 不认的帧
      }
    });
    ws.addEventListener("close", (e) => end((e as CloseEvent).code === CTX_REVOKED_CODE ? { kind: "revoked" } : { kind: "timeout" }));
    ws.addEventListener("error", () => end({ kind: "timeout" }));
  });
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * GET /ctx/listen 带 wait 的长轮询: 回应 (触发包, 204 / {idle}, 游标与 gap 头, 报错) 与原来在 DO 里挂起时一样, 只是等的那段在 Worker。
 * 触发包由 DO 按 cursor = seq - 1 不等地再出一次 (同 CLI 的 wsHit), 送达也在那一问里记, 只记一次; 吊销时回首轮的空闲。
 */
export async function listenViaWorker(hub: HubStub, req: Request, url: URL, headers: Headers): Promise<Response | null> {
  if (req.method !== GET || url.pathname !== PATH_CTX_LISTEN || req.headers.has(HEADER_UPGRADE)) return null;
  const wait = clampInt(url.searchParams.get(CTX_Q.wait), CTX_DEFAULT_WAIT_S, CTX_MAX_WAIT_S);
  if (!wait) return null;
  const ask = (cursor: number | null, held: HeldPoll | null, upgrade = false) => {
    const to = new URL(url);
    to.searchParams.set(CTX_Q.wait, "0");
    if (cursor !== null) to.searchParams.set(CTX_Q.cursor, String(cursor));
    const h = new Headers(headers);
    if (held && heldValue(held)) h.set(HEADER_CTX_HELD, heldValue(held));
    if (upgrade) h.set(HEADER_UPGRADE, UPGRADE_WS);
    return new Request(to, { method: GET, headers: h });
  };
  const first = await hub.fetch(ask(null, null));
  const idle = await idleOf(first);
  if (!idle) return first;
  const ms = wait * SECOND_MS;
  const ws = await openHeld(hub, ask(idle.cursor, { ws: true }, true));
  let woke: Woke = { kind: "timeout" };
  if (ws) {
    woke = await wake(ws, ms);
  } else await sleep(Math.min(ms, HELD_NO_WS_MS)); // 连不上 WS 也不在 DO 里等: 最多 25 秒再问 (#2003, 不随 wait 拉长)
  if (woke.kind === "revoked") return first;
  const gap = idle.gap ? { gap: true } : null;
  return hub.fetch(woke.kind === "trigger" ? ask(woke.seq - 1, gap) : ask(idle.cursor, gap));
}
