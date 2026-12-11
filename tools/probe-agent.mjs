// 探针 ACP 多路代理 (#126): 只有 AIOA_AGENT=1 时由 probe.mjs 加载, 契约见 docs/design/agent-gui-impl.md
// 环境变量: AIOA_AGENT_LISTEN (默认 127.0.0.1:7841, 0.0.0.0:7841 开局域网), AIOA_AGENT_HOME (本地文件目录)
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { randomBytes, sign, verify } from "node:crypto";
import { openStore, devicePublicKey } from "./probe-agent-store.mjs";
import { startServer } from "./probe-agent-ws.mjs";
import { previewSelf, previewTarget, proxyHttp, proxyUpgrade } from "./probe-agent-preview.mjs";
import { startSweep } from "./probe-agent-wtgc.mjs";
import { Session, AuthRequired } from "./probe-agent-session.mjs";
import { authOnce, recoverInterrupted } from "./probe-agent-runtime.mjs";
import { handleHx, queueAttach } from "./probe-agent-api.mjs";
import { createAgentTerms } from "./probe-agent-term.mjs";
import { createOpts } from "./probe-agent-opts.mjs";
import { createOrch } from "./probe-agent-orch.mjs";
import { loadPrompts } from "./probe-agent-prompts.mjs";
import { wireWorkflow } from "./probe-agent-workflow-wire.mjs";
import { createIndex } from "./probe-agent-index.mjs";
import { worktreeCreate, worktreeRemove } from "./probe-agent-worktree.mjs";
import {
  AGENT_V, AGENT_NAME, DEFAULT_LISTEN, BATCH_MS, STATS_MS, INDEX_MERGE_MS, HELLO_TIMEOUT_MS, ST,
  BY_HUB, BY_DESKTOP, BY_AGENT, PUSH_NONE, PUSH_NORMAL, AUTH_REQUIRED, AUTH_WAIT_MS,
} from "./probe-agent-const.mjs";

const CALIB = "calib";

const b64u = (buf) => Buffer.from(buf).toString("base64url");
const nonce = () => b64u(randomBytes(24));
const SIG = { dsaEncoding: "ieee-p1363" };
const SHA = "sha256";
const ANSWERED_KEEP = 200;

// 索引上报与延迟保存在 probe-agent-index.mjs
export { ctxBand } from "./probe-agent-index.mjs";

function parseListen(s) {
  const i = s.lastIndexOf(":");
  return { host: s.slice(0, i) || "127.0.0.1", port: Number(s.slice(i + 1)) };
}

function lanIp() {
  return Object.values(os.networkInterfaces()).flat().find((i) => i && !i.internal && i.family === "IPv4")?.address;
}

