import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyCtxFilter,
  applyCtxFilterAll,
  CTX_DEFAULT_MAX_CHARS,
  CTX_FULL_CHARS,
  CTX_MASK_TEXT,
  ctxFromEnvelope,
  ctxMention,
  ctxTriggered,
  renderCtx,
  renderCtxPacket,
  type CtxFilter,
  type CtxMsg,
  type Envelope,
} from "@hx-aioa/protocol";
import { outOf } from "../src/ctx/view";

// 2026-12-04 00:59 UTC+8
const T0 = Date.UTC(2026, 11, 3, 16, 59);
const MIN = 60_000;
const ROOM = "101";
const SECRET = "密码是 hunter2";

const msg = (seq: number, over: Partial<CtxMsg> = {}): CtxMsg => ({
  seq,
  ts: T0 + (seq - 1) * MIN,
  room: ROOM,
  roomName: "后端开发",
  from: "u1",
  name: "小明",
  kind: "text",
  text: `第 ${seq} 条`,
  ...over,
});
const filter = (rules: CtxFilter["rules"]): CtxFilter => ({ id: "f1", name: "测试", v: 1, rules });

test("drop 与 mask 命中即停, redact 与 alias 叠加且按顺序", () => {
  const f = filter([
    { when: { from: ["u2"] }, do: "alias", as: "路人" },
    { when: { text: "hunter\\d" }, do: "redact", pattern: "hunter\\d", with: "**" },
    { when: { from: ["u3"] }, do: "mask" },
    { when: { from: ["u3", "u4"] }, do: "drop" },
  ]);
  assert.equal(applyCtxFilter(msg(1, { from: "u4" }), f), null);
  const masked = applyCtxFilter(msg(2, { from: "u3", text: "机密", attach: { type: "文件", summary: "a.pdf", handle: "file:x" } }), f);
  assert.equal(masked?.text, CTX_MASK_TEXT);
  assert.equal(masked?.attach, undefined);
  const both = applyCtxFilter(msg(3, { from: "u2", text: SECRET }), f);
  assert.equal(both?.name, "路人");
  assert.equal(both?.text, "密码是 **");
  assert.ok(!JSON.stringify(both).includes("u2"));
  const early = applyCtxFilter(msg(4, { from: "u4" }), filter([{ when: { from: ["u4"] }, do: "mask" }, { when: { kinds: ["text"] }, do: "drop" }]));
  assert.equal(early?.text, CTX_MASK_TEXT);
});

test("引用摘要与合并转发摘要也过滤, 不泄漏", () => {
  const f = filter([
    { when: { from: ["bad"] }, do: "drop" },
    { when: { from: ["shy"] }, do: "mask" },
    { when: {}, do: "redact", pattern: "hunter\\d" },
  ]);
  const quoted = applyCtxFilter(msg(5, { quote: { seq: 1, from: "bad", name: "坏人", text: SECRET } }), f);
  assert.equal(quoted?.quote, undefined);
  const maskedQ = applyCtxFilter(msg(6, { quote: { seq: 2, from: "shy", name: "小红", text: SECRET } }), f);
  assert.equal(maskedQ?.quote?.text, CTX_MASK_TEXT);
  const bundle = applyCtxFilter(
    msg(7, {
      kind: "bundle",
      text: "",
      bundle: {
        count: 3,
        head: [
          { from: "bad", name: "坏人", text: "坏话" },
          { from: "u1", name: "小明", text: SECRET },
          { from: "shy", name: "小红", text: "悄悄话" },
        ],
      },
    }),
    f,
  );
  const dump = JSON.stringify(bundle);
  for (const leak of ["坏话", "hunter2", "悄悄话", "坏人"]) assert.ok(!dump.includes(leak), leak);
  assert.equal(bundle?.bundle?.count, 2);
  const text = renderCtx([quoted!, maskedQ!, bundle!]).text;
  assert.ok(!text.includes("hunter2"));
});

test("按类型与群匹配, 写错的正则当不命中", () => {
  const f = filter([
    { when: { kinds: ["file"], rooms: [ROOM] }, do: "drop" },
    { when: { text: "([" }, do: "drop" },
  ]);
  assert.equal(applyCtxFilter(msg(1, { kind: "image" }), f), null);
  assert.ok(applyCtxFilter(msg(2, { kind: "image", room: "102" }), f));
  assert.ok(applyCtxFilter(msg(3), f));
  assert.equal(applyCtxFilterAll([msg(1, { kind: "file" }), msg(2)], f).length, 1);
});

