#!/usr/bin/env node
// 议题 state 一次性回填 (#2423, LoLi-PR L2): 结构化字段上线前的老议题没有 state, 用下线前的 "现在" 文本判定推一次写成字段;
// 写完系统只读 state, 不再解析 "现在"。旧判定 (原 server/src/ctx/idle-watch.ts idleWaitOf, #27783 #28936) 只留在这个脚本里, 不进 src。
// 默认只预演 (列出每个议题会写什么), 加 --apply 才 PATCH; 已有 state 的议题跳过, 重跑安全。
//
// 用法: node tools/topic-state-backfill.mjs [--room <群>]... [--owner-name <主人显示名>] [--doing] [--apply]
//   登录取 hxaioa CLI 的外接令牌 (同 hxaioa ctx: AIOA_CTX_SERVER / AIOA_CTX_TOKEN 优先, 否则 HXAIOA_CTX_PROFILE 或 default 档); 令牌要有 send 权限才能改卡
//   --room 不给时取令牌读得到的所有群 (GET /api/v1/ctx/rooms)
//   --doing 没写明在等主人的进行中议题也写 state=doing (默认不写, 留空两端显示 "未填", 对账照常判)
//   映射: 旧判定 review → wait_owner, external → wait_external (与 topic.wait.of 的 core 读法一一对应)
import { call, enc } from "../cli/src/http.mjs";
import { ctxProfile } from "../cli/src/ctx.mjs";

const OWNER = "主人";
// ---- 旧判定原样搬来 (只在本脚本) ----
const REVIEW_WORD = "(?:评审|决策|点头|拍板|验收|审阅|过目|看图|review)";
const NOT = "(?<!不用|无需|无须|不必|不|别)";
const BRACKET_RE = /【([^】]{1,40})】/g;
const esc = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 下线前的 idleWaitOf: 议题卡 "现在" 写明在等主人给 review / external, 否则 null。 */
export function legacyWaitOf(now, owner = OWNER) {
  if (!now?.trim()) return null;
  const who = `(?:${[...new Set([owner, OWNER])].map(esc).join("|")})`;
  const review = new RegExp(`${NOT}(?:待|等)\\s*(?:${who}\\s*)?(?:本人\\s*)?${REVIEW_WORD}`, "i");
  const ownerWait = new RegExp(`(?:等|待)\\s*${who}`);
  for (const [, mark] of now.matchAll(BRACKET_RE)) {
    if (review.test(mark)) return "review";
    if (ownerWait.test(mark) || /本人|外部动作/.test(mark)) return "external";
  }
  if (review.test(now)) return "review";
  const plain = new RegExp(`(?:等|待)\\s*${who}\\s*(?:本人)?\\s*(\\S{0,8})`).exec(now);
  if (!plain) return null;
  return /^(?:评审|决策|点头|拍板|确认|定)/.test(plain[1] ?? "") ? "review" : "external";
}
// ---- 旧判定结束 ----

const STATE_OF = { review: "wait_owner", external: "wait_external" };

/** 一个进行中议题该写的 state; 已有 state 或不用写给 null。 */
export function backfillState(t, owner = OWNER, doing = false) {
  if (t.status !== "open" || t.state) return null;
  const w = legacyWaitOf(t.card?.now, owner);
  return w ? STATE_OF[w] : doing ? "doing" : null;
}

function args(argv) {
  const o = { rooms: [], owner: OWNER, doing: false, apply: false, selfTest: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--room") o.rooms.push(argv[++i]);
    else if (a === "--owner-name") o.owner = argv[++i];
    else if (a === "--doing") o.doing = true;
    else if (a === "--apply") o.apply = true;
    else if (a === "--self-test") o.selfTest = true;
    else throw new Error(`不认识的参数 ${a}`);
  }
  return o;
}

const cfgOf = () => {
  const p = ctxProfile({ "no-relay": true });
  if (!p.server || !p.key) throw new Error("还没登录外接令牌: 先 hxaioa ctx login, 或设 AIOA_CTX_SERVER 与 AIOA_CTX_TOKEN");
  return p;
};

function selfTest() {
  const cases = [
    ["【待评审】PR 已开", "Heng_Xin", "review"],
    ["等 Heng_Xin 注册 bgm OAuth 应用", "Heng_Xin", "external"],
    ["不用等评审, 继续写", "Heng_Xin", null],
    ["【评审件·待出图】", "Heng_Xin", null],
    ["", "Heng_Xin", null],
  ];
  for (const [now, owner, want] of cases) if (legacyWaitOf(now, owner) !== want) throw new Error(`自测没过: ${now} → ${legacyWaitOf(now, owner)}, 应为 ${want}`);
  if (backfillState({ status: "open", state: "doing", card: { now: "【待评审】" } }) !== null) throw new Error("自测没过: 已有 state 应跳过");
  if (backfillState({ status: "open", card: { now: "x" } }, OWNER, true) !== "doing") throw new Error("自测没过: --doing");
  console.log("自测通过");
}

async function main() {
  const o = args(process.argv.slice(2));
  if (o.selfTest) return selfTest();
  const cfg = cfgOf();
  const rooms = o.rooms.length ? o.rooms : ((await call(cfg, "GET", "/api/v1/ctx/rooms")).rooms ?? []).map((r) => r.room);
  let n = 0;
  for (const room of rooms) {
    const { topics = [] } = await call(cfg, "GET", `/api/v1/ctx/topics?room=${enc(room)}`);
    for (const t of topics) {
      const state = backfillState(t, o.owner, o.doing);
      if (!state) continue;
      n++;
      console.log(`${o.apply ? "写" : "预演"} ${room} #${t.id}「${t.title}」 state=${state}  现在: ${(t.card?.now ?? "").replace(/\s+/g, " ").slice(0, 60)}`);
      if (o.apply) await call(cfg, "PATCH", `/api/v1/ctx/topics/${t.id}`, { state });
    }
  }
  console.log(`${o.apply ? "已写" : "预演: 会写"} ${n} 个议题${o.apply ? "" : " (加 --apply 才写)"}`);
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
