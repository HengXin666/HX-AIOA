// 探针 Agent 的会话索引上报与延迟保存 (从 probe-agent.mjs 拆出, #126):
// Hub 索引按签名去重, trailing 合并发送; 会话索引 / 校准系数的落盘推迟 SAVE_MS 合并成一次; close() 清掉还没触发的定时器
import { CTX_BANDS, INDEX_MAX, INDEX_MAX_WAIT_MS, SAVE_MS } from "./probe-agent-const.mjs";

const INDEX = "index";

// 上下文占比 -> 分档下限 (0 / 0.5 / 0.8 / 0.95)
export function ctxBand(ctx) {
  if (typeof ctx !== "number" || !Number.isFinite(ctx)) return undefined;
  let band = 0;
  for (const b of CTX_BANDS) if (ctx >= b) band = b;
  return band;
}

// 索引签名: 不看 updated 与顺序, 只有 状态 / 待批数 / 标题 / 上下文档 / 会话增删 变了才上报
const indexSig = (items) => JSON.stringify(items.map(({ updated: _u, ...rest }) => rest).sort((a, b) => (a.id < b.id ? -1 : 1)));

// sessions: 会话表 (Map); send: 发给 Hub; save(name): 真正落盘 (name 是 saveSoon 收到的那个)
export function createIndex({ sessions, send, indexMergeMs, save }) {
  // index: 索引上报; 其余键: saveSoon 的延迟保存 (每个名字一个)
  const timers = new Map();
  const idx = { sig: null, first: 0, closed: false };
  const stop = (name) => {
    clearTimeout(timers.get(name));
    timers.delete(name);
  };
  const later = (name, f, ms) => {
    stop(name);
    if (idx.closed) return;
    const t = setTimeout(() => (timers.delete(name), f()), ms);
    t.unref?.();
    timers.set(name, t);
  };

  function indexItems() {
    const list = [...sessions.values()].map((s) => s.info).sort((a, b) => b.updated - a.updated).slice(0, INDEX_MAX);
    return list.map(({ id, agent, title, state, ctx, pending, updated }) => {
      const item = { id, agent, title, state, pending, updated };
      const band = ctxBand(ctx);
      if (band !== undefined) item.ctx = band;
      return item;
    });
  }

  function sendIndex() {
    stop(INDEX);
    idx.first = 0;
    const list = indexItems();
    idx.sig = indexSig(list);
    send({ t: "ag_index", sessions: list });
  }

  // trailing 合并: 每次相关变化把发送推后 indexMergeMs, 但离第一次变化最迟 INDEX_MAX_WAIT_MS
  function indexSoon() {
    if (indexSig(indexItems()) === idx.sig) {
      // 变了又变回去: 不用发
      stop(INDEX);
      idx.first = 0;
      return;
    }
    const now = Date.now();
    if (!idx.first) idx.first = now;
    later(INDEX, sendIndex, Math.max(0, Math.min(indexMergeMs, idx.first + INDEX_MAX_WAIT_MS - now)));
  }

  return {
    sendIndex,
    indexSoon,
    saveSoon: (name) => later(name, () => save(name), SAVE_MS),
    // 还没触发的定时器个数 (自测用)
    pending: () => timers.size,
    // 探针退出: 调用方随后同步落盘, 延迟保存与索引上报都不必再触发 (免得在已删的数据目录里写文件); 之后 (关会话时的状态变化) 也不再排
    close() {
      idx.closed = true;
      for (const name of [...timers.keys()]) stop(name);
    },
  };
}
