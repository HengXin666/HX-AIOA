import { CTX_SOURCE_TYPE, domainTarget, effectiveNotify, notifyOf, pushNotifies, SOURCE_TYPE_USER, type ChatMeta, type Envelope, type NotifyMode, type ProjectsView } from "@hx-aioa/protocol";
import { domainOfChat, findProject, NO_BADGE, projectKeyOf, type ProjectBadge } from "./projects-model";

// 提醒 (#259) 的纯逻辑: 判定只用协议的 effectiveNotify / notifyOf / pushNotifies, 这里只把群资料与项目视图接上去; 自测 notify.check.ts
const AGENT_SOURCE_TYPE = "agent";
// 与服务端 projects/push.ts 同: 人, Agent 与外接机器人在群里说的话按 notifyOf, 其余 (告警, 数据, 邮件) 按 pushNotifies
const CHAT_SOURCES: ReadonlySet<string> = new Set([SOURCE_TYPE_USER, AGENT_SOURCE_TYPE, CTX_SOURCE_TYPE]);

// 群里的一条消息 (同 core/chats.ts 的 Message)
export type Message = Exclude<Envelope, { kind: "metric" }>;
export type NotifyInput = { view: ProjectsView; chats: readonly ChatMeta[]; all: boolean; me: { uid: string; owner: boolean } };
export type NotifyView = {
  /** 群上显式设的那一层 (三态菜单的当前值), 没设为 undefined = 跟上一级。 */
  explicitOf(channel: string): NotifyMode | undefined;
  /** 群生效的模式: 群 > 域 > 全局 "所有消息都提醒"。 */
  modeOf(channel: string): NotifyMode;
  /** 这条消息要不要提醒我。 */
  alerts(channel: string, m: Message): boolean;
  /** 一个群的角标: 免打扰的不计未读, 提醒数照算。 */
  badge(c: ChatMeta, msgs: readonly Message[]): ProjectBadge;
};

export function notifyView({ view, chats: list, all, me }: NotifyInput): NotifyView {
  const metas = new Map(list.map((c) => [c.channel, c]));
  const domainMode = (channel: string): NotifyMode | undefined => {
    const domain = domainOfChat(view, channel);
    if (!domain) return undefined;
    const place = findProject(view, projectKeyOf(view, channel));
    return place?.domains.find((d) => d.id === domain)?.notify;
  };
  const member = (channel: string): boolean => {
    const p = findProject(view, projectKeyOf(view, channel));
    return !p || p.role !== undefined;
  };
  const modes = (channel: string): Record<string, NotifyMode> => {
    const out: Record<string, NotifyMode> = {};
    const chat = metas.get(channel)?.notify;
    if (chat) out[channel] = chat;
    const domain = domainOfChat(view, channel);
    const dm = domainMode(channel);
    if (domain && dm) out[domainTarget(domain)] = dm;
    return out;
  };
  const alerts = (channel: string, m: Message): boolean => {
    if (!member(channel)) return false;
    const domain = domainOfChat(view, channel);
    if (!CHAT_SOURCES.has(m.source.type ?? "")) {
      const remind = m.kind === "event" && m.data.remind !== undefined;
      return pushNotifies({ channel, priority: m.priority, remind, ...(domain ? { domain } : {}) }, { all, modes: modes(channel) });
    }
    const agents = new Set(me.owner && m.source.type === AGENT_SOURCE_TYPE ? [m.source.id] : []);
    const msg = { channel, src: m.source.id, ...(domain ? { domain } : {}), ...(m.by ? { by: m.by } : {}), ...(m.mentions ? { mentions: m.mentions } : {}) };
    return notifyOf(msg, { uid: me.uid, agents }, { all, modes: modes(channel) });
  };
  const modeOf = (channel: string): NotifyMode => effectiveNotify(metas.get(channel)?.notify, domainMode(channel), all);
  return {
    explicitOf: (channel) => metas.get(channel)?.notify,
    modeOf,
    alerts,
    badge(c, msgs) {
      const fresh = msgs.filter((m) => m.seq > (c.read ?? 0) && !m.deleted && m.by !== me.uid);
      if (!fresh.length) return NO_BADGE;
      return { unread: modeOf(c.channel) === "mute" ? 0 : fresh.length, alerts: fresh.filter((m) => alerts(c.channel, m)).length };
    },
  };
}
