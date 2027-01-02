// 连接持有方自测 (#1301): node --import tsx client/web/src/core/link-hub.check.ts (不进应用包)
// 页面都在后台也保持连接, 后台断了照常重连; 回到前台对开着的连接探活, 没回音才重建, 重建带 since
import type { FromHub } from "./link-proto";

type Sock = { url: string; readyState: number; sent: string[]; onopen?: () => void; onclose?: ((e: { code: number }) => void) | null; onmessage?: (e: { data: string }) => void; close(): void; send(s: string): void };
const socks: Sock[] = [];
class FakeWs {
  static OPEN = 1;
  readyState = 0;
  sent: string[] = [];
  onopen?: () => void;
  onclose?: ((e: { code: number }) => void) | null;
  onmessage?: (e: { data: string }) => void;
  constructor(readonly url: string) {
    socks.push(this as unknown as Sock);
  }
  send(s: string) {
    this.sent.push(s);
  }
  close() {
    this.readyState = 3;
  }
}
const g = globalThis as Record<string, unknown>;
g.WebSocket = FakeWs;
g.CloseEvent = class {
  constructor(_t: string, readonly init: { code: number }) {}
  get code() {
    return this.init.code;
  }
};
g.__WEB_BUILD__ = { web: 1 };

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const open = (s: Sock) => {
  s.readyState = 1;
  s.onopen?.();
};

const { LinkHub } = await import("./link-hub");
const states: string[] = [];
const hub = new LinkHub();
hub.add("a", (m: FromHub) => {
  if (m.op === "state") states.push(m.s);
});
const token = { value: "t", exp: Date.now() + 3_600_000 };
hub.receive("a", { op: "hello", id: "a", visible: false, device: "web-x", base: "https://aioa.test/", watch: [], token });
await tick();
ok(socks.length === 1, "页面在后台打开也建连");
open(socks[0]!);
socks[0]!.onmessage?.({ data: JSON.stringify({ t: "ev", ev: { seq: 41 } }) });
// 原地落定的回合卡 (#1463): seq 小, rev 大, 游标按 max(seq, rev); 再来一条 seq 更小的直播帧不回退
socks[0]!.onmessage?.({ data: JSON.stringify({ t: "ev", ev: { seq: 30, rev: 45 } }) });
socks[0]!.onmessage?.({ data: JSON.stringify({ t: "ev", ev: { seq: 30 } }) });

// 后台被边缘回收: 照常退避重连, 重连带 since
socks[0]!.onclose?.({ code: 1006 });
ok(states.at(-1) === "offline", "断了报 offline");
hub.receive("a", { op: "token", token });
await tick(1_700);
ok(socks.length === 2, "页面都在后台, 断线照常重连 (不等切回)");
ok(new URL(socks[1]!.url).searchParams.get("since") === "45", "重连带 since 补发, 游标按 max(seq, rev)");
open(socks[1]!);

// 回到前台: 开着的连接先探活, 期间保持 online
hub.receive("a", { op: "visible", visible: true });
ok(socks[1]!.sent.includes("ping"), "回到前台发 ping 探活");
ok(states.at(-1) === "online", "探活期间不闪 offline");
socks[1]!.onmessage?.({ data: "pong" });
await tick(3_200);
ok(socks.length === 2 && states.at(-1) === "online", "有回音就不重建");

// 再切走切回, 这次连接半死: 3 秒没回音才重建
hub.receive("a", { op: "visible", visible: false });
hub.receive("a", { op: "visible", visible: true });
await tick(3_200);
ok(socks.length === 3, "半死连接探活超时后重建");

// 部署 (#2460, docs/deploy/upgrade.md): Hub 换代码时连接以 1001 断开; 1.5 秒内带最新 since 重连, 不丢令牌;
// 换版途中第一次重连没连上 (1006) 再退避 2 秒, 连上后照常补帧
open(socks[2]!);
socks[2]!.onmessage?.({ data: JSON.stringify({ t: "ev", ev: { seq: 77 } }) });
socks[2]!.onclose?.({ code: 1001 });
await tick(1_600);
ok(socks.length === 4, "部署断开后 1.5 秒内重连");
ok(new URL(socks[3]!.url).searchParams.get("since") === "77" && new URL(socks[3]!.url).searchParams.get("token") === "t", "部署后重连带最新 since, 令牌还在");
socks[3]!.onclose?.({ code: 1006 });
hub.receive("a", { op: "token", token });
await tick(3_100);
ok(socks.length === 5 && new URL(socks[4]!.url).searchParams.get("since") === "77", "换版途中没连上, 退避后再连仍带 since");
open(socks[4]!);
ok(states.at(-1) === "online", "连上后回到 online");
hub.shutdown();
console.log(`link-hub.check: ${n} 条通过`);
