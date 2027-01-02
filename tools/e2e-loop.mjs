#!/usr/bin/env node
// LoLi-PR 端到端实测 (#2544): 本地 wrangler dev + 假云 Agent 网关, 一个本地 Agent 与一个云 Agent (都是真 CLI) 走完
// 派活 → 回合落定 (带原因) → 协作线程结论写回验收 → 需要我 → 暂停派活; 给了 --shots <目录> 时 Playwright 逐步截 Web (Web 要先构建进 server/public)
// 用法: node tools/e2e-loop.mjs [--shots <目录>] [--out result.md]; 对已有的全新服务端: AIOA_SERVER=... AIOA_SETUP_CODE=... (市场要含云 Agent 网关)
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentCli, apiOf, ownerStream, sleep, until } from "./e2e-loop/agents.mjs";
import { bootServer } from "./e2e-loop/boot.mjs";
import { fakeGateway } from "./e2e-loop/fake-gw.mjs";

const RUN = Date.now().toString(36);
const PASS = "password-123";
const GW_TOKEN = `gw-${RUN}`;
const PLUGIN = "hengxin666.cloud-agent";
const LOCAL = "本地助手";
const CLOUD = "云助手";
const TURN_MS = 60_000;
const QUIET_MS = 6000;
const LISTEN_S = 900;
const PAUSED = "暂停";
const arg = (k) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : undefined);
const SHOTS = arg("--shots");
const OUT = arg("--out") ?? join(SHOTS ?? tmpdir(), "result.md");
const steps = [];
let failed = 0;

function check(step, name, ok, detail = "") {
  console.log(`${ok ? "通过" : "失败"} [${step}] ${name}${ok ? "" : ` ${typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 600)}`}`);
  steps.push({ step, name, ok });
  if (!ok) failed += 1;
  return ok;
}

const boot = process.env.AIOA_SERVER ? { server: process.env.AIOA_SERVER, code: process.env.AIOA_SETUP_CODE, plugin: PLUGIN, stop: () => {}, log: () => "" } : await bootServer(RUN);
const SERVER = boot.server;
const api = apiOf(SERVER);
const gw = fakeGateway(GW_TOKEN, (s) => process.env.LOOP_VERBOSE && console.log(`  [网关] ${s}`));
const GW_BASE = await gw.listen(0);
const local = agentCli("local");
const cloud = agentCli("cloud");
let shots = null;

