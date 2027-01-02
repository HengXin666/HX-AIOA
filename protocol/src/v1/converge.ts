import { API_V1 } from "./constants";
import type { CtxGrant } from "./ctx";
import type { TodoItem } from "./plugin";
import type { ChatPlace, Domain, StarRef } from "./projects";
import { DOMAIN_TARGET_PREFIX } from "./projects";
import { BOARD_ROW_PREFIX } from "./todo-board";
import { TOPIC_UNSORTED_TITLE } from "./topic-tree";

// 概念收敛 (#2426 L7): 项目 / 议题 / 回合三层; 域并入项目, 看板行并成议题子项, 评审件并成议题关卡
// 迁移先只读出清单给主人看, 主人在 issue 上选了方式才写库; 这里只有清单与迁移计划的纯函数, 不写库
export const MIGRATE_DOMAIN_MODES = ["project", "tag"] as const;
// project: 每个域迁成同工作区下的一个项目 (原域名做项目名); tag: 域名变成项目内群的标签
export type MigrateDomainMode = (typeof MIGRATE_DOMAIN_MODES)[number];
export const PATH_CONVERGE_INVENTORY = `${API_V1}/converge/inventory`;

// 清单: 域, 群 (挂在域下的), 星标 (k=domain), 提醒目标 (d:<域>), 看板行与其中能匹配议题的, 评审件
export type ConvergeInventory = {
  domains: number;
  chats: number;
  stars: number;
  notifies: number;
  boardRows: number;
  boardMatched: number;
  reviews: number;
  // 每个域一行, 给主人选迁移方式时对照
  byDomain: { id: string; name: string; project: string; chats: number; stars: number; notifies: number }[];
};

export type ConvergeInventoryIn = {
  domains: readonly Domain[];
  places: readonly ChatPlace[];
  stars: readonly StarRef[];
  notifyTargets: readonly string[];
  todos: readonly TodoItem[];
  // 看板行能不能落到某个议题: 有 topic 字段, 或标题里写了 议题#N 且这个议题在
  topicOf: (t: TodoItem) => number | null;
};

/** 迁移清单 (只读): 数量与迁移后回填的数量对得上才算迁完。 */
export function convergeInventory(x: ConvergeInventoryIn): ConvergeInventory {
  const byDomain = x.domains.map((d) => ({
    id: d.id,
    name: d.name,
    project: d.project,
    chats: x.places.filter((p) => p.domain === d.id).length,
    stars: x.stars.filter((s) => s.k === "domain" && s.id === d.id).length,
    notifies: x.notifyTargets.filter((t) => t === `${DOMAIN_TARGET_PREFIX}${d.id}`).length,
  }));
  const rows = x.todos.filter((t) => !!t.leadId && t.id.startsWith(BOARD_ROW_PREFIX));
  return {
    domains: byDomain.length,
    chats: byDomain.reduce((n, d) => n + d.chats, 0),
    stars: byDomain.reduce((n, d) => n + d.stars, 0),
    notifies: byDomain.reduce((n, d) => n + d.notifies, 0),
    boardRows: rows.length,
    boardMatched: rows.filter((t) => x.topicOf(t) !== null).length,
    reviews: x.todos.filter((t) => !!t.review).length,
    byDomain,
  };
}

/** 清单的一句话 (issue 验收第 1 条的格式)。 */
export const convergeInventoryLine = (v: ConvergeInventory): string =>
  `域 ${v.domains} 个, 群 ${v.chats} 个, 星标 ${v.stars} 个, 提醒目标 ${v.notifies} 个, 看板行 ${v.boardRows} 条 (能匹配议题 ${v.boardMatched} 条), 评审件 ${v.reviews} 条`;

// 域迁移的一步: 群换位置, 星标与提醒目标换指向; 迁成项目时 project 是新项目 (占位 id 由写库时生成)
export type DomainMove = { domain: string; mode: MigrateDomainMode; project: string; name: string; chats: string[]; tag?: string };

/** 切点 migrate.domain 的 core: 按主人选的方式给每个域出一步; 只出计划, 写库与回滚由服务端按计划做。 */
export function migrateDomainCore(x: { mode: MigrateDomainMode; domains: readonly Domain[]; places: readonly ChatPlace[] }): { moves: DomainMove[] } {
  return {
    moves: x.domains.map((d) => {
      const chats = x.places.filter((p) => p.domain === d.id).map((p) => p.channel);
      return x.mode === "project" ? { domain: d.id, mode: "project", project: `new:${d.id}`, name: d.name, chats } : { domain: d.id, mode: "tag", project: d.project, name: d.name, chats, tag: d.name };
    }),
  };
}

