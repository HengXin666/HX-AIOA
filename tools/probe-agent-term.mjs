// 工作台终端 (t3code ThreadTerminalDrawer): 与终端页同一套会话 (probe-term.mjs), 开在 Agent 会话的 cwd
// 直连帧 term_frame 原样装终端页的 term_* 帧: 断线只算脱离, 凭恢复凭证接回, 按序号补发, term_ack 流控
// 会话归开它的已配对设备: 只有同一台设备凭凭证能接回; 输出只发给当前接着的那条直连
// 门槛: 主机本地 AIOA_SHELL=1 (与 Hub 终端同一个开关) + 已配对设备签名
// 旧网页的 hx term/open 等 (没有接回, 直连断开即关) 照旧保留, 走同一个会话池
import { createTerminals } from "./probe-term.mjs";

const SIZE_MIN = 2;
const SIZE_MAX = 500;
const WRITE_MAX = 64 * 1024;
const SID_MAX = 64;
const FRAME_IN = new Set(["term_open", "term_attach", "term", "term_resize", "term_ack", "term_detach", "term_close"]);
export const TXT_SHELL_OFF = "主机没开终端: 在主机上用 AIOA_SHELL=1 启动探针";
export const TXT_TERM_GONE = "会话已结束或凭证无效";

const size = (v, d) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(SIZE_MAX, Math.max(SIZE_MIN, n)) : d;
};

export function createAgentTerms({ enabled, cwdOf = () => undefined, createTerms = createTerminals }) {
  // sid -> { dev, conn, legacy }; conn 为空 = 脱离中
  const owner = new Map();
  let n = 0;
  const deliver = (f) => {
    const o = owner.get(f.sid);
    if (!o) return;
    if (f.t === "term_close") owner.delete(f.sid);
    if (!o.conn) return;
    if (!o.legacy) return o.conn.push({ t: "term_frame", f });
    if (f.t === "term") o.conn.push({ t: "term", tid: f.sid, d: f.d });
    else if (f.t === "term_close") o.conn.push({ t: "term_exit", tid: f.sid, reason: f.reason });
  };
  const terms = enabled ? createTerms(deliver) : null;
  const reply = (conn, sid, reason) => conn.push({ t: "term_frame", f: { t: "term_close", sid, reason } });

  // 新协议: 一帧 term_* 进来
  function frame(conn, f) {
    if (!f || typeof f !== "object" || !FRAME_IN.has(f.t) || typeof f.sid !== "string" || !f.sid || f.sid.length > SID_MAX) throw new Error("终端帧不对");
    const sid = f.sid;
    if (!terms) return reply(conn, sid, TXT_SHELL_OFF);
    const o = owner.get(sid);
    if (f.t === "term_open") {
      if (o) return reply(conn, sid, "会话已存在");
      let cwd;
      try {
        cwd = cwdOf(String(f.asid ?? ""));
      } catch (e) {
        return reply(conn, sid, e.message);
      }
      owner.set(sid, { dev: conn.device, conn, legacy: false });
      return terms.handle({ t: "term_open", sid, cols: size(f.cols, 80), rows: size(f.rows, 24), ...(cwd ? { cwd } : {}) });
    }
    if (f.t === "term_attach") {
      if (!o || o.legacy || o.dev !== conn.device) return reply(conn, sid, TXT_TERM_GONE);
      // 另一条直连还接着 (同一设备换了路线): 交给新的
      o.conn = conn;
      return terms.handle({ t: "term_attach", sid, resume: String(f.resume ?? ""), from: Number(f.from) || 0, ...(f.cols && f.rows ? { cols: size(f.cols, 80), rows: size(f.rows, 24) } : {}) });
    }
    if (!o || o.legacy || o.conn !== conn) return f.t === "term_close" || f.t === "term_detach" ? undefined : reply(conn, sid, "会话不存在");
    if (f.t === "term") {
      const d = String(f.d ?? "");
      if (d.length > WRITE_MAX) throw new Error("一次写入太长");
      return terms.handle({ t: "term", sid, d });
    }
    if (f.t === "term_resize") return terms.handle({ t: "term_resize", sid, cols: size(f.cols, 80), rows: size(f.rows, 24) });
    if (f.t === "term_ack") return terms.handle({ t: "term_ack", sid, seq: Number(f.seq) || 0 });
    if (f.t === "term_detach") {
      o.conn = null;
      return terms.handle({ t: "term_detach", sid });
    }
    owner.delete(sid);
    terms.handle({ t: "term_close", sid, reason: "客户端关闭" });
  }

  // 旧协议 (hx term/*)
  const mine = (conn, tid) => {
    if (!terms) throw new Error(TXT_SHELL_OFF);
    const o = owner.get(tid);
    if (!o?.legacy || o.conn !== conn) throw new Error(`终端不存在: ${tid}`);
  };
  return {
    enabled: !!terms,
    frame,
    open(conn, cwd, p) {
      if (!terms) throw new Error(TXT_SHELL_OFF);
      const tid = `t${Date.now().toString(36)}${++n}`;
      let why = "";
      owner.set(tid, { dev: conn.device, conn: { push: (f) => f.t === "term_exit" && (why = f.reason) }, legacy: true });
      terms.handle({ t: "term_open", sid: tid, cols: size(p.cols, 80), rows: size(p.rows, 24), cwd });
      // 满了时 createTerminals 同步回 term_close: 变成这次请求的错误
      if (why) throw new Error(`终端开不了: ${why}`);
      owner.get(tid).conn = conn;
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
    // 直连断开: 旧协议的终端关掉; 新协议的只脱离, 保留到探针的保留时长, 同一设备凭凭证接回
    drop(conn) {
      for (const [sid, o] of owner) {
        if (o.conn !== conn) continue;
        if (o.legacy) (owner.delete(sid), terms?.handle({ t: "term_close", sid, reason: "连接断开" }));
        else (o.conn = null), terms?.handle({ t: "term_detach", sid });
      }
    },
    stop() {
      terms?.stop();
    },
  };
}
