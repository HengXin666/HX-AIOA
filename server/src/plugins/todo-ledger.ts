import { isLedgerTodo, ledgerKept, ledgerTodoOf, navHref, type LedgerLinked, type LedgerSource, type TodoItem, type ViewReply } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import type { GrantPoints } from "../ctx/grant-points";
import { eventText } from "../event-text";
import type { TodoSvc } from "./todo-svc";

// 原话即待办 (#2259): 主人的原话绑定读时现算成待办, 不写库; 界面渲染前 primeLedger 一次, 同步的行读取 (看板, 列表, 勾选前找行) 用它的结果
type In = GrantPoints["todo.ledger.rows"]["in"];
type Out = GrantPoints["todo.ledger.rows"]["out"];
// 一次按 seq 批量读原话的上限 (SQLite 绑定参数上限 100)
const SEQ_CHUNK = 90;
const TEXT_CACHE_MAX = 5000;
// 原话全文 (seq -> 文字, 原话不改) 与每个账号最近一次算出的原话待办; 挂在服务实例上, 实例回收就没了
type Cache = { texts: Map<number, string>; last: Map<string, LedgerLinked[]> };
const caches = new WeakMap<TodoSvc, Cache>();
const cacheOf = (svc: TodoSvc): Cache => caches.get(svc) ?? (caches.set(svc, { texts: new Map(), last: new Map() }), caches.get(svc)!);

/** todo.ledger.rows 的 core:ledger-rows: 每条绑定一条待办 (标题是原话, 状态跟阶段与议题走); 插件可改标题, 完成判据, 或删掉某些行。 */
export const ledgerRowsCore = async (x: In): Promise<Out> => ({ items: x.sources.map(ledgerTodoOf) });

async function fillTexts(svc: TodoSvc, seqs: number[]): Promise<Map<number, string>> {
  const { texts } = cacheOf(svc);
  const miss = seqs.filter((s) => !texts.has(s));
  if (!miss.length) return texts;
  if (texts.size + miss.length > TEXT_CACHE_MAX) texts.clear();
  const store = svc.ctx!.core().store;
  for (let i = 0; i < miss.length; i += SEQ_CHUNK) for (const ev of await store.bySeqs(miss.slice(i, i + SEQ_CHUNK))) texts.set(ev.seq, ev.deleted ? "" : eventText(ev));
  for (const s of miss) if (!texts.has(s)) texts.set(s, "");
  return texts;
}

/** 渲染前算一次: 只给主人账号 (原话绑定记的是主人群里派出去的活); 绑定走内存缓存, 原话只在本实例第一次见时读。 */
export async function primeLedger(svc: TodoSvc, uid: string): Promise<LedgerLinked[]> {
  const core = svc.ctx?.core();
  const { last } = cacheOf(svc);
  if (!core || !uid || uid !== core.users.ownerId()) return (last.delete(uid), []);
  const bindings = core.chats.bindings.all();
  const texts = await fillTexts(svc, bindings.map((b) => b.seq));
  const sources: LedgerSource[] = bindings.map((b) => {
    const st = b.topic !== undefined ? core.chats.topics.get(b.topic)?.status : undefined;
    return { binding: b, text: texts.get(b.seq) ?? "", ...(st ? { topic: st } : {}) };
  });
  const out = sources.length ? await aop.run(core, "todo.ledger.rows", { uid, sources }, ledgerRowsCore) : { items: [] };
  last.set(uid, out.items);
  return out.items;
}

/** 最近一次 primeLedger 的结果 (同步读)。 */
export const ledgerOf = (svc: TodoSvc, uid: string): LedgerLinked[] => cacheOf(svc).last.get(uid) ?? [];

/** 渲染或动作前先算原话待办。 */
export const withLedger = async <R>(svc: TodoSvc, uid: string, f: () => R | Promise<R>): Promise<R> => (await primeLedger(svc, uid), f());

/** 手动待办在前, 再接上没被手动行盖住的原话待办。 */
export function withLedgerRows(svc: TodoSvc, acct: string, manual: LedgerLinked[]): LedgerLinked[] {
  const derived = ledgerOf(svc, acct);
  return derived.length ? [...manual, ...ledgerKept(manual, derived)] : manual;
}

/** 原话待办点开回到那句原话 (它没有可编辑的详情); 不是原话待办返回 null。 */
export const ledgerGo = (grp: string, t: TodoItem): ViewReply | null => (isLedgerTodo(t.id) && t.src !== undefined ? { go: navHref({ to: "chat", channel: grp, seq: t.src }).replace(/^\//, "") } : null);
