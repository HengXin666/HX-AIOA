// hxaioa direct: 凭本地密钥直连 BotArk 网关 REST v1 (看人员池, 查额度, 发任务等回复, 听终局事件), 对 CF 零请求; 工作区与额度缓存在本地
import { readFileSync } from "node:fs";
import { KINDS, cacheInfo, cached, clearCache, drop } from "./direct-cache.mjs";
import { DIRECT_FILE, DirectError, ERR_BASE, baseOk, ENV_KEY, EXIT_TIMEOUT, dropCreds, loadCreds, maskKey, needCreds, saveCreds, scrub, trimBase } from "./direct-config.mjs";
import { api, enc, follow, isStale } from "./direct-http.mjs";
import { LOCKED_MARK, groupScope, labelOf, normalizeQuota, normalizeWorkspace, poolLines, poolRows, quotaTargets, quotaText, resolve, targetLocked } from "./direct-ws.mjs";

export const DIRECT_USAGE = `hxaioa direct  直连 BotArk 网关 (不经 CF); 工作区缓存 10 分钟, 额度每账号 5 分钟, --refresh 强制重取
  echo <密钥> | hxaioa direct login <网关地址>   密钥从标准输入或 ${ENV_KEY} 读 (不收命令行参数), 存 direct.json (600) 并试取一次工作区
  hxaioa direct logout                         删本地密钥与缓存
  hxaioa direct pool [--group 名或id] [--quota] [--limit n] [--refresh] [--json]   人员池: 忙, 空闲可派, 本地锁定 (不选), 离线; --quota 只查前 n 个 (默认 10)
  hxaioa direct quota <账号 id|handle|Agent 名> [--refresh] [--json]   单账号额度
  hxaioa direct send <账号 id|handle|Agent 名> <文字|-> [--project 项目id] [--wait 秒] [--json]   发任务; 本地锁定的本地拒发; --wait 等回复落定 (0 有回复, 2 超时)
  hxaioa direct listen [--account 账号] [--timeout 秒]   常驻打印回复落定事件, 一行一条 NDJSON, 去重, 断线退避重连
  hxaioa direct cache [--clear] [--json]       缓存位置, 各项年龄与是否新鲜; --clear 清空
  环境变量 HXAIOA_BOTARK_BASE + ${ENV_KEY} 优先于 direct.json`;

const DEFAULT_LIMIT = 10;
const OPEN_MAX_S = 15;
const STATUS_AUTH = [401, 403];
const S = 1000;
const out = (s) => process.stdout.write(`${typeof s === "string" ? s : JSON.stringify(s, null, 2)}\n`);
const err = (s) => process.stderr.write(`${s}\n`);
const str = (v) => (typeof v === "string" ? v.trim() : "");
const ago = (at) => `${Math.max(0, Math.round((Date.now() - at) / S))} 秒前`;
const seconds = (v, name) => {
  const n = v === undefined ? 0 : Number(v);
  if (!Number.isFinite(n) || n < 0) throw new DirectError(`${name} 要是不小于 0 的秒数`);
  return n;
};

const getWs = (c, refresh) => cached(c, "workspace", "", async () => normalizeWorkspace(await api(c, "GET", "/workspace")), { refresh });
const getQuota = (c, id, refresh) => cached(c, "quota", id, async () => normalizeQuota(await api(c, "GET", `/accounts/${enc(id)}/quota`)), { refresh });

/** 用缓存的工作区跑 fn; 网关回 404 / 403 account_locked_local_only 且工作区来自缓存时, 丢掉缓存重取一次再跑。 */
async function withWs(c, v, fn) {
  const ws = await getWs(c, v.refresh);
  try {
    return await fn(ws.data);
  } catch (e) {
    if (!isStale(e) || !ws.hit) throw e;
    drop(c, "workspace");
    return fn((await getWs(c, true)).data);
  }
}

async function quotas(c, ids, refresh) {
  const got = await Promise.all(
    ids.map((id) =>
      getQuota(c, id, refresh).then(
        (r) => r.data,
        (e) => {
          if (isStale(e)) drop(c, "workspace");
          return { error: e.message };
        },
      ),
    ),
  );
  return Object.fromEntries(ids.map((id, i) => [id, got[i]]));
}

async function createProject(c, accountId) {
  const r = await api(c, "POST", `/accounts/${enc(accountId)}/projects`, {});
  const id = str(r.project?.id) || str(r.id) || str(r.projectId);
  if (!id) throw new DirectError("网关新建项目没返回项目 id");
  return id;
}

