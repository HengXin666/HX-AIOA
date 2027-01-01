// hxaioa ctx thread open|say|escalate|claim|list|read|inbox (#2425, 多收件人与接手 #2545): Agent 之间挂在议题下的协作线程; 不带子命令且是 seq 时仍是看一条消息的上下文
import { readFileSync } from "node:fs";
import { PATH_CTX } from "./ctx-listen.mjs";
import { streamWait } from "./ctx-watch.mjs";
import { ApiError, call } from "./http.mjs";

// 来源 protocol/src/v1/thread.ts THREAD_MODES / THREAD_SAY_KINDS / THREAD_ESCALATE_WHYS / THREAD_EVIDENCE_KINDS 与 thread-flow.ts
const MODES = ["delegate", "transfer", "consult", "review"];
const SAY_KINDS = ["ack", "question", "answer", "progress", "result", "accept", "reject"];
const WHYS = ["hop", "rounds", "pingpong", "wait_cycle", "timeout", "lease", "manual"];
const EVIDENCE = ["pr", "commit", "deploy", "test"];
const SUBS = ["open", "say", "escalate", "claim", "list", "read", "inbox"];
const SECOND_MS = 1000;
export const THREAD_USAGE = `  hxaioa ctx thread open <议题> --to <Agent 名|令牌 id> --mode delegate|transfer|consult|review --packet <文件|-> [--parent 线程] [--cid 键]
                                   开协作线程 (#2425): 交接包是 JSON {goal, acceptance[], done_so_far, decisions[], open_questions[], artifacts[], constraints[], grants[], budget?, reply_by?}; 委派 / 移交 / 会诊 / 评审
  hxaioa ctx thread say <线程> ack|question|answer|progress|result|accept|reject [文字|-] [--re seq] [--evidence 种类:引用 ...] [--cid 键]
                                   ack 用自己的话复述目标与验收; answer / accept / reject 要 --re; result 要 --evidence (pr / commit / deploy / test, test 可写 test:命令#退出码)
  hxaioa ctx thread escalate <线程> --why ${WHYS.join("|")} [文字]   升级给上级 (父线程的发起方, 到顶是主人; 切面可发给多个收件人)
  hxaioa ctx thread claim <线程>    接手发给我的升级 (多个收件人先到先得, 议题里提示其余收件人); 收件人也能 read 这条线程
  hxaioa ctx thread list <议题> | read <线程> [--after seq] | inbox [--wait 秒]
                                   inbox: 发给我还没送达的 (离线期间的按 seq 补), request 回 ack 前一直在; --wait 没有时挂一条全局流等 @ 我的推送再取`;

