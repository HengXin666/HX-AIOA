import assert from "node:assert/strict";
import { test } from "node:test";
import { TERM_MAX_SESSIONS, parseClientFrame } from "@hx-aioa/protocol";
import { Terminals } from "../src/terminal";
import type { Attachment } from "../src/sockets";

// Workers 才有 timingSafeEqual, 测试里补一个
const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean };
subtle.timingSafeEqual ??= (a, b) => Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;

type Sent = Record<string, unknown>;
class FakeWs {
  sent: Sent[] = [];
  constructor(public att: Attachment) {}
  serializeAttachment(a: Attachment) {
    this.att = a;
  }
  deserializeAttachment() {
    return this.att;
  }
  send(text: string) {
    this.sent.push(JSON.parse(text) as Sent);
  }
  take(): Sent[] {
    return this.sent.splice(0);
  }
}

const SUBJECT = "nas";
const probeAtt = (): Attachment => ({ device: "probe-nas", proto: "v1", role: "probe", shell: true, offer: [SUBJECT], host: { subject: SUBJECT, info: { shell: true } } as Attachment["host"] }) as Attachment;
const clientAtt = (device: string, member = false): Attachment => ({ device, proto: "v1", role: "client", ...(member ? { member: true } : {}) }) as Attachment;

function setup() {
  const socks: FakeWs[] = [];
  const t = new Terminals(() => socks as unknown as WebSocket[], () => "secret", async () => {});
  const add = (a: Attachment) => {
    const w = new FakeWs(a);
    socks.push(w);
    return w;
  };
  const remove = (w: FakeWs) => {
    socks.splice(socks.indexOf(w), 1);
    const att = w.att;
    w.att = { ...att, terms: [] };
    t.release(w as unknown as WebSocket, att);
  };
  const ws = (w: FakeWs) => w as unknown as WebSocket;
  const frame = (o: Sent) => {
    const f = parseClientFrame(JSON.stringify(o));
    assert.ok(f, `帧解析失败: ${JSON.stringify(o)}`);
    return f as Parameters<Terminals["route"]>[2];
  };
  const route = (w: FakeWs, o: Sent) => t.route(ws(w), w.att, frame(o));
  const open = async (w: FakeWs, sid: string) => route(w, { t: "term_open", sid, subject: SUBJECT, ticket: (await t.ticket(SUBJECT)).ticket, cols: 80, rows: 24 });
  return { t, add, remove, route, open };
}

test("客户端断开只发 term_detach, 会话在探针侧保留, 新连接凭凭证接回", async () => {
  const { add, remove, route, open } = setup();
  const probe = add(probeAtt());
  const a = add(clientAtt("web-a"));
  await open(a, "s1");
  assert.deepEqual(probe.take(), [{ t: "term_open", sid: "s1", cols: 80, rows: 24 }]);
  await route(probe, { t: "term_ready", sid: "s1", resume: "r1", from: 0 });
  await route(probe, { t: "term", sid: "s1", d: "aGk=", seq: 0 });
  assert.deepEqual(a.take(), [{ t: "term_ready", sid: "s1", resume: "r1", from: 0 }, { t: "term", sid: "s1", d: "aGk=", seq: 0 }]);

  remove(a);
  assert.deepEqual(probe.take(), [{ t: "term_detach", sid: "s1" }]);
  assert.deepEqual(probe.att.terms, ["s1"]);
  // 没有客户端时探针的输出被丢掉 (缓冲在探针)
  await route(probe, { t: "term", sid: "s1", d: "eA==", seq: 2 });

  const b = add(clientAtt("web-b"));
  await route(b, { t: "term_attach", sid: "s1", subject: SUBJECT, resume: "r1", from: 2, cols: 100, rows: 30 });
  assert.deepEqual(probe.take(), [{ t: "term_attach", sid: "s1", resume: "r1", from: 2, cols: 100, rows: 30 }]);
  assert.deepEqual(b.att.terms, ["s1"]);
  await route(b, { t: "term_ack", sid: "s1", seq: 2 });
  assert.deepEqual(probe.take(), [{ t: "term_ack", sid: "s1", seq: 2 }]);

  // 第三台设备接回同一会话: 前一个让位
  const c = add(clientAtt("web-c"));
  await route(c, { t: "term_attach", sid: "s1", subject: SUBJECT, resume: "r2", from: 2 });
  assert.equal(b.take().at(-1)?.t, "term_close");
  assert.deepEqual(b.att.terms, []);
});

