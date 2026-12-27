import { TODO_COLL, TODO_PLUGIN, todoRowId, type ChatMeta, type KeyInfo, type Rule, type TodoBody } from "@hx-aioa/protocol";
import { fixedChannel, nextGroupId } from "./chat-ids";
import type { Core } from "./core";
import { markDone } from "./migrations";
import { placeChanged } from "./projects/schema";
import { hasTable, dropSnaps } from "./schema";

// 老群迁到数字 id (#201): 以前建群拿第一次的群名当 channel, 改名后接入语, 推送都还挂着旧名。
// 一次性: 所有不是内置也不是数字的群换成新 id, 旧名记进 aliases (按旧名推送, 调接口照样进这个群);
// 消息, 成员, 邀请, 已读, 文件, 收藏, 待办, Agent 密钥与可读群, 来源, 规则, 域与标签全部跟着改;
// 最后把 floor 抬到 head 之后, 各端重连时整体重拉 (本地按旧 channel 存的缓存作废)。
export const GRP_IDS_DONE_KEY = "grp_ids_v1";
const SETTINGS_CHAT_KEYS = ["chatFolders", "chatTags"];
const GROUP_COLUMNS = [["room_member", "grp"], ["room_invite", "grp"], ["chat_read", "channel"], ["file", "grp"]] as const;

type Map1 = Map<string, string>;
const swap = (m: Map1, list: string[] | undefined): string[] | undefined => list?.map((x) => m.get(x) ?? x);

function strings(sql: SqlStorage, table: string, q: string): string[] {
  return hasTable(sql, table) ? sql.exec<{ c: string | null }>(q).toArray().flatMap((r) => (r.c ? [r.c] : [])) : [];
}

// 要迁的群: 有资料行的 (含墓碑) 按资料行顺序, 只有消息的按第一条消息的先后, 再补上只出现在成员, 文件, 已读里的
function legacyChannels(sql: SqlStorage): string[] {
  const all = [
    ...strings(sql, "chat_meta", "SELECT channel AS c FROM chat_meta ORDER BY rowid"),
    ...strings(sql, "ev", "SELECT c FROM (SELECT grp AS c, MIN(seq) AS m FROM ev WHERE grp IS NOT NULL AND topic IS NULL GROUP BY grp UNION ALL SELECT grp, MIN(seq) FROM ev WHERE grp IS NOT NULL AND topic IS NOT NULL GROUP BY grp) GROUP BY c ORDER BY MIN(m)"),
    ...strings(sql, "room_member", "SELECT DISTINCT grp AS c FROM room_member"),
    ...strings(sql, "file", "SELECT DISTINCT grp AS c FROM file"),
    ...strings(sql, "chat_read", "SELECT DISTINCT channel AS c FROM chat_read"),
  ];
  return [...new Set(all)].filter((c) => !fixedChannel(c));
}

function moveRows(sql: SqlStorage, from: string, to: string): void {
  // 群流与议题行各走各的 (grp, seq) 部分索引 (#1462)
  for (const t of ["IS NULL", "IS NOT NULL"]) sql.exec(`UPDATE ev SET grp = ?, body = json_set(body, '$.channel', ?) WHERE grp = ? AND topic ${t}`, to, to, from);
  if (hasTable(sql, "fav")) sql.exec("UPDATE fav SET body = json_set(body, '$.channel', ?) WHERE json_extract(body, '$.channel') = ?", to, from);
  for (const [table, col] of GROUP_COLUMNS) if (hasTable(sql, table)) sql.exec(`UPDATE ${table} SET ${col} = ? WHERE ${col} = ?`, to, from);
  dropSnaps(sql); // 群 id 改了, 群资料 / 群位置 / 成员整份快照作废 (#2010)
  placeChanged(sql);
}

// 资料行换 id: 没设过群名的用旧 channel 当群名, 旧 channel 记进 aliases
function moveMeta(core: Core, from: string, to: string, now: number): void {
  const cur = core.chats.chat(from);
  const next: ChatMeta = { ...(cur ?? { updated: now }), channel: to, title: cur?.title || from, aliases: [...new Set([...(cur?.aliases ?? []), from])] };
  core.chats.dropChat(from);
  core.chats.replaceChat(next);
}

