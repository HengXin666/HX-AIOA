import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { EvService } from "./service";
import { PATH_CALL, PATH_FILL, PATH_HEALTH, type EvCall } from "../../../server/src/ev-vps/wire";
import type { FillRow } from "../../../server/src/store-fill";

const BODY_MAX = 32 * 1024 * 1024;
const JSON_TYPE = { "content-type": "application/json; charset=utf-8" };

class Bad extends Error {
  constructor(
    readonly status: number,
    msg: string,
  ) {
    super(msg);
  }
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, JSON_TYPE).end(JSON.stringify(body));
}

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  const parts: Buffer[] = [];
  let n = 0;
  for await (const c of req) {
    n += (c as Buffer).length;
    if (n > BODY_MAX) throw new Bad(413, "请求体太大");
    parts.push(c as Buffer);
  }
  const v = JSON.parse(Buffer.concat(parts).toString("utf8") || "{}") as unknown;
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Bad(400, "请求体要是 JSON 对象");
  return v as Record<string, unknown>;
}

function authed(req: IncomingMessage, token: string): boolean {
  const got = Buffer.from(req.headers.authorization ?? "");
  const want = Buffer.from(`Bearer ${token}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

const hubOf = (b: Record<string, unknown>) => (typeof b.hub === "string" ? b.hub : "");

/** ev-store 的 HTTP 面: 健康检查不要令牌, 其余 Bearer 令牌; call 一次可带多条 (Hub 同一时刻的读写合成一个请求)。 */
export function evServer(svc: EvService, token: string): Server {
  return createServer((req, res) => {
    void (async () => {
      const path = (req.url ?? "").split("?")[0];
      if (req.method === "GET" && path === PATH_HEALTH) return send(res, 200, { ok: true });
      if (!authed(req, token)) return send(res, 401, { error: "令牌不对" });
      if (req.method !== "POST") return send(res, 405, { error: "只收 POST" });
      const b = await body(req);
      if (path === PATH_CALL) {
        const calls = b.calls;
        if (!Array.isArray(calls) || !calls.every((c) => c && typeof c === "object" && typeof (c as EvCall).point === "string")) throw new Bad(400, "calls 要是切点调用的数组");
        const bad = (calls as EvCall[]).find((c) => !EvService.known(c.point));
        if (bad) throw new Bad(400, `不认识的切点 ${bad.point}`);
        return send(res, 200, { results: await svc.call(hubOf(b), calls as EvCall[]) });
      }
      if (path === PATH_FILL) {
        if (!Array.isArray(b.rows)) throw new Bad(400, "rows 要是数组");
        return send(res, 200, svc.fill(hubOf(b), b.rows as FillRow[]));
      }
      send(res, 404, { error: "没有这个接口" });
    })().catch((e: unknown) => send(res, e instanceof Bad ? e.status : 500, { error: e instanceof Error ? e.message : String(e) }));
  });
}