test("探针断开: 客户端收到 term_detach 稍后重试; 主机不在时接回也回 detach", async () => {
  const { add, remove, route, open } = setup();
  const probe = add(probeAtt());
  const a = add(clientAtt("web-a"));
  await open(a, "s1");
  remove(probe);
  assert.deepEqual(a.take(), [{ t: "term_detach", sid: "s1", reason: "主机连接断开" }]);
  assert.deepEqual(a.att.terms, []);
  await route(a, { t: "term_attach", sid: "s1", subject: SUBJECT, resume: "r1", from: 0 });
  assert.equal(a.take()[0]?.t, "term_detach");
  // 探针重连: Hub 已忘了 sid, 接回时重新登记, 由探针验凭证
  const p2 = add(probeAtt());
  await route(a, { t: "term_attach", sid: "s1", subject: SUBJECT, resume: "r1", from: 0 });
  assert.equal(p2.take()[0]?.t, "term_attach");
  assert.deepEqual(p2.att.terms, ["s1"]);
});

test("每台最多 TERM_MAX_SESSIONS 个会话, 脱离的也占名额; 探针关掉后释放", async () => {
  const { add, remove, route, open } = setup();
  const probe = add(probeAtt());
  const a = add(clientAtt("web-a"));
  for (let i = 0; i < TERM_MAX_SESSIONS; i++) await open(a, `s${i}`);
  remove(a);
  const b = add(clientAtt("web-b"));
  await open(b, "extra");
  assert.deepEqual(b.take(), [{ t: "term_close", sid: "extra", reason: "这台主机的终端会话已满" }]);
  await route(probe, { t: "term_close", sid: "s0", reason: "断开超过 30 分钟" });
  assert.equal(probe.att.terms?.length, TERM_MAX_SESSIONS - 1);
  await open(b, "extra");
  assert.equal(probe.take().at(-1)?.t, "term_open");
});

test("子号与未接上的连接不能开, 接回或操作终端; 方向不对的帧被丢掉", async () => {
  const { add, route, open } = setup();
  const probe = add(probeAtt());
  const m = add(clientAtt("web-m", true));
  await open(m, "s1");
  await route(m, { t: "term_attach", sid: "s1", subject: SUBJECT, resume: "r", from: 0 });
  assert.deepEqual(m.take().map((f) => f.t), ["term_close", "term_close"]);
  assert.deepEqual(probe.take(), []);
  const a = add(clientAtt("web-a"));
  await route(a, { t: "term", sid: "nope", d: "eA==" });
  assert.equal(a.take()[0]?.reason, "会话不存在");
  await open(a, "s2");
  probe.take();
  // 客户端不能冒充探针发 ready, 探针不能调大小
  await route(a, { t: "term_ready", sid: "s2", resume: "x" });
  await route(probe, { t: "term_resize", sid: "s2", cols: 10, rows: 10 });
  assert.deepEqual(probe.take(), []);
  assert.deepEqual(a.take(), []);
});

