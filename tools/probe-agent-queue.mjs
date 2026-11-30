// 排队消息存探针 (#193, 对齐 t3code 的 queued_turn): 每会话一份 <sid>.queue.json, 所有设备看到同一个队列;
// 改动广播 {t:"queue"} 给附着的客户端; 这一轮结束由探针发下一条 (没开网页也会发), 插话仍由客户端走 _session/steering
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { readJson, writeJson } from "./probe-agent-store.mjs";
import { SESSIONS_DIR, QUEUE_MAX, QUEUE_BYTES_MAX, QUEUE_TOTAL_MAX, ST } from "./probe-agent-const.mjs";

// store -> 连接集合: 会话层在轮结束时也要能广播
const hubs = new WeakMap();
const bind = (ctx) => hubs.set(ctx.store, ctx.conns);
const file = (s) => path.join(s.core.store.home, SESSIONS_DIR, `${s.id}.queue.json`);

function state(s) {
  if (!s.q) {
    const items = readJson(file(s), { items: [] }).items;
    s.q = { items: Array.isArray(items) ? items : [] };
  }
  return s.q;
}

export const queueFrame = (s) => ({ t: "queue", sid: s.id, items: state(s).items });

function changed(s) {
  const q = state(s);
  try {
    if (q.items.length) writeJson(file(s), { items: q.items });
    else fs.rmSync(file(s), { force: true });
  } catch (e) {
    console.error(`排队存盘失败 ${s.id}: ${e.message}`);
  }
  const frame = queueFrame(s);
  for (const c of hubs.get(s.core.store) ?? []) if (c.subs.has(s.id)) c.push(frame);
}

// 原样保留内容块 (图片, 资源), 只检查形状与大小
function checkBlocks(v) {
  if (!Array.isArray(v) || !v.length || v.some((b) => !b || typeof b !== "object" || typeof b.type !== "string")) throw new Error("需要 blocks (ACP ContentBlock 数组)");
  if (JSON.stringify(v).length > QUEUE_BYTES_MAX) throw new Error("这条排队消息太大");
  return v;
}

function find(q, id) {
  const i = q.items.findIndex((x) => x.id === id);
  if (i < 0) throw new Error(`排队消息不存在: ${id}`);
  return i;
}

// 空闲且进程活着: 可以直接发
const idle = (s) => s.live() && !s.turn && s.info.state === ST.idle;

export function queueAttach(ctx, conn, s) {
  bind(ctx);
  conn.push(queueFrame(s));
}

export function queueHx(ctx, m, p) {
  bind(ctx);
  const s = ctx.sess(p.sid);
  const q = state(s);
  switch (m) {
    case "queue/list":
      return { items: q.items };
    case "queue/add": {
      const blocks = checkBlocks(p.blocks);
      // 这一轮已经结束 (客户端还以为在跑): 不排队直接发, 免得没人触发
      if (idle(s) && !q.items.length) {
        s.send(blocks);
        return { items: q.items, sent: true };
      }
      queuePush(s, blocks);
      if (notReady(s)) s.startQ = true;
      return { items: q.items };
    }
    case "queue/update":
      q.items[find(q, p.id)].blocks = checkBlocks(p.blocks);
      break;
    case "queue/remove": {
      const i = q.items.findIndex((x) => x.id === p.id);
      // 已被发出或别的设备删了: 不算错
      if (i < 0) return { items: q.items };
      q.items.splice(i, 1);
      break;
    }
    case "queue/move": {
      const [it] = q.items.splice(find(q, p.id), 1);
      const to = Math.max(0, Math.min(q.items.length, Number(p.index) || 0));
      q.items.splice(to, 0, it);
      break;
    }
    default:
      throw new Error(`未知方法: ${m}`);
  }
  changed(s);
  return { items: q.items };
}

// 加到队尾并广播; 运行中又来的 session/prompt 也走这里 (提示词串行, 对齐 t3code promptSerializationSemaphore)
// front: 插到队首 ("拒绝并说明" 的说明, 这一轮结束先发它)
export function queuePush(s, blocks, front = false) {
  const q = state(s);
  checkBlocks(blocks);
  if (q.items.length >= QUEUE_MAX) throw new Error(`排队最多 ${QUEUE_MAX} 条`);
  // 整个队列随帧下发, 总量不超过一帧能带的
  if (JSON.stringify(q.items).length + JSON.stringify(blocks).length > QUEUE_TOTAL_MAX) throw new Error("排队的内容太多 (图片太大), 先发出或删掉几条");
  const it = { id: `q${randomBytes(5).toString("hex")}`, blocks, at: Date.now() };
  if (front) q.items.unshift(it);
  else q.items.push(it);
  changed(s);
  return it;
}

// 这一轮正常结束 (出错的不接着发, 免得额度用完时把队列一口气发光): 发队首; 队列帧与新一轮同批下发, 客户端不会自己再发
export function queueNext(s) {
  if (!s.live()) return false;
  const q = state(s);
  const it = q.items.shift();
  if (!it) return false;
  changed(s);
  s.send(it.blocks);
  return true;
}

// 会话正在启动 / 换 Agent (Agent 还没 initialize, 或还没拿到 ACP 会话 id): 消息不能直接转给它
export const notReady = (s) => Boolean(s.info.switching) || (s.live() && (s.info.state === ST.starting || !s.info.acpSid));

// 启动 / 换 Agent 期间排进来的消息 (s.startQ): 就绪后从队首按顺序发出; 正常排队的仍等这一轮结束
export function readyDrain(s) {
  if (!s.startQ || notReady(s) || s.turn) return false;
  s.startQ = false;
  return queueNext(s);
}

export function queueDrop(s) {
  fs.rmSync(file(s), { force: true });
}
