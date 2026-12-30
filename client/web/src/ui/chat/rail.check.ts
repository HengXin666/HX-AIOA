// 右栏 Agent 在线与额度失效自测 (#861): node --import tsx client/web/src/ui/chat/rail.check.ts (不进应用包)
import { CLOUD_QUOTA_SETTLE_MS, CLOUD_QUOTA_STALE_MS, CLOUD_QUOTA_WATCH_MS, cloudQuotaDue, cloudQuotaSettleDelay, cloudQuotaStopped, ctxOnlineOf, turnStateOf, type CtxChatBot, type CtxOnline, type CtxReach, type CtxWork } from "@hx-aioa/protocol";
import CASES from "../../../../../protocol/fixtures/gateway-online/cases.json";
import TURN from "../../../../../protocol/fixtures/turn-state/cases.json";
import { invalidateQuota, onQuotaStale, readCache, saveEntry } from "../cloudagent/quotaBus";
import { botOnline, onlineBadge, onlineNote, touchRailQuota, workingIds } from "./rail-model";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const store = new Map<string, string>();
Object.assign(globalThis, { sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } });

type Case = { name: string; in: { typing?: { work?: CtxWork }; listening?: boolean; reach?: CtxReach; ws?: string; relink?: string }; out: CtxOnline };
const FX = CASES as unknown as { now: number; cases: Case[] };
for (const c of FX.cases) ok(JSON.stringify(ctxOnlineOf(c.in, FX.now)) === JSON.stringify(c.out), `共用用例: ${c.name}`);
// #2350 回合九态: 与服务端, 安卓读同一份
const TX = TURN as unknown as { now: number; cases: { name: string; row: Parameters<typeof turnStateOf>[0]; facts: Parameters<typeof turnStateOf>[1]; out: unknown }[] };
for (const c of TX.cases) ok(JSON.stringify(turnStateOf(c.row, c.facts, TX.now)) === JSON.stringify(c.out), `回合九态: ${c.name}`);

const now = FX.now;
const bot = (id: string, more: Partial<CtxChatBot> = {}): CtxChatBot => ({ id, name: id, label: id, kind: "cloud-user", face: {}, issuer: { id: "me", name: "我" }, canMention: true, joined: true, mode: "bridge", target: { gateway: "gw", agentId: "a", accountId: `acc-${id}` }, ...more });
const hark = bot("ctx:h", { reach: { ok: true, at: now - 1000 } });
const none = { listening: [], typing: [] };
ok(onlineBadge(botOnline(hark, none, now)).text === "在线 · 待命", "连通未工作: 右栏写 在线 · 待命");
ok(onlineBadge(botOnline(hark, none, now)).tone === "success", "在线是成功色");
const busy = { listening: [], typing: [{ id: "ctx:h", name: "Hark", work: { state: "working" as const } }] };
ok(onlineBadge(botOnline(hark, busy, now)).text === "工作中", "工作中另标");
const down = bot("ctx:d", { reach: { ok: false, at: now - 1000, reason: "出口被上游拦了 (403)" } });
ok(onlineBadge(botOnline(down, none, now)).text === "离线" && onlineNote(botOnline(down, none, now)) === "出口被上游拦了 (403)", "上游不通: 离线, 次行带原因");
ok(onlineNote(botOnline(hark, none, now)) === "", "在线不写原因");
const blocked = bot("ctx:w", { reach: { ok: true, at: now - 1000 }, ws: "工作区不通: 接入时没带工作区; 一键修复: 取消并重新接入" });
ok(onlineBadge(botOnline(blocked, busy, now)).text === "离线" && onlineNote(botOnline(blocked, busy, now)).startsWith("工作区不通"), "工作区不通 (#2024): 回合在跑也离线, 次行带原因与一键修复");

ok(cloudQuotaDue(undefined, now, false), "没取过的要取");
ok(!cloudQuotaDue(now - CLOUD_QUOTA_WATCH_MS + 1, now, true) && cloudQuotaDue(now - CLOUD_QUOTA_WATCH_MS, now, true), "在看的每 20 分钟");
ok(!cloudQuotaDue(now - CLOUD_QUOTA_WATCH_MS, now, false) && cloudQuotaDue(now - CLOUD_QUOTA_STALE_MS, now, false), "不在看的 30 分钟");
ok(CLOUD_QUOTA_WATCH_MS === 1_200_000 && CLOUD_QUOTA_STALE_MS === 1_800_000, "#1495 #23241 降频: 20 分钟 / 30 分钟");
ok(cloudQuotaSettleDelay(undefined, now) === CLOUD_QUOTA_SETTLE_MS && cloudQuotaSettleDelay(now - CLOUD_QUOTA_WATCH_MS - 1, now) === CLOUD_QUOTA_SETTLE_MS, "很久没读过: 落定后 3 秒");
ok(cloudQuotaSettleDelay(now - 60_000, now) === CLOUD_QUOTA_WATCH_MS - 60_000, "1 分钟前刚读过: 顺延到满 20 分钟");
ok(JSON.stringify(cloudQuotaStopped(["a", "b"], ["b", "c"])) === '["a"]', "只有停下的算, 刚开始的不算");

ok(JSON.stringify(workingIds(busy.typing, now)) === '["ctx:h"]', "在干活的 id");
const dropped: string[] = [];
const drop = (gw: string, id: string) => void dropped.push(`${gw}/${id}`);
const other = bot("ctx:o", { issuer: { id: "u2", name: "别人" } });
touchRailQuota([hark, other], "me", [], ["ctx:h", "ctx:o"], drop);
ok(dropped.length === 0, "回合开始 (刚 @ 它) 还没花额度, 不失效 (#1495)");
touchRailQuota([hark, other], "me", ["ctx:h", "ctx:o"], [], drop);
ok(JSON.stringify(dropped) === '["gw/acc-ctx:h"]', "回合落定: 我接入的那个额度失效, 别人接入的不查");
dropped.length = 0;
touchRailQuota([hark], "me", ["ctx:h"], ["ctx:h"], drop);
ok(dropped.length === 0, "一直在干活不重复失效");

saveEntry("gw", "acc-ctx:h", { accountId: "acc-ctx:h", meters: [] });
const heard: string[] = [];
const off = onQuotaStale((k) => heard.push(k));
invalidateQuota("gw", "acc-ctx:h", 10);
invalidateQuota("gw", "acc-ctx:h", 10);
ok((readCache("gw")["acc-ctx:h"]?.at ?? 0) > 0, "失效不改读数时刻 (#1495, 下限照旧算)");
await new Promise((r) => setTimeout(r, 30));
ok(JSON.stringify(heard) === '["gw/acc-ctx:h"]', "失效通知在看的界面重取, 连发两次合成一次");
off();
ok(CLOUD_QUOTA_SETTLE_MS === 3000, "默认 3 秒后重取");

console.log(`rail.check 通过 ${n} 项`);
