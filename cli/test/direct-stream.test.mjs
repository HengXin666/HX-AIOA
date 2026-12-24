// hxaioa direct send --wait / listen: 先连事件流再发, 同一 messageId 的 done 推两次只认一次, 断线重连后也不重复, 对 CF 零请求
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { KEY, fakeBotArk } from "./direct-fake.mjs";
import { fakeServer, home, run } from "./helpers.mjs";

const EVENTS = "/api/v1/events";
let cf;
let bot;
before(async () => {
  cf = await fakeServer(() => ({ json: {} }));
  bot = await fakeBotArk();
});
after(async () => {
  await cf.close();
  await bot.close();
});

const go = (args, stdin) => run(home(), cf.base, ["direct", ...args], { HXAIOA_BOTARK_BASE: bot.base, HXAIOA_BOTARK_KEY: KEY }, stdin);
const delta = (messageId, text, done) => ({ type: "message_delta", messageId, accountId: "a2", projectId: "p-new", text, ...(done ? { done: true } : {}) });
const clean = (r) => {
  assert.ok(!r.stdout.includes(KEY) && !r.stderr.includes(KEY), "输出里出现了密钥");
  assert.equal(cf.reqs.length, 0, "直连命令打了 CF");
};

test("send --wait: 先连事件流再新建项目发送, 重复两次的 done:true 只打印一次回复", async () => {
  const from = bot.reqs.length;
  const onMessage = () =>
    setTimeout(() => {
      bot.push(delta("r1", "你好", false));
      bot.push(delta("r1", "你好, 收到", true));
      bot.push(delta("r1", "你好, 收到", true));
    }, 50);
  bot.bus.once("message", onMessage);
  const r = await go(["send", "乙", "-", "--wait", "5"], "帮我看下 CI");
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, "你好, 收到\n");
  clean(r);
  const seq = bot.reqs.slice(from).map((x) => `${x.method} ${x.path}`);
  const at = (s) => seq.indexOf(s);
  assert.ok(at(`GET ${EVENTS}`) >= 0 && at(`GET ${EVENTS}`) < at("POST /api/v1/accounts/a2/projects"), seq.join(", "));
  const post = bot.reqs.slice(from).find((x) => x.path === "/api/v1/accounts/a2/projects/p-new/messages");
  assert.deepEqual(post.body, { text: "帮我看下 CI" });
});

test("send --wait 超时退出码 2, 不带 --wait 只发不等, 都不连 CF", async () => {
  const r = await go(["send", "yi", "在吗", "--wait", "1"]);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /没等到回复/);
  const from = bot.reqs.length;
  const s = await go(["send", "a2", "在吗", "--project", "p9", "--json"]);
  assert.equal(s.code, 0, s.stderr);
  assert.deepEqual(JSON.parse(s.stdout), { accountId: "a2", handle: "yi", projectId: "p9", messageId: "m-user-1" });
  assert.ok(!bot.reqs.slice(from).some((x) => x.path === EVENTS || x.path.endsWith("/projects")));
  clean(r);
  clean(s);
});

test("listen: 一行一条 NDJSON, 同一 messageId 推两次与断线重连后再推都只打印一次", async () => {
  let n = 0;
  const onStream = (res) => {
    n += 1;
    setTimeout(() => {
      if (n === 1) {
        bot.push(delta("r7", "一", true));
        bot.push(delta("r7", "一", true));
        setTimeout(() => res.destroy(), 50);
      } else {
        bot.push(delta("r7", "一", true));
        bot.push(delta("r8", "二", true));
      }
    }, 50);
  };
  bot.bus.on("stream", onStream);
  const r = await go(["listen", "--account", "yi", "--timeout", "4"]);
  bot.bus.off("stream", onStream);
  assert.equal(r.code, 0, r.stderr);
  assert.ok(n >= 2, "断线后没重连");
  const lines = r.stdout.trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => [l.messageId, l.text]), [["r7", "一"], ["r8", "二"]]);
  assert.match(r.stderr, /稍后重连/);
  clean(r);
});
