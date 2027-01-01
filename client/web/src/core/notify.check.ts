// 提醒判定自测, 与 server/test/notify.test.ts 同输入同结果: node --import tsx client/web/src/core/notify.check.ts (不进应用包)
import { MENTION_ALL, dmChannel, type ChatMeta, type NotifyMode, type Priority, type ProjectView, type ProjectsView } from "@hx-aioa/protocol";
import { badgeFor, totalOf } from "./badge";
import { notifyView, type Message } from "./notify-model";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const G1 = "1001";
const G2 = "1002";
const G3 = "1003";
const ME = "owner";
// 旧架构的群 (#573): 推送源没有 channel, 群是 source.name
const GH = "GitHub";
const base = { workspace: "w:t", access: "public", status: "active", createdBy: ME, created: 1, ord: 0, manage: false } as const;
// 我是 j:p 成员: G1 G2 在域 d1; G3 在 j:q (只看得到, 不是成员)
function view(domainMode?: NotifyMode): ProjectsView {
  const p: ProjectView = { ...base, id: "j:p", name: "p", role: "member", domains: [{ id: "d1", name: "域", ord: 0, ...(domainMode ? { notify: domainMode } : {}) }], chats: [{ channel: G1, domain: "d1", ord: 0 }, { channel: G2, domain: "d1", ord: 1 }] };
  const q: ProjectView = { ...base, id: "j:q", name: "q", domains: [], chats: [{ channel: G3, ord: 0 }] };
  return { workspaces: [], projects: [p, q], stars: [] };
}
const DM = dmChannel(ME, "u_a");
const metas = (modes: Record<string, NotifyMode>): ChatMeta[] => [G1, G2, G3, DM, GH].map((channel) => ({ channel, updated: 1, ...(modes[channel] ? { notify: modes[channel] } : {}) }));
const nv = (o: { modes?: Record<string, NotifyMode>; domain?: NotifyMode; all?: boolean } = {}) => notifyView({ view: view(o.domain), chats: metas(o.modes ?? {}), all: o.all ?? false, me: { uid: ME, owner: true } });

type Msg = { mentions?: string[]; agent?: boolean; ctx?: boolean; by?: string; system?: boolean };
let seq = 0;
const ev = (m: Msg = {}): Message => {
  const source = m.system ? { id: "system:x", name: "x" } : m.ctx ? { id: "ctx:ctx_ab", name: "Codex", type: "ctx" } : m.agent ? { id: "s_bot", name: "bot", type: "agent" } : { id: "user:u_a", name: "a", type: "user" };
  const by = m.agent || m.ctx || m.system ? {} : { by: m.by ?? "u_a" };
  return { id: `e${++seq}`, seq, ts: 1, kind: "event", source, priority: "happening", data: { title: "hi", severity: "normal" }, ...by, ...(m.mentions ? { mentions: m.mentions } : {}) } as Message;
};

