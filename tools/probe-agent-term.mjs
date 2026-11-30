// 工作台终端 (t3code ThreadTerminalDrawer): 复用探针终端的 PTY (probe-term.mjs), 开在会话 cwd, 只回给开它的那条直连
// 门槛: 主机本地 AIOA_SHELL=1 (与 Hub 终端同一个开关) + 已配对设备签名; 直连断开即关
import { createTerminals } from "./probe-term.mjs";

const SIZE_MIN = 2;
const SIZE_MAX = 500;
const WRITE_MAX = 64 * 1024;
export const TXT_SHELL_OFF = "主机没开终端: 在主机上用 AIOA_SHELL=1 启动探针";

const size = (v, d) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(SIZE_MAX, Math.max(SIZE_MIN, n)) : d;
};

export function createAgentTerms({ enabled }) {
  const owner = new Map();
  let n = 0;
  const terms = enabled
    ? createTerminals((f) => {
        const c = owner.get(f.sid);
        if (!c) return;
        if (f.t === "term") c.push({ t: "term", tid: f.sid, d: f.d });
        else if (f.t === "term_close") {
          owner.delete(f.sid);
          c.push({ t: "term_exit", tid: f.sid, reason: f.reason });
        }
      }, { flow: false })
    : null;
  const mine = (conn, tid) => {
    if (!terms) throw new Error(TXT_SHELL_OFF);
    if (owner.get(tid) !== conn) throw new Error(`终端不存在: ${tid}`);
  };
  return {
    enabled: !!terms,
    open(conn, cwd, p) {
      if (!terms) throw new Error(TXT_SHELL_OFF);
      const tid = `t${Date.now().toString(36)}${++n}`;
      owner.set(tid, conn);
      let why = "";
      const push = conn.push;
      // 满了时 createTerminals 同步回 term_close: 拦下来变成这次请求的错误
      conn.push = (f) => (f.t === "term_exit" && f.tid === tid ? (why = f.reason) : push(f));
      try {
        terms.handle({ t: "term_open", sid: tid, cols: size(p.cols, 80), rows: size(p.rows, 24), cwd });
      } finally {
        conn.push = push;
      }
      if (why) throw new Error(`终端开不了: ${why}`);
      return { tid };
    },
    write(conn, p) {
      mine(conn, p.tid);
      const d = String(p.d ?? "");
      if (d.length > WRITE_MAX) throw new Error("一次写入太长");
      terms.handle({ t: "term", sid: p.tid, d });
      return {};
    },
    resize(conn, p) {
      mine(conn, p.tid);
      terms.handle({ t: "term_resize", sid: p.tid, cols: size(p.cols, 80), rows: size(p.rows, 24) });
      return {};
    },
    close(conn, p) {
      mine(conn, p.tid);
      owner.delete(p.tid);
      terms.handle({ t: "term_close", sid: p.tid, reason: "客户端关闭" });
      return {};
    },
    // 直连断开: 它开的终端全关
    drop(conn) {
      for (const [tid, c] of owner) if (c === conn) (owner.delete(tid), terms?.handle({ t: "term_close", sid: tid, reason: "连接断开" }));
    },
  };
}
