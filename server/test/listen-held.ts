import type { Core } from "../src/core";
import { handleCtx } from "../src/ctx/route";
import { HEADER_CTX_HELD } from "../src/ctx/listen";
import { listenViaWorker } from "../src/ctx/listen-worker";

// /ctx/listen 带 wait 的长轮询在 Worker 里等: 测试里补上 WebSocketPair 与 101 回应, Worker 那一侧经假存根直接进 handleCtx (同 Hub.fetch 的 ctx 路由)
const OPEN = 1;
const CLOSED = 3;

class FakeSock extends EventTarget {
  peer!: FakeSock;
  readyState = OPEN;
  private att: unknown = null;
  accept(): void {}
  send(x: string): void {
    if (this.readyState !== OPEN) return;
    const to = this.peer;
    queueMicrotask(() => to.dispatchEvent(Object.assign(new Event("message"), { data: x })));
  }
  close(code = 1000, reason = ""): void {
    if (this.readyState === CLOSED) return;
    this.readyState = CLOSED;
    const to = this.peer;
    if (to.readyState === CLOSED) return;
    to.readyState = CLOSED;
    queueMicrotask(() => to.dispatchEvent(Object.assign(new Event("close"), { code, reason })));
  }
  serializeAttachment(a: unknown): void {
    this.att = structuredClone(a);
  }
  deserializeAttachment(): unknown {
    return this.att;
  }
}

let installed = false;
function install(): void {
  if (installed) return;
  installed = true;
  const g = globalThis as Record<string, unknown>;
  g.WebSocketPair = function WebSocketPair() {
    const a = new FakeSock();
    const b = new FakeSock();
    a.peer = b;
    b.peer = a;
    return { 0: a, 1: b };
  };
  const Base = Response;
  // Node 的 Response 不收 101: 当 200 建, 再把状态与 webSocket 挂上
  g.Response = class extends Base {
    webSocket?: unknown;
    constructor(body?: BodyInit | null, init?: ResponseInit & { webSocket?: unknown }) {
      const up = init?.status === 101;
      super(body, up ? { ...init, status: 200 } : init);
      if (up) {
        Object.defineProperty(this, "status", { value: 101 });
        this.webSocket = init!.webSocket;
      }
    }
  };
}

export type HubCalls = { urls: string[]; held: (string | null)[] };

/** 照 Worker 发一次 GET (带 wait 的 listen 由 listenViaWorker 代等, 其余原样进 Hub); calls 记下 Worker 问了 Hub 几次。 */
export async function viaWorker(core: Core, url: URL, headers: Headers, calls: HubCalls = { urls: [], held: [] }): Promise<Response> {
  install();
  const hub = {
    fetch: (r: Request) => {
      calls.urls.push(r.url);
      calls.held.push(r.headers.get(HEADER_CTX_HELD));
      return handleCtx(core, r, new URL(r.url));
    },
  };
  const req = new Request(url, { headers });
  return (await listenViaWorker(hub, req, url, headers)) ?? hub.fetch(req);
}
