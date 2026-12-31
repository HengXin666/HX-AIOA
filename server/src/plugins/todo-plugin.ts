import { BOARD_CALL, ITEM_CALL, REVIEW_VIEW_CALL, TODO_LIST_CALL, TODO_BOARD_VIEW, TODO_CHIPS_VIEW, TODO_EXT_VIEW, TODO_FLOW_VIEW, TODO_FOCUS_VIEW, TODO_LIST_VIEW, TODO_PLUGIN, TODO_SHARED_VIEW, TODO_SHARE_AREA, checkTodoBody, todoAreaOf, type TodoBody } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN } from "../constants";
import { ApiFail } from "../http";
import manifest from "../../../plugins/hengxin666.todo/plugin.json";
import { TODO_ROUTES, legacyTodoSync } from "./api-todos";
import { EXT_ROUTES } from "./ext";
import { defineServerPlugin } from "./sdk/types";
import { newRemind } from "./todo-notice";
import { TIMER_TODO, TODO_AT } from "./todo-remind";
import { TodoStore, actorOf, doneDeny, normTodo, todoGuard, todosIn } from "./todos";
import { todoShareWrite } from "./todo-share";
import { CALL as FLOW_CALL, actFlow, renderFlow } from "./todo-flow";
import { EXT_CALL, actExt, renderExt } from "./todo-ext-view";
import { SHARED_CALL, actShared, renderShared } from "./todo-shared-view";
import { actBoard, renderBoard } from "./todo-board-view";
import { actItem, itemAt, renderItem } from "./todo-item-view";
import { actList, groupOf, renderChips, renderFocus, renderList } from "./todo-list-view";
import { TODO_ACTIONS } from "./todo-actions";
import { TODO_BOARD_ASPECTS } from "./todo-board-follow";
import { TODO_TOPIC_ASPECTS, topicReconcile } from "./todo-topic";
import { withLedger } from "./todo-ledger";
import type { TodoSvc } from "./todo-svc";
import { reviewOnMessage } from "./todo-review";
import { seedReviews } from "./todo-review-seed";

// 看板一项同时接看板与详情 (ctx.path 指到一条时) 的动作
const BOARD_CALLS = [...Object.values(BOARD_CALL), ...Object.values(ITEM_CALL), ...Object.values(REVIEW_VIEW_CALL)];
const LIST_CALLS = Object.values(TODO_LIST_CALL);

/**
 * 点子待办: 数据在 pdata (hengxin666.todo/items), 归个人; 存储与到点提醒都是这个插件的服务。
 * 待办接口按调用者账号自己判 (兼容旧接口的返回), 外部接入 (Markdown, MCP) 跟建接入的账号的启用走。
 * 分区可以共享给别的账号 (#204, 清单 shares), 成员经通用 pdata 接口带 ?owner= 读写所有者那份。
 */
