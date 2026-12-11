#!/usr/bin/env node
// 定时巡群的云 Agent 接入冒烟 (#201): 接入 -> 新密钥第一次被用就记活跃 -> 报到 -> 重新接入 (旧密钥立即失效, 来源不变, 活跃从新密钥重新算) -> 新密钥报到 -> 改名与可读群实时生效 -> 移出
// 环境变量: AIOA_SERVER, AIOA_TOKEN
const server = process.env.AIOA_SERVER;
const token = process.env.AIOA_TOKEN;
if (!server || !token) {
  console.error("需要环境变量 AIOA_SERVER 和 AIOA_TOKEN");
  process.exit(1);
}
const V1 = "/api/v1";
const CH = `e2e-access-${Date.now().toString(36)}`;
const AGENTS = `${V1}/chats/${CH}/agents`;
const GUIDE = `${V1}/chat-agent/guide`;
const ACK = `${V1}/chat-agent/ack`;
const VERSION_HEADER = "X-Aioa-Guide-Version";
let failed = 0;

function check(name, ok, detail = "") {
  console.log(`${ok ? "通过" : "失败"} ${name}${ok ? "" : ` ${JSON.stringify(detail).slice(0, 400)}`}`);
  if (!ok) failed += 1;
}

async function call(bearer, method, path, body) {
  const res = await fetch(server + path, { method, headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: res.status, data, version: res.headers.get(VERSION_HEADER) };
}
const api = (m, p, b) => call(token, m, p, b);
// 群号是服务端分配的数字 (#201): 按名字推送自动建群, 名字记进 aliases, 之后用名字调接口也行
const chatOf = async () => (await api("GET", `${V1}/chats`)).data?.chats?.find((c) => c.channel === CH || c.aliases?.includes(CH));
const agentOf = async (sourceId) => (await chatOf())?.agents?.find((a) => a.sourceId === sourceId);

const sent = await api("POST", `${V1}/messages`, { text: "建群", channel: CH });
const group = await chatOf();
check("按名字推送自动建群: 数字群号, 群名是这个名字, 名字记进 aliases", /^[1-9]\d+$/.test(group?.channel ?? "") && group.title === CH && sent.data?.channel === group.channel, [sent.data, group]);
const made = await api("POST", AGENTS, { name: "接入测试", reads: [CH] });
const key1 = made.data?.key;
const sid = made.data?.agent?.sourceId;
check("接入给出密钥, 接入语带密钥", made.status === 200 && !!key1 && made.data.prompt.includes(key1), made.data);
let a = await agentOf(sid);
check("接入后还没报到: 没有活跃与报到", !!a && !a.active && !a.joined && a.pending === true, a);

const g1 = await call(key1, "GET", GUIDE);
a = await agentOf(sid);
check("新密钥第一次被用立刻记活跃", g1.status === 200 && a?.active >= a?.created, a);
const ack1 = await call(key1, "POST", ACK, { version: g1.version });
a = await agentOf(sid);
check("报到后 joined 有值, pending 清掉", ack1.status === 200 && a?.joined > 0 && !a.pending, [ack1.data, a]);

const rot = await api("POST", `${AGENTS}/${a.keyId}/rotate`);
const key2 = rot.data?.key;
check("重新接入: 新密钥, 新接入语, 来源不变", rot.status === 200 && key2 && key2 !== key1 && rot.data.prompt.includes(key2) && rot.data.agent.sourceId === sid, rot.data);
const dead = await call(key1, "GET", GUIDE);
check("旧密钥立即失效", dead.status === 401 || dead.status === 403, dead.status);
a = await agentOf(sid);
check("重新接入后: rotated 晚于旧密钥的活跃与报到 (客户端据此报 '新密钥还没用过')", a?.rotated > (a?.active ?? 0) && a.rotated > (a.joined ?? 0) && a.pending === true, a);

const g2 = await call(key2, "GET", GUIDE);
a = await agentOf(sid);
check("新密钥第一次被用立刻记活跃, 不被旧密钥的活跃时间节流", g2.status === 200 && a?.active >= a?.rotated, a);
await call(key2, "POST", ACK, { version: g2.version });
a = await agentOf(sid);
check("新密钥报到后 joined 晚于 rotated", a?.joined >= a?.rotated && !a.pending, a);

const renamed = await api("PATCH", `${AGENTS}/${a.keyId}`, { name: "改名后", reads: [] });
a = await agentOf(sid);
check("改名与可读群马上存下, 密钥不变", renamed.status === 200 && a?.name === "改名后" && a.reads.length === 0 && a.keyId === rot.data.agent.keyId, a);
const noRead = await call(key2, "GET", `${V1}/chats/${CH}/messages?since=0`);
check("关掉本群可读后读不到本群", noRead.status === 403, noRead.status);

// 群改名后接入语只写当前群名, 不在括号里挂建群时的 channel (#201)
await api("PATCH", `${V1}/chats/${CH}`, { title: "改名后的群" });
const again = await api("POST", `${V1}/messages`, { text: "改名后按旧名推送", channel: CH });
check("改名后按旧名推送还进同一个群", again.data?.channel === group.channel, again.data);
const created = await api("POST", `${V1}/chats`, { title: "接口建的群" });
check("POST /chats 建群返回数字群号", created.status === 200 && /^[1-9]\d+$/.test(created.data?.chat?.channel ?? "") && created.data.chat.title === "接口建的群", created.data);
const empty = await api("PATCH", `${V1}/chats/${group.channel}`, { title: null });
check("群名不能清空", empty.status === 400, empty.data);
if (created.data?.chat?.channel) await api("DELETE", `${V1}/chats/${created.data.chat.channel}`);
const upd = await api("GET", `${AGENTS}/${a.keyId}/prompt`);
check("群改名后接入语用新群名, 不带旧 channel", upd.status === 200 && upd.data.prompt.includes(`处理群 "改名后的群" 一轮`) && !upd.data.prompt.includes(`(${CH})`) && !upd.data.prompt.includes(`(${group.channel})`), upd.data?.prompt?.slice(-600));

const off = await api("DELETE", `${AGENTS}/${a.keyId}`);
const gone = await call(key2, "GET", GUIDE);
check("移出后密钥失效", off.status === 200 && (gone.status === 401 || gone.status === 403), gone.status);
await api("DELETE", `${V1}/chats/${CH}`);

console.log(failed ? `\n${failed} 项失败` : "\n全部通过");
process.exit(failed ? 1 : 0);
