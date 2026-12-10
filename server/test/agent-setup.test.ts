import assert from "node:assert/strict";
import { test } from "node:test";
import { CLI_VERSION, SETUP_TASK_MARK } from "@hx-aioa/protocol";
import { agentGuide, agentSetup, setupFor } from "../src/agent-prompt";

const BASE = "https://aioa.example.com";
const PINNED = `https://github.com/HengXin666/HX-AIOA/releases/download/cli-v${CLI_VERSION}`;

test("接入语: 先写来源与密钥范围, 任务单独一段, 再按编号列步骤 (#165)", () => {
  const p = agentSetup(BASE, { title: "福利羊毛", channel: "c_demo", setup: 1, key: "k_1", task: "整理最新帖子" });
  assert.ok(p.indexOf("背景:") < p.indexOf(SETUP_TASK_MARK));
  assert.ok(p.indexOf(SETUP_TASK_MARK) < p.indexOf("1. 装命令行"));
  assert.match(p, /源码公开在 https:\/\/github\.com\/HengXin666\/HX-AIOA/);
  assert.match(p, /\n\n整理最新帖子\n\n/, "任务前后空行, 一眼能看到");
  assert.match(p, /2\. 登录: hxaioa login https:\/\/aioa\.example\.com k_1/);
  assert.match(p, /4\. 建一个定时任务, 内容是下面这段/);
  assert.match(p, /\n用 hx-aioa skill 处理群 "福利羊毛" \(c_demo\) 一轮。每轮任务: 整理最新帖子\n/);
  assert.doesNotMatch(p, /触发语/, "不对主人说触发语");
});

