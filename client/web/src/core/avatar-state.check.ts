// 头像统一 (#2123) 的纯逻辑自测: node --import tsx client/web/src/core/avatar-state.check.ts (不进应用包)
import { AVATAR_DEFAULTS, BUILTIN_PACKS, MASCOT_PACK, type AvatarHolderRow, type AvatarState } from "@hx-aioa/protocol";
import { acctOf, accountRow, applyDefault, applyPackAdd, applyPackDrop, applyPackPatch, applyRef, conflictRows, fromText, holderOfSource, itemShown, LEGACY_MASCOT_KEY, localPlan, parseShown, parseState, unifyPlan, usedBy, usersOf } from "./avatar-state-model";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
// 不看键的先后
const norm = (v: unknown): unknown => (Array.isArray(v) ? v.map(norm) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, norm(x)])) : v);
const eq = (a: unknown, b: unknown) => JSON.stringify(norm(a)) === JSON.stringify(norm(b));

ok(holderOfSource("ctx:ctx_ab12") === "grant:ctx_ab12", "外接令牌 ctx:<id> 是 grant:<id>");
ok(holderOfSource("agent:k_codex") === "src:agent:k_codex", "定时巡群与系统发送者按 sourceId");
ok(eq(acctOf("acct:gw_home/acc_1"), { gateway: "gw_home", accountId: "acc_1" }) && acctOf("grant:x") === null, "acct 拆成网关与账号");
ok(eq(itemShown({ source: "builtin" }, "anime/07"), { builtin: "anime/07" }) && eq(itemShown({ source: "user" }, "img1"), { img: "img1" }), "内置包画文件名, 用户包画图 id");
ok(eq(parseShown({ img: "a" }), { img: "a" }) && eq(parseShown({}), {}) && parseShown(3) === undefined && parseShown({ img: 3 }) === undefined, "shown 认不出当没给");

const USER = { id: "user.cats", name: "猫猫组", source: "user" as const, for: "any" as const, items: ["c1", "c2", "c3"] };
const row = (r: Partial<AvatarHolderRow> & Pick<AvatarHolderRow, "holder" | "kind">): AvatarHolderRow => ({ name: r.holder, shown: {}, from: { via: "default" }, ...r });
const ACCT = "acct:gw/acc_hark" as const;
const S: AvatarState = {
  packs: [...BUILTIN_PACKS, USER],
  defaults: { ...AVATAR_DEFAULTS },
  holders: [
    row({ holder: ACCT, kind: "gateway", name: "Hark · 主号", shown: { builtin: "mascot/03" }, from: { via: "default", pack: MASCOT_PACK, item: "mascot/03" } }),
    row({ holder: "grant:t1", kind: "agent", name: "前端开发-小像", follows: ACCT, shown: { builtin: "mascot/03" }, from: { via: "follow", pack: MASCOT_PACK, item: "mascot/03" } }),
    row({ holder: "grant:t2", kind: "agent", name: "Claude Code", ref: { pack: "user.cats", item: "c2" }, shown: { img: "c2" }, from: { via: "own", pack: "user.cats", item: "c2" } }),
  ],
  conflicts: [],
  canEdit: true,
};

const parsed = parseState(JSON.parse(JSON.stringify(S)));
ok(eq(parsed, S), "下发的 state 原样认出");
ok(parseState({ packs: [] }) === null && parseState(null) === null, "不是这个形状给 null");
ok(parseState({ packs: [{ id: "x", name: "x", source: "evil", items: [] }], holders: [{ holder: "nope" }] })!.packs.length === 0, "认不出的包与行丢掉");

// 账号换成包里一张: 跟着它的 Agent 一起换
const a1 = applyRef(S, ACCT, { pack: "user.cats", item: "c1" });
ok(eq(a1.holders[0]!.shown, { img: "c1" }) && a1.holders[0]!.from.via === "own", "账号换图当场画");
ok(eq(a1.holders[1]!.shown, { img: "c1" }) && a1.holders[1]!.from.via === "follow", "跟账号的 Agent 一起换 (同一个 Hark 只有一张)");
ok(eq(a1.holders[2]!.shown, { img: "c2" }), "自己设过的不动");
ok(eq(S.holders[0]!.shown, { builtin: "mascot/03" }), "不改原来那份 (回滚用)");
// 上传的图
ok(eq(applyRef(S, "grant:t2", { photo: "p9" }).holders[2]!.shown, { img: "p9" }), "上传的图画图 id");
// 恢复默认: 有账号可跟画账号那张, 否则等服务端 (不在客户端算哈希)
const back = applyRef(a1, "grant:t1", null);
ok(eq(back.holders[1]!.shown, { img: "c1" }) && back.holders[1]!.from.via === "follow" && !back.holders[1]!.ref, "恢复默认回到跟账号");
const def = applyRef(S, "grant:t2", null);
ok(eq(def.holders[2]!.shown, { img: "c2" }) && !def.holders[2]!.ref, "没账号可跟: 删掉自己那行, 图等服务端");
ok(eq(applyRef(S, "grant:t2", { seed: "s" }).holders[2]!.shown, { img: "c2" }), "种子要哈希, 等服务端");

