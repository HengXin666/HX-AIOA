// 额度与恢复横幅的纯逻辑自测 (limits.ts): node --import tsx client/web/src/agentgui/limits.check.ts (不进应用包)
import { AUTO_RETRY_GRACE_MS, chipText, claudeRateLimit, countdown, errorResetAt, magpieFor, mergeWin, pickLimits, recovery, tightest, toneOf } from "./limits";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

const NOW = 1_800_000_000_000;
const H = 3600e3;
const meta = (type: string, utilization?: number, status = "allowed", resetsAt = (NOW + 2 * H) / 1000) => ({ "_claude/rateLimit": { status, rateLimitType: type, utilization, resetsAt } });

const w5 = claudeRateLimit(meta("five_hour", 0.82));
ok(w5?.label === "5 小时" && w5.used === 82 && w5.resetsAt === NOW + 2 * H, "Claude 窗口: 百分比与秒级时间");
ok(claudeRateLimit({}) === null && claudeRateLimit(meta("five_hour")) === null, "没有用量也没被拒时不算");
ok(claudeRateLimit(meta("seven_day", undefined, "rejected"))?.out === true, "被拒记用完");
const list = mergeWin(mergeWin(mergeWin(undefined, claudeRateLimit(meta("seven_day", 0.3))!), w5!), claudeRateLimit(meta("five_hour", 0.9))!);
ok(list.map((w) => `${w.id}:${w.used}`).join() === "five_hour:90,seven_day:30", "同窗口替换, 按固定顺序");
ok(errorResetAt({ errorKind: "rate_limit", rateLimit: { resetsAt: NOW / 1000 } }) === NOW && errorResetAt({ errorKind: "x" }) === undefined, "错误 data 的恢复时间");

const quotas = [{ provider: "claude", name: "Claude Max", plan: "Max", windows: [{ name: "5 小时", used: 100 }] }, { provider: "numes-ai", name: "Numes", windows: [{ name: "日", used: 10 }] }];
ok(magpieFor(quotas, { agent: "Claude Code" })?.name === "Claude Max", "magpie 按品牌配");
ok(magpieFor(quotas, { agent: "DSH" }, "numes-ai/deepseek")?.name === "Numes" && magpieFor(quotas, { agent: "DSH" }, "other/x") === undefined, "按模型商家前缀配, 认不出不配");
ok(pickLimits(list, "Claude Code", quotas[0])?.source === "agent" && pickLimits(undefined, "x", quotas[0])?.windows[0]?.out === true && pickLimits(undefined, "x", undefined) === null, "Agent 报的优先, 其次 magpie");

const l = pickLimits(list, "Claude Code", undefined)!;
ok(tightest(l)?.id === "five_hour" && chipText(tightest(l)!) === "5 小时 剩 10%" && toneOf(tightest(l)) === "low", "最紧窗口与警示色");
ok(chipText({ id: "a", label: "每周", out: true }) === "每周 已用完" && toneOf({ id: "a", label: "x", used: 50 }) === "ok", "用完与正常");

ok(countdown(2 * H + 5 * 60e3 + 9e3) === "2:05:09" && countdown(299e3) === "4:59" && countdown(27 * H) === "1 天 3 小时", "倒计时");
const at = NOW + 60e3;
ok(recovery(at, true, NOW).line === "1:00 后自动重试上一条" && !recovery(at, true, NOW).due, "倒计时中");
ok(recovery(at, false, NOW).line.includes("已取消自动重试"), "取消后");
ok(recovery(at, true, at + 1).passed && !recovery(at, true, at + 1).due && recovery(at, true, at + AUTO_RETRY_GRACE_MS).due, "到点后再等一会才自动重试");
ok(!recovery(at, false, at + AUTO_RETRY_GRACE_MS).due && recovery(undefined, true, NOW).line.includes("不知道"), "取消了不重试; 没时间不倒计时");

console.log(`limits.check: ${n} 项通过`);
