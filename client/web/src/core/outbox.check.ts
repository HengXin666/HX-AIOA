// 发件箱附件状态自测 (#416): node --import tsx client/web/src/core/outbox.check.ts (不进应用包)
import type { FileRef, SendFrame } from "@hx-aioa/protocol";
import { FILE_TEXT_PREFIX } from "./constants";
import { Outbox, phaseOf, type OutboxDeps } from "./outbox";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const tick = () => new Promise((r) => setTimeout(r, 0));

type Call = { file: File; channel?: string; progress: (d: number) => void; signal: AbortSignal; ok: (r: FileRef) => void; no: (e: Error) => void };
function rig(online = true) {
  const calls: Call[] = [];
  const sent: Omit<SendFrame, "t" | "cid">[] = [];
  const cids: string[] = [];
  const net = { online };
  let k = 0;
  const deps: OutboxDeps = {
    send: (f, cid = `w${++k}`) => (net.online ? (sent.push(f), cids.push(cid), cid) : null),
    upload: (file, channel, progress, signal) => new Promise((ok, no) => calls.push({ file, channel, progress, signal, ok, no })),
  };
  const box = new Outbox(() => undefined, deps);
  return { box, calls, sent, cids, net };
}
const pic = new File([new Uint8Array(1000)], "截图.png", { type: "image/png" });
const ref = (id: string): FileRef => ({ id, name: pic.name, size: pic.size, mime: pic.type });

{
  const { box, calls, sent } = rig();
  box.sendFile("g1", pic);
  const [p] = box.of("g1");
  ok(p && p.text === FILE_TEXT_PREFIX + "截图.png", "占一条本地消息, 正文 [文件] 名字");
  ok(phaseOf(p!).s === "uploading" && calls[0]!.channel === "g1", "先上传, 带 channel");
  calls[0]!.progress(500);
  const mid = phaseOf(box.of("g1")[0]!);
  ok(mid.s === "uploading" && mid.ratio === 0.5, "进度按字节算");
  calls[0]!.progress(1000);
  ok(phaseOf(box.of("g1")[0]!).s === "uploading", "字节传完但还没拿到引用: 仍是上传中");
  calls[0]!.ok(ref("f_1"));
  await tick();
  ok(sent.length === 1 && sent[0]!.file === "f_1" && sent[0]!.channel === "g1", "传完带文件 id 发消息");
  const after = box.of("g1")[0]!;
  ok(after.cid === "w1" && phaseOf(after).s === "sending", "换成连接的 cid, 等回显");
  box.arrived("w1");
  ok(box.of("g1").length === 0, "回显到了就移除");
  box.clear();
}

{
  const { box, calls, sent } = rig();
  box.sendFile("g1", pic);
  calls[0]!.no(new Error("超过 95 MB 的文件只能分片传到 Drive"));
  await tick();
  const p = box.of("g1")[0]!;
  const ph = phaseOf(p);
  ok(ph.s === "failed" && ph.error?.includes("95 MB"), "失败显示服务端给的原因");
  box.retry(p.cid);
  ok(calls.length === 2 && calls[1]!.file === pic, "重试重新上传同一个文件");
  ok(box.of("g1").length === 1 && phaseOf(box.of("g1")[0]!).s === "uploading", "重试后只剩一条, 回到上传中");
  calls[1]!.ok(ref("f_2"));
  await tick();
  ok(sent.length === 1 && sent[0]!.file === "f_2", "重传成功后才发一次");
  box.clear();
}

{
  const { box, calls, sent } = rig();
  box.sendFile("g1", pic);
  const p = box.of("g1")[0]!;
  box.discard(p.cid);
  ok(calls[0]!.signal.aborted, "取消会中止上传");
  ok(box.of("g1").length === 0, "取消后消息不见");
  calls[0]!.ok(ref("f_3"));
  await tick();
  ok(sent.length === 0, "取消后即使传完也不发");
  box.clear();
}

{
  const { box, calls } = rig(false);
  box.sendFile("memo", pic);
  calls[0]!.ok(ref("f_4"));
  await tick();
  const ph = phaseOf(box.of("memo")[0]!);
  ok(ph.s === "failed" && ph.error?.includes("连接"), "传完但连接断了: 标失败, 可重试");
  box.clear();
}

{
  const { box, sent } = rig();
  box.send("g1", "你好", {});
  ok(sent[0]!.file === undefined && phaseOf(box.of("g1")[0]!).s === "sending", "文字消息照旧");
  box.clear();
}

{
  // 输入框带两张图发送 (#1312): 第一张带正文与 @ 与议题, 后传完的第二张也排在第一张之后发
  const { box, calls, sent } = rig();
  const b = new File([new Uint8Array(10)], "二.png", { type: "image/png" });
  const first = box.sendFile("g1", pic, { text: "看这两张图", mentions: ["user:u2"], topic: 7 });
  box.sendFile("g1", b, { topic: 7 }, first);
  ok(box.of("g1")[0]!.text === "看这两张图" && box.of("g1")[1]!.text === FILE_TEXT_PREFIX + "二.png", "本地占位: 第一张显示那句话, 第二张 [文件] 名字");
  calls[1]!.ok(ref("f_b"));
  await tick();
  ok(sent.length === 0, "第二张先传完也等第一张");
  calls[0]!.ok(ref("f_a"));
  await tick();
  await tick();
  ok(sent.length === 2 && sent[0]!.file === "f_a" && sent[1]!.file === "f_b", "按选的顺序发");
  ok(sent[0]!.body.kind === "text" && sent[0]!.body.text === "看这两张图" && sent[0]!.mentions?.[0] === "user:u2" && sent[0]!.topic === 7, "第一张带正文, @ 与议题");
  ok(sent[1]!.body.kind === "text" && sent[1]!.body.text === FILE_TEXT_PREFIX + "二.png" && !sent[1]!.mentions && sent[1]!.topic === 7, "第二张只带议题");
  box.clear();
}

{
  // #527: 重试沿用原 cid (协议 retryCid), 服务端按 cid 去重, 不会多出一条
  const { box, sent, cids } = rig();
  box.send("g1", "超时的一条", {});
  const cid = box.of("g1")[0]!.cid;
  (box as unknown as { fail: (c: string) => void }).fail(cid);
  ok(phaseOf(box.of("g1")[0]!).s === "failed", "超时标失败");
  box.retry(cid);
  ok(sent.length === 2 && cids[1] === cid && box.of("g1").length === 1 && box.of("g1")[0]!.cid === cid, "文字重试: 原 cid 原地重发, 只一条");
  ok(phaseOf(box.of("g1")[0]!).s === "sending", "重发后回到发送中");
  box.clear();
}

{
  const { box, sent, cids, net } = rig(false);
  box.send("g1", "断网时发的", {});
  const cid = box.of("g1")[0]!.cid;
  net.online = true;
  box.retry(cid);
  ok(sent.length === 1 && cids[0] === cid, "断网失败的重试也用原 cid");
  box.clear();
}

{
  const { box, calls, sent, cids } = rig();
  box.sendFile("g1", pic);
  calls[0]!.ok(ref("f_9"));
  await tick();
  const cid = box.of("g1")[0]!.cid;
  (box as unknown as { fail: (c: string) => void }).fail(cid);
  box.retry(cid);
  ok(calls.length === 1 && sent.length === 2 && sent[1]!.file === "f_9" && cids[1] === cid, "附件传完后失败: 不重传, 原 cid 带原文件重发");
  box.clear();
}

console.log(`outbox.check: ${n} 项通过`);
