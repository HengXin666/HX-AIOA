import { MIGRATE_DOMAIN_MODES, NEED_ME_TRIAGE_SETTING, PATH_CONVERGE_INVENTORY, PATH_CONVERGE_MIGRATE, PATH_CONVERGE_MIGRATE_ROLLBACK, migrationRunView, parseMigrationApply, PATH_NEED_ME, convergeInventory, convergeInventoryLine, needMeOfEvent, needMeOfGate, needMeOfLocal, needMeOfTask, parseNeedMeTriage, type MigrateDomainMode, type NeedMeList, type TodoItem } from "@hx-aioa/protocol";
import { CODE_CONFLICT, GET, HISTORY_DEFAULT_LIMIT, OVERVIEW_SCAN, POST } from "../constants";
import { route, type ReqCtx, type Route } from "../core";
import { buildOverview } from "../group";
import { bad, uidOf } from "../projects/access";
import { linksTopicId } from "./match";
import { migrateDomain, needMeCollect } from "./points";
import { ownerFeed } from "../room-access";
import { ApiFail, json, readJson } from "../http";
import { applyDomainMigration, migrationView, planDomainMigration, rollbackDomainMigration } from "./migrate";
import { todoSvc } from "../plugins/todo-svc";
import { UNSORTED_ATTACH_ROUTES } from "./attach";

const OWNER = "owner";

/** 迁移清单 (#2426 验收第 1 条): 只读; 带 ?mode=project|tag 时另给按这种方式迁的计划, 不写库。 */
async function inventory(c: ReqCtx): Promise<Response> {
  const uid = uidOf(c);
  const store = c.core.projects;
  const pids = store.projects().map((p) => p.id);
  const domains = store.domains(pids);
  const places = store.places(pids);
  const stars = await c.core.projectFeed.stars(uid);
  const notifyTargets = [...store.domainModes(uid).keys()].map((d) => `d:${d}`);
  const todos = (todoSvc(c.core)?.todos.all(uid) ?? []).map((l) => l.item);
  const topicOf = (t: TodoItem) => linksTopicId(t, (id) => !!c.core.chats.topics.get(id));
  const v = convergeInventory({ domains, places, stars, notifyTargets, todos, topicOf });
  const mode = c.url.searchParams.get("mode");
  if (mode !== null && !(MIGRATE_DOMAIN_MODES as readonly string[]).includes(mode)) throw bad(`mode 只能是 ${MIGRATE_DOMAIN_MODES.join(" / ")}`);
  const plan = mode ? migrateDomain(c.core, { uid, mode: mode as MigrateDomainMode, domains, places }).moves : undefined;
  return json({ inventory: v, line: convergeInventoryLine(v), ...(plan ? { plan } : {}) });
}

/** "需要我" 列表 (#2426, 两端都读这一份 #2502): 总览的需要我层, 等我回答的任务, 本地 Agent 要人 (#2544) 与议题关卡待评审, 过切点 need_me.collect 去重并按服务端分诊藏起来; 群里已读到的事件不算; @我未读由两端按已读位置补 (已读位置本就服务端同步)。 */
async function needMe(c: ReqCtx): Promise<Response> {
  const uid = uidOf(c);
  const now = Date.now();
  const o = buildOverview(ownerFeed(c.core, await c.core.store.latest(OVERVIEW_SCAN)), await c.core.agents.list(null, HISTORY_DEFAULT_LIMIT), now);
  // 只问需要我层里出现的群, 各按主键读一次且 ChatReads 记在内存 (#2604): 原来每次 reads.all 把这个人全部群的已读位置读一遍
  const readOf = (ch?: string) => (ch ? Math.max(c.core.chats.reads.get(uid, ch), c.core.chats.chat(ch)?.read ?? 0) : 0);
  // 本地 Agent 上报要人 (#2544) 也算一件: 接入人自己颁发的令牌里阻塞原因是 need_human 的
  const locals = c.core.ctx.store.grants(uid).flatMap((g) => needMeOfLocal(g) ?? []);
  // 议题关卡待主人评审也算一件 (L7 needMeOfGate): 点开进议题
  const gates = c.core.chats.topics.gatesPending().flatMap((t) => needMeOfGate(t) ?? []);
  const items = [...gates, ...o.tasks.flatMap((t) => needMeOfTask(t) ?? []), ...o.layers.need_me.flatMap((it) => needMeOfEvent(it, readOf(it.ev.channel)) ?? []), ...locals];
  const t = parseNeedMeTriage((await c.core.config.settings())[NEED_ME_TRIAGE_SETTING] ?? {});
  const out = needMeCollect(c.core, { uid, now, triage: t.ok ? t.value : {}, items });
  return json({ items: out.items, total: out.items.length } satisfies NeedMeList);
}

const BUSY = "另一次迁移或回滚正在跑, 等它结束再点";
const conflict = (text: string) => new ApiFail(409, CODE_CONFLICT, text);

/** 域迁成项目 (#2541): GET 出 dry-run 计划与最近的执行记录, 不写库。 */
async function migratePlan(c: ReqCtx): Promise<Response> {
  return json(await migrationView(c.core, uidOf(c)));
}

/** 执行: 必须 { apply: true, steps } 且步数等于现在的计划 (计划变了就 409, 先刷新再点); 失败自动回滚, 结果写进记录。 */
async function migrateApply(c: ReqCtx): Promise<Response> {
  const uid = uidOf(c);
  const a = parseMigrationApply(await readJson(c.req));
  if (typeof a === "string") throw bad(a);
  const plan = await planDomainMigration(c.core, uid);
  if (!plan.steps.length) throw bad("没有要迁的域");
  if (plan.steps.length !== a.steps) throw conflict(`计划变了 (现在 ${plan.steps.length} 步, 你看到的是 ${a.steps} 步), 刷新后再执行`);
  const out = await applyDomainMigration(c.core, uid, plan);
  if (out === "busy") throw conflict(BUSY);
  if ("deny" in out) throw conflict(out.deny);
  return json({ run: migrationRunView(out.run) });
}

/** 回滚最近一次还能回滚的迁移。 */
async function migrateRollback(c: ReqCtx): Promise<Response> {
  const out = await rollbackDomainMigration(c.core);
  if (out === "busy") throw conflict(BUSY);
  if (out === "none") throw bad("没有可回滚的迁移");
  return json({ run: migrationRunView(out.run) });
}

export const CONVERGE_ROUTES: Route[] = [
  route(GET, PATH_CONVERGE_INVENTORY, OWNER, inventory),
  route(GET, PATH_NEED_ME, OWNER, needMe),
  route(GET, PATH_CONVERGE_MIGRATE, OWNER, migratePlan),
  route(POST, PATH_CONVERGE_MIGRATE, OWNER, migrateApply),
  route(POST, PATH_CONVERGE_MIGRATE_ROLLBACK, OWNER, migrateRollback),
  ...UNSORTED_ATTACH_ROUTES,
];
