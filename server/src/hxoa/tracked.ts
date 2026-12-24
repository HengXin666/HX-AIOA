import { HXOA_PLUGIN, HXOA_PUSH_SIG_HEADER, HXOA_TS_HEADER, HXOA_TS_SKEW_MS, type GithubTrackedResult, githubTrackedSignText } from "@hx-aioa/protocol";
import { safeEqual } from "../auth";
import type { Core } from "../core";
import { githubOf, githubOn } from "../github/gate";
import { ApiFail, json } from "../http";
import { pluginOff } from "../plugins/sdk/gate";
import type { HxoaHub } from "./plugin";
import { pushSign } from "./push";

const TS_RE = /^\d{1,12}$/;
const SIG_RE = /^sha256=[0-9a-f]{64}$/;
const SEC_MS = 1000;
const enc = new TextEncoder();
const unauthorized = (t: string) => new ApiFail(401, "unauthorized", t);

/**
 * GET /api/v1/github/tracked (#1376): hxoad 读这个账号的 GitHub 关注清单, 不认 bearer, 请求不带接入 id;
 * 按推送登记逐条用解开的密钥验 HMAC (常量时间比对), 命中哪条就认那条的账号。缺头, 时间偏离超过 5 分钟, 签名对不上都是 401;
 * 命中后 hxoa 插件对该账号没启用, 接入已不在, 或 GitHub 插件没启用, 回插件门控同款 404。只回清单, 不带令牌与密钥, 日志不打密钥与签名。
 */
export async function handleHxoaTracked(core: Core, req: Request, now = Date.now()): Promise<Response> {
  if (!core.l2a.on(HXOA_PLUGIN)) return pluginOff(req);
  const ts = (req.headers.get(HXOA_TS_HEADER) ?? "").trim();
  const sig = (req.headers.get(HXOA_PUSH_SIG_HEADER) ?? "").trim().toLowerCase();
  if (!TS_RE.test(ts) || !SIG_RE.test(sig)) throw unauthorized("缺少签名或时间戳");
  if (Math.abs(now - Number(ts) * SEC_MS) > HXOA_TS_SKEW_MS) throw unauthorized("时间戳偏离服务端太远");
  const hub = core.l2a.get(HXOA_PLUGIN) as HxoaHub;
  const text = enc.encode(githubTrackedSignText(ts));
  for (const row of hub.push.all()) {
    let want: string;
    try {
      want = await pushSign(await hub.of(row.u).openText(row.secret), text);
    } catch {
      // 解不开的登记 (换过 TOKEN_SECRET) 跳过, 只记接入 id
      console.error("推送密钥解不开, 跳过:", row.conn);
      continue;
    }
    if (!safeEqual(sig, want)) continue;
    if (!core.l2a.on(HXOA_PLUGIN, row.u) || !hub.of(row.u).conns().some((c) => c.id === row.conn) || !githubOn(core, row.u)) return pluginOff(req);
    const body: GithubTrackedResult = { repos: await githubOf(core).of(row.u).trackedList() };
    const res = json(body);
    res.headers.set("Cache-Control", "no-store");
    return res;
  }
  throw unauthorized("签名不正确");
}