test("fs 帧: 只在已接上的会话上转发, 请求只能客户端发, 回包只能探针发", async () => {
  const { add, route, open } = setup();
  const probe = add(probeAtt());
  const a = add(clientAtt("web-a"));
  await route(a, { t: "fs_list", sid: "s1", id: "q1" });
  assert.deepEqual(a.take(), [{ t: "fs_res", sid: "s1", id: "q1", err: "会话不存在" }]);
  await open(a, "s1");
  probe.take();
  await route(a, { t: "fs_list", sid: "s1", id: "q2", path: "~" });
  assert.deepEqual(probe.take(), [{ t: "fs_list", sid: "s1", id: "q2", path: "~" }]);
  await route(probe, { t: "fs_res", sid: "s1", id: "q2", path: "/home/x", entries: [{ n: "a", d: true, s: 0, m: 1 }] });
  assert.deepEqual(a.take(), [{ t: "fs_res", sid: "s1", id: "q2", path: "/home/x", entries: [{ n: "a", s: 0, m: 1, d: true }] }]);
  // 方向: 客户端发 fs_res, 探针发 fs_rm 都不转
  await route(a, { t: "fs_res", sid: "s1", id: "q3" });
  await route(probe, { t: "fs_rm", sid: "s1", id: "q4", path: "/" });
  assert.deepEqual(probe.take(), []);
  assert.deepEqual(a.take(), []);
  // 双向的数据与确认
  await route(a, { t: "fs_data", sid: "s1", id: "u1", off: 0, d: "eA==" });
  await route(probe, { t: "fs_ack", sid: "s1", id: "u1", off: 1 });
  assert.equal(probe.take()[0]?.t, "fs_data");
  assert.equal(a.take()[0]?.t, "fs_ack");
  // 子号即使知道 sid 也不行
  const m = add(clientAtt("web-m", true));
  await route(m, { t: "fs_list", sid: "s1", id: "q5" });
  assert.equal(m.take()[0]?.err, "只有主账号能用终端");
  assert.deepEqual(probe.take(), []);
});

test("fs 帧解析: 路径, 数据长度与目录项数量有上限", () => {
  assert.equal(parseClientFrame(JSON.stringify({ t: "fs_list", sid: "s", id: "" })), null);
  assert.equal(parseClientFrame(JSON.stringify({ t: "fs_rm", sid: "s", id: "i", path: "x".repeat(5000) })), null);
  assert.equal(parseClientFrame(JSON.stringify({ t: "fs_data", sid: "s", id: "i", off: -1, d: "" })), null);
  assert.deepEqual(parseClientFrame(JSON.stringify({ t: "fs_write", sid: "s", id: "i", path: "a", size: 3, fresh: true })), { t: "fs_write", sid: "s", id: "i", path: "a", size: 3, fresh: true });
  assert.deepEqual(parseClientFrame(JSON.stringify({ t: "term_attach", sid: "s", resume: "r", from: 5 })), { t: "term_attach", sid: "s", resume: "r", from: 5 });
  assert.equal(parseClientFrame(JSON.stringify({ t: "term_attach", sid: "s", resume: "", from: 5 })), null);
});

test("客户端连接不断也能主动脱离 (#1301): 探针收到 term_detach 保留会话, 同一连接凭凭证接回", async () => {
  const { add, route, open } = setup();
  const probe = add(probeAtt());
  const a = add(clientAtt("android-link"));
  await open(a, "s1");
  await route(probe, { t: "term_ready", sid: "s1", resume: "r1", from: 0 });
  probe.take();
  a.take();
  await route(a, { t: "term_detach", sid: "s1" });
  assert.deepEqual(probe.take(), [{ t: "term_detach", sid: "s1" }]);
  assert.deepEqual(a.att.terms, []);
  assert.deepEqual(probe.att.terms, ["s1"]);
  await route(probe, { t: "term", sid: "s1", d: "eA==", seq: 2 });
  assert.deepEqual(a.take(), []);
  await route(a, { t: "term_attach", sid: "s1", subject: SUBJECT, resume: "r1", from: 2 });
  assert.deepEqual(probe.take(), [{ t: "term_attach", sid: "s1", resume: "r1", from: 2 }]);
  assert.deepEqual(a.att.terms, ["s1"]);
  // 没接着的会话脱离是空操作
  await route(a, { t: "term_detach", sid: "nope" });
  assert.deepEqual(probe.take(), []);
});
