// 议题卡结构化字段的改卡参数 (#2423): --state --owner --accept --deliver --source --heartbeat; 数组是整份替换, 先读现有的再追加
// 校验与闸 (进已结要验收全过, 验收结果只认验收路径) 都在服务端, 错误原样透传
import { ApiError } from "./http.mjs";
import { TOPIC_DELIVERY_KINDS, TOPIC_STATES } from "./proto.mjs";

// 议题卡读写的几行用法 (连同改卡与改卡记录, 原在 ctx.mjs, 挪来省行数)
export const TRACK_USAGE = `  hxaioa ctx topic <id> [--before seq] [--limit n]   议题卡 + 议题里最近 30 条, 末尾列关联待办
  hxaioa ctx topic <id> [--set-now 文字|-] [--set-story 文字|-] [--set-goal 文字|-] [--set-tag 分类|-] [--link url] [--close 结论]   改卡, 写 - 清掉该项
  hxaioa ctx topic <id> --edits | --revert <记录 id>   改卡记录 / 回退一项
  hxaioa ctx topic <id> [--state doing|wait_owner|wait_external|verify|closed] [--owner <id> [--name 名字] [--lease 分钟] [--parent <id>]] [--heartbeat]
      [--accept "<一条验收>"] [--deliver pr|commit|deploy|test <url 或编号> [--note 状态]] [--source <群>:<seq>]   结构化字段 (#2423)`;
const MINUTE = 60_000;
const URL_RE = /^https?:\/\//;
const NUM_RE = /\/(\d+)\/?$/;

const fail = (m) => {
  throw new ApiError(0, m);
};

/** --state 等参数 -> PATCH 的结构化字段; read() 取现有议题 (要追加数组时才读一次)。rest 是 --deliver 后面的那个参数。 */
export async function trackPatch(v, rest, read) {
  const patch = {};
  if (v.state !== undefined) {
    if (!TOPIC_STATES.includes(v.state)) fail(`--state 只能是 ${TOPIC_STATES.join(" / ")}`);
    patch.state = v.state;
  }
  if (v.owner !== undefined) {
    const id = String(v.owner).trim();
    if (!id) fail("--owner 要写负责人 id (ctx:<令牌 id> 或账号 id), 名字用 --name");
    const lease = v.lease === undefined ? 0 : Number(v.lease);
    if (!Number.isFinite(lease) || lease < 0) fail("--lease 要写分钟数");
    const at = Date.now();
    patch.owner = { id, name: v.name || id, lease: lease ? at + Math.round(lease * MINUTE) : 0, at, ...(v.parent ? { parent: v.parent } : {}) };
  }
  if (v.heartbeat) patch.heartbeat = true;
  const add = {};
  if (v.accept !== undefined) {
    const text = String(v.accept).trim();
    if (!text) fail("--accept 要写一条验收");
    add.acceptance = { id: `a${Date.now().toString(36)}`, text, passes: "unknown" };
  }
  if (v.deliver !== undefined) {
    if (!TOPIC_DELIVERY_KINDS.includes(v.deliver)) fail(`--deliver 只能是 ${TOPIC_DELIVERY_KINDS.join(" / ")}, 后面跟 url 或编号`);
    const ref = rest[0] ?? fail("--deliver 后面要跟 url 或编号");
    const url = URL_RE.test(ref) ? ref : undefined;
    const num = url ? NUM_RE.exec(url)?.[1] : undefined;
    add.delivery = { kind: v.deliver, ref: num ? `#${num}` : ref, state: v.note ?? "open", at: Date.now(), ...(url ? { url } : {}) };
  }
  if (v.source !== undefined) {
    const m = /^(.+):(\d+)$/.exec(String(v.source));
    if (!m) fail("--source 写成 <群>:<seq>");
    add.source = { room: m[1], seq: Number(m[2]), quote: "", by: "" };
  }
  if (Object.keys(add).length) {
    const cur = (await read()) ?? {};
    for (const [k, x] of Object.entries(add)) patch[k] = [...(cur[k] ?? []), x];
  }
  return patch;
}