// 默认包与包
ok(applyDefault(S, "gateway", "user.cats").defaults.gateway === "user.cats" && S.defaults.gateway === MASCOT_PACK, "改默认只改值");
ok(applyPackPatch(S, "user.cats", { name: "猫" }).packs.find((p) => p.id === "user.cats")!.name === "猫", "改名");
const plugin = { id: "kit.pixel", name: "像素风", source: "plugin" as const, for: "any" as const, items: ["x"] };
const withPlugin = { ...S, packs: [...S.packs, plugin] };
ok(applyPackAdd(withPlugin, { ...USER, id: "user.new" }).packs.map((p) => p.id).join() === "builtin.anime,builtin.mascot,user.cats,user.new,kit.pixel", "新包排在插件包前");
ok(applyPackDrop({ ...S, defaults: { ...S.defaults, agent: "user.cats" } }, "user.cats").defaults.agent === null, "删掉当默认的包: 默认回到不套包");

// 计数
ok(usedBy(S, MASCOT_PACK) === 2 && usedBy(S, "user.cats") === 1, "N 个在用: 默认分到的, 跟账号的, 自己选的都算");
ok(usersOf(S, "user.cats", "c2").map((h) => h.name).join() === "Claude Code", "删图前列出谁在用");
ok(fromText(S, S.holders[0]!) === "看板娘 #3 · 默认" && fromText(S, S.holders[1]!) === "跟 Hark · 主号 · 看板娘 #3" && fromText(S, S.holders[2]!) === "猫猫组 #2", "谁在用的写法");

// 冲突一键统一
const C: AvatarState = {
  ...S,
  holders: [
    row({ holder: ACCT, kind: "gateway", name: "Hark · 主号" }),
    row({ holder: "grant:a", kind: "agent", follows: ACCT, ref: { photo: "pa" }, shown: { img: "pa" }, from: { via: "own", photo: true } }),
    row({ holder: "grant:b", kind: "agent", follows: ACCT, ref: { seed: "sb", span: 61 }, shown: { builtin: "anime/09" }, from: { via: "own" } }),
  ],
  conflicts: [ACCT],
};
ok(conflictRows(C, ACCT).length === 2, "冲突的是账号下各自设了图的");
ok(eq(unifyPlan(C, ACCT, "grant:a"), [{ holder: ACCT, ref: { photo: "pa" } }, { holder: "grant:a", ref: null }, { holder: "grant:b", ref: null }]), "账号没图: 选的那张写给账号, 再删各自那行");
ok(unifyPlan(C, ACCT).length === 0, "账号没图又没选: 不动");
const C2 = { ...C, holders: C.holders.map((h) => (h.holder === ACCT ? { ...h, ref: { pack: "user.cats", item: "c1" }, shown: { img: "c1" }, from: { via: "own" as const, pack: "user.cats", item: "c1" } } : h)) };
ok(eq(unifyPlan(C2, ACCT), [{ holder: "grant:a", ref: null }, { holder: "grant:b", ref: null }]), "账号有图: 删掉各自那行, 都跟账号");
const unified = unifyPlan(C2, ACCT).reduce((s, p) => applyRef(s, p.holder, p.ref), C2);
ok(unified.conflicts.length === 0 && unified.holders.every((h) => h.holder === ACCT || eq(h.shown, { img: "c1" })), "统一完冲突提示消失, 两个 Agent 画账号那张");

// 本机看板娘上报 (第 4 步)
const two: AvatarState = { ...S, holders: [...S.holders, row({ holder: "acct:gw2/acc_hark", kind: "gateway" })] };
const plan = localPlan({ [`${LEGACY_MASCOT_KEY}acc_hark`]: "4", [`${LEGACY_MASCOT_KEY}acc_gone`]: "1", [`${LEGACY_MASCOT_KEY}acc_bad`]: "x", other: "1" }, two);
ok(eq(plan.posts, [{ holder: ACCT, item: "mascot/05" }, { holder: "acct:gw2/acc_hark", item: "mascot/05" }]), "主人: 每个列出这个账号的网关各报一条, 序号 4 是 mascot/05");
ok(eq(plan.drop, [`${LEGACY_MASCOT_KEY}acc_hark`, `${LEGACY_MASCOT_KEY}acc_bad`]), "报了的与认不出的删掉, 网关离线 (没列出) 的留到下次, 别的键不碰");
const member = localPlan({ [`${LEGACY_MASCOT_KEY}acc_hark`]: "4" }, { ...two, canEdit: false });
ok(member.posts.length === 0 && member.drop.length === 1, "成员只删不报");

ok(accountRow(two, "acc_hark", "gw2")!.holder === "acct:gw2/acc_hark" && accountRow(two, "acc_hark")!.holder === ACCT && accountRow(null, "x") === undefined, "按网关加账号找, 没给网关按账号 id 找第一个");

console.log(`avatar-state: ${n} 项通过`);
