// 群资料里 Agent 管理弹层的纯逻辑自测: node --import tsx client/web/src/ui/chat/info/bot-manage.check.ts (不进应用包)
import { archiveOn, feedOn, PERM_PRESET_CHOICES, permsPatch, presetDraft, tweakDraft, type PermsDraft, permChoicesOf, permsError, permsLogRows, permsOrder, permsText, PERMS_EMPTY, PERMS_OUT, samePermSet, TARGET_AUTO, targetFallback, targetNameOf, targetNamesOf, targetOptionLabel, targetOptionsOf, targetValueOf } from "./model";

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

// 权限编辑 (#882)
ok(permChoicesOf("cloud-user").map((c) => c.value).join() === "read,listen,send,dispatch,register,provision,skills" && permChoicesOf("local")[0]!.label === "读消息" && permChoicesOf("local").at(-1)!.label === "写共享 skill", "可勾的是种类允许集, 带中文名");
ok(permsError("local", []) === PERMS_EMPTY, "空的不让存");
ok(permsError("local", ["send", "read"]) === null, "允许集里的通过");
ok(permsError("local", ["read", "bogus" as never]) === PERMS_OUT, "越出允许集的拦下");
ok(permsOrder(["send", "read", "dispatch"]).join() === "read,send,dispatch", "按协议顺序发");
ok(samePermSet(["read", "send"], ["send", "read"]) && !samePermSet(["read"], ["read", "send"]), "只比集合, 不比顺序");
ok(permsText([]) === "无" && permsText(["send", "read"]) === "读消息, 发消息", "权限写成中文");
const rows = permsLogRows(
  [
    { by: "u_owner", at: 1, from: ["read", "listen", "send"], to: ["read", "send"] },
    { by: "u_gone", at: 2, from: ["read", "send"], to: ["read", "send", "dispatch"] },
  ],
  { u_owner: "恒心" },
);
ok(rows.length === 2 && rows[0]!.at === 2 && rows[1]!.who === "恒心" && rows[0]!.who === "u_gone", "新的在前, 认不出的人写 uid");
ok(rows[1]!.from === "读消息, 被 @ 时开工, 发消息" && rows[1]!.to === "读消息, 发消息", "从什么改成什么");
ok(permsLogRows([], {}).length === 0, "没改过是空表");

console.log(`bot-manage.check: ${n} 项通过`);

// 权限组预设 (#1488): 套用只并不减, root 套完改任意一项退出 root 但保留已勾的, 存的请求体按 root 进出
{
  const base: PermsDraft = { perms: ["read", "register"], root: false };
  const dev = presetDraft("local", base, "dev");
  ok(dev.perms.join() === "read,listen,send,register,provision" && !dev.root, "套开发者不冲掉已有的 register");
  const root = presetDraft("local", base, "root");
  ok(root.root && root.perms.join() === "read,listen,send,dispatch,register,provision,skills", "套 root 全勾并标 root");
  ok(JSON.stringify(permsPatch(root, false)) === JSON.stringify({ root: true }), "root 只发 root");
  const tweak = tweakDraft(root.perms.filter((p) => p !== "dispatch"));
  ok(!tweak.root && tweak.perms.length === 6, "微调退出 root, 已勾的保留");
  ok(JSON.stringify(permsPatch(tweak, true)) === JSON.stringify({ root: false, perms: ["read", "listen", "send", "register", "provision", "skills"] }), "从 root 退出时连同微调发");
  ok(JSON.stringify(permsPatch(dev, false)) === JSON.stringify({ perms: dev.perms }), "非 root 只发 perms");
  ok(PERM_PRESET_CHOICES.map((c) => c.label).join() === "root,管理员,开发者", "三个预设按钮");
}
