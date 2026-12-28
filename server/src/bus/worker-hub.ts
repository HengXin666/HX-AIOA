import { GET } from "../constants";
import { agentsViaWorker, HEADER_GW_FILL, HEADER_GW_LATER, type HubStub } from "../ctx/agents-route";
import { bridgeViaWorker } from "../ctx/bridge-worker";
import { listenViaWorker } from "../ctx/listen-worker";
import { dispatchViaWorker, streamViaWorker } from "../ctx/stream-worker";
import { planEdge, workspacesViaWorker } from "../ctx/workspaces";
import { quotasViaWorker } from "../cloud-agent/quota-worker";
import { hxoaPushViaWorker } from "../hxoa/push-worker";
import { hookViaWorker } from "../cloud-agent/hook-worker";
import { handoffViaWorker } from "../ctx/handoff-vps";
import { cfViaWorker } from "../ctx/cf";
import { edgeNoteWrite, edgeReadViaWorker } from "./edge-read";
import type { Env } from "../env";
import { fail } from "../http";
import { mainStub, type HubNs } from "./hub-bus";

export type { HubNs };

// #1612: 部署时 CF 重启 Hub, 旧存根抛 retryable 的错; 按 CF 推荐换存根抖动重试一次, 仍不行回 503 让客户端稍后再来
const HEAD = "HEAD";
const ON = "1";
const RETRY_MIN_MS = 50;
const RETRY_SPAN_MS = 200;
const RETRY_AFTER_S = "2";
const CODE_HUB_BUSY = "hub_busy";
const ERR_HUB_BUSY = "服务正在更新, 请稍后重试";

type DoError = { retryable?: unknown; overloaded?: unknown; message?: unknown };
const flags = (e: unknown) => {
  const x = (typeof e === "object" && e !== null ? e : {}) as DoError;
  return { retryable: x.retryable === true, overloaded: x.overloaded === true };
};
// 外部写请求可能已在旧实例上生效, 不重放; Worker 自己交回的代取结果可以 (外部带来的这两个头在入口已剥掉)
const replayable = (req: Request) => req.method === GET || req.method === HEAD || req.headers.get(HEADER_GW_FILL) === ON || req.headers.get(HEADER_GW_LATER) === ON;

function busy(e: unknown, retried: boolean): Response {
  console.error("Hub 调用失败:", e instanceof Error ? e.message : String(e), { ...flags(e), retried });
  const res = fail(503, ERR_HUB_BUSY, CODE_HUB_BUSY);
  res.headers.set("Retry-After", RETRY_AFTER_S);
  return res;
}

/** 主 Hub 的存根: 撞上可重试的错 (不含过载) 换新存根, 能重放的请求抖动后重试一次。 */
export function hubStub(ns: HubNs): HubStub {
  let stub = mainStub(ns);
  return {
    async fetch(req: Request): Promise<Response> {
      const again = replayable(req) ? req.clone() : null;
      try {
        return await stub.fetch(req);
      } catch (e) {
        const f = flags(e);
        if (!f.retryable && !f.overloaded) throw e;
        if (f.overloaded || !again) return busy(e, false);
        stub = mainStub(ns);
        await new Promise((r) => setTimeout(r, RETRY_MIN_MS + Math.random() * RETRY_SPAN_MS));
        try {
          return await stub.fetch(again);
        } catch (e2) {
          const f2 = flags(e2);
          if (!f2.retryable && !f2.overloaded) throw e2;
          return busy(e2, true);
        }
      }
    },
  };
}

/** Worker 把请求交给主 Hub: 人员池 (#1569) 与列工作区 (#1590) 分两拍代取, 一批账号额度 (#23241) 分两拍代取, 调度接入的投递 (#1681) 与 /ctx/listen, /ctx/stream, /ctx/dispatch/{id} 的长轮询 (#1837) 在 Worker 里等, hxoad 推送内容没变的 Worker 答 (#1806), hxoad 已在盯的回合网关非 final 回调转 hxoad (#1882), 交接包认得出的令牌在 Worker 直接存主人 VPS (#23241), ctx cf 的账单与对账在 Worker 等 (#23111), Web 启动读同会话拿过的在 Worker 回 (#2140), 其余原样转; 每一拍都经 hubStub。 */
export async function toHub(ns: HubNs, req: Request, url: URL, headers: Headers, waitUntil: (p: Promise<unknown>) => void, secret?: string, env?: Env): Promise<Response> {
  const hub = hubStub(ns);
  // Web 启动读 (#2140): 同会话拿过且没过期的在 Worker 回; 本会话的写先升写版本, 回来后再升一次
  const edge = await edgeReadViaWorker(hub, req, url, headers, secret, { deploy: env?.CF_VERSION_METADATA?.id });
  if (edge) return edge;
  await edgeNoteWrite(req, secret);
  const res = await toHubRest(hub, req, url, headers, waitUntil, secret, env);
  await edgeNoteWrite(req, secret);
  return res;
}

async function toHubRest(hub: HubStub, req: Request, url: URL, headers: Headers, waitUntil: (p: Promise<unknown>) => void, secret?: string, env?: Env): Promise<Response> {
  // 交接包 (#23241): 认得出的令牌在 Worker 直接读改写主人 VPS 那份, 不进 Hub
  return (await handoffViaWorker(hub, req, url, headers, secret)) ?? (await agentsViaWorker(hub, req, url, headers, waitUntil, fetch, undefined, undefined, planEdge(secret))) ?? (await workspacesViaWorker(hub, req, url, headers, fetch, waitUntil, undefined, undefined, planEdge(secret))) ?? (await bridgeViaWorker(hub, req, url, headers)) ?? (await listenViaWorker(hub, req, url, headers)) ?? (await streamViaWorker(hub, req, url, headers)) ?? (await dispatchViaWorker(hub, req, url, headers)) ?? (await quotasViaWorker(hub, req, url, headers)) ?? (await hxoaPushViaWorker(hub, req, url, headers, undefined, undefined, secret)) ?? (await hookViaWorker(hub, req, url, headers)) ?? (await cfViaWorker(hub, req, url, headers, env)) ?? hub.fetch(new Request(req, { headers }));
}
