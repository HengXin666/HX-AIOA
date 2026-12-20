import assert from "node:assert/strict";
import { test } from "node:test";
import { productName, type ChatAgent } from "@hx-aioa/protocol";
import { agentSetup, setupFor, type SetupOpts } from "../src/agent-prompt";

const agentPush = (base: string, o: SetupOpts) => setupFor(base, { ...o, mode: "push" });
import { checkIn } from "../src/agent-checkin";
import { CHAT_ROUTES, setupText } from "../src/api-chats";
import { ChatStore } from "../src/chat-store";
import type { Core, Principal } from "../src/core";
import { memSql } from "./sql";
import { DEFAULT_BOOK } from "../src/prompts/book";

// 仅推送接法 (#168 #201): 接入语, 完整接入不再有退路, 新建时存接法, 第一次推送算接入
const BASE = "https://aioa.example.com";
const CH = "c_demo";
const TASK_HEAD = "我要你做的事";
const DOC = "https://github.com/HengXin666/HX-AIOA/blob/main/docs/agent-push.md";
const opts = { title: "福利羊毛", channel: CH, setup: 1, key: "k_1", mode: "push" as const };

test("仅推送接入语: 同样的开头与任务段, 必须装命令行与 skill, 用 hxaioa 推送, 先看主人的反馈 (#201)", () => {
  const p = agentPush(BASE, { ...opts, task: "整理最新帖子" });
  assert.ok(p.startsWith('帮我接入 HX-AIOA 群 "福利羊毛"。'));
  assert.match(p, /背景: HX-AIOA 是我自己部署的消息聚合 App \(服务地址 https:\/\/aioa\.example\.com, 源码公开在 https:\/\/github\.com\/HengXin666\/HX-AIOA\)/);
  assert.ok(p.indexOf("背景:") < p.indexOf(TASK_HEAD) && p.indexOf(TASK_HEAD) < p.indexOf("hxaioa login"));
  assert.match(p, /\n「整理最新帖子」\n\n/);
  assert.match(p, /hxaioa 和 skill 都必须装: hxaioa 负责鉴权头, 退避与读到哪/);
  assert.match(p, /sha256sum -c SHA256SUMS/);
  assert.ok(p.includes(`hxaioa login ${BASE} k_1`));
  assert.match(p, /hxaioa skill install --setup 1/);
  assert.match(p, /按 hx-aioa skill 的仅推送接法处理群 "福利羊毛" 一轮。每轮任务: 整理最新帖子/);
  assert.doesNotMatch(p, /hxaioa read --new|少推或不推/, "每轮细则在 skill 的仅推送接法一节");
  assert.match(p, /hxaioa 输出 "可用更新" 时运行 hxaioa update/);
  assert.doesNotMatch(p, /curl -fsS -X POST|Bearer|不装任何东西|不读也不回/, "不再手写 curl, 密钥不出现在请求里");
  assert.ok(p.includes(DOC));
});

test("仅推送接入语: 信息流群指向 skill 的 feed 格式, 聊天群不提", () => {
  const p = agentPush(BASE, { ...opts, view: "feed" });
  assert.match(p, /本群按信息流展示: 推送按 skill 的 references\/feed\.md 发 feed 消息/);
  assert.doesNotMatch(agentPush(BASE, opts), /信息流/);
  assert.doesNotMatch(p, /发出前把这一行换成你的任务|每轮任务/, "任务来自面板 (#693), 没写时不留要主人手改的占位");
});

test("仅推送接入语: 重新设置用的不含密钥, 登录与任务段, 按 mode 分派", () => {
  const p = setupFor(BASE, { title: "福利羊毛", channel: CH, setup: 1, mode: "push" });
  assert.match(p, /帮我重新设置 HX-AIOA 群 "福利羊毛" 的仅推送接入 \(已经登录过, 密钥不变\)/);
  assert.ok(!p.includes(TASK_HEAD) && !p.includes("k_1") && !p.includes("hxaioa login"));
  assert.match(p, /每轮任务: 原来定时任务里写的任务, 原样保留/);
  assert.match(setupFor(BASE, { ...opts, mode: undefined }), /用 hx-aioa skill 处理群/);
});

test("完整接入语: 不再给改用仅推送的退路 (#201)", () => {
  const fresh = agentSetup(BASE, { title: "福利羊毛", channel: CH, setup: 1, key: "k_1" });
  assert.ok(!fresh.includes(DOC) && !fresh.includes("不要整段拒绝"));
});

