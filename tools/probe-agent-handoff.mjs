// 会话中途换 Agent (对齐 t3code 的 ProviderSwitch + ContextHandoff): 同一个会话、同一份日志,
// 关掉旧 Agent 进程, 在同一目录起新 Agent; 下一条消息前面带上之前的对话记录, 让新 Agent 接着做
import { M, U, ST, DIR_IN, DIR_OUT, JSONRPC, AUTH_REQUIRED, HANDOFF, REASON_RESUME_FAILED } from "./probe-agent-const.mjs";
import { readyDrain } from "./probe-agent-queue.mjs";
import { ORCH_META } from "./probe-agent-orch.mjs";
// 带给新 Agent 的记录上限 (字符): 超出时丢最早的
const BUDGET = 40_000;
const ONE_MAX = 4_000;
const CUT = "…";

const clip = (s, n) => (s.length > n ? s.slice(0, n) + CUT : s);
const textOf = (blocks) =>
  (Array.isArray(blocks) ? blocks : [])
    .filter((b) => b?.type === "text" && !b._meta?.[HANDOFF.meta])
    .map((b) => b.text)
    .join("\n")
    .trim();

// 从日志取出交接点之前的对话: 用户消息, 插话, Agent 回复, 用过的工具
export function history(entries, untilSeq) {
  const out = [];
  let reply = null;
  const flush = () => {
    if (reply && reply.trim()) out.push(`[Agent]\n${clip(reply.trim(), ONE_MAX)}`);
    reply = null;
  };
  for (const { e } of entries) {
    if (!e || e.seq >= untilSeq) break;
    const m = e.m ?? {};
    if (e.dir === DIR_OUT && m.method === M.prompt) {
      flush();
      const t = textOf(m.params?.prompt);
      // 编排交回的子 Agent 结果不是用户打的字
      const orch = Array.isArray(m.params?.prompt) && m.params.prompt.some((b) => b?._meta?.[ORCH_META]);
      if (t) out.push(`${orch ? "[子 Agent 结果]" : "[用户]"}\n${clip(t, ONE_MAX)}`);
    } else if (e.dir === DIR_OUT && m.method === "_session/steering") {
      const t = textOf(m.params?.prompt);
      if (t) out.push(`[用户插话]\n${clip(t, ONE_MAX)}`);
    } else if (e.dir === DIR_OUT && m.method === HANDOFF.done) {
      flush();
      out.push(m.params?.reason === REASON_RESUME_FAILED ? "[重开] 原会话没能恢复, 开了新会话" : `[切换] 从 ${m.params?.from ?? "?"} 换到 ${m.params?.to ?? "?"}`);
    } else if (e.dir === DIR_IN && m.method === M.update) {
      const u = m.params?.update ?? {};
      if (u.sessionUpdate === U.message && u.content?.type === "text") reply = (reply ?? "") + u.content.text;
      else if (u.sessionUpdate === U.tool && u.title) reply = `${reply ?? ""}\n(用了工具: ${u.title})\n`;
    }
  }
  flush();
  const kept = [];
  let size = 0;
  for (let i = out.length - 1; i >= 0; i--) {
    size += out[i].length;
    if (size > BUDGET) break;
    kept.unshift(out[i]);
  }
  return { text: kept.join("\n\n"), omitted: out.length - kept.length, total: out.length };
}

// 下一条消息前加一块交接上下文 (_meta.hxHandoff, 时间线不显示它); 这条消息成功送到 (handoffDone) 才清掉交接标记, 失败了下一条再带
export function withHandoff(s, blocks) {
  const h = s.info.handoff;
  const { text, omitted, total } = history(s.log.read(0, s.log.size), h.seq);
  if (!total) return blocks;
  const head = [
    h.reason === REASON_RESUME_FAILED
      ? `[HX-AIOA 交接] 之前的 ${h.from} 会话没能恢复, 这是同一个项目目录里的新会话, 请接着做。`
      : `[HX-AIOA 交接] 这段对话之前由 ${h.from} 进行, 现在换成你在同一个项目目录里接着做。`,
    "下面是之前的对话记录, 当作已经发生过的上下文; 不要重复已经完成的工作, 需要时自己去读文件确认现状。",
    omitted ? `(较早的 ${omitted} 条记录已省略)` : "",
    "记录结束后才是用户这次的新消息。",
  ].filter(Boolean);
  return [{ type: "text", text: `${head.join("\n")}\n\n${text}\n\n[记录结束]`, _meta: { [HANDOFF.meta]: true } }, ...blocks];
}

