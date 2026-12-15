import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { MAX_CARD_BYTES, TURN_FOLD_CHARS, parseMsgCard, turnApply, turnFits, turnText, turnTook, type FileRef, type MsgCard, type MsgCardPart, type TurnHead, type TurnStep } from "@hx-aioa/protocol";

// 回合卡 (#704): 协议 turnApply 的排序, 增量, 去重, 定稿与旧卡兼容; 两端截图样例 protocol/fixtures/msg-card/turns.json 由这里生成并核对 (UPDATE_FIXTURES=1 重写)
const FX = new URL("../../protocol/fixtures/msg-card/turns.json", import.meta.url);
const T0 = 1_797_342_337_613;
const HEAD: TurnHead = { title: "调研群晖 DSM, 飞牛 fnOS, Unraid 三家 NAS 的首页布局, 每家一张图, 再画一张对比图并写 300 字结论", who: "ctx:ctx_03a3da606111769f", at: T0 };
const md = (text: string): MsgCardPart => ({ type: "markdown", text });
const file = (id: string, name: string, mime = "image/png", size = 204_373): FileRef => ({ id, name, mime, size });
const img = (id: string, name: string, f?: FileRef): MsgCardPart => ({ type: "media", media: [{ kind: "image", name, id, ...(f ? { file: f, mime: f.mime, size: f.size } : { wait: true }) }] });
const run = (steps: TurnStep[], at = T0): MsgCard => steps.reduce<MsgCard | null>((c, s, i) => turnApply(c, s, HEAD, at + (i + 1) * 20_000), null)!;
const append = (...parts: MsgCardPart[]): TurnStep => ({ op: "append", parts });
const shape = (c: MsgCard) => c.parts.map((p) => (p.type === "markdown" ? p.text.slice(0, 12) : p.type === "media" ? p.media.map((m) => `${m.name}${m.file ? "*" : ""}${m.wait ? "…" : ""}`).join("|") : p.type));

const CONCLUSION =
  "三家的首页代表两种做法。群晖 DSM 7 和飞牛 fnOS 都是 \"网页桌面\": 把浏览器当成一台电脑, 桌面上放应用图标, 点开就是一个应用。差别在于 DSM 走 Windows 路线: 顶栏是任务条, 左上角主菜单打开全屏应用列表, 应用以窗口弹出, 可以同时开好几个叠在一起; 系统状态放在右侧小组件里, 要用户自己打开。飞牛更像手机桌面: 应用图标排成网格, 系统状态, 网络, 硬盘, 存储空间四张卡片默认常驻在右侧, 一进来就看到机器状况。Unraid 7 是另一种做法: 顶部九个横向标签 (Dashboard, Main, Docker, VMs 等), 每个标签整页切换; 首页 Dashboard 就是一张卡片看板, CPU, 阵列, 硬盘温度, 容器全部铺开, 底部还有状态栏显示阵列和校验进度。它的信息最全, 但也最密, 更适合玩家。\n\n对我们的启发有三点。第一, 首页先给状态, 不要让用户点进去才知道出了什么事, 飞牛的常驻状态卡值得照搬, 换成我们的 \"需要我\" 和 Agent 进度。第二, 多窗口桌面不适合我们: 我们的主线是协作和对话, 不是同时开很多个应用。第三, Unraid 的密度是反面例子, 首页卡片要少, 每张只回答一个问题。";
const P1 = file("p1", "nas3-dsm.jpg", "image/jpeg");
const P2 = file("p2", "nas3-fnos.jpg", "image/jpeg");
const P3 = file("p3", "nas3-unraid.jpg", "image/jpeg");
const P4 = file("p4", "nas3-compare.png");

// 样例: 进行中 (首段 + 一张图已到一张还在取), 完成 (多段多图, 长结论折叠, 一组操作, 一个文件), 出错
function scenarios(): { name: string; who: string; quote: string; card: MsgCard }[] {
  const first = append(md("收到, 开始做。三家各配一张实际界面图, 再画一张布局对比的线框图, 最后写一段结论, 做完一起发。"));
  const going = run([first, append(md("群晖 DSM 7 桌面"), img("a1", "nas3-dsm.jpg"), md("飞牛 fnOS 桌面"), img("a2", "nas3-fnos.jpg")), { op: "media", id: "a1", file: P1 }]);
  const done = run([
    first,
    append({ type: "steps", steps: [{ name: "web_search", status: "done", summary: "群晖 DSM 7 桌面 · 8 条结果" }, { name: "browse", status: "done", summary: "kb.synology.cn" }, { name: "generate_image", status: "done", summary: "1 张对比图" }] }),
    append(md("做完了: 三家各一张实际界面图, 加一张布局对比图。一句话结论: 群晖和飞牛把网页做成一台电脑的桌面, Unraid 是传统的后台管理页。"), md(CONCLUSION)),
    append(md("群晖 DSM 7 桌面"), img("a1", "nas3-dsm.jpg", P1), md("飞牛 fnOS 桌面"), img("a2", "nas3-fnos.jpg", P2), md("Unraid 7 首页"), img("a3", "nas3-unraid.jpg", P3)),
    append(md("三家布局对比"), img("a4", "nas3-compare.png", P4), { type: "media", media: [{ kind: "file", name: "NAS 首页调研.pdf", id: "a5", file: file("p9", "NAS 首页调研.pdf", "application/pdf", 1_204_224), mime: "application/pdf", size: 1_204_224 }] }),
    { op: "settle", state: "done" },
  ]);
  const error = run([first, append(md("群晖 DSM 7 桌面"), img("a1", "nas3-dsm.jpg")), { op: "settle", state: "error", note: "网关断开, 后面的内容没取到" }]);
  const who = "产品经理";
  return [
    { name: "going", who, quote: HEAD.title, card: going },
    { name: "done", who, quote: HEAD.title, card: done },
    { name: "error", who, quote: HEAD.title, card: error },
  ];
}

