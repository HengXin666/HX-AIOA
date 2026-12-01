// 工作台终端线路自测 (term-link.ts): node --import tsx client/web/src/agentgui/term-link.check.ts (不进应用包)
// 新探针: 原样转 term_* 帧, 断线接回, 离开会话只脱离, 回来凭凭证接回; 旧探针: 翻成 hx term/*, 断开即结束
const store = new Map<string, string>();
const mem = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
// term/session 经 core/link 带进 core/auth, 它们在加载时碰浏览器对象: 给最小的桩
Object.assign(globalThis, {
  window: globalThis,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  localStorage: mem,
  location: { href: "http://x/", origin: "http://x", protocol: "http:", host: "x", hash: "", search: "" },
  document: { visibilityState: "visible", addEventListener: () => undefined, cookie: "" },
  sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
});
const { Emitter } = await import("../core/emitter");
const { AgentTermLink } = await import("./term-link");

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

type Frame = { t: string; sid: string; [k: string]: unknown };
function fakeConn(caps: { term: boolean; termAttach?: boolean }) {
  const sent: Frame[] = [];
  const calls: [string, Record<string, unknown>][] = [];
  const snap = { state: "ready", caps };
  const c = {
    host: "h1",
    sent,
    calls,
    snap,
    changed: new Emitter<void>(),
    term: new Emitter<{ tid: string; d?: string; exit?: string }>(),
    termFrames: new Emitter<Frame>(),
    snapshot: () => snap,
    sendTerm: (f: Frame) => (sent.push(f), true),
    hx: async (m: string, p: Record<string, unknown>) => (calls.push([m, p]), m === "term/open" ? { tid: "t9" } : {}),
    set(state: string) {
      snap.state = state;
      c.changed.emit();
    },
  };
  return c;
}
const b64 = (s: string) => btoa(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);
const tick = () => new Promise((r) => setTimeout(r, 0));

// 新探针
const c = fakeConn({ term: true, termAttach: true });
const link = new AgentTermLink(c as never, "s1");
link.show();
const s = link.open();
const first = c.sent[0];
ok(first?.t === "term_open" && first.asid === "s1" && !("ticket" in first) && first.sid === s.sid, "term_open 带 Agent 会话 id, 不带票据");
c.termFrames.emit({ t: "term_ready", sid: s.sid, resume: "r1", from: 0 });
ok(s.live && s.resume === "r1", "term_ready 后在线");
const out: string[] = [];
s.output.on((b) => out.push(dec(b)));
c.termFrames.emit({ t: "term", sid: s.sid, d: b64("hi"), seq: 0 });
c.termFrames.emit({ t: "term", sid: s.sid, d: b64("hi"), seq: 0 });
ok(out.join("") === "hi", "按序号去重");
c.termFrames.emit({ t: "term", sid: "other", d: b64("x"), seq: 0 });
ok(out.join("") === "hi", "别的 sid 不串");
s.input("ls\r");
ok(c.sent.at(-1)?.t === "term" && c.sent.at(-1)?.d === b64("ls\r"), "输入原样发出");
c.set("retry");
ok(s.status === "reconnecting", "直连断开显示重连中, 不关");
c.sent.length = 0;
c.set("ready");
await new Promise((r) => setTimeout(r, 1100));
const at = c.sent.find((f) => f.t === "term_attach");
ok(at?.resume === "r1" && at.from === 2, "连回后凭凭证从已收到的序号接回");
c.termFrames.emit({ t: "term_ready", sid: s.sid, resume: "r2", from: 2 });
ok(s.live, "接回后在线");
c.sent.length = 0;
link.dispose();
ok(c.sent.some((f) => f.t === "term_detach" && f.sid === s.sid), "离开会话只脱离");
ok(JSON.parse(store.get("aioa.ag.terms.h1.s1") ?? "[]")[0]?.resume === "r2", "记下恢复凭证");
c.sent.length = 0;
const back = new AgentTermLink(c as never, "s1");
ok(c.sent.length === 0, "抽屉打开前不接回");
back.show();
const again = back.sessions()[0];
ok(again?.sid === s.sid && c.sent[0]?.t === "term_attach" && c.sent[0].from === 0, "回来后从 0 接回同一个 shell");
c.termFrames.emit({ t: "term_close", sid: s.sid, reason: "会话已结束或凭证无效" });
ok(back.sessions().length === 0 && !store.has("aioa.ag.terms.h1.s1"), "接不回的旧标签悄悄去掉");
const t2 = back.open();
c.termFrames.emit({ t: "term_ready", sid: t2.sid, resume: "r3", from: 0 });
back.close(t2);
ok(c.sent.at(-1)?.t === "term_close" && back.sessions().length === 0 && !store.has("aioa.ag.terms.h1.s1"), "关标签结束 shell, 不再记");
back.dispose();

// 旧探针
const o = fakeConn({ term: true });
const old = new AgentTermLink(o as never, "s2");
old.show();
const os = old.open();
await tick();
ok(o.calls[0]?.[0] === "term/open" && o.calls[0][1].sid === "s2" && os.live, "旧探针: hx term/open 后在线");
const got: string[] = [];
os.output.on((b) => got.push(dec(b)));
o.term.emit({ tid: "t9", d: b64("ok") });
ok(got.join("") === "ok", "旧探针: 输出按 tid 回到会话");
os.input("x");
await tick();
ok(o.calls.at(-1)?.[0] === "term/write" && o.calls.at(-1)?.[1].tid === "t9", "旧探针: 输入走 term/write");
o.set("retry");
ok(os.status === "closed", "旧探针: 断开即结束");
old.dispose();
ok(!store.has("aioa.ag.terms.h1.s2"), "旧探针不记凭证");

console.log(`term-link: ${n} 项通过`);
export {};
