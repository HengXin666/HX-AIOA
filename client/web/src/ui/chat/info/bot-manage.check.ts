// 群资料里 Agent 管理弹层的纯逻辑自测: node --import tsx client/web/src/ui/chat/info/bot-manage.check.ts (不进应用包)
import { archiveOn, feedOn, TARGET_AUTO, targetFallback, targetNameOf, targetNamesOf, targetOptionLabel, targetOptionsOf, targetValueOf } from "./model";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

const list = [
  { id: "gw1", name: "家里", agents: [{ id: "a1", name: "Hark", accountId: "c1", status: "working" }, { id: "a2", name: "Grok", status: "unread" }, { id: "a3", name: "Muse" }] },
  { id: "gw2", name: "公司", agents: [] },
];
const options = targetOptionsOf(list);
const names = targetNamesOf(list);
ok(options.length === 3 && options[0]!.value === "gw1/a1" && options[0]!.target.accountId === "c1" && !("accountId" in options[2]!.target), "候选带网关, Agent 与账号");
ok(options[0]!.status === "working" && options[1]!.status === "unread" && options[2]!.status === undefined, "候选带云端状态");
ok(targetNameOf({ gateway: "gw1", agentId: "a1" }, names) === "家里 / Hark", "网关名 / Agent 名");
ok(targetNameOf({ gateway: "gw2", agentId: "a9" }, names) === undefined, "读不到就没有名字");
ok(targetNameOf(undefined, names) === undefined, "没有接账号就没有这一行");
ok(targetFallback({ gateway: "gw3", agentId: "a7" }) === "网关 gw3 / Agent a7", "读不到时显示 id");
ok(targetValueOf({ gateway: "gw1", agentId: "a1" }) === "gw1/a1" && targetValueOf(undefined) === TARGET_AUTO, "当前值: 账号或自动");
ok(targetOptionLabel(options[0]!) === "家里 / Hark · 工作中" && targetOptionLabel(options[1]!) === "家里 / Grok · 有未读" && targetOptionLabel(options[2]!) === "家里 / Muse · 空闲", "候选 label 带状态, 没状态写空闲");
ok(archiveOn({}) && archiveOn({ archive: true }) && !archiveOn({ archive: false }), "回复归档默认开, 只有显式 false 才关");
ok(feedOn({}) && feedOn({ feed: true }) && !feedOn({ feed: false }), "回复按信息流展示默认开, 只有显式 false 才关");

console.log(`bot-manage.check: ${n} 项通过`);