{
  const v = nv();
  ok(!v.alerts(G1, ev()), "默认: 普通消息不提醒");
  ok(v.alerts(G1, ev({ mentions: [ME] })) && v.alerts(G1, ev({ mentions: [MENTION_ALL] })), "默认: @ 我与 @全体提醒");
  ok(v.alerts(G1, ev({ agent: true })), "默认: 自己的 Agent 提醒");
  ok(!v.alerts(G1, ev({ by: ME, mentions: [ME] })), "自己发的不提醒");
  ok(!v.alerts(G1, ev({ system: true })), "推送源的普通消息按默认不提醒");
  ok(v.modeOf(G1) === "default" && v.explicitOf(G1) === undefined, "没设: 生效 default, 显式为空");
}
{
  ok(nv().alerts(DM, ev()) && !nv().alerts(DM, ev({ by: ME })), "单聊没免打扰每条都提醒, 自己发的不提醒");
  const v = nv({ modes: { [DM]: "mute" } });
  ok(!v.alerts(DM, ev()) && !v.alerts(DM, ev({ mentions: [ME] })) && !v.alerts(DM, ev({ mentions: [MENTION_ALL] })), "单聊免打扰: @ 我与 @全体也不提醒");
}
{
  const v = nv({ modes: { [G1]: "mute" } });
  ok(!v.alerts(G1, ev({ mentions: [ME] })) && !v.alerts(G1, ev({ mentions: [MENTION_ALL] })), "群免打扰: @ 我与 @全体也不提醒");
  ok(!v.alerts(G1, ev()) && !v.alerts(G1, ev({ agent: true })), "群免打扰: 其余 (含自己的 Agent) 不提醒");
}
{
  const modes = { [G2]: "default" as const };
  const v = nv({ modes, domain: "mute" });
  ok(!v.alerts(G1, ev({ agent: true })) && !v.alerts(G1, ev({ mentions: [MENTION_ALL] })), "域免打扰管到域下的群");
  ok(v.alerts(G2, ev({ agent: true })) && v.modeOf(G2) === "default" && v.modeOf(G1) === "mute", "群显式 default 盖住域");
  const all = nv({ modes, domain: "mute", all: true });
  ok(!all.alerts(G1, ev()) && !all.alerts(G2, ev()), "全局全部提醒排在域与群显式之后");
  const cleared = nv({ modes, all: true });
  ok(cleared.alerts(G1, ev()) && cleared.modeOf(G1) === "all", "清掉域设置后全局全部提醒生效");
}
{
  ok(!nv().alerts(G1, ev({ ctx: true })) && nv().alerts(G1, ev({ ctx: true, mentions: [ME] })), "外接机器人: 默认只提醒 @ 我");
  const mute = nv({ modes: { [G1]: "mute" } });
  ok(!mute.alerts(G1, ev({ ctx: true })) && !mute.alerts(G1, ev({ ctx: true, mentions: [MENTION_ALL] })), "外接机器人: 免打扰 @ 也不提醒");
  ok(nv({ modes: { [G1]: "all" } }).alerts(G1, ev({ ctx: true })) && !nv().alerts(G3, ev({ ctx: true, mentions: [ME] })), "外接机器人: 全部提醒都提醒, 非成员不提醒");
}
ok(!nv({ all: true }).alerts(G3, ev({ mentions: [ME] })), "看得到但不是项目成员不提醒, @ 了也不");
{
  // 与 server/test/notify.test.ts 同向量
  const push = (priority: Priority, remind = false): Message =>
    ({ id: `p${++seq}`, seq, ts: 1, kind: "event", source: { id: "probe:gh", name: GH, type: "github" }, priority, data: { title: "CI 失败", severity: "normal", ...(remind ? { remind: { at: 1 } } : {}) } }) as Message;
  const v = nv();
  ok(!v.alerts(GH, push("happening")) && !v.alerts(GH, push("worth_reading")), "推送源群默认: 普通事件不提醒");
  ok(v.alerts(GH, push("need_me")) && v.alerts(GH, push("happening", true)), "推送源群默认: need_me 与定时提醒提醒");
  const mute = nv({ modes: { [GH]: "mute" } });
  ok(!mute.alerts(GH, push("need_me")) && mute.alerts(GH, push("happening", true)), "推送源群免打扰: 只提醒定时提醒");
  ok(nv({ modes: { [GH]: "all" } }).alerts(GH, push("worth_reading")), "推送源群全部提醒: 都提醒");
  const b = badgeFor({ channel: GH, updated: 1, read: 0 }, [push("happening"), push("need_me")], v, ME);
  ok(b.unread === 2 && b.alerts === 1, "推送源群默认角标: 都计未读, 只有 need_me 计提醒");
}
{
  const v = nv({ modes: { [G1]: "mute" } });
  const c: ChatMeta = { channel: G1, updated: 1, read: 0, notify: "mute" };
  const b = badgeFor(c, [ev(), ev({ mentions: [ME] }), ev({ by: ME })], v, ME);
  ok(b.muted && b.unread === 2 && b.mention && b.alerts === 0, "免打扰群 (规则 6): 灰色数字照数 2 条, 有 @ 我, 不计提醒");
  ok(totalOf(b).unread === 0 && totalOf(b).alerts === 0, "免打扰群: 不进任何总数");
  const g2 = { channel: G2, updated: 1, read: seq };
  ok(badgeFor(g2, [ev()], nv(), ME).unread === 1 && badgeFor(g2, [], nv(), ME).unread === 0, "已读之后的才算");
}
console.log(`notify.check: ${n} 项通过`);
