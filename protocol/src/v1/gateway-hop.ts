// 桥接转发里网关往云端那一跳的失败类别 (#2305): bridges 的原因一眼看出是发之前超时, 发消息超时, 网关报错还是连不上; 额度用完单独一句

/** 发之前读网关就超时 (肯定没发出, 可直接重来), 发消息超时 (网关可能已收下, 先看对话再重来), 网关接口报错, 连不上网关。 */
export type GatewayHop = "pre_send_timeout" | "send_timeout" | "upstream_status" | "unreachable";
export const GATEWAY_HOP_LABEL: Record<GatewayHop, string> = { pre_send_timeout: "发之前读网关超时, 没发出", send_timeout: "发消息超时, 网关可能已收下", upstream_status: "网关接口报错", unreachable: "连不上网关" };
// 原话出自 cloudTimeoutText / cloudDirectFail / 云 Agent 服务的 "连不上云端"
const HOP_TIMEOUT_RE = /^云端 (GET|POST|PUT|PATCH|DELETE) \S+ \d+ 秒没回/;

/** 从网关原话认出这一跳的类别; 认不出给 undefined (原话照写, 不贴类别)。只有 POST .../messages 算 "可能已收下", 别的读超时都还没发。 */
export function gatewayHopOf(cause: string): GatewayHop | undefined {
  const t = HOP_TIMEOUT_RE.exec(cause);
  if (t) return t[1] === "POST" && /\/messages\b/.test(cause) ? "send_timeout" : "pre_send_timeout";
  if (/^云端接口返回 \d+/.test(cause)) return "upstream_status";
  if (/^连不上云端/.test(cause)) return "unreachable";
  return undefined;
}

const QUOTA_FAIL = ["额度用完", "换有额度的人或等额度恢复再 @"] as const;
/** 额度用完的桥接失败原因, 不再记成 "网关没送到"; cause 已压好空白与长度。 */
export const quotaFailReason = (cause: string): string => (cause ? `${QUOTA_FAIL[0]} (${cause}), ${QUOTA_FAIL[1]}` : `${QUOTA_FAIL[0]}, ${QUOTA_FAIL[1]}`);