// 转发来源里记的群: 整表只扫一遍, 再按 seq 逐条改
function moveForwards(sql: SqlStorage, m: Map1): void {
  for (const r of sql.exec<{ seq: number; c: string }>("SELECT seq, json_extract(body, '$.fwd.channel') AS c FROM ev WHERE json_extract(body, '$.fwd.channel') IS NOT NULL").toArray()) {
    const to = m.get(r.c);
    if (to) sql.exec("UPDATE ev SET body = json_set(body, '$.fwd.channel', ?) WHERE seq = ?", to, r.seq);
  }
}

// 群里 Agent 的可读群, 云 Agent 密钥与外部 key 的群白名单 (通配的原样留着), 来源的默认群与来源规则
function moveRefs(core: Core, m: Map1): void {
  for (const meta of core.chats.chats()) {
    if (!meta.agents?.some((a) => a.reads.some((r) => m.has(r)))) continue;
    core.chats.replaceChat({ ...meta, agents: meta.agents.map((a) => ({ ...a, reads: swap(m, a.reads) ?? [] })) });
  }
  for (const k of core.registry.keys()) {
    if (k.channels.some((c) => m.has(c))) core.registry.saveKey({ ...k, channels: swap(m, k.channels) ?? [] } satisfies KeyInfo);
  }
  for (const s of core.registry.sources()) {
    const channel = s.channel && m.get(s.channel);
    const rules = s.rules?.map((r) => ({ ...r, when: { ...r.when, channels: swap(m, r.when.channels) } }) satisfies Rule);
    if (channel || rules?.some((r, i) => r.when.channels?.join() !== s.rules?.[i]?.when.channels?.join())) core.registry.saveSource({ ...s, ...(channel ? { channel } : {}), ...(rules ? { rules } : {}) });
  }
}

// 待办的行 id 是 "<群>:<待办 id>": 按新群 id 另写一行, 旧行删掉 (都升 rev, 各端增量同步就换过来)
function moveTodos(core: Core, m: Map1, now: number): number {
  // 改名不动更新时间, 待办排序与 "最近更新" 不乱
  let n = 0;
  for (const { acct, item } of core.pdata.allWith(TODO_PLUGIN, TODO_COLL, ["channel"])) {
    const b = item.body as TodoBody | null;
    const to = b && !item.deleted ? m.get(b.channel) : undefined;
    if (!b || !to) continue;
    const rest = item.id.slice(b.channel.length + 1);
    core.pdata.importRow(acct, TODO_PLUGIN, TODO_COLL, todoRowId(to, rest), { ...b, channel: to }, item.updated);
    core.pdata.remove(acct, TODO_PLUGIN, TODO_COLL, item.id, item.ver, now);
    n += 1;
  }
  return n;
}

/** Hub 启动时跑一次; 返回迁了几个群。 */
export async function migrateGroupIds(core: Core, sql: SqlStorage, tx: <T>(fn: () => T) => T, now = Date.now()): Promise<number> {
  if (sql.exec("SELECT 1 FROM ev_meta WHERE k = ?", GRP_IDS_DONE_KEY).toArray().length) return 0;
  const m: Map1 = new Map();
  const head = await core.store.head(); // 搬行只改群不改 seq, 事务外先取
  tx(() => {
    for (const from of legacyChannels(sql)) {
      const to = nextGroupId(core.chats);
      m.set(from, to);
      moveMeta(core, from, to, now);
      moveRows(sql, from, to);
    }
    if (!m.size) return;
    moveForwards(sql, m);
    moveRefs(core, m);
    moveTodos(core, m, now);
    sql.exec("INSERT INTO ev_meta (k, v) VALUES ('floor', ?) ON CONFLICT(k) DO UPDATE SET v = MAX(v, excluded.v)", head + 1);
  });
  if (m.size) await core.config.mapChannels((c) => m.get(c), SETTINGS_CHAT_KEYS);
  markDone(sql, GRP_IDS_DONE_KEY, now);
  if (m.size) console.log("群 id 迁移:", JSON.stringify(Object.fromEntries(m)));
  return m.size;
}
