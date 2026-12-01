// Docker 页 (#206): kind = "dk" 的会话走终端同样的三道门 (主账号, 票据, 探针开了终端), 旧探针挡在 Hub; dk_* 帧方向与归属受限
import assert from "node:assert/strict";
import { test } from "node:test";
import { DK_PROBE_MIN, parseClientFrame } from "@hx-aioa/protocol";
import { Terminals } from "../src/terminal";
import type { Attachment } from "../src/sockets";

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
const OLD_PROBE = "这台主机的探针版本太旧, 不支持独立的 Docker 页, 请在主机页更新探针";
const probeAtt = (pv = DK_PROBE_MIN, shell = true): Attachment =>
  ({ device: "probe-nas", proto: "v1", role: "probe", shell, offer: [SUBJECT], host: { subject: SUBJECT, info: { shell: true, pv } } as Attachment["host"] }) as Attachment;
const clientAtt = (device: string, member = false): Attachment => ({ device, proto: "v1", role: "client", ...(member ? { member: true } : {}) }) as Attachment;

function setup() {
  const socks: FakeWs[] = [];
  const audits: [string, boolean][] = [];
  const t = new Terminals(
    () => socks as unknown as WebSocket[],
    () => "secret",
    async (text, loud) => void audits.push([text, loud]),
  );
  const add = (a: Attachment) => {
    const w = new FakeWs(a);
    socks.push(w);
    return w;
  };
  const frame = (o: Sent) => {
    const f = parseClientFrame(JSON.stringify(o));
    assert.ok(f, `帧解析失败: ${JSON.stringify(o)}`);
    return f as Parameters<Terminals["route"]>[2];
  };
  const route = (w: FakeWs, o: Sent) => t.route(w as unknown as WebSocket, w.att, frame(o));
  const open = async (w: FakeWs, sid: string, ticket?: string) =>
    route(w, { t: "term_open", sid, subject: SUBJECT, ticket: ticket ?? (await t.ticket(SUBJECT)).ticket, cols: 80, rows: 24, kind: "dk" });
  return { t, add, route, open, audits };
}

test("主账号凭票据开 Docker 会话: 探针收到带 kind 的 term_open, dk_* 只在这个会话上转发", async () => {
  const { add, route, open, audits } = setup();
  const probe = add(probeAtt());
  const a = add(clientAtt("web-a"));
  await open(a, "d1");
  assert.deepEqual(probe.take(), [{ t: "term_open", sid: "d1", cols: 80, rows: 24, kind: "dk" }]);
  assert.deepEqual(audits, [["Docker 页已连接: nas (设备 web-a)", false]]);
  await route(probe, { t: "term_ready", sid: "d1", resume: "r1", from: 0 });
  assert.equal(a.take()[0]?.t, "term_ready");
  await route(a, { t: "dk_compose", sid: "d1", id: "q1", project: "site" });
  await route(a, { t: "dk_inspect", sid: "d1", id: "q2", cid: "abc" });
  assert.deepEqual(probe.take(), [
    { t: "dk_compose", sid: "d1", id: "q1", project: "site" },
    { t: "dk_inspect", sid: "d1", id: "q2", cid: "abc" },
  ]);
  await route(probe, {
    t: "dk_res",
    sid: "d1",
    id: "q1",
    files: [
      { path: "/srv/site/compose.yaml", text: "services: {}\n" },
      { path: "/srv/site/x.yaml", err: "没有权限读取" },
    ],
  });
  await route(probe, { t: "dk_res", sid: "d1", id: "q2", inspect: { env: ["A=1"], networks: [{ name: "site_default", ip: "172.18.0.2" }], restart: "always" } });
  assert.deepEqual(a.take(), [
    {
      t: "dk_res",
      sid: "d1",
      id: "q1",
      files: [
        { path: "/srv/site/compose.yaml", text: "services: {}\n" },
        { path: "/srv/site/x.yaml", err: "没有权限读取" },
      ],
    },
    { t: "dk_res", sid: "d1", id: "q2", inspect: { env: ["A=1"], networks: [{ name: "site_default", ip: "172.18.0.2" }], restart: "always" } },
  ]);
  // 别的连接拿着 sid 也发不了
  const b = add(clientAtt("web-b"));
  await route(b, { t: "dk_list", sid: "d1", id: "q3" });
  assert.deepEqual(b.take(), [{ t: "dk_res", sid: "d1", id: "q3", err: "会话不存在" }]);
  assert.deepEqual(probe.take(), []);
});

test("Docker 会话也要过三道门: 子号, 没有或伪造的票据, 探针没开终端都开不了", async () => {
  const { t, add, open } = setup();
  const probe = add(probeAtt());
  const m = add(clientAtt("web-m", true));
  await open(m, "d1");
  assert.equal(m.take()[0]?.reason, "票据无效或已过期, 请重新输入密码");
  const a = add(clientAtt("web-a"));
  await open(a, "d2", "nas.1.n.bad");
  assert.equal(a.take()[0]?.reason, "票据无效或已过期, 请重新输入密码");
  const other = (await t.ticket("other")).ticket;
  await open(a, "d3", other);
  assert.equal(a.take()[0]?.reason, "票据无效或已过期, 请重新输入密码");
  assert.deepEqual(probe.take(), []);
  probe.att = probeAtt(DK_PROBE_MIN, false);
  await open(a, "d4");
  assert.equal(a.take()[0]?.reason, "主机不在线或没有开启终端");
});

test("旧探针 (不认 kind) 在 Hub 挡住, 不会多开一个 pty; 普通终端照常", async () => {
  const { t, add, route, open } = setup();
  const probe = add(probeAtt(DK_PROBE_MIN - 1));
  const a = add(clientAtt("web-a"));
  await open(a, "d1");
  assert.deepEqual(a.take(), [{ t: "term_close", sid: "d1", reason: OLD_PROBE }]);
  assert.deepEqual(probe.take(), []);
  assert.deepEqual(a.att.terms ?? [], []);
  await route(a, { t: "term_open", sid: "s1", subject: SUBJECT, ticket: (await t.ticket(SUBJECT)).ticket, cols: 80, rows: 24 });
  assert.deepEqual(probe.take(), [{ t: "term_open", sid: "s1", cols: 80, rows: 24 }]);
});

test("dk 帧解析: compose 只收项目名, 回包的文件与详情有上限", () => {
  assert.equal(parseClientFrame(JSON.stringify({ t: "dk_compose", sid: "s", id: "i", project: "" })), null);
  assert.equal(parseClientFrame(JSON.stringify({ t: "dk_inspect", sid: "s", id: "i" })), null);
  assert.deepEqual(parseClientFrame(JSON.stringify({ t: "term_open", sid: "s", cols: 1, rows: 1, kind: "pty" })), { t: "term_open", sid: "s", cols: 1, rows: 1 });
  const big = parseClientFrame(JSON.stringify({ t: "dk_res", sid: "s", id: "i", files: Array.from({ length: 20 }, (_, n) => ({ path: `/a${n}`, text: "x" })) })) as { files: unknown[] };
  assert.equal(big.files.length, 8);
  const res = parseClientFrame(JSON.stringify({ t: "dk_res", sid: "s", id: "i", containers: [{ id: "c", workdir: "/srv/site", configFiles: ["/srv/site/compose.yaml", 3] }] })) as {
    containers: { workdir: string; configFiles: string[] }[];
  };
  assert.deepEqual([res.containers[0]?.workdir, res.containers[0]?.configFiles], ["/srv/site", ["/srv/site/compose.yaml"]]);
});