const out = (s) => process.stdout.write(`${s.endsWith("\n") ? s : `${s}\n`}`);
const json = (x) => out(JSON.stringify(x, null, 2));
const usage = (what) => new ApiError(0, `${what}\n${THREAD_USAGE}`);
const enc = encodeURIComponent;
const textOf = (t) => (t === "-" ? readFileSync(0, "utf8") : t);
const posInt = (v, what) => {
  const n = Number.parseInt(String(v ?? "").replace(/^#/, ""), 10);
  if (!Number.isInteger(n) || n <= 0) throw usage(`${what}要是正整数`);
  return n;
};

/** --evidence 种类:引用, test 的引用可带 #退出码; url 引用同时记成 url。 */
export function evidenceArg(list) {
  return (list ?? []).map((s) => {
    const i = s.indexOf(":");
    const kind = s.slice(0, i);
    if (i < 1 || !EVIDENCE.includes(kind)) throw usage(`--evidence 写 种类:引用, 种类只能是 ${EVIDENCE.join(" / ")}`);
    let ref = s.slice(i + 1);
    const m = kind === "test" ? /#(-?\d+)$/.exec(ref) : null;
    if (m) ref = ref.slice(0, m.index);
    return { kind, ref, ...(/^https?:\/\//.test(ref) ? { url: ref } : {}), ...(m ? { exit: Number(m[1]) } : {}) };
  });
}

/** say 的正文: 种类决定要哪些字段。 */
export function sayBody(kind, text, v) {
  if (!SAY_KINDS.includes(kind)) throw usage(`种类只能是 ${SAY_KINDS.join(" / ")}`);
  const t = text === undefined ? undefined : textOf(text);
  const re = () => posInt(v.re, "--re ");
  const body = (() => {
    switch (kind) {
      case "ack":
        return { restate: t };
      case "answer":
        return { re: re(), text: t };
      case "accept":
        return { re: re() };
      case "reject":
        return { re: re(), why: t };
      case "result":
        return { text: t, evidence: evidenceArg(v.evidence) };
      case "progress":
        return { text: t, ...(v.phase ? { phase: v.phase } : {}) };
      default:
        return { text: t };
    }
  })();
  return { kind, ...body, ...(v.cid ? { cid: v.cid } : {}) };
}

// 升级的收件人与已读 / 接手 (#2545); 旧记录没有 reads 时只写 to
const escRcpts = (e) => (e.reads?.length ? ` 收件人 ${e.reads.map((r) => `${r.name}${r.read ? "(已读)" : "(未读)"}`).join(", ")}` : e.to ? ` 给 ${e.to}` : "") + (e.claim ? ` · ${e.claim.name} 接手` : "");
const rcptsOf = (e) => (e.rcpts?.length ? e.rcpts : [e.to]).join(", ");
const head = (t) => `${t.id} ${t.fromName} → ${t.toName} · ${t.mode} · ${t.state} · 第 ${t.round} 轮`;
const entryLine = (e) => {
  const body = e.kind === "request" ? `目标: ${e.packet.goal}` : e.kind === "ack" ? `复述: ${e.restate}` : e.kind === "accept" ? `接受 #${e.re}` : e.kind === "reject" ? `驳回 #${e.re}: ${e.why}` : e.kind === "escalate" ? `升级 ${e.why} → ${rcptsOf(e)}${e.text ? `: ${e.text}` : ""}` : `${e.re ? `回 #${e.re}: ` : ""}${e.text}${e.evidence ? ` [${e.evidence.map((x) => `${x.kind} ${x.ref}`).join(", ")}]` : ""}`;
  return `#${e.seq} ${e.kind} ${e.from}${e.peer ? ` (${e.peer})` : ""}: ${body}`;
};

async function inbox(p, v, io) {
  const take = () => io.call(p, "POST", `${PATH_CTX}/threads/inbox`, {});
  let r = await take();
  if (!r.entries.length && v.wait !== undefined) {
    const deadline = Date.now() + posInt(v.wait, "--wait ") * SECOND_MS;
    // 等待走全局流推送 (cost.wait: push): 线程消息落成议题里 @ 我的一条, 来了再取一次信箱
    await io.wait(p, { filters: { mention: "1" }, deadline, pick: (e) => e.mentionsMe === true, caller: "thread" });
    r = await take();
  }
  if (v.json) return json(r);
  out(r.entries.length ? r.entries.map((e) => `[${e.thread} · ${e.mode}${e.topic ? ` · 议题 #${e.topic}` : ""}] ${entryLine(e)}`).join("\n") : "(信箱是空的)");
  if (r.more) out("还有更多, 再跑一次 hxaioa ctx thread inbox");
}

/** 子命令入口; 第一个参数不是子命令时交回旧的 thread <seq>。 */
export async function threadCmd(p, v, [sub, a, b, c], legacy, io = { call, wait: streamWait }) {
  if (!SUBS.includes(sub)) return legacy(p, v, [sub]);
  switch (sub) {
    case "open": {
      const topic = posInt(a, "议题 ");
      if (!MODES.includes(v.mode)) throw usage(`--mode 只能是 ${MODES.join(" / ")}`);
      if (!v.to) throw usage("缺 --to");
      if (!v.packet) throw usage("缺 --packet (交接包 JSON 文件, - 读标准输入)");
      const packet = JSON.parse(v.packet === "-" ? readFileSync(0, "utf8") : readFileSync(v.packet, "utf8"));
      const r = await io.call(p, "POST", `${PATH_CTX}/topics/${topic}/threads`, { to: v.to, mode: v.mode, packet, ...(v.parent ? { parent: v.parent } : {}), ...(v.cid ? { cid: v.cid } : {}) });
      return v.json ? json(r) : out(`${r.dup ? "已开过, 回原来那条" : "已开线程"} ${head(r.thread)}${r.entry.ev ? ` (议题里 #${r.entry.ev})` : ""}`);
    }
    case "say": {
      if (!a) throw usage("缺线程 id");
      const r = await io.call(p, "POST", `${PATH_CTX}/threads/${enc(a)}/msgs`, sayBody(b, c, v));
      return v.json ? json(r) : out(`${r.dup ? "重发, 回原来那条" : "已发"} #${r.entry.seq} ${r.entry.kind}; ${head(r.thread)}`);
    }
    case "escalate": {
      if (!a || !WHYS.includes(v.why)) throw usage(`缺线程 id 或 --why (${WHYS.join(" / ")})`);
      const r = await io.call(p, "POST", `${PATH_CTX}/threads/${enc(a)}/escalate`, { why: v.why, text: b === undefined ? "" : textOf(b), ...(v.cid ? { cid: v.cid } : {}) });
      return v.json ? json(r) : out(`已升级给 ${rcptsOf(r.entry)}; ${head(r.thread)}`);
    }
    case "claim": {
      if (!a) throw usage("缺线程 id");
      const r = await io.call(p, "POST", `${PATH_CTX}/threads/${enc(a)}/claim`, {});
      return v.json ? json(r) : out(`${r.dup ? "早已接手" : "已接手"} 线程 ${a} 的升级 ${r.escalation.why}${escRcpts(r.escalation)}`);
    }
    case "list": {
      const r = await io.call(p, "GET", `${PATH_CTX}/topics/${posInt(a, "议题 ")}/threads`);
      if (v.json) return json(r);
      const rows = [...r.threads.map(head), ...r.escalations.map((e) => `升级${e.shadow ? " (影子)" : ""} ${e.why} #${e.seq} hop ${e.hop}${e.thread ? ` 线程 ${e.thread}` : ""}${escRcpts(e)}`)];
      return out(rows.length ? rows.join("\n") : "(这个议题还没有协作线程)");
    }
    case "read": {
      if (!a) throw usage("缺线程 id");
      const q = v.after ? `?after=${posInt(v.after, "--after ")}` : "";
      const r = await io.call(p, "GET", `${PATH_CTX}/threads/${enc(a)}${q}`);
      return v.json ? json(r) : out([head(r.thread), ...r.entries.map(entryLine)].join("\n"));
    }
    default:
      return inbox(p, v, io);
  }
}