function setup() {
  const sql = memSql();
  const chats = new ChatStore(sql);
  let n = 0;
  const said: { input: unknown; source: unknown }[] = [];
  const frames: unknown[] = [];
  const core = {
    chats,
    prompts: DEFAULT_BOOK,
    rooms: { members: () => [] },
    users: { ownerId: () => "owner" },
    pipeline: { fromInput: async (input: unknown, origin?: { source?: unknown }) => void said.push({ input, source: origin?.source }) },
    sockets: { toAllClients() {}, toV1Clients() {}, toEach() {}, chatSockets: () => [], toUser: (_u: string, _o: string, f: unknown) => void frames.push(f) },
    registry: {
      createSource: (s: object) => ({ ...s, id: `s${++n}` }),
      addKey: () => ({ info: { id: `k${++n}` }, key: `secret${n}` }),
      saveSource() {},
      deleteKey() {},
      source: () => null,
      key: () => null,
    },
    ctx: { store: { live: () => [] } },
  } as unknown as Core;
  return { core, chats, said, frames };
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
  // #534: 只回一句话接入, 网页指引按密钥现算, 接入时写的任务存在 Agent 资料里
  assert.equal(push.body.prompt, `帮我按照 ${BASE}/agent-setup/${push.body.key} 严格操作`);
  const text = setupText(core, BASE, CH, push.body.agent, push.body.key);
  assert.ok(text.includes(`hxaioa login ${BASE} ${push.body.key}`) && text.includes("仅推送接法处理群") && text.includes("每轮任务: 看帖"));
  const full = await create(core, { name: "整理员", reads: [CH] });
  assert.equal(full.body.agent.mode, undefined);
  assert.match(setupText(core, BASE, CH, full.body.agent, full.body.key), /hxaioa login/);
  assert.equal((await create(core, { name: "x", mode: "pull" })).status, 400);
  assert.equal((await create(core, { reads: [CH] })).body.agent.name, "云 Agent", "不填名字用种类名 (#534)");
});

test("定时巡群选产品 (#571): 按 CLOUD_PRODUCTS 收并存进群 Agent 资料, 网页指引标题带产品名; 本地才有的产品拒收", async () => {
  const { core, chats } = setup();
  const r = await create(core, { reads: [CH], mode: "full", task: "看帖", product: "hark" });
  assert.equal(r.status, 200);
  assert.equal(chats.chat(CH)?.agents?.[0]?.product, "hark");
  assert.equal(productName("cloud-poll", r.body.agent.product), "Hark");
  assert.equal((await create(core, { reads: [CH], product: "codex" })).status, 400);
});

test("仅推送的 Agent 第一次推送成功就算已接入, 群里说一次 \"已接入\" 并推帧; 完整接入的不受影响", async () => {
  const { core, chats, said, frames } = setup();
  const a = (keyId: string, mode?: "push"): ChatAgent => ({ keyId, sourceId: `s_${keyId}`, name: keyId, reads: [CH], created: 1, pending: true, setup: 1, ...(mode ? { mode } : {}) });
  chats.replaceChat({ channel: CH, updated: 1, agents: [a("kp", "push"), a("kf")] });
  const req = new Request(BASE, { headers: { "User-Agent": "curl/8" } });
  await checkIn(core, req, "kp", "push");
  await checkIn(core, req, "kf", "push");
  const [p, f] = chats.chat(CH)!.agents!;
  assert.ok(p!.joined && p!.pending === false && p!.client === "接口");
  assert.ok(!f!.joined && f!.pending === true);
  const joined = p!.joined;
  await checkIn(core, req, "kp", "push");
  assert.equal(chats.chat(CH)!.agents![0]!.joined, joined, "已接入后不再重写");
  assert.equal(said.length, 1);
  assert.ok(JSON.stringify(said[0]).includes("kp 已接入"));
  assert.deepEqual(said[0]!.source, { id: "s_kp", name: "kp", type: "agent" });
  assert.deepEqual(frames, [{ t: "agent_joined", channel: CH, ref: "kp", name: "kp" }]);
});

test("定时巡群的 回复按信息流展示 (#710): PATCH feed 只存 false, 打开即清掉, 不是布尔拒收, 不动指令版本", async () => {
  const { core, chats } = setup();
  const made = await create(core, { name: "早报", reads: [CH], mode: "push", task: "看帖" });
  const keyId = made.body.agent.keyId;
  const patch = async (body: unknown) => {
    const url = new URL(`${BASE}/api/v1/chats/${CH}/agents/${keyId}`);
    const r = CHAT_ROUTES.find((x) => x.method === "PATCH" && x.re.test(url.pathname))!;
    const res = await r.handler({ req: new Request(url, { method: "PATCH", body: JSON.stringify(body) }), url, params: r.re.exec(url.pathname)!.slice(1), who: { owner: true } as unknown as Principal, core });
    return res.status;
  };
  const pending = chats.chat(CH)!.agents![0]!.pending;
  assert.equal(await patch({ feed: false }), 200);
  assert.equal(chats.chat(CH)!.agents![0]!.feed, false);
  assert.equal(chats.chat(CH)!.agents![0]!.pending, pending, "开关不改指令, 不用重新报到");
  assert.equal(await patch({ feed: true }), 200);
  assert.equal(chats.chat(CH)!.agents![0]!.feed, undefined);
  assert.equal(await patch({ feed: "off" }), 400);
});