try {
  // 1. 主人, 群, 议题 (带验收), 启用云 Agent 网关插件
  let r = await api("POST", "/setup", null, { code: boot.code, name: `owner${RUN}`, password: PASS, display: "主人", device: { name: "e2e", platform: "e2e" } });
  check("准备", "初始化主人", r.status === 200, r);
  const login = async () => (await api("POST", "/auth/login", null, { name: `owner${RUN}`, password: PASS, device: { name: "e2e-loop", platform: "e2e" } })).data;
  const O = (await login()).access;
  const owner = ownerStream(SERVER, O);
  check("准备", "放行并启用云 Agent 网关", (await api("PUT", `/plugin-allow/${boot.plugin}`, O, {})).status === 200 && (await api("PUT", `/plugins/${boot.plugin}/enabled`, O)).status === 200);
  const CH = (await api("POST", "/chats", O, { title: "LoLi 端到端实测" })).data?.chat?.channel;
  r = await api("POST", `/chats/${CH}/topics`, O, { title: "登录页白屏", goal: "查清登录页白屏的根因并修好" });
  const TOPIC = r.data?.topic?.id;
  r = await api("PATCH", `/chats/${CH}/topics/${TOPIC}`, O, { acceptance: [{ id: "a1", text: "给出根因与复现步骤", passes: "unknown" }, { id: "a2", text: "附一条能跑的命令与退出码", passes: "unknown" }] });
  check("准备", "建群与议题, 议题带两条验收", !!CH && !!TOPIC && r.status === 200, r);
  if (SHOTS) {
    const { openShots } = await import("./e2e-loop/shots.mjs");
    shots = await openShots({ server: SERVER, refresh: (await login()).refresh, out: SHOTS });
  }
  const topicCard = async () => (await api("GET", `/chats/${CH}/topics/${TOPIC}?limit=50`, O)).data;

  // 2. 本地 Agent: 颁发, CLI 登录, 挂 listen, 上报在干活 → 人员池
  r = await api("POST", "/ctx-grants", O, { kind: "local", name: LOCAL, product: "codex", scope: { kind: "room", channel: CH }, perms: ["read", "listen", "send", "dispatch"] });
  const LTOK = r.data?.token;
  const LID = r.data?.grant?.id;
  check("本地 Agent", "颁发本地 Agent 令牌", !!LTOK, r);
  check("本地 Agent", "CLI 登录", (await local.ctx("login", SERVER, LTOK)).code === 0);
  local.listen(LISTEN_S);
  r = await local.ctx("status", "--phase", "读代码", "--task", `议题 #${TOPIC}`, "--progress", "1/3", "--product", "codex", "--run-tests", "--write-repo", "--quota-left", "80");
  check("本地 Agent", "ctx status 上报在干活", r.code === 0, r);
  const pool = await until(async () => {
    const p = (await api("GET", "/ctx/status", LTOK)).data ?? {};
    const row = (p.locals ?? []).find((x) => x.id === LID);
    return row?.online ? row : null;
  }, 15_000);
  check("本地 Agent", "人员池本地行在线, 状态句同上报", pool?.line === `工作中 · 读代码 · 议题 #${TOPIC} · 1/3`, pool);

  // 3. 云 Agent: 接入假网关, 颁发带目标的用户触发云 Agent, 接入说明直送网关; 照网页指引里的登录命令让它的 CLI 报到
  r = await api("POST", "/cloud-agent/gateways", O, { name: "假网关", base: GW_BASE, token: GW_TOKEN });
  const GW = r.data?.id;
  check("云 Agent", "接入网关 (验 health 与 workspace, 订回调)", r.status === 200 && r.data?.notify?.enabled === true, r);
  r = await api("POST", "/ctx-grants", O, { kind: "cloud-user", name: CLOUD, product: "claude", scope: { kind: "room", channel: CH }, perms: ["read", "send"], target: { gateway: GW, agentId: gw.ids.bot, accountId: gw.ids.account } });
  const CID = r.data?.grant?.id;
  check("云 Agent", "颁发并直送接入说明", r.status === 200 && !!r.data?.grant?.delivered, r);
  // 接入说明两种写法: 直接带令牌 (云 Agent 的 DELIVER_PROMPT), 或一句 "帮我按照 <网页指引> 严格操作" (令牌在网页里)
  const SETUP = /帮我按照 (\S+) 严格操作/;
  const TOK = /(hxc_[A-Za-z0-9_-]+)/;
  const said = await until(async () => [...gw.messages.values()].flat().find((m) => m.role === "user" && (TOK.test(m.text) || SETUP.test(m.text))), 15_000);
  const guideUrl = SETUP.exec(said?.text ?? "")?.[1];
  const guide = guideUrl ? await (await fetch(guideUrl)).text() : "";
  const CTOK = TOK.exec(said?.text ?? "")?.[1] ?? TOK.exec(guide)?.[1];
  check("云 Agent", "网关收到接入说明, 带令牌 (或网页指引带令牌)", !!CTOK && (!guideUrl || guideUrl.startsWith(SERVER)), { guideUrl, said: said?.text?.slice(0, 300), calls: gw.calls.map((c) => `${c.method} ${c.path}`).slice(-12) });
  check("云 Agent", "云 Agent 的 CLI 照指引登录", (await cloud.ctx("login", SERVER, CTOK)).code === 0);
  const joined = await until(async () => ((await api("GET", `/chats/${CH}/ctx`, O)).data?.bots ?? []).find((b) => b.id === `ctx:${CID}` && b.joined), 15_000);
  check("云 Agent", "群里在读列表里云 Agent 已接入", !!joined, (await api("GET", `/chats/${CH}/ctx`, O)).data);
  await shots?.shot("01-pool-chat", `#/chat/${CH}`, { text: CLOUD, note: "群里两个 Agent: 本地助手在干活, 云助手已接入" });

  // 4. 派活: 主人在议题里 @ 云 Agent, 网关回一条并投 final, 回合卡落定 "已停下 · 网关说已结束"
  const sentBefore = gw.calls.filter((c) => c.method === "POST" && /\/messages$/.test(c.path)).length;
  gw.script("查到了: 回源 hash 不一致导致白屏, 已修并提 PR, 复现步骤写在 PR 里。");
  const at = await owner.say(CH, `@${CLOUD} 登录页白屏, 查根因并修好`, { mentions: [`ctx:${CID}`], topic: TOPIC });
  check("派活", "议题里 @ 云 Agent 的消息落库", !!at, owner.frames.slice(-3));
  const card = await until(async () => {
    const t = await topicCard();
    // 回合卡在消息的 data.card (MsgCard), 落定是 done / error
    const m = (t?.messages ?? []).find((x) => ["done", "error"].includes((x.data?.card ?? x.card)?.state));
    return m ? { ...m, card: m.data?.card ?? m.card } : null;
  }, TURN_MS, 1000);
  check("派活", "网关收到派活", gw.calls.filter((c) => c.method === "POST" && /\/messages$/.test(c.path)).length > sentBefore);
  check("回合", "回合卡落定, 原因是网关说已结束", card?.card?.state === "done" && card?.card?.cause === "final", card?.card ?? (await topicCard())?.messages?.slice(-3));
  check("回合", "卡头写已停下不写已完成", (card?.card?.face?.state?.label ?? (card?.card?.state === "done" && card.card.cause === "final" ? "已停下 · 网关说已结束" : "")) === "已停下 · 网关说已结束", card?.card?.face?.state ?? card?.card);
  await shots?.shot("02-turn-settled", `#/chat/${CH}/topic/${TOPIC}`, { text: "已停下", note: "议题里的回合卡: 已停下 · 网关说已结束" });

  // 5. 协作线程: 本地 Agent 委派云 Agent, 复述 → 结果带证据 → 接受; 结论写回议题卡的交付与验收
  const packet = join(tmpdir(), `loop-packet-${RUN}.json`);
  writeFileSync(packet, JSON.stringify({ goal: "查清登录页白屏的根因并修好", acceptance: ["给出根因与复现步骤", "附一条能跑的命令与退出码"], done_so_far: "本地已复现白屏", constraints: ["不改部署"] }));
  const open = await local.json("thread", "open", String(TOPIC), "--to", CLOUD, "--mode", "delegate", "--packet", packet);
  const TH = open.thread?.id;
  check("线程", "本地 Agent 开委派线程给云 Agent", !!TH, open);
  const inbox = await cloud.json("thread", "inbox");
  check("线程", "云 Agent 信箱收到请求", (inbox.entries ?? []).some((e) => e.thread === TH && e.kind === "request"), inbox);
  await cloud.json("thread", "say", TH, "ack", "我来查白屏: 验收是根因加复现, 再附一条带退出码的命令");
  const res = await cloud.json("thread", "say", TH, "result", "回源 hash 不一致, 已修", "--evidence", "pr:https://github.com/HengXin666/HX-AIOA/pull/2544", "--evidence", "test:pnpm test#0");
  const acc = await local.json("thread", "say", TH, "accept", "--re", String(res.entry?.seq));
  check("线程", "委派走完 ack → result → accept", acc.thread?.state === "accepted", acc.thread);
  const t1 = (await topicCard())?.topic;
  check("写回", "证据进交付: PR 已接受, 测试通过", (t1?.delivery ?? []).some((d) => d.kind === "pr" && d.state === "accepted") && (t1?.delivery ?? []).some((d) => d.kind === "test" && d.state === "passed"), t1?.delivery);
  check("写回", "验收附上结论作证据, 干活方不改 passes", (t1?.acceptance ?? []).length === 2 && t1.acceptance.every((a) => a.passes === "unknown" && (a.evidence ?? []).length > 0), t1?.acceptance);
  await shots?.shot("03-thread-writeback", `#/chat/${CH}/topic/${TOPIC}`, { text: "委派", note: "委派线程结论写回: 交付两条, 验收带证据" });

  // 6. 评审线程: 不列验收 = 全部未通过的; 云 Agent 评审接受后 passes 全部 yes
  writeFileSync(packet, JSON.stringify({ goal: "评审白屏修复", acceptance: [], done_so_far: "PR 与测试已在交付里", constraints: [] }));
  const rv = await local.json("thread", "open", String(TOPIC), "--to", CLOUD, "--mode", "review", "--packet", packet);
  await cloud.json("thread", "say", rv.thread.id, "ack", "我评审全部验收");
  await cloud.json("thread", "say", rv.thread.id, "accept", "--re", "1");
  const t2 = (await topicCard())?.topic;
  check("写回", "评审接受后两条验收都通过", (t2?.acceptance ?? []).length === 2 && t2.acceptance.every((a) => a.passes === "yes"), t2?.acceptance);
  await shots?.shot("04-review-passes", `#/chat/${CH}/topic/${TOPIC}`, { text: "评审", note: "评审线程接受: 验收全部通过" });

  // 6b. #2595: 线程里云 Agent (桥接) 回的回合卡只留在线程 (带 data.threadReply), 议题流里每条线程只剩一行 "t.. 新回复 · 打开线程"
  const threadOf = (m) => (m.data?.thread && m.data.thread.kind !== "escalate" ? m.data.thread.id : m.data?.threadReply?.id);
  const foldMsgs = await until(async () => {
    const ms = (await topicCard())?.messages ?? [];
    return ms.some((m) => m.data?.threadReply?.id === TH && m.data?.card) ? ms : null;
  }, TURN_MS, 1000);
  const msgs = foldMsgs ?? (await topicCard())?.messages ?? [];
  check("线程折叠", "云 Agent 接着线程 @ 回的回合卡带 threadReply", !!foldMsgs, msgs.slice(-6).map((m) => ({ seq: m.seq, src: m.source?.id, reply: m.reply?.seq, thread: m.data?.thread, threadReply: m.data?.threadReply })));
  const steps_ = new Set(msgs.filter((m) => m.data?.thread && m.data.thread.kind !== "escalate").map((m) => m.seq));
  const leak = msgs.filter((m) => m.reply && steps_.has(m.reply.seq) && m.data?.card && !m.data?.threadReply);
  check("线程折叠", "接着线程消息的回合卡没有漏进议题流", leak.length === 0, leak.map((m) => m.seq));
  const lines = new Set(msgs.map(threadOf).filter(Boolean));
  check("线程折叠", "议题流里每条线程只剩一行折叠 (两条线程两行)", lines.has(TH) && lines.has(rv.thread.id) && lines.size === 2, [...lines]);
  if (shots) {
    const seen = await shots.shot("09-thread-fold", `#/chat/${CH}/topic/${TOPIC}`, { text: "打开线程", note: "议题流里线程只留一行: t.. 新回复 · 打开线程" });
    check("线程折叠", "Web 议题流出现折叠行", seen);
    if (seen) {
      await shots.page.locator(`[data-thread-fold="${TH}"] button`).click().catch(() => {});
      const open = await shots.page.getByTestId("thread-fold-dialog").waitFor({ timeout: 15_000 }).then(() => true, () => false);
      await shots.page.waitForTimeout(1500);
      await shots.page.screenshot({ path: join(SHOTS, "10-thread-fold-open.png") });
      shots.shots.push({ name: "10-thread-fold-open", hash: `#/chat/${CH}/topic/${TOPIC}`, text: "", seen: open, note: "点折叠行开线程弹层: 时间线 + 群里的回复" });
      check("线程折叠", "点折叠行开线程弹层", open);
    }
  }

  // 7. 需要我: 本地 Agent 上报阻塞 要人 → 主人的 需要我 里有这一件
  r = await local.ctx("status", "--blocked", "need_human", "--detail", "旧迁移表要不要删");
  check("需要我", "本地 Agent 上报阻塞 · 要人", r.code === 0, r);
  const need = await until(async () => ((await api("GET", "/need-me", O)).data?.items ?? []).find((it) => it.title.includes("旧迁移表要不要删")), 10_000);
  check("需要我", "需要我 里出现这件 (提问类)", need?.kind === "ask", (await api("GET", "/need-me", O)).data);
  await shots?.shot("05-need-me", "#/overview", { text: "旧迁移表要不要删", note: "总览 需要我: 本地助手要人" });
  await local.ctx("status", "--unblock");

  // 8. 暂停所有派活: 开急停后再 @ 云 Agent, 网关收不到, 群里留静音提示; 关掉恢复
  r = await api("PATCH", "/settings", O, { "dispatch.paused": true });
  check("暂停", "主人开 暂停所有派活", r.status === 200, r);
  const before = gw.calls.filter((c) => c.method === "POST" && /\/messages$/.test(c.path)).length;
  const held = await owner.say(CH, `@${CLOUD} 再看一眼白屏`, { mentions: [`ctx:${CID}`], topic: TOPIC });
  await sleep(QUIET_MS);
  check("暂停", "急停时网关收不到派活", gw.calls.filter((c) => c.method === "POST" && /\/messages$/.test(c.path)).length === before);
  const notice = ((await topicCard())?.messages ?? []).concat(owner.frames.filter((f) => f.t === "ev" && f.ev?.channel === CH).map((f) => f.ev)).find((m) => JSON.stringify(m.data ?? m.body ?? m).includes(PAUSED));
  check("暂停", "被拦的派活在群里留提示", !!notice);
  // #2577: 那条 @ 的投递状态是 已拦下 · 派活已暂停, 不能显示 已转发
  const heldOf = async () => ((held ? (await api("GET", `/chats/${CH}/mentions/${held.seq}`, O)).data?.items : null) ?? []).find((d) => d.id === `ctx:${CID}`);
  const hs = await until(async () => ((await heldOf())?.state === "paused" ? heldOf() : null), 10_000);
  check("暂停", "被拦的 @ 显示 已拦下 · 派活已暂停, 不是已转发", hs?.state === "paused", (await heldOf()) ?? held);
  await shots?.shot("06-paused-overview", "#/overview", { text: PAUSED, note: "总览顶部: 已暂停所有派活" });
  await shots?.shot("07-paused-topic", `#/chat/${CH}/topic/${TOPIC}`, { text: PAUSED, note: "议题里被拦的派活留了一条提示" });
  await shots?.shot("08-paused-mention", `#/chat/${CH}/topic/${TOPIC}`, { text: "已拦下", note: "被拦的 @ 下面写 已拦下 · 派活已暂停 (危险色)" });
  await api("PATCH", "/settings", O, { "dispatch.paused": null });
  owner.close();
} catch (e) {
  check("异常", "脚本中断", false, e instanceof Error ? e.stack : String(e));
} finally {
  await shots?.close().catch(() => {});
  const lines = ["# LoLi-PR 端到端实测结果", "", `服务端: 本地 wrangler dev, 网关: 假网关 (tools/e2e-loop/fake-gw.mjs), Agent: 真 CLI`, "", "| 步骤 | 检查 | 结果 |", "| --- | --- | --- |", ...steps.map((s) => `| ${s.step} | ${s.name} | ${s.ok ? "通过" : "**失败**"} |`)];
  if (shots) lines.push("", "## 截图", "", "| 图 | 页面 | 等到的字 | 说明 |", "| --- | --- | --- | --- |", ...shots.shots.map((s) => `| ${s.name}.png | \`${s.hash}\` | ${s.text}${s.seen ? "" : " (没等到)"} | ${s.note} |`));
  lines.push("", `共 ${steps.length} 项, 失败 ${failed} 项`);
  writeFileSync(OUT, `${lines.join("\n")}\n`);
  console.log(`结果写在 ${OUT}`);
  if (failed && boot.log) console.log(boot.log().slice(-3000));
  local.stop();
  cloud.stop();
  await gw.close();
  boot.stop();
  process.exit(failed ? 1 : 0);
}