// 带交接记录的那条 prompt 回包了 (没报错): 交接完成
export function handoffDone(s, m) {
  if (m.error) return;
  delete s.info.handoff;
  s.set({});
}

// 网页显示用的目标权限模式 (modeShow: { id, name }), 只认字符串
const showMode = (v) => (v && typeof v.id === "string" ? { mode: v.id, ...(typeof v.name === "string" ? { modeName: v.name } : {}) } : {});

// hx session/switch: { sid, instance, model?, mode?, config?, modeShow? }
// 换的过程 (起新 Agent 约十几到几十秒) 里 info.switching 置位: 这期间发来的消息进探针队列, 换完记下交接标记后再按顺序发出
export async function switchSession(ctx, s, p) {
  const inst = ctx.instance(p.instance);
  if (inst.id === s.info.instance) throw new Error("已经是这个 Agent");
  if (s.turn) throw new Error("这一轮还在进行, 等它结束或先打断再换 Agent");
  if (s.info.switching) throw new Error(`正在换到 ${s.info.switching.to}, 等它换完`);
  const keep = ["instance", "agent", "acpSid", "model", "modes", "models", "caps", "config"];
  const old = Object.fromEntries(keep.map((k) => [k, s.info[k]]));
  const from = old.agent || old.instance;
  // 先置位再关旧进程: 关闭广播的 closed 也带着 switching, 网页不会当成会话结束去恢复
  s.info.switching = { to: inst.name, ...showMode(p.modeShow) };
  if (s.live()) s.close();
  // 先记开始标记: 网页据此把下一份会话回包当新 Agent 的整套选项
  s.record(DIR_OUT, { jsonrpc: JSONRPC, method: HANDOFF.start, params: { from, to: inst.name } });
  Object.assign(s.info, { instance: inst.id, agent: inst.name, acpSid: undefined, model: undefined, modes: undefined, models: undefined, caps: undefined, config: undefined });
  try {
    await s.start(inst, { model: typeof p.model === "string" && p.model ? p.model : undefined, mode: p.mode, config: p.config });
  } catch (e) {
    delete s.info.switching;
    if (e.code === AUTH_REQUIRED) {
      // 新 Agent 要登录: 留着进程等登录卡 (登录后接着建会话), 交接照样挂上
      await ctx.resume(s).catch(() => {});
      markDone(ctx, s, from, inst.name);
      throw e;
    }
    // 新 Agent 起不来: 整套退回原来的 Agent (下次发消息照常恢复), 网页按 failed 标记换回旧选项
    if (s.live()) s.close();
    Object.assign(s.info, old);
    s.record(DIR_OUT, { jsonrpc: JSONRPC, method: HANDOFF.failed, params: { from, to: inst.name, err: e.message } });
    s.set({ state: ST.closed, err: undefined });
    ctx.persistIndex();
    throw e;
  }
  delete s.info.switching;
  markDone(ctx, s, from, inst.name);
  // 交接标记已记下: 换的过程中排进来的消息现在按顺序发 (第一条带上交接记录)
  readyDrain(s);
  return ctx.publicInfo(s.info);
}

// 交接不改标题: 新 Agent 按带了交接记录的第一条消息起的标题 ("… 会话交接") 不用, 已有的标题 (取自首条消息或 Agent 起的) 定下来;
// 还是目录名的照旧等第一条真消息
export function keepTitle(info) {
  if (info.titleAuto && info.titleAuto !== true) info.titleAuto = false;
}

function markDone(ctx, s, from, to) {
  const e = s.record(DIR_OUT, { jsonrpc: JSONRPC, method: HANDOFF.done, params: { from, to } });
  keepTitle(s.info);
  s.set({ handoff: { from, seq: e.seq } });
  ctx.persistIndex();
}
