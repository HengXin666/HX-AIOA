import { CLOUD_AGENT_HOOK_EVENT, CLOUD_AGENT_PLUGIN } from "@hx-aioa/protocol";
import { hmac, safeEqual } from "../auth";
import type { Core } from "../core";
import { ApiFail, json } from "../http";
import { pluginOff } from "../plugins/sdk/gate";
import type { CloudAgentHub } from "./plugin";
import type { CloudAgentService } from "./service";
import { syncRun } from "./watch";

const ID_HEADER = "X-Webhook-Id";
const TS_HEADER = "X-Webhook-Timestamp";
const SIG_HEADER = "X-Webhook-Signature";
const DELIVERY_HEADER = "X-Webhook-Delivery";
const SIG_PREFIX = "sha256=";
const MAX_SKEW_MS = 300_000;
const PREVIEW_MAX = 300;

type HookBody = {
  id?: string;
  type?: string;
  createdAt?: number;
  botId?: string;
  accountId?: string;
  projectId?: string;
  messageId?: string;
  replyTo?: string;
  status?: string;
  error?: string | null;
  preview?: string;
  toolCalls?: number;
};
type Obj = Record<string, unknown>;

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const obj = (v: unknown): Obj | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : null);

/** 支持逗号分隔的多个签名, 轮换 24 小时内新旧 secret 都能过。 */
async function signatureOk(header: string, secrets: string[], text: string): Promise<boolean> {
  const values = header
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean)
    .map((v) => (v.startsWith(SIG_PREFIX) ? v.slice(SIG_PREFIX.length) : v).toLowerCase());
  if (!values.length) return false;
  for (const secret of secrets) {
    const want = await hmac(secret, text);
    if (values.some((v) => safeEqual(v, want))) return true;
  }
  return false;
}

/** 回调到了: 对上发送记录的, 重取整轮重画卡片 (第一次落定响一次), 再交给定时跟进接住后面补来的消息。 */
async function deliver(hub: CloudAgentHub, svc: CloudAgentService, core: Core, gateway: string, body: HookBody, now: number): Promise<void> {
  const status = str(body.status) || "done";
  const replyTo = str(body.replyTo);
  const sent = replyTo ? svc.sentOf(gateway, replyTo) : undefined;
  if (sent) {
    const hookStatus = status === "error" || status === "interrupted" ? status : "done";
    // 运行中插话: 同一会话更早还在跑的发送被这条取代 (Hark 可能把它们并进同一条回复), 一起落定, 不挂到超时
    if (sent.account_id && sent.project_id)
      for (const r of svc.runs(gateway, now))
        if (r.status === "running" && r.at < sent.at && r.accountId === sent.account_id && r.projectId === sent.project_id) svc.finishRun(gateway, r.messageId, hookStatus, str(body.error) || undefined, undefined, now);
    const hook = { status: hookStatus, ...(str(body.error) ? { error: str(body.error) } : {}), ...(str(body.messageId) ? { messageId: str(body.messageId) } : {}), ...(str(body.preview) ? { preview: str(body.preview).slice(0, PREVIEW_MAX) } : {}) } as const;
    await syncRun(svc, core, sent, { hook }, now);
    await hub.arm(now);
  }
  // 事件状态无论有没有对上发送记录都记到接入上, 列表里能看到最近一次回调
  svc.markHook(gateway, status, now);
}

/**
 * POST /api/v1/cloud-agent/hook/{id}: 云端回调入口, 不需要 bearer, 但必须验签与防重放。
 * 按 X-Webhook-Delivery 去重; 处理失败就删掉去重记录, 让云端按退避重试。
 */
export async function handleCloudAgentHook(core: Core, req: Request, gateway: string): Promise<Response> {
  if (!core.l2a.on(CLOUD_AGENT_PLUGIN)) return pluginOff(req);
  // 回调按接入 id 找到所属账号 (#200), 那个账号没启用就当不存在
  const hub = core.l2a.get(CLOUD_AGENT_PLUGIN) as CloudAgentHub;
  const uid = hub.ownerOf(gateway);
  if (!uid || !core.l2a.on(CLOUD_AGENT_PLUGIN, uid)) return pluginOff(req);
  const svc = hub.of(uid);
  const raw = await req.text();
  const now = Date.now();
  const target = await svc.hookSecrets(gateway, now);
  if (!target) throw new ApiFail(404, "not_found", "没有这条接入的回调");
  const hookId = req.headers.get(ID_HEADER);
  if (!hookId || !safeEqual(hookId, target.hookId)) throw new ApiFail(401, "unauthorized", "回调 id 不对");
  const stamp = Number(req.headers.get(TS_HEADER) ?? "");
  if (!Number.isFinite(stamp) || Math.abs(now - stamp * 1000) > MAX_SKEW_MS) throw new ApiFail(401, "unauthorized", "回调时间戳过期");
  const signature = req.headers.get(SIG_HEADER);
  if (!signature || !(await signatureOk(signature, target.secrets, `${stamp}.${raw}`))) throw new ApiFail(401, "unauthorized", "回调签名不正确");
  const delivery = req.headers.get(DELIVERY_HEADER);
  if (!delivery) throw new ApiFail(400, "bad_request", "缺少 X-Webhook-Delivery");
  if (!svc.claimDelivery(gateway, delivery, now)) return json({ ok: true, duplicate: true });
  try {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new ApiFail(400, "bad_request", "回调请求体不是 JSON");
    }
    const body = obj(parsed) as HookBody | null;
    if (!body) throw new ApiFail(400, "bad_request", "回调请求体不是 JSON 对象");
    if (body.type === CLOUD_AGENT_HOOK_EVENT) await deliver(hub, svc, core, gateway, body, now);
    svc.finishDelivery(gateway, delivery);
    return json({ ok: true });
  } catch (e) {
    svc.releaseDelivery(gateway, delivery);
    throw e;
  }
}
