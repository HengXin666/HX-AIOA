import { HEALTH_PATH, PROTOCOL_VERSION } from "@hx-aioa/protocol";
import { HEADER_INTERNAL_USER } from "./accounts/constants";
import { HUB_NAME } from "./constants";
import { HEADER_GW_NEXT, HEADER_GW_USED } from "./ctx/agents-next";
import { agentsViaWorker, HEADER_GW_FILL, HEADER_GW_LATER, HEADER_GW_PLAN } from "./ctx/agents-route";
import { workspacesViaWorker } from "./ctx/workspaces";
import type { Env } from "./env";
import { json, preflight } from "./http";
import { fileData } from "./files/data";
import { driveWorker } from "./drive/worker";
import { cleanupTempMail, MAIL_CLEANUP_CRON } from "./mail-cleanup";
import { handleEmail } from "./mail/email";
import { Hub } from "./hub";
import { HxoaWatcher } from "./hxoa/watcher";
import { meterHub } from "./sql-meter";
import { settleHub } from "./hub-settle";

// #1438: Hub 的每个入口出口等插件数据落 D1 (套在计量里面)
settleHub(Hub);
// #169: Hub 的每个入口都按 "入口 + 语句" 记 SQLite 行读写
meterHub(Hub);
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
    for (const h of [HEADER_INTERNAL_USER, HEADER_GW_PLAN, HEADER_GW_FILL, HEADER_GW_LATER, HEADER_GW_USED, HEADER_GW_NEXT]) headers.delete(h);
    const hub = env.HUB.get(env.HUB.idFromName(HUB_NAME));
    // 人员池的网关等待 (#1569) 与列工作区读各台状态 (#1590) 在 Worker 里等, 不算 DO 时长
    return (await agentsViaWorker(hub, req, url, headers, (p) => ctx.waitUntil(p))) ?? (await workspacesViaWorker(hub, req, url, headers)) ?? hub.fetch(new Request(req, { headers }));
  },
  // CF 邮件路由投到本 Worker 的信: 解析后交给 Hub 进邮件群
  async email(msg: ForwardableEmailMessage, env: Env): Promise<void> {
    const hub = env.HUB.get(env.HUB.idFromName(HUB_NAME));
    await handleEmail(msg, async (input) => void (await hub.mailIn(input)));
  },
  async scheduled(ctrl: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    if (ctrl.cron === MAIL_CLEANUP_CRON) {
      ctx.waitUntil(cleanupTempMail(env).then((n) => console.log("临时邮箱清理:", n)).catch((e) => console.error("临时邮箱清理失败:", e)));
      ctx.waitUntil(env.HUB.get(env.HUB.idFromName(HUB_NAME)).mailPrune().then(() => console.log("每日清理完成")));
      if (env.FILES || env.DRIVE) ctx.waitUntil(env.HUB.get(env.HUB.idFromName(HUB_NAME)).fileSweep().then((n) => console.log("文件清理:", n)));
      return;
    }
    const hub = env.HUB.get(env.HUB.idFromName(HUB_NAME));
    // GitHub 回填, 待办 issue 同步, CF 额度检查合成一次 RPC, 每天省 96 次 DO 请求; 各项在 Hub 里按配置与启用状态跳过
    ctx.waitUntil(hub.halfHourly().then((r) => r && console.log("插件定时任务:", r)).catch((e) => console.error("定时任务失败:", e)));
  },
} satisfies ExportedHandler<Env>;
