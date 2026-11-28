import assert from "node:assert/strict";
import { test } from "node:test";
import { SETUP_TASK_MARK, type ChatAgent } from "@hx-aioa/protocol";
import { agentPush, setupFor } from "../src/agent-push-prompt";
import { agentSetup } from "../src/agent-prompt";
import { notePushed } from "../src/agent-sync";
import { CHAT_ROUTES } from "../src/api-chats";
import { ChatStore } from "../src/chat-store";
import type { Core, Principal } from "../src/core";
import { memSql } from "./sql";

// 仅推送接法 (#168): 接入语, 完整接入语的兜底, 新建时存接法, 第一次推送算接入
const BASE = "https://aioa.example.com";
const CH = "c_demo";
const DOC = "https://github.com/HengXin666/HX-AIOA/blob/main/docs/agent-push.md";
const opts = { title: "福利羊毛", channel: CH, setup: 1, key: "k_1", mode: "push" as const };

test("仅推送接入语: 同样的开头与任务段, 不装东西, 有带地址和密钥的 curl 与限制", () => {
  const p = agentPush(BASE, { ...opts, task: "整理最新帖子" });
  assert.ok(p.startsWith('帮我接入 HX-AIOA 群 "福利羊毛"。'));
  assert.match(p, /背景: HX-AIOA 是我自己部署的消息聚合 App \(服务地址 https:\/\/aioa\.example\.com, 源码公开在 https:\/\/github\.com\/HengXin666\/HX-AIOA\)/);
  assert.ok(p.indexOf("背景:") < p.indexOf(SETUP_TASK_MARK) && p.indexOf(SETUP_TASK_MARK) < p.indexOf("curl"));
  assert.match(p, /\n\n整理最新帖子\n\n/);
  assert.doesNotMatch(p, /hxaioa|skill install|login|Node 22|sha256/, "不装命令行, 不登录, 不装 skill");
  assert.ok(p.includes(`curl -fsS -X POST ${BASE}/api/v1/messages -H "Authorization: Bearer k_1" -H "Content-Type: application/json"`));
  assert.match(p, /用你自己的定时任务跑上面 "要你做的事"/);
  assert.match(p, /\{"text":"内容"\}/);
  assert.match(p, /没有新结果就不推。记下推过什么/);
  assert.match(p, /限制: 不读也不回群里的消息, 没有自动更新, 没有动态定时/);
  assert.match(p, /以后要改任务, 我直接改你那边的定时任务/);
  assert.ok(p.includes(DOC));
  assert.doesNotMatch(p, /"feed"/, "聊天群不给 feed 格式");
});

test("仅推送接入语: 信息流群发 feed, 每条带 at, kind 只用 feed-tags 的 id", () => {
  const p = agentPush(BASE, { ...opts, view: "feed" });
  assert.match(p, /\{"feed":\{"source":"<来源名>","items":\[\{"id":"<帖子 id>"[^\n]*"at":"/);
  assert.match(p, /每条都带 at \(原帖发布时间/);
  assert.ok(p.includes(`curl -fsS ${BASE}/api/v1/chat-agent/feed-tags -H "Authorization: Bearer k_1"`));
  assert.match(p, /拿不准就不写/);
  assert.match(p, /<发出前把这一行换成你的任务/, "没写任务时留占位");
});

test("仅推送接入语: 重新设置用的不含密钥与任务段, 按 mode 分派", () => {
  const p = setupFor(BASE, { title: "福利羊毛", channel: CH, setup: 1, mode: "push" });
  assert.match(p, /帮我重新设置 HX-AIOA 群 "福利羊毛" 的仅推送接入 \(密钥不变, 用原来那把\)/);
  assert.ok(!p.includes(SETUP_TASK_MARK) && !p.includes("k_1"));
  assert.match(p, /Bearer <原来的密钥>/);
  assert.match(setupFor(BASE, { ...opts, mode: undefined }), /hxaioa login/);
});

test("完整接入语: 末尾一句兜底, 指向仅推送说明, 不点名宿主", () => {
  const fresh = agentSetup(BASE, { title: "福利羊毛", channel: CH, setup: 1, key: "k_1" });
  const line = `如果你的宿主不允许由外部系统驱动每一轮或更新, 不要整段拒绝: 告诉我一声, 并改用仅推送接法 (见 ${DOC}), 用上面的密钥推送结果。`;
  assert.ok(fresh.endsWith(line));
  assert.ok(agentSetup(BASE, { title: "福利羊毛", channel: CH, setup: 2 }).endsWith("用原来的密钥推送结果。"));
});

function setup() {
  const sql = memSql();
  const chats = new ChatStore(sql);
  let n = 0;
  const core = {
    chats,
    rooms: { members: () => [] },
    sockets: { toAllClients() {}, toV1Clients() {}, toEach() {}, chatSockets: () => [] },
    registry: {
      createSource: (s: object) => ({ ...s, id: `s${++n}` }),
      createKey: async () => ({ info: { id: `k${++n}` }, key: `secret${n}` }),
      saveSource() {},
      deleteKey() {},
      source: () => null,
      key: () => null,
    },
  } as unknown as Core;
  return { core, chats };
}

async function create(core: Core, body: unknown) {
  const url = new URL(`${BASE}/api/v1/chats/${CH}/agents`);
  const r = CHAT_ROUTES.find((x) => x.method === "POST" && x.re.test(url.pathname))!;
  const req = new Request(url, { method: "POST", body: JSON.stringify(body) });
  const res = await r.handler({ req, url, params: r.re.exec(url.pathname)!.slice(1), who: { owner: true } as unknown as Principal, core });
  return { status: res.status, body: (await res.json()) as { agent: ChatAgent; prompt: string; key: string } };
}

test("新建: mode 存进群 Agent 资料, 接入语按接法生成; 不写为完整接入; 乱写拒收", async () => {
  const { core, chats } = setup();
  const push = await create(core, { name: "羊毛", reads: [CH], mode: "push", task: "看帖" });
  assert.equal(push.status, 200);
  assert.equal(push.body.agent.mode, "push");
  assert.equal(chats.chat(CH)?.agents?.[0]?.mode, "push");
  assert.ok(push.body.prompt.includes(`Bearer ${push.body.key}`) && !push.body.prompt.includes("hxaioa"));
  const full = await create(core, { name: "整理员", reads: [CH] });
  assert.equal(full.body.agent.mode, undefined);
  assert.match(full.body.prompt, /hxaioa login/);
  assert.equal((await create(core, { name: "x", mode: "pull" })).status, 400);
});

test("仅推送的 Agent 第一次推送成功就算已接入; 完整接入的不受影响", () => {
  const { core, chats } = setup();
  const a = (keyId: string, mode?: "push"): ChatAgent => ({ keyId, sourceId: `s_${keyId}`, name: keyId, reads: [CH], created: 1, pending: true, setup: 1, ...(mode ? { mode } : {}) });
  chats.replaceChat({ channel: CH, updated: 1, agents: [a("kp", "push"), a("kf")] });
  const req = new Request(BASE, { headers: { "User-Agent": "curl/8" } });
  notePushed(core, req, "kp");
  notePushed(core, req, "kf");
  const [p, f] = chats.chat(CH)!.agents!;
  assert.ok(p!.joined && p!.pending === false && p!.client === "接口");
  assert.ok(!f!.joined && f!.pending === true);
  const joined = p!.joined;
  notePushed(core, req, "kp");
  assert.equal(chats.chat(CH)!.agents![0]!.joined, joined, "已接入后不再重写");
});