// hub: { server, token, ua }, 连上 Hub 时据此取提示词; 不连 Hub (单测) 时不给
export async function createAgent({ send, subject, hub, listen = process.env.AIOA_AGENT_LISTEN || DEFAULT_LISTEN, home, deflate = process.env.AIOA_AGENT_DEFLATE !== "0", indexMergeMs = INDEX_MERGE_MS, shell = process.env.AIOA_SHELL === "1", cancelMs }) {
  const store = openStore(home);
  const terms = createAgentTerms({ enabled: shell, cwdOf: (asid) => sess(asid).info.cwd });
  const opts = createOpts(store.home);
  const sessions = new Map();
  const conns = new Set();
  // 实例 id -> 等登录的会话 (session/new 或恢复时 Agent 要求先 authenticate)
  const authWait = new Map();
  const { host: bindHost, port: wantPort } = parseListen(listen);

  for (const info of store.sessions) {
    if (info.state !== ST.closed || info.switching) Object.assign(info, { state: ST.closed, pending: 0, switching: undefined });
    const s = new Session(core(), info, store.log(info.id));
    sessions.set(info.id, s);
    // 上次探针退出时还在跑的那一轮: 记成已中断
    try {
      if (recoverInterrupted(s)) console.error(`会话 ${info.id}: 上次没结束的一轮记为中断`);
    } catch (e) {
      console.error(`会话 ${info.id} 收尾失败: ${e.message}`);
    }
  }

  const index = createIndex({ sessions, send, indexMergeMs, save: (name) => (name === "save" ? persistIndex() : store.save(CALIB)) });
  const { saveSoon, indexSoon, sendIndex } = index;

  function persistIndex() {
    store.sessions = [...sessions.values()].map((s) => s.info);
    store.save("index");
  }

  const publicInfo = (info) => {
    // orchKid: 子任务状态与结果 (编排), 网页走 orch/list 取
    const { acpSid, titleAuto, model, config, usage, orchKid, ...rest } = info;
    return rest;
  };

  function routes() {
    const out = [{ kind: "local", url: `http://127.0.0.1:${port}` }];
    const ip = process.env.AIOA_IP || lanIp();
    if ((bindHost === "0.0.0.0" || bindHost === "::") && ip) out.push({ kind: "lan", url: `http://${ip}:${port}` });
    return out;
  }

  const watched = (sid) => [...conns].some((c) => c.fg && c.subs.has(sid));
  const attached = (sid) => [...conns].filter((c) => c.subs.has(sid));
  const toAttached = (sid, frame) => attached(sid).forEach((c) => c.push(frame));
  const toAll = (frame) => conns.forEach((c) => c.device && c.push(frame));

  // quiet: 有前台客户端附着; 按设置决定首推方式, 静默推后 quietRepushSec 秒没人答就正常重推一次
  function hubReq(sess, perm) {
    clearTimeout(perm.timer);
    const mode = store.settings.watchPush;
    const isWatched = watched(sess.id);
    const quiet = isWatched && mode !== PUSH_NORMAL;
    // hubSent: Hub 见过这个请求; "不推" 下从没发过 ag_req 的, 答完也不必发 ag_unreq
    if (!(isWatched && mode === PUSH_NONE)) {
      send({ t: "ag_req", card: { ...perm.card, quiet } });
      perm.hubSent = true;
    }
    if (quiet) {
      perm.timer = setTimeout(() => {
        if (perm.done) return;
        send({ t: "ag_req", card: { ...perm.card, quiet: false } });
        perm.hubSent = true;
      }, store.settings.quietRepushSec * 1000);
      perm.timer.unref?.();
    }
  }

  function statsSoon(sess) {
    if (sess.statsTimer) return;
    const wait = Math.max(0, (sess.statsAt ?? 0) + STATS_MS - Date.now());
    sess.statsTimer = setTimeout(() => {
      sess.statsTimer = null;
      sess.statsAt = Date.now();
      toAttached(sess.id, sess.stats.frame(sess.id));
    }, wait);
  }

  function core() {
    return {
      store,
      host: subject,
      record(sess, entry, own) {
        for (const c of attached(sess.id)) {
          // 发起端: id 还原成它自己的, 另带探针 id (pid), 断线重连后它按 pid 在补帧里认回包
          if (own && own.conn === c) c.push({ t: "acp", sid: sess.id, seq: entry.seq, at: entry.at, m: { ...entry.m, id: own.cid }, pid: entry.m.id });
          else c.push({ t: "acp", sid: sess.id, seq: entry.seq, at: entry.at, m: entry.m });
        }
      },
      info(sess) {
        // 等登录、还没进列表的会话不广播
        if (sessions.get(sess.id) !== sess) return;
        toAll({ t: "session", info: publicInfo(sess.info) });
        saveSoon("save");
        indexSoon();
      },
      permReq(sess, perm) {
        toAttached(sess.id, { t: "perm_req", sid: sess.id, rid: perm.rid, card: perm.card });
        hubReq(sess, perm);
      },
      permDone(sess, perm, by, option) {
        toAttached(sess.id, { t: "perm_done", sid: sess.id, rid: perm.rid, by, option });
        if (by !== BY_HUB && perm.hubSent) send({ t: "ag_unreq", sid: sess.id, rid: perm.rid, by });
        sess.answered = sess.answered ?? new Map();
        sess.answered.set(perm.rid, by);
        if (sess.answered.size > ANSWERED_KEEP) sess.answered.delete(sess.answered.keys().next().value);
      },
      stats: statsSoon,
      calib: () => saveSoon(CALIB),
      opts,
      orch: () => ctx.orch,
      cancelMs,
    };
  }

  function instance(id) {
    const inst = store.instances.find((i) => i.id === id);
    if (!inst) throw new Error(`没有这个 Agent 实例: ${id}`);
    return inst;
  }

  async function createSession(p) {
    const inst = instance(p.instance);
    let cwd = String(p.cwd ?? "");
    if (cwd === "~" || cwd.startsWith("~/")) cwd = path.join(os.homedir(), cwd.slice(1));
    if (!path.isAbsolute(cwd) || !fs.statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`目录不存在: ${p.cwd}`);
    // worktree 模式: 先建 worktree, 会话 cwd 指向它; 会话起不来就删掉 (连同新分支)
    const wt = p.worktree ? await worktreeCreate(store.home, cwd, typeof p.worktree === "object" ? p.worktree : {}) : null;
    if (wt) cwd = wt.cwd;
    const id = `s${randomBytes(5).toString("hex")}`;
    const now = Date.now();
    const title = typeof p.title === "string" && p.title.trim() ? p.title.trim() : path.basename(cwd);
    const info = { id, instance: inst.id, agent: inst.name, title, titleAuto: !p.title, cwd, state: ST.starting, created: now, updated: now, pending: 0 };
    if (wt) Object.assign(info, { worktree: wt.worktree, branch: wt.worktree.branch });
    if (typeof p.parent?.sid === "string" && sessions.has(p.parent.sid)) info.parent = { sid: p.parent.sid, agent: String(p.parent.agent ?? "") };
    const sess = new Session(core(), info, store.log(id));
    sessions.set(id, sess);
    try {
      await sess.start(inst, { mode: p.mode, model: p.model, config: p.config });
    } catch (e) {
      sessions.delete(id);
      toAll({ t: "session", info: { ...publicInfo(info), state: ST.closed, deleted: true } });
      persistIndex();
      indexSoon();
      if (e.code === AUTH_REQUIRED) waitAuth(inst.id, sess, e);
      else sess.remove();
      if (wt && e.code !== AUTH_REQUIRED) await worktreeRemove(store.home, wt.worktree, { force: true, deleteBranch: true }).catch(() => {});
      throw e;
    }
    return publicInfo(sess.info);
  }

  // 留着要求登录的那个进程 AUTH_WAIT_MS, 等 agent/authenticate; 同一实例只留最新一个
  function waitAuth(instId, sess, e) {
    const old = authWait.get(instId);
    if (old && old.sess !== sess) dropAuth(instId);
    clearTimeout(old?.timer);
    const timer = setTimeout(() => dropAuth(instId), AUTH_WAIT_MS);
    timer.unref?.();
    authWait.set(instId, { sess, timer });
    e.instance = instId;
    if (sessions.has(sess.id)) e.sid = sess.id;
  }

  function dropAuth(instId) {
    const w = authWait.get(instId);
    if (!w) return;
    clearTimeout(w.timer);
    authWait.delete(instId);
    if (sessions.get(w.sess.id) === w.sess) {
      if (w.sess.live()) w.sess.close();
    } else w.sess.remove();
  }

  async function authenticate(p) {
    const inst = instance(p.instance);
    const methodId = typeof p.methodId === "string" ? p.methodId : "";
    if (!methodId) throw new Error("需要 methodId");
    const w = authWait.get(inst.id);
    const s = typeof p.sid === "string" && p.sid ? sess(p.sid) : w?.sess;
    if (!s?.authWait) return authOnce(inst, methodId);
    const fresh = sessions.get(s.id) !== s;
    try {
      await s.authenticate(methodId);
    } catch (e) {
      // 还在等登录 (方式不对 / 登录失败 / 重试又要求登录): 留着进程; 否则重试失败, 收掉
      if (s.authWait) waitAuth(inst.id, s, e);
      else if (authWait.get(inst.id)?.sess === s) dropAuth(inst.id);
      throw e;
    }
    if (authWait.get(inst.id)?.sess === s) {
      clearTimeout(authWait.get(inst.id).timer);
      authWait.delete(inst.id);
    }
    if (fresh) {
      sessions.set(s.id, s);
      s.set({});
      persistIndex();
    }
    return publicInfo(s.info);
  }

  function sess(sid) {
    const s = sessions.get(sid);
    if (!s) throw new Error(`会话不存在: ${sid}`);
    return s;
  }

  const ctx = {
    store,
    sessions,
    conns,
    terms,
    opts,
    sess,
    instance,
    createSession,
    publicInfo,
    persistIndex,
    toAll,
    indexSoon,
    authenticate,
    async resume(s) {
      const inst = instance(s.info.instance);
      if (s.live() && s.authWait) {
        const e = new AuthRequired("Agent 需要先登录", s.init?.authMethods ?? []);
        waitAuth(inst.id, s, e);
        throw e;
      }
      if (s.live()) return publicInfo(s.info);
      try {
        // 恢复沿用会话自己选过的模型, 模式与其余配置 (推理强度等), 不退回实例缺省
        await s.start(inst, { resume: true, model: s.info.model, mode: s.info.modes?.currentModeId, config: s.info.config });
      } catch (e) {
        if (e.code === AUTH_REQUIRED) waitAuth(inst.id, s, e);
        throw e;
      }
      return publicInfo(s.info);
    },
  };

  ctx.orch = await createOrch(ctx);
  ctx.workflow = wireWorkflow(ctx);
  function attach(conn, f) {
    const s = sess(f.sid);
    conn.subs.add(s.id);
    // since 补帧太多 (或比日志还新, 日志换过): 改发最近窗口并带 reset, 客户端清空重建
    const since = typeof f.since === "number" && f.since <= s.log.seq ? s.log.since(f.since) : null;
    const w = since ?? s.log.window();
    conn.push({ t: "window", sid: s.id, ...w, ...(typeof f.since === "number" && !since ? { reset: true } : {}) });
    // 未决审批整份下发, 客户端整体替换 (断线期间答掉的卡片随之消失)
    conn.push({ t: "perms", sid: s.id, cards: [...s.perms.values()].map((p) => ({ ...p.card, rid: p.rid })) });
    conn.push(s.stats.frame(s.id));
    queueAttach(ctx, conn, s);
    // 有人在前台看着了, 已推出去的请求不必重推; 只在新请求时按 quiet 处理
  }

  function onAuthed(conn, f) {
    switch (f.t) {
      case "attach":
        return attach(conn, f);
      case "detach":
        return conn.subs.delete(f.sid);
      case "term_frame":
        return terms.frame(conn, f.f);
      case "fg":
        conn.fg = !!f.on;
        return;
      case "acp_out":
        return sess(f.sid).fromClient(conn, f.m);
      case "perm": {
        const s = sess(f.sid);
        if (!s.answer(f.rid, f.option ?? null, typeof f.text === "string" ? f.text : "", BY_DESKTOP)) {
          const by = s.answered?.get(f.rid);
          conn.push(by ? { t: "perm_done", sid: s.id, rid: f.rid, by } : { t: "error", code: "perm", msg: `权限请求不存在: ${f.rid}` });
        }
        return;
      }
      case "hx":
        return handleHx(ctx, conn, f);
      default:
        conn.push({ t: "error", code: "frame", msg: `未知帧: ${f.t}` });
    }
  }

  function onSocket(ws) {
    const conn = { ws, device: null, fg: false, subs: new Set(), queue: [], timer: null, nonce: nonce() };
    conn.push = (frame) => {
      conn.queue.push(frame);
      if (!conn.timer) conn.timer = setTimeout(() => flush(conn), BATCH_MS);
    };
    conns.add(conn);
    ws.send(JSON.stringify({ t: "challenge", nonce: conn.nonce, host: subject, pub: store.hostPub }));
    const kill = setTimeout(() => !conn.device && ws.close(4001, "握手超时"), HELLO_TIMEOUT_MS);
    ws.on("close", () => {
      clearTimeout(kill);
      clearTimeout(conn.timer);
      conns.delete(conn);
      terms.drop(conn);
    });
    ws.on("message", (text) => {
      let frames;
      try {
        frames = JSON.parse(text);
      } catch {
        return conn.push({ t: "error", code: "json", msg: "不是 JSON" });
      }
      for (const f of Array.isArray(frames) ? frames : [frames]) {
        if (!conn.device) {
          if (!hello(conn, f)) return;
          continue;
        }
        try {
          onAuthed(conn, f);
        } catch (e) {
          conn.push({ t: "error", code: f.t ?? "frame", msg: e.message, ...(f.id !== undefined ? { id: f.id } : {}) });
        }
      }
    });
  }

  function hello(conn, f) {
    const dev = f?.t === "hello" ? store.devices.find((d) => d.id === f.device) : undefined;
    let ok = false;
    try {
      ok = !!dev && verify(SHA, Buffer.from(conn.nonce), { key: devicePublicKey(dev.pub), ...SIG }, Buffer.from(String(f.sig), "base64url"));
    } catch {}
    if (!ok) {
      conn.ws.send(JSON.stringify({ t: "error", code: "auth", msg: dev ? "签名不对" : "设备未配对" }));
      conn.ws.close(4003, "auth");
      return false;
    }
    conn.device = dev.id;
    conn.fg = f.fg !== false;
    dev.last = Date.now();
    store.save("devices");
    const list = [...sessions.values()].map((s) => publicInfo(s.info)).sort((a, b) => b.updated - a.updated);
    conn.push({ t: "ready", device: dev.id, host: subject, sessions: list, instances: store.instances, settings: store.settings, caps: { git: true, term: terms.enabled, termAttach: terms.enabled, worktree: true, scripts: true, pr: true, issue: true, workflow: true, workflowEdit: true, load: true, preview: true } });
    return true;
  }

  function flush(conn) {
    conn.timer = null;
    const q = conn.queue;
    conn.queue = [];
    if (!q.length || !conn.ws.open) return;
    conn.ws.send(JSON.stringify(q.length === 1 ? q[0] : q));
  }

  const server = await startServer({
    host: bindHost,
    port: wantPort,
    deflate,
    onSocket,
    preview: { target: previewTarget, http: proxyHttp, upgrade: proxyUpgrade },
    routes: {
      "/hello": (_req, url) => {
        const r = { v: AGENT_V, host: subject, pub: store.hostPub, nonce: nonce(), agent: AGENT_NAME };
        // 补充: 带 ?n=<客户端随机串> 时主机用主机私钥签它, 客户端可据此确认对端持有配对时的主机密钥
        const n = url.searchParams.get("n");
        if (n && n.length <= 128) r.nsig = b64u(sign(SHA, Buffer.from(n), { key: store.hostPriv, ...SIG }));
        return r;
      },
    },
  });
  const port = server.address().port;
  previewSelf(port);
  // worktree 自动清理 (设置里开了才删)
  startSweep(ctx);
  console.log(`Agent GUI 直连已监听 ${bindHost}:${port}`);

  function pair(f) {
    const d = f.device ?? {};
    try {
      if (typeof d.id !== "string" || !d.id || d.id.length > 64) throw new Error("设备 id 不对");
      devicePublicKey(d.pub);
      const dev = { id: d.id, name: String(d.name ?? d.id).slice(0, 60), pub: d.pub, added: Date.now() };
      store.devices = store.devices.filter((x) => x.id !== dev.id).concat(dev);
      store.save("devices");
      send({ t: "ag_paired", pid: f.pid, ok: true, device: dev, pub: store.hostPub, routes: routes() });
    } catch (e) {
      send({ t: "ag_paired", pid: f.pid, ok: false, err: e.message });
    }
  }

  // 每个 Hub 转来的答复都回 ag_ack: by=hub 表示生效; 已被别处答了 / Agent 取消了则报实际答复者, Hub 以它为准
  function hubAnswer(f) {
    const s = sessions.get(f.sid);
    let ok = false;
    try {
      ok = !!s?.answer(f.rid, f.option ?? null, typeof f.text === "string" ? f.text : "", BY_HUB);
    } catch (e) {
      console.error(`Hub 答复无效: ${e.message}`);
    }
    const by = ok ? BY_HUB : (s?.answered?.get(f.rid) ?? BY_AGENT);
    if (typeof f.aid === "string" && f.aid) send({ t: "ag_ack", aid: f.aid, sid: f.sid, rid: f.rid, by });
    else if (by !== BY_HUB) send({ t: "ag_unreq", sid: f.sid, rid: f.rid, by });
  }

  return {
    port,
    info: () => ({ port, v: AGENT_V, routes: routes() }),
    handle(f) {
      if (f.t === "ag_pair") return pair(f);
      if (f.t === "ag_answer") return hubAnswer(f);
      // Hub 休眠醒来索引丢了: 立刻重报
      if (f.t === "ag_reindex") return sendIndex();
    },
    // 探针连上 Hub (含重连): 重报索引与所有未答的请求, 重取提示词
    onConnect() {
      sendIndex();
      for (const s of sessions.values()) for (const perm of s.perms.values()) hubReq(s, perm);
      if (hub) return loadPrompts(hub);
    },
    close() {
      // 还没触发的延迟保存 / 索引上报 / 用量帧: 下面同步落盘, 不让它们在退出后 (数据目录可能已删) 再跑
      index.close();
      for (const s of sessions.values()) clearTimeout(s.statsTimer);
      for (const id of [...authWait.keys()]) dropAuth(id);
      ctx.workflow.stop();
      ctx.orch.close();
      for (const s of sessions.values()) if (s.live()) s.close();
      persistIndex();
      store.save(CALIB);
      for (const c of conns) c.ws.close(1001, "探针退出");
      server.close();
    },
    _ctx: ctx,
    _index: index,
  };
}