test("渲染: 群头日期头各一次, 引用摘要, 附件句柄, bot 标记, 同名去重", () => {
  const list = [
    msg(4510, { text: "帮我看下 #230 的 CI 为什么挂了, 日志很长很长" }),
    msg(4512, { from: "u9", name: "恒心", text: "@Codex 你来看看", quote: { seq: 4510, from: "u1", name: "小明", text: "帮我看下 #230 的 CI 为什么挂了, 日志很长很长" } }),
    msg(4513, { from: "u2", name: "小明", kind: "image", text: "", attach: { type: "图片", summary: "ci.png 120KB", handle: "file:f_ab12" } }),
    msg(4514, { from: "u2", name: "小明", kind: "bundle", text: "", bundle: { count: 12, head: [{ from: "u1", name: "小明", text: "build 日志 第一行很长很长很长很长" }] } }),
    msg(4515, { from: "sys", name: "系统", bot: true }),
    msg(4516, { gone: true, text: "撤回的" }),
  ];
  const { text, omitted } = renderCtx(list.map((m, i) => ({ ...m, ts: T0 + i * MIN })));
  const lines = text.split("\n");
  assert.equal(omitted, 0);
  assert.equal(lines[0], "# 后端开发 · 2026-12-04");
  assert.equal(lines.filter((l) => l.startsWith("# ")).length, 1);
  assert.equal(lines[1], "#4510 00:59 小明: 帮我看下 #230 的 CI 为什么挂了, 日志很长很长");
  assert.match(lines[2]!, /^#4512 \d\d:\d\d 恒心 ↩#4510「帮我看下 #230 的 CI 为什么挂了…」: @Codex 你来看看$/);
  assert.match(lines[3]!, /^#4513 \d\d:\d\d 小明#2: \[图片 ci\.png 120KB file:f_ab12\] \(取回: hxaioa ctx file 4513\)$/);
  assert.match(lines[4]!, /^#4514 \d\d:\d\d 小明#2: \[聊天记录 12 条, 首条 "build 日志 第一行很长很长很长很长" bundle:4514\]$/);
  assert.match(lines[5]!, /系统 \[bot\]: /);
  assert.ok(!text.includes("撤回的"));
});

test("渲染: 跨天再写日期头, 单条截断, 总量超出省略最早的并给游标", () => {
  const day2 = msg(3, { ts: T0 + 24 * 60 * MIN, text: "x".repeat(50) });
  const { text } = renderCtx([msg(1), day2], { maxChars: 10 });
  assert.equal(text.split("\n").filter((l) => l.startsWith("# ")).length, 2);
  assert.ok(text.includes(`${"x".repeat(10)}…`));
  const many = Array.from({ length: 20 }, (_, i) => msg(i + 1));
  const r = renderCtx(many, { budget: 200 });
  assert.ok(r.omitted > 0);
  assert.ok(r.text.length <= 200 + 60);
  assert.equal(r.cursor, r.omitted + 1);
  assert.ok(r.text.includes(`续读 anchor=${r.cursor}&before=${r.omitted}`));
  assert.ok(!r.text.includes("#1 "));
});

test("全文 (#872): max_chars=0 不截单条, 触发包的触发消息总是全文, 前文照旧", () => {
  const long = "长".repeat(3000);
  assert.ok(renderCtx([msg(1, { text: long })], { maxChars: CTX_FULL_CHARS }).text.endsWith(long));
  const ctx = msg(2, { text: "前".repeat(800) });
  const p = renderCtxPacket({ trigger: msg(3, { text: long }), chain: [], context: [ctx], cursor: 3 });
  assert.ok(p.includes(long), "触发消息全文");
  assert.ok(p.includes(`${"前".repeat(CTX_DEFAULT_MAX_CHARS)}…`), "前文仍按默认截");
  const q = (v: string) => outOf(new URL(`https://x/api/v1/ctx/messages?max_chars=${v}`)).maxChars;
  assert.equal(q("0"), CTX_FULL_CHARS);
  assert.equal(q("300"), 300);
  assert.equal(q("99999"), 8000);
  assert.equal(q(""), CTX_DEFAULT_MAX_CHARS);
  assert.equal(q("-1"), CTX_DEFAULT_MAX_CHARS);
});

test("触发: 结构化 @ ctx:<id>, 自己发的不算, @全体 不算", () => {
  const id = "ctx_ab";
  assert.ok(ctxTriggered(msg(1, { mentions: [ctxMention(id)] }), id));
  assert.ok(!ctxTriggered(msg(2, { mentions: ["all"] }), id));
  assert.ok(!ctxTriggered(msg(3, { text: "@Codex", mentions: ["u9"] }), id));
  assert.ok(!ctxTriggered(msg(4, { from: ctxMention(id), mentions: [ctxMention(id)] }), id));
  const ev = { source: { id: ctxMention(id) }, mentions: [ctxMention(id)] };
  assert.ok(!ctxTriggered(ev, id));
});

test("Envelope 归一: 人发的不带 bot, 文件与合并转发压成句柄", () => {
  const base = { id: "e1", seq: 9, ts: T0, channel: ROOM, priority: "normal" } as const;
  const user = { ...base, kind: "event", by: "u1", source: { id: "user:u1", name: "小明", type: "user" }, data: { title: "hi", severity: "info" } } as unknown as Envelope;
  const n = ctxFromEnvelope(user)!;
  assert.equal(n.from, "u1");
  assert.equal(n.bot, undefined);
  const file = { ...base, kind: "event", source: { id: "system", name: "系统" }, data: { title: "f", severity: "info", file: { id: "f_1", name: "a.png", size: 2048, mime: "image/png" } } } as unknown as Envelope;
  const f = ctxFromEnvelope(file)!;
  assert.equal(f.kind, "image");
  assert.equal(f.bot, true);
  assert.equal(f.attach?.handle, "file:f_1");
  const p = renderCtxPacket({ trigger: n, chain: [], context: [f], cursor: 9 });
  assert.ok(p.startsWith("cursor=9\n## 触发"));
  assert.ok(p.includes(`[图片 a.png 2KB file:f_1] (取回: hxaioa ctx file ${f.seq})`), "图片与文件行带取回命令 (#1047)");
});
