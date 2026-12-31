import { CLOUD_AGENT_HOOK_VPS_HEADER, HEALTH_PATH, PROTOCOL_VERSION } from "@hx-aioa/protocol";
import { HEADER_INTERNAL_USER } from "./accounts/constants";
import { HEADER_GW_NEXT, HEADER_GW_USED } from "./ctx/agents-next";
import { HEADER_GW_FILL, HEADER_GW_LATER, HEADER_GW_PLAN } from "./ctx/agents-route";
import { HEADER_CTX_HELD } from "./ctx/listen";
import type { Env } from "./env";
import { json, preflight } from "./http";
import { fileData } from "./files/data";
import { driveWorker } from "./drive/worker";
import { cleanupTempMail, MAIL_CLEANUP_CRON } from "./mail-cleanup";
import { handleEmail } from "./mail/email";
import { forwardEdge } from "./mail/edge";
import { mailViaHold } from "./mail/hold";
import { Hub } from "./hub";
import { mainHub } from "./bus/hub-bus";
import { toHub } from "./bus/worker-hub";
import { HEADER_EDGE_HITS } from "./bus/edge-read";
import { HEADER_HOOK_FETCH, HEADER_HOOK_HITS, HEADER_HOOK_QUIET } from "./cloud-agent/hook-worker";
import { HEADER_HANDOFF_ASK, HEADER_HANDOFF_REACH } from "./ctx/handoff-vps";
import { HEADER_CF_FILL } from "./ctx/cf";
import { HxoaWatcher } from "./hxoa/watcher";
import { HEADER_HXOA_NEXT } from "./hxoa/push-live";
import { meterHub } from "./sql-meter";
import { settleHub } from "./hub-settle";
import { guardHub } from "./upgrade/readonly";

// #1438: Hub 的每个入口出口等插件数据落 D1 (套在计量里面)
settleHub(Hub);
// #169: Hub 的每个入口都按 "入口 + 语句" 记 SQLite 行读写
meterHub(Hub);
// #2460: 数据比代码新 (代码回滚) 时 Hub 只读, 套在最外层
guardHub(Hub);
// #1165: HxoaWatcher 也记, ctx cf 合并
meterHub(HxoaWatcher, ["alarm", "sync", "meterReport"]);
export { Hub, HxoaWatcher };

// Worker 只做 CORS 预检与健康检查, 鉴权与路由都在 Hub 内, 便于多账号时按用户分派; 人员池的网关 GET 与列工作区的各台状态由 Worker 代取
export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (req.method === "OPTIONS") return preflight();
    const url = new URL(req.url);
    if (url.pathname === HEALTH_PATH) return json({ ok: true, v: PROTOCOL_VERSION });
    const file = await fileData(req, env, url);
    if (file) return file;
    const drive = await driveWorker(req, env, url);
    if (drive) return drive;
    // 内部转发头只能由主 Hub 加, 外部传入的一律剥掉
    const headers = new Headers(req.headers);
    for (const h of [HEADER_INTERNAL_USER, HEADER_GW_PLAN, HEADER_GW_FILL, HEADER_GW_LATER, HEADER_GW_USED, HEADER_GW_NEXT, HEADER_CTX_HELD, HEADER_HXOA_NEXT, HEADER_HANDOFF_ASK, HEADER_HANDOFF_REACH, HEADER_CF_FILL, HEADER_EDGE_HITS, CLOUD_AGENT_HOOK_VPS_HEADER, HEADER_HOOK_QUIET, HEADER_HOOK_FETCH, HEADER_HOOK_HITS]) headers.delete(h);
    // 人员池的网关等待 (#1569), 列工作区读各台状态 (#1590) 与 /ctx/listen 的长轮询在 Worker 里等, 不算 DO 时长; 部署时 Hub 重置由 hubStub 换存根重试 (#1612)
    return toHub(env.HUB, req, url, headers, (p) => ctx.waitUntil(p), env.TOKEN_SECRET || env.AUTH_TOKEN, env);
  },
  // CF 邮件路由投到本 Worker 的信: 解析后交给 Hub 进邮件群
  async email(msg: ForwardableEmailMessage, env: Env): Promise<void> {
    const hub = mainHub(env);
    // 收信先在主人 VPS 合批再进 Hub (#2021), 不成照原路逐封进; 同时按规则把原信转到邮箱 (#2284, 不抛错)
    await handleEmail(msg, async (input) => void (await Promise.all([forwardEdge(env.TEMP_MAIL_DB, msg, input), mailViaHold(hub, input, { db: env.TEMP_MAIL_DB, secret: env.TOKEN_SECRET || env.AUTH_TOKEN })])));
  },
  async scheduled(ctrl: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    if (ctrl.cron === MAIL_CLEANUP_CRON) {
      ctx.waitUntil(cleanupTempMail(env).then((n) => console.log("临时邮箱清理:", n)).catch((e) => console.error("临时邮箱清理失败:", e)));
      ctx.waitUntil(mainHub(env).mailPrune().then(() => console.log("每日清理完成")));
      if (env.FILES || env.DRIVE) ctx.waitUntil(mainHub(env).fileSweep().then((n) => console.log("文件清理:", n)));
      return;
    }
    const hub = mainHub(env);
    // GitHub 回填, 待办 issue 同步, CF 额度检查合成一次 RPC, 每天省 96 次 DO 请求; 各项在 Hub 里按配置与启用状态跳过
    ctx.waitUntil(hub.halfHourly().then((r) => r && console.log("插件定时任务:", r)).catch((e) => console.error("定时任务失败:", e)));
  },
} satisfies ExportedHandler<Env>;