/** 先连上事件流再发, 不丢回复; 连不上就不发。返回 { run }: 流的 Promise (失败时 reject), 包一层免得 await 等到流结束。 */
async function openStream(c, signal, onDone, waitS) {
  let opened;
  const open = new Promise((r) => (opened = r));
  const run = follow(c, { signal, onDone, onOpen: () => opened(), onDrop: (m) => err(`${m}, 稍后重连`) }).then(() => {
    if (!signal.aborted) throw new DirectError("事件流结束了");
  });
  run.catch(() => {});
  let timer;
  const late = new Promise((_, rej) => (timer = setTimeout(() => rej(new DirectError("连不上 BotArk 事件流, 没有发送; 不等回复可用 --wait 0")), Math.min(waitS, OPEN_MAX_S) * S)));
  try {
    await Promise.race([open, run, late]);
  } finally {
    clearTimeout(timer);
  }
  return { run };
}

const SUB = {
  async login(v, [base, extra]) {
    if (extra !== undefined) throw new DirectError(`密钥不收命令行参数 (会进 shell 历史); 用 echo <密钥> | hxaioa direct login <网关地址>, 或设 ${ENV_KEY}`);
    if (!/^https?:\/\/[^/]/.test(base ?? "")) throw new DirectError("用法: echo <密钥> | hxaioa direct login <网关地址 https://...>");
    if (!baseOk(trimBase(base))) throw new DirectError(ERR_BASE);
    if (!process.env[ENV_KEY] && process.stdin.isTTY) throw new DirectError(`从标准输入给密钥: echo <密钥> | hxaioa direct login ${base}, 或设 ${ENV_KEY}`);
    const key = String(process.env[ENV_KEY] || readFileSync(0, "utf8")).trim();
    if (!key) throw new DirectError("标准输入里没有密钥");
    const c = { base: trimBase(base), key };
    saveCreds(c.base, key);
    try {
      const ws = (await getWs(c, true)).data;
      out(`已保存 ${DIRECT_FILE} (密钥 ${maskKey(key)}), 网关通了: ${ws.agents.length} 个 Agent, ${ws.accounts.length} 个账号, 工作区已缓存`);
    } catch (e) {
      if (!(e instanceof DirectError) || !STATUS_AUTH.includes(e.status)) throw new DirectError(`已保存 ${DIRECT_FILE}, 但试取工作区失败: ${e.message}`);
      dropCreds();
      throw new DirectError(`网关拒绝了这把密钥, 没有保存: ${e.message}`);
    }
  },
  async logout() {
    const gone = dropCreds();
    out(gone.length ? `已删除 ${gone.join(", ")}` : "本地没有直连密钥与缓存");
    if (loadCreds().key) out(`环境变量 ${ENV_KEY} 还在, 直连命令仍会用它`);
  },
  async pool(v) {
    const c = needCreds();
    const limit = v.limit === undefined ? DEFAULT_LIMIT : Number.parseInt(v.limit, 10);
    if (!Number.isInteger(limit) || limit < 0) throw new DirectError("--limit 要是不小于 0 的整数");
    const ws = await getWs(c, v.refresh);
    const list = poolRows(ws.data, v.group ? groupScope(ws.data, v.group) : null);
    const quota = v.quota ? await quotas(c, quotaTargets(list, limit), v.refresh) : undefined;
    if (v.json) return out({ at: ws.at, cached: ws.hit, agents: list.map((r) => ({ ...r, ...(quota?.[r.accountId] ? { quota: quota[r.accountId] } : {}) })) });
    out(poolLines(list, { quota, age: ws.hit ? `工作区缓存 ${ago(ws.at)}` : "刚从 BotArk 取" }));
  },
  async quota(v, [who]) {
    const c = needCreds();
    const { t, q, locked } = await withWs(c, v, async (ws) => {
      const t = resolve(ws, who);
      return { t, locked: targetLocked(ws, t), q: await getQuota(c, t.account.id, v.refresh) };
    });
    if (v.json) return out({ accountId: t.account.id, handle: t.account.handle, locked, at: q.at, cached: q.hit, quota: q.data });
    out(`${labelOf(t)}: ${quotaText(q.data)}${locked ? ` | ${LOCKED_MARK}` : ""}${q.hit ? ` (缓存 ${ago(q.at)})` : ""}`);
  },
  async send(v, [who, text]) {
    const c = needCreds();
    if (!who || text === undefined) throw new DirectError("用法: hxaioa direct send <账号 id|handle|Agent 名> <文字|-> [--project 项目id] [--wait 秒]");
    const body = text === "-" ? readFileSync(0, "utf8") : text;
    if (!body.trim()) throw new DirectError("正文是空的");
    const wait = seconds(v.wait, "--wait");
    const ctl = new AbortController();
    const early = [];
    let match = null;
    let got;
    const reply = new Promise((r) => (got = r));
    const onDone = (d) => (match?.(d) ? got(d) : early.push(d));
    let stream;
    try {
      const sent = await withWs(c, v, async (ws) => {
        const t = resolve(ws, who);
        if (targetLocked(ws, t)) throw new DirectError(`${labelOf(t)} 是本地锁定账号, 不远程发送 (网关会回 403 account_locked_local_only); 换一个可派的: hxaioa direct pool`);
        if (wait > 0 && !stream) stream = await openStream(c, ctl.signal, onDone, wait);
        const created = !v.project;
        const projectId = v.project || (await createProject(c, t.account.id));
        const r = await api(c, "POST", `/accounts/${enc(t.account.id)}/projects/${enc(projectId)}/messages`, { text: body });
        return { t, created, accountId: t.account.id, projectId, messageId: str(r.messageId) || str(r.message?.id) };
      });
      const info = { accountId: sent.accountId, handle: sent.t.account.handle, projectId: sent.projectId, messageId: sent.messageId };
      if (!wait) return out(v.json ? info : `已发给 ${labelOf(sent.t)}: 项目 ${sent.projectId}, 消息 ${sent.messageId || "(网关没给 id)"}`);
      // 回复按 messageId 认; 本次新建的项目里只有这一问, 项目里落定的 assistant 回复也算
      const sameProject = (d) => d.projectId === sent.projectId && (!d.accountId || d.accountId === sent.accountId);
      match = (d) => (!!sent.messageId && d.messageId === sent.messageId) || sameProject(d);
      const before = early.find((d) => (!!sent.messageId && d.messageId === sent.messageId) || (sent.created && sameProject(d)));
      if (before) got(before);
      let timer;
      const late = new Promise((r) => (timer = setTimeout(() => r(null), wait * S)));
      const d = await Promise.race([reply, late, stream.run.then(() => null)]);
      clearTimeout(timer);
      if (!d) {
        err(`等了 ${wait} 秒没等到回复; 消息 ${sent.messageId} 已发出 (项目 ${sent.projectId}), 接着听: hxaioa direct listen --account ${sent.accountId}`);
        return EXIT_TIMEOUT;
      }
      out(v.json ? { ...info, reply: d } : d.text);
    } finally {
      ctl.abort();
    }
  },
  async listen(v) {
    const c = needCreds();
    const timeout = seconds(v.timeout, "--timeout");
    const t = v.account ? await withWs(c, v, async (ws) => resolve(ws, v.account)) : null;
    const pass = (d) => !t || d.accountId === t.account.id || (!d.accountId && !!t.agent && d.agentId === t.agent.id);
    const ctl = new AbortController();
    const timer = timeout ? setTimeout(() => ctl.abort(), timeout * S) : undefined;
    try {
      await follow(c, { signal: ctl.signal, onDone: (d) => pass(d) && process.stdout.write(`${JSON.stringify({ ...d, at: Date.now() })}\n`), onDrop: (m) => err(`${m}, 稍后重连`) });
    } finally {
      clearTimeout(timer);
    }
  },
  async cache(v) {
    const c = needCreds();
    const info = cacheInfo(c.base);
    if (v.clear) {
      clearCache();
      return out(`已清空 ${info.file}`);
    }
    if (v.json) return out(info);
    const lines = info.rows.map((r) => `  ${r.label}${r.key ? ` ${r.key}` : ""}: ${r.ageS} 秒前, ${r.fresh ? "新鲜" : "过期"} (${r.ttlS / 60} 分钟内复用)`);
    out([`缓存: ${info.file} (网关 ${c.base})`, ...(lines.length ? lines : [info.otherBase ? "  缓存属于别的网关地址, 下次取时整份作废" : "  还没有缓存"]), `  失效: ${Object.values(KINDS).map((k) => `${k.label} ${k.ttlMs / S / 60} 分钟`).join(", ")}; --refresh 强制重取`].join("\n"));
  },
};

export const DIRECT_COMMANDS = Object.keys(SUB);

/** 入口: 自己处理直连的报错 (不走 CF 的换出口 / 换账号重跑), 返回退出码。 */
export async function direct(v, [sub, ...rest]) {
  if (!sub) return out(DIRECT_USAGE);
  if (!SUB[sub]) {
    err(`未知的 direct 子命令: ${sub}\n${DIRECT_USAGE}`);
    return 1;
  }
  try {
    return await SUB[sub](v, rest);
  } catch (e) {
    if (!(e instanceof DirectError)) throw e;
    err(scrub(e.message, loadCreds().key));
    return e.exit;
  }
}