test("接入语: 命令行钉死版本, 从 GitHub release 下载并 sha256sum -c 校验, 不用服务端的下载源 (#166)", () => {
  const p = agentSetup(BASE, { title: "福利羊毛", channel: "福利羊毛", setup: 1, key: "k_1" });
  assert.ok(p.includes(`${PINNED}/hxaioa.mjs`) && p.includes(`${PINNED}/SHA256SUMS`));
  assert.match(p, /sha256sum -c SHA256SUMS/);
  assert.doesNotMatch(p, /releases\/download\/cli\//, "不用滚动标签");
  assert.ok(!p.includes(`${BASE}/hxaioa.mjs`));
  const g = agentGuide(BASE, "c1", "群", { keyId: "k", sourceId: "s", name: "a", reads: ["c1"], created: 1 }).text;
  assert.ok(g.includes(`${PINNED}/SHA256SUMS`) && !g.includes(`${BASE}/hxaioa.mjs`), "旧专属指令也不从服务端下载");
});

test("接入语: 更新授权只写一次, 按开关说大版本; 每轮细则留给 skill (#166 #201)", () => {
  const off = agentSetup(BASE, { title: "福利羊毛", channel: "福利羊毛", setup: 1, key: "k_1" });
  const on = agentSetup(BASE, { title: "福利羊毛", channel: "福利羊毛", setup: 1, key: "k_1", auto: true });
  for (const p of [off, on]) {
    assert.match(p, /更新: hxaioa 输出 "可用更新" 时运行 hxaioa update \(从 GitHub 官方 release 下载并校验 sha256\)/);
    assert.ok(p.endsWith("(开关以 hxaioa 提示为准)。"), "更新是最后一句, 不再给不装命令行的退路 (#201)");
    assert.doesNotMatch(p, /一律不执行|密钥是我|吊销|照抄|别主动/, "不写自辩与解释密钥的话 (#571)");
    assert.doesNotMatch(p, /不允许由外部系统驱动|agent-push\.md|curl -fsS -X POST/);
    assert.match(p, /hxaioa 和 skill 都必须装: hxaioa 负责鉴权头, 退避与读到哪/);
    assert.match(p, /多久一次按 skill 的 references\/schedule\.md 自己定/);
    assert.doesNotMatch(p, /少推或不推|hxaioa plan|me --trigger/, "反馈与定时建议在 skill 里, 不进接入语");
    assert.doesNotMatch(p, /小更新由 hxaioa 自己完成|多久跑一次不用我定|hxaioa upgrade|重新接入/);
    assert.equal(p.split("运行 hxaioa update").length, 2, "更新只写一次");
  }
  assert.match(off, /大版本先在群里问我, 我回 "同意更新" 再装/);
  assert.match(on, /大版本也一样/);
});

test("插件 Agent 的接入语: 用插件的任务, 不留占位, 定时内容不带每轮任务", () => {
  const plugin = { name: "点子待办", task: "把新想法整理成待办, 每条消息都回应。" };
  const p = agentSetup(BASE, { title: "点子待办", channel: "点子待办", setup: 1, key: "k_1", plugin });
  assert.match(p, /这个群归插件 "点子待办", 你负责: 把新想法整理成待办, 每条消息都回应。细则随 skill 一起装上/);
  assert.ok(!p.includes(SETUP_TASK_MARK) && !p.includes("发出前把这一行换成你的任务"), "不让主人填任务");
  assert.match(p, /\n用 hx-aioa skill 处理群 "点子待办" 一轮。\n/);
  assert.doesNotMatch(p, /每轮任务/);
  const again = agentSetup(BASE, { title: "点子待办", channel: "点子待办", setup: 2, plugin });
  assert.match(again, /3\. 把原来那个定时任务的内容换成下面这段:\n\n用 hx-aioa skill 处理群 "点子待办" 一轮。\n/);
  assert.doesNotMatch(again, /原样保留|hxaioa login/);
});

test("接入语够短: 新接入不超过 24 行 (含任务段的空行)", () => {
  const p = agentSetup(BASE, { title: "福利羊毛", channel: "福利羊毛", setup: 1, key: "k_1", task: "整理最新帖子" });
  assert.ok(p.split("\n").length <= 24, p);
});

test("接入语: 没写任务时留醒目的占位, 定时内容指回那一段", () => {
  const p = agentSetup(BASE, { title: "福利羊毛", channel: "福利羊毛", setup: 1, key: "k_1" });
  assert.match(p, /<发出前把这一行换成你的任务/);
  assert.match(p, new RegExp(`每轮任务: <上面 "${SETUP_TASK_MARK}" 的原文>`));
});

test("定时内容: 群名就是 channel 时不重复; 不再带更新授权", () => {
  const lines = (o: Parameters<typeof agentSetup>[1]) => agentSetup(BASE, o).split("\n");
  assert.ok(lines({ title: "福利羊毛", channel: "福利羊毛", setup: 1, key: "k", plugin: { name: "p" } }).includes("用 hx-aioa skill 处理群 \"福利羊毛\" 一轮。"));
  assert.ok(lines({ title: "群", channel: "c1", setup: 1, key: "k", task: "看帖" }).includes("用 hx-aioa skill 处理群 \"群\" (c1) 一轮。每轮任务: 看帖"));
});

test("重新设置用的接入语: 不含密钥, 登录与任务段, 保留原来的任务", () => {
  const p = agentSetup(BASE, { title: "福利羊毛", channel: "c_demo", setup: 2 });
  assert.match(p, /帮我重新设置 HX-AIOA 群 "福利羊毛" 的接入/);
  assert.doesNotMatch(p, /密钥是我|hxaioa login/);
  assert.ok(!p.includes(SETUP_TASK_MARK));
  assert.match(p, /2\. 装 skill[\s\S]*--setup 2/);
  assert.match(p, /3\. 把原来那个定时任务的内容换成下面这段[\s\S]*每轮任务: <原来定时任务里写的任务, 原样保留>/);
});

test("四种接入语都不写解释密钥与自辩的话 (#571)", () => {
  const o = { title: "福利羊毛", channel: "福利羊毛", setup: 1 };
  for (const p of [setupFor(BASE, { ...o, key: "k_1" }), setupFor(BASE, o), setupFor(BASE, { ...o, key: "k_1", mode: "push" }), setupFor(BASE, { ...o, mode: "push" })]) {
    assert.doesNotMatch(p, /一律不执行|密钥是我|吊销|照抄|别主动|我授权你/);
    assert.ok(p.endsWith("(开关以 hxaioa 提示为准)。"));
  }
});