export const todoPlugin = defineServerPlugin({
  id: TODO_PLUGIN,
  manifest,
  create: (ctx): TodoSvc => {
    const core = ctx.core;
    const pdata = core().pdata;
    return { todos: new TodoStore(ctx.sql, pdata, () => core().users.ownerId(), (fn) => ctx.storage.transactionSync(fn)), remind: newRemind(core, pdata, ctx.timers, ctx.storage), ctx };
  },
  // 每次唤醒按 pdata 重排到点提醒 (建服务时自动排); 存量评审件 (#2025) 只种进有那个群的部署, 种一次
  boot: (svc, ctx) => {
    const core = ctx.core();
    const owner = core.users.ownerId();
    if (owner) seedReviews(ctx.sql, svc.todos, (room) => core.chats.chat(room)?.title, owner);
  },
  timer: { names: [TIMER_TODO], fire: async (svc) => void (await svc.remind.fire()) },
  // 待办的截止或提醒可能变了, 或插件被放行, 启用, 停用: 重排
  listens: {
    "core.pdata.changed": (svc, _uid, p) => void ((p as { plugin?: string }).plugin === TODO_PLUGIN && svc.remind.kick()),
    // 评审件 (#2025): 主人带评审关键词的话登记成待出图, 绑原话
    "core.message": (svc, _uid, p) => void reviewOnMessage(svc, p as { id?: string }).catch((e: unknown) => console.warn("评审件登记出错:", e)),
    // 群删了, 它的待办一起删
    "core.chat.deleted": (svc, _uid, p) => {
      const channel = (p as { channel?: string }).channel;
      if (channel) for (const t of svc.todos.list(channel)) svc.todos.remove(channel, t.id);
    },
  },
  // 通用 pdata 接口上待办集合的规则: 按群限制, 取值校验, 服务端维护的字段, 主人的待办改了通知旧客户端
  pdata: {
    channelOf: (body) => (body as Partial<TodoBody> | null | undefined)?.channel,
    check: (id, body) => checkTodoBody(id, body),
    fix: (prev, body, id, at) => {
      const old = (prev as TodoBody | null) ?? null;
      const out = normTodo(old, body as TodoBody);
      const err = checkTodoBody(id, out) ?? todoGuard(() => todosIn(at.core.pdata, at.acct, out.channel), id.slice(out.channel.length + 1), old, out);
      if (err) throw new ApiFail(400, CODE_BAD_REQUEST, err);
      // 落定不等于完成 (#2310): Agent 勾已完成过 todo.done.check
      const deny = at.who ? doneDeny(at.core, { uid: at.acct, group: out.channel, id, ...actorOf(at.who), from: old?.state, to: out.state, who: out.who }) : undefined;
      if (deny) throw new ApiFail(403, CODE_FORBIDDEN, deny);
      return out;
    },
    touched: (core, channels) => channels.forEach((ch) => legacyTodoSync(core, ch)),
    // 共享 (#204): 按分区共享, 成员读写所有者那份由内核按 ctx.access 判, 只读的写不进
    shareOf: (body) => ({ type: TODO_SHARE_AREA, rid: todoAreaOf(body as Partial<TodoBody> | null) }),
    shareWrite: todoShareWrite,
    at: TODO_AT,
    // 插件数据存插件自己的后端 (#1438): 待办存 D1, 不写 Hub 库
    store: "d1",
  },
  // 可共享的资源是分区: 列出所有者有待办的分区; 分区是自由文字, 标题就是名字 (没有待办也能共享, 先建好再加)
  shares: {
    list: (svc, owner) => svc.todos.areas(owner).map((a) => ({ rid: a, title: a })),
    title: (_svc, _owner, type, rid) => (type === TODO_SHARE_AREA ? rid : null),
  },
  // 依赖流界面 (#1104): 接下来 + 分区的列表轨道与关系图; 外部接入挂插件详情, 共享给我的挂空间面板 (#1362), 两端不再手写
  views: {
    [TODO_FLOW_VIEW]: { render: (svc, uid) => withLedger(svc, uid, () => renderFlow(svc, uid)), act: (svc, uid, call, args, ctx) => withLedger(svc, uid, () => actFlow(svc, uid, call, args, ctx)), calls: Object.values(FLOW_CALL) },
    [TODO_EXT_VIEW]: { render: (_svc, uid, ctx) => renderExt(ctx, uid), act: (_svc, uid, call, args, ctx, _at, client) => actExt(ctx, uid, call, args, client), calls: Object.values(EXT_CALL) },
    [TODO_SHARED_VIEW]: { render: (svc, uid, ctx) => renderShared(svc, uid, ctx), act: (svc, uid, call, args, ctx) => actShared(svc, uid, call, args, ctx), calls: Object.values(SHARED_CALL) },
    // 待办看板 (#1309): 总览, 群里的待办页 (app.page, ctx.path = chat/<群>) 与待办空间整页 (space.panel), 两端不再手写看板
    // 待办详情与编辑 (#1310) 借同一项挂载: ctx.path = todo/<群>/<id> 时画详情, 两端不再手写详情与编辑
    // 原话即待办 (#2259): 画与动作前先算一次主人原话绑定生成的待办 (todo-ledger.ts), 不写库
    [TODO_BOARD_VIEW]: {
      render: (svc, uid, ctx, at) => withLedger(svc, uid, () => (itemAt(at) ? renderItem(svc, uid, ctx, itemAt(at)!) : renderBoard(svc, uid, ctx, at))),
      act: (svc, uid, call, args, ctx, at) => withLedger(svc, uid, () => (itemAt(at) ? actItem(svc, uid, call, args, ctx, itemAt(at)!) : actBoard(svc, uid, call, args, ctx, at))),
      calls: BOARD_CALLS,
    },
    // 精简列表 (space.panel, 存量的 todo 组件), 重点待办 (overview.card), 消息下挂的待办 (chat.message, ctx.path = chat/<群>), #1311: 两端不再手写
    [TODO_LIST_VIEW]: { render: (svc, uid, ctx) => withLedger(svc, uid, () => renderList(svc, uid, undefined, groupOf(ctx))), act: (svc, uid, call, args, ctx) => withLedger(svc, uid, () => actList(svc, uid, call, args, ctx, () => renderList(svc, uid, undefined, groupOf(ctx)))), calls: LIST_CALLS },
    [TODO_FOCUS_VIEW]: { render: (svc, uid) => withLedger(svc, uid, () => renderFocus(svc, uid)), act: (svc, uid, call, args, ctx) => withLedger(svc, uid, () => actList(svc, uid, call, args, ctx, () => renderFocus(svc, uid))), calls: LIST_CALLS },
    [TODO_CHIPS_VIEW]: { render: (svc, uid, _ctx, at) => withLedger(svc, uid, () => renderChips(svc, uid, at)), act: (svc, uid, call, args, ctx, at) => withLedger(svc, uid, () => actList(svc, uid, call, args, ctx, () => renderChips(svc, uid, at))), calls: LIST_CALLS },
  },
  // 通用动作 (#1170): 列, 加, 改待办; Agent 经 hxaioa plugin, 外部接入经 MCP
  actions: TODO_ACTIONS,
  // 任务面板的跟随与对账 (#1358): 挂在通用切点回合落定与读面板上; 议题结单 (#2149) 关联的待办跟着改; 读写自己的 pdata 集合
  aspects: { ...TODO_BOARD_ASPECTS, ...TODO_TOPIC_ASPECTS },
  // 议题已结 / 已点头而待办还挂着的存量 (#30355): 每 30 分钟按现状补跟一次, 没人读看板的群待办也跟上
  cron: { halfHourly: async (svc, ctx) => (await topicReconcile(ctx.core(), svc)).length },
  changed: (svc) => svc.remind.kick(),
  routes: () => [...TODO_ROUTES.map((r) => ({ ...r, gate: "none" as const })), ...EXT_ROUTES],
});