/** 切点 turn.attach 的 core: 回合 (回合卡, 进度卡, 任务卡, 工作流运行) 必须挂议题; 带了就用, 没带的挂本群的 "未归类" 议题 (没有就新开)。 */
export function turnAttachCore(x: { topic?: number; unsorted?: number }): { topic?: number; open?: string } {
  if (x.topic) return { topic: x.topic };
  if (x.unsorted) return { topic: x.unsorted };
  return { open: TOPIC_UNSORTED_TITLE };
}

// 未归类视图 (#2426 遗留): 没挂议题的派活 (接了网关账号, 范围是整群, 没过期) 只列在两端议题页的 "未归类" 一组, 不自动开 "未归类" 议题, 不写议题行
// line 由服务端拼好 (两端照画): "已接入 · 01/01 19:30 派" / "待报到 · ..."; 最多列 TOPIC_UNSORTED_MAX 条, 新的在前
export type TopicUnsortedItem = { gid: string; name: string; at: number; line: string };
export const TOPIC_UNSORTED_MAX = 50;
export const TOPIC_UNSORTED_HINT = "没挂议题的派活, 不会自动开议题; 点 挂到议题 收进去";
const UNSORTED_FMT = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
export const unsortedClock = (at: number): string => UNSORTED_FMT.format(at);
type UnsortedGrant = Pick<CtxGrant, "id" | "name" | "scope" | "created" | "expires" | "joined" | "target" | "shadowOf">;

/** 切点 topic.unsorted.list 的 core: 本群没挂议题的派活 (桥接令牌), 不含议题范围, 别的群, 过期与替换中的影子行。 */
export function unsortedListCore(x: { room: string; now: number; grants: readonly UnsortedGrant[] }, clock: (at: number) => string = unsortedClock): { items: TopicUnsortedItem[] } {
  const mine = x.grants.filter((g) => !!g.target && !g.shadowOf && g.expires > x.now && g.scope.kind === "room" && g.scope.channel === x.room && !g.scope.topic);
  const items = mine.sort((a, b) => b.created - a.created || a.id.localeCompare(b.id)).slice(0, TOPIC_UNSORTED_MAX);
  return { items: items.map((g) => ({ gid: g.id, name: g.name, at: g.created, line: `${g.joined ? "已接入" : "待报到"} · ${clock(g.created)} 派` })) };
}

// 未归类挂到议题 (#2594): 主人在未归类一行选本群进行中的议题, 把那把整群派活令牌的范围收进议题; "新建" 由客户端先开议题再挂 (开议题的闸门不绕)
export const PATH_CTX_GRANT_ATTACH = `${API_V1}/ctx-grants/{id}/attach`;
export type TopicUnsortedAttach = { topic: number };
export type TopicUnsortedAttached = { gid: string; topic: number };
export const TOPIC_UNSORTED_ATTACH = "挂到议题";
export const UNSORTED_ATTACH_ERR = {
  gone: "这条派活已不在未归类 (挂过议题, 过期或被收回), 刷新看看",
  topic: "议题不在这个群",
  closed: "议题已结, 挂不上; 挑个进行中的或新建一个",
  who: "只有派活的人或群主能把它挂到议题",
} as const;
type AttachTopic = { room: string; status: string };

/** 切点 topic.unsorted.attach 的 core: 令牌要仍在未归类 (同 unsortedListCore 的口径), 议题在本群且进行中, 只放行派活人或群主; 过了回空。 */
export function unsortedAttachCore(x: { grant: UnsortedGrant; topic?: AttachTopic; issuer: boolean; owner: boolean; now: number }): { deny?: string } {
  const g = x.grant;
  const s = g.scope;
  if (!g.target || g.shadowOf || g.expires <= x.now || s.kind !== "room" || s.topic) return { deny: UNSORTED_ATTACH_ERR.gone };
  if (!x.topic || x.topic.room !== s.channel) return { deny: UNSORTED_ATTACH_ERR.topic };
  if (x.topic.status !== "open") return { deny: UNSORTED_ATTACH_ERR.closed };
  if (!x.issuer && !x.owner) return { deny: UNSORTED_ATTACH_ERR.who };
  return {};
}

/** 议题里记的一句: "小明 把 Codex 修登录 从未归类挂到了本议题"。 */
export const unsortedAttachNote = (who: string, name: string): string => `${who} 把 ${name} 从${TOPIC_UNSORTED_TITLE}挂到了本议题`;
