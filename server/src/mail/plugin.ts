import { MAIL_CHANNEL, MAIL_PLUGIN, type PluginChange } from "@hx-aioa/protocol";
import manifest from "../../../plugins/hengxin666.mail/plugin.json";
import { defineServerPlugin, type PluginRoute } from "../plugins/sdk/types";
import { MAIL_ACTIONS } from "./actions";
import { MAIL_ROUTES } from "./api";
import { mailNet } from "./icon";
import { MAIL_DEST_ROUTES } from "./dests";
import { applyRules, MAIL_RULE_ROUTES, syncEdge } from "./rules";
import { CARD_TIMER, MailService } from "./service";

const channelOf = (p: unknown) => (p && typeof p === "object" ? (p as { channel?: unknown }).channel : undefined);
const SKIP = { id: "", delivered: 0, fresh: false };
const OWNER_WHO = { owner: true } as const;
const EDGE_CHANGES = new Set<PluginChange>(["enabled", "disabled", "revoked"]);

/**
 * 邮件 (#1408): 包在内核收信 (切点 ingest.mail) 外面一层, 把邮件群的信记进 D1 索引, 按规则转发;
 * 删信 (msg.recall), 删群 (core.chat.deleted), 清空 (core.chat.cleared) 时同步索引, 每天对账一次。收信解析, 验证码, 冒充, 推送都在内核, 不经这里。
 */
export const mailPlugin = defineServerPlugin({
  id: MAIL_PLUGIN,
  manifest,
  create: (ctx) => (mailNet.use(ctx.fetch), new MailService(ctx.env.TEMP_MAIL_DB, ctx.sql, ctx.core, ctx.timers)),
  routes: (): PluginRoute[] => [...MAIL_ROUTES, ...MAIL_RULE_ROUTES, ...MAIL_DEST_ROUTES],
  actions: MAIL_ACTIONS,
  aspects: {
    "ingest.mail": async (svc, jp, next, ctx) => {
      const { dedupe, owner } = jp.input;
      // 规则转发过的信重投直接忽略 (转完删掉的也不复活); 转发记录 (D1) 与 VPS 里的旧信一起等 (#1968)
      const [fwd, got] = await Promise.all([dedupe ? svc.forwarded(dedupe) : false, owner ? svc.peek(dedupe) : null]);
      if (fwd) return SKIP;
      const core = ctx.core();
      // 信存插件后端 (#1594), 群里只改聚合卡; VPS 不在, 或不是主人推的 (要过 key 的群白名单) 退回内核照旧写 ev
      const kept = owner ? await svc.ingest(core, { ...jp.input, who: OWNER_WHO }, got) : null;
      const { doc, ...out } = kept ?? { ...(await next()), doc: undefined };
      // 原样重投 (#1400) 一行没写, 索引也不动
      if (out.same || !out.id) return out;
      // 存在后端的信用 ingest 刚存好的那封, 不再回 VPS 重读 (#1968)
      const saved = kept ? doc : await core.store.get(out.id);
      if (!saved) return out;
      if (!kept) await svc.index(saved);
      if (out.fresh && (await applyRules(core, svc, saved)) && dedupe) await svc.markForwarded(dedupe);
      return out;
    },
    // 删信: 墓碑换好之后把邮件群的那封从索引里去掉
    "msg.recall": async (svc, jp, next) => {
      const out = await next();
      const ev = jp.input.ev;
      if (ev.channel === MAIL_CHANNEL && ev.kind === "event" && ev.data.mail) await svc.unindex(ev.id);
      return out;
    },
  },
  aspectMeta: {
    "ingest.mail": { mode: "around", reach: ["deploy-owner"] },
    "msg.recall": { mode: "around", reach: ["room-owner", "deploy-owner"] },
  },
  listens: {
    "core.chat.deleted": async (svc, _uid, p) => {
      if (channelOf(p) === MAIL_CHANNEL) await svc.wipe();
    },
    "core.chat.cleared": async (svc, _uid, p) => {
      if (channelOf(p) === MAIL_CHANNEL) await svc.reconcile();
    },
  },
  // 主人启用 / 停用时重写或删掉 Worker 收信转邮箱看的快照 (D1 键 edge), 停用后 Worker 不再转
  changed: async (svc, uid, change, ctx) => {
    if (uid !== ctx.core().users.ownerId() || !EDGE_CHANGES.has(change)) return;
    await syncEdge(svc, change === "enabled");
  },
  cron: { daily: (svc) => svc.reconcileDaily() },
  // 聚合卡并批落库的窗口到点 (#1608): 软定时只记内存, 回收后探一次时没有攒着的就什么都不做
  timer: { names: [CARD_TIMER], soft: [CARD_TIMER], fire: (svc, _name, ctx) => svc.flushCard(ctx.core()) },
  // 邮件群归部署主人: 只有主人停用并清除时清空索引, 计数, 设置与转发记录
  purge: (svc, uid, ctx) => (uid === ctx.core().users.ownerId() ? svc.purge() : 0),
});