test("回合卡样例: 两端截图用的 turns.json 是 turnApply 的输出 (UPDATE_FIXTURES=1 重写)", () => {
  const want = `${JSON.stringify(scenarios(), null, 2)}\n`;
  if (process.env.UPDATE_FIXTURES) writeFileSync(FX, want);
  assert.equal(readFileSync(FX, "utf8"), want);
});

test("回合卡顺序: 部件按网关顺序接, 每条回复一段正文, 图片跟在它那条后面; 旧卡 (#685, 没有 face) 照样能读", () => {
  const [going, done] = scenarios().map((x) => x.card);
  assert.deepEqual(shape(going!), ["收到, 开始做。三家各配", "群晖 DSM 7 桌面", "nas3-dsm.jpg*", "飞牛 fnOS 桌面", "nas3-fnos.jpg…"]);
  assert.deepEqual(going!.face?.facts, [{ label: "文字", value: "3 段" }, { label: "图片", value: "2 张" }]);
  assert.equal(going!.face?.state.label, "工作中");
  assert.ok(going!.face?.live, "进行中有一行说明");
  assert.equal(done!.state, "done");
  assert.ok(done!.parts.some((p) => p.type === "markdown" && p.fold && p.text.length > TURN_FOLD_CHARS), "长结论默认折叠");
  assert.ok(!done!.parts.some((p) => p.type === "markdown" && p.fold && p.text.length <= TURN_FOLD_CHARS), "短的不折叠");
  assert.deepEqual(done!.face?.facts.map((f) => f.label), ["文字", "图片", "文件", "操作", "用时"]);
  assert.equal(done!.face?.facts.at(-1)?.value, "2 分", "用时按开始到定稿");
  const old = parseMsgCard({ state: "done", parts: [{ type: "markdown", text: "好" }, { type: "media", media: [{ kind: "image", url: "/x.png", name: "x.png" }] }] });
  assert.deepEqual(old, { state: "done", parts: [{ type: "markdown", text: "好" }, { type: "media", media: [{ kind: "image", url: "/x.png", name: "x.png" }] }] }, "旧卡没有 face, 两端退回旧画法");
  assert.deepEqual(parseMsgCard(JSON.parse(JSON.stringify(done))), done, "新卡往返不丢字段");
});

test("回合卡增量: 同一附件只出现一次; 占位按 id 原地换成文件; 定稿后取不到的不再转圈, 状态不回退; 不改入参", () => {
  const a = turnApply(null, append(md("一"), img("x", "x.png"), img("x", "x.png")), HEAD, T0);
  assert.deepEqual(shape(a), ["一", "x.png…"], "同一回合同一附件去重");
  const b = turnApply(a, append(img("x", "x.png"), md("二")), HEAD, T0 + 1);
  assert.deepEqual(shape(b), ["一", "x.png…", "二"], "后续回复里再带同一附件也不重复");
  assert.deepEqual(shape(a), ["一", "x.png…"], "不改入参");
  const c = turnApply(b, { op: "media", id: "x", file: P1 }, HEAD, T0 + 2);
  assert.deepEqual(shape(c), ["一", "x.png*", "二"], "原地换, 位置不动");
  const d = turnApply(turnApply(b, { op: "settle", state: "done" }, HEAD, T0 + 3), append(md("迟到")), HEAD, T0 + 4);
  assert.deepEqual(shape(d), ["一", "x.png", "二", "迟到"], "定稿时占位去掉转圈; 迟到的回复照接");
  assert.equal(d.state, "done", "状态不回退");
  assert.equal(d.face?.at, T0, "开始时间沿用第一次");
  assert.equal(turnText(c), "一\n\n[图片] nas3-dsm.jpg\n\n二", "通知与列表的摘要按顺序");
});

test("回合卡容量: 超长正文切段, 卡超过 64KB 时 turnFits 为假 (调用方另起下一张); 用时写法", () => {
  const big = turnApply(null, append(md("字".repeat(20_000))), HEAD, T0);
  assert.ok(big.parts.length >= 3 && big.parts.every((p) => p.type === "markdown" && p.text.length <= 8000), "超过单段上限切开");
  let c: MsgCard | null = null;
  for (let i = 0; i < 12; i++) c = turnApply(c, append(md("长".repeat(7000))), HEAD, T0);
  assert.ok(JSON.stringify(c).length > MAX_CARD_BYTES && !turnFits(c!));
  assert.deepEqual([turnTook(400), turnTook(159_000), turnTook(3_600_000), turnTook(3_725_000)], ["1 秒", "2 分 39 秒", "1 小时", "1 小时 2 分"]);
});
