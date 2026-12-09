import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { kitToast } from "../ui/kit/feedback";
import { STEER_METHOD, STORAGE_AG_QUEUE, STEER_TIMEOUT_MS } from "./constants";
import type { HostConn } from "./conn";
import { isConnLost } from "./connparse";
import { useConn } from "./hooks";
import { queueOps } from "./queue-diff";
import type { ContentBlock, QueueItem, SessionInfo } from "./types";

// 运行中发的消息 (对齐 t3code 的排队 / steer):
// - 存在探针上 (#193): 所有设备看到同一个队列, 这一轮结束由探针依次发出 (没开网页也发), 网页只增删改
// - 旧探针 (不认 queue/*) 退回按 主机/会话 存本机, 由网页在这一轮结束后发
// - "插话": Agent 在 initialize 里声明 _meta.steering.supported 时走 ACP 扩展 _session/steering, 不打断这一轮直接注入;
//   不支持时退回 "打断这一轮, 它排第一个先发"
export { STEER_METHOD };
type Store = Record<string, ContentBlock[][]>;
type Mode = "probe" | "local";
type Update = (fn: (q: ContentBlock[][]) => ContentBlock[][]) => void;

const UNKNOWN_METHOD = "未知方法";
const EMPTY: ContentBlock[][] = [];
const NO_ITEMS: QueueItem[] = [];
// 每个连接记一下探针支不支持, 切会话不再闪一下本机队列
const modes = new WeakMap<HostConn, Mode>();

function load(): Store {
  try {
    return (JSON.parse(localStorage.getItem(STORAGE_AG_QUEUE) ?? "{}") as Store) ?? {};
  } catch {
    return {};
  }
}
function save(k: string, q: ContentBlock[][]): void {
  const all = load();
  if (q.length) all[k] = q;
  else delete all[k];
  try {
    localStorage.setItem(STORAGE_AG_QUEUE, JSON.stringify(all));
  } catch {
    // 带大图时可能超出本机存储: 只是刷新会丢, 不影响排队本身
  }
}

const fail = (e: Error) => kitToast.error(e.message);

/** 这个会话的排队: 返回 [条目, 函数式更新]; 条目对象身份在探针多次下发间保持不变, 可按身份过滤 */
/** 第三项 probeSends: 这一轮结束由探针发下一条, 网页别再发 (会话已关 / 出错时探针不发, 仍由网页恢复后发) */
export function useQueue(host: string, sid: string): [ContentBlock[][], Update, boolean] {
  const k = `${host}/${sid}`;
  const { c, state, sessions } = useConn(host);
  const sstate = sessions.find((x) => x.id === sid)?.state;
  const ready = state === "ready";
  const [mode, setMode] = useState<Mode | undefined>(() => modes.get(c));
  const [local, setLocal] = useState<ContentBlock[][]>(() => load()[k] ?? []);
  useEffect(() => setLocal(load()[k] ?? []), [k]);
  const items = useSyncExternalStore(
    (fn) => c.queue.on((s) => s === sid && fn()),
    () => c.queueOf(sid) ?? NO_ITEMS,
  );
  const probeView = useMemo(() => (items.length ? items.map((x) => x.blocks) : EMPTY), [items]);

  // 连上就问探针要队列: 认得 -> 探针模式 (本机旧队列搬过去一次); 不认得 -> 本机模式
  useEffect(() => {
    if (!ready) return;
    let live = true;
    c.hx<{ items: QueueItem[] }>("queue/list", { sid })
      .then((r) => {
        if (!live) return;
        c.putQueue(sid, r.items ?? []);
        modes.set(c, "probe");
        setMode("probe");
        const old = load()[k] ?? [];
        if (!old.length) return;
        for (const blocks of old) c.hx("queue/add", { sid, blocks }).catch(fail);
        save(k, []);
        setLocal([]);
      })
      .catch((e: Error) => {
        if (!live || !e.message.includes(UNKNOWN_METHOD)) return;
        modes.set(c, "local");
        setMode("local");
      });
    return () => {
      live = false;
    };
  }, [c, sid, k, ready]);

  const modeRef = useRef(mode);
  modeRef.current = mode;
  const update = useCallback<Update>(
    (fn) => {
      if (modeRef.current !== "probe") {
        return setLocal((cur) => {
          const next = fn(cur);
          save(k, next);
          return next;
        });
      }
      // 不在本地先改: 一律以探针下发的为准, 免得这一轮刚结束时网页和探针各发一次
      const cur = c.queueOf(sid) ?? NO_ITEMS;
      for (const op of queueOps(cur, fn(cur.map((x) => x.blocks)))) {
        c.hx<{ items?: QueueItem[] }>(op.m, { sid, ...op })
          .then((r) => r?.items && c.putQueue(sid, r.items))
          .catch(fail);
      }
    },
    [c, sid, k],
  );
  // 还不知道探针支不支持时: 连着就先不显示 (等一个来回), 没连上显示本机的
  const view = mode === "probe" ? probeView : mode === "local" || !ready ? local : EMPTY;
  return [view, update, mode === "probe" && sstate !== "closed" && sstate !== "error"];
}

/** 这个会话的 Agent 支不支持不打断地插话 (探针把 initialize 的 _meta.steering 记进 caps.steering) */
export const canSteer = (info: SessionInfo | undefined): boolean => (info?.caps as { steering?: boolean } | undefined)?.steering === true;

export type SteerResult = "injected" | "prompt" | "fallback" | "retry";
/** 插话: injected = 已注入这一轮; prompt = 这一轮刚好结束, 按普通消息发; fallback = 不支持或失败, 改用打断重发; retry = 断线没发出去, 留在队列稍后再试 (不要打断) */
export async function steerInto(conn: HostConn, sid: string, info: SessionInfo | undefined, prompt: ContentBlock[]): Promise<SteerResult> {
  if (!canSteer(info)) return "fallback";
  try {
    const r = await conn.acpRequest<{ outcome?: string }>(sid, STEER_METHOD, { sessionId: sid, prompt }, STEER_TIMEOUT_MS);
    return r?.outcome === "injected" ? "injected" : r?.outcome === "promptRequired" ? "prompt" : "fallback";
  } catch (e) {
    return isConnLost(e) ? "retry" : "fallback";
  }
}

export const textOf = (b: ContentBlock[]): string =>
  b
    .map((x) => (x.type === "text" ? x.text : x.type === "image" ? "[图片]" : x.type === "resource_link" ? `@${x.name}` : ""))
    .join(" ")
    .trim();
