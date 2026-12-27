// hxaioa ctx 议题 (#831): 列议题, 读议题, 改卡 / 结议题 / 回退的请求体, send --topic, listen 触发包带议题
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeServer, home, run } from "./helpers.mjs";

const CTX = "/api/v1/ctx";
const ME = { id: "ctx_ab12", name: "Codex", scope: { kind: "room", id: "g1" }, perms: ["read", "listen", "send"], triggers: ["mention"], expires: 1_800_000_000_000, head: 4500 };
const MIN = 60_000;
const topic = (id, title, status, agoMs, count, links = []) => ({ id, room: "g1", title, status, card: { goal: "g", refs: [] }, links, by: "u:1", at: 1, last: Date.now() - agoMs, count, collected: [] });
const PR = "https://github.com/HengXin666/HX-AIOA/pull/832";
const ISSUE = "https://github.com/HengXin666/HX-AIOA/issues/831";
const EDIT = { id: 7, topic: 4513, by: "ctx:ctx_ab12", name: "Codex", at: 1, field: "now", before: "定位中", after: "原因: SW 缓存了旧 index.html" };

async function setup(handler) {
  const srv = await fakeServer((r) => (r.path === `${CTX}/me` ? { json: ME } : handler(r)));
  const dir = home();
  const l = await run(dir, srv.base, ["ctx", "login", srv.base, "hxc_t"]);
  assert.equal(l.code, 0, l.stderr);
  return { srv, dir, go: (args, env, stdin) => run(dir, srv.base, ["ctx", ...args], env, stdin) };
}
const last = (srv, path) => srv.reqs.filter((r) => r.path === path).at(-1);

test("ctx topics: 按服务端顺序打印, 相对时间; 有隐藏的末行提示 --all; --all 带 all=1", async () => {
  const open = [topic(4513, "登录页白屏", "open", 2 * MIN, 14), topic(4590, "发版前回归", "open", 1000, 2)];
  const { srv, go } = await setup(({ path, query }) => {
    if (path !== `${CTX}/topics`) return undefined;
    if (query.all === "1") return { json: { topics: [...open, topic(4400, "旧事", "done", 3 * 24 * 60 * MIN, 5)], hidden: 0 } };
    return { json: { topics: open, hidden: 7 } };
  });
  try {
    const r = await go(["topics", "g1"]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout, "#4513 [进行中] 登录页白屏  14 条  2 分钟前\n#4590 [进行中] 发版前回归  2 条  刚刚\n已结 7 个, 加 --all 列出\n");
    assert.deepEqual(last(srv, `${CTX}/topics`).query, { room: "g1", max_chars: "0", format: "json" });
    const a = await go(["topics", "g1", "--all"]);
    assert.equal(a.code, 0, a.stderr);
    assert.deepEqual(a.stdout.trim().split("\n").at(-1), "#4400 [已结] 旧事  5 条  3 天前");
    assert.doesNotMatch(a.stdout, /加 --all/);
    assert.equal(last(srv, `${CTX}/topics`).query.all, "1");
    const j = await go(["topics", "g1", "--json"]);
    assert.equal(JSON.parse(j.stdout).hidden, 7);
  } finally {
    await srv.close();
  }
});

test("ctx topics: 行尾写参与者 (没列全的 +N), 议题里 @ 了本令牌的标 (派给你)", async () => {
  const people = [{ id: "user:u_xm", name: "小明" }, { id: "ctx:ctx_ab12", name: "Codex", agent: true }];
  const list = [{ ...topic(4513, "登录页白屏", "open", 2 * MIN, 14), people, peopleMore: 3, mine: true }, { ...topic(4590, "发版前回归", "open", 1000, 2), people: [people[0]] }];
  const { srv, go } = await setup(({ path }) => (path === `${CTX}/topics` ? { json: { topics: list, hidden: 0 } } : undefined));
  try {
    const r = await go(["topics", "g1"]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout, "#4513 [进行中] 登录页白屏  14 条  2 分钟前  小明, Codex +3 (派给你)\n#4590 [进行中] 发版前回归  2 条  刚刚  小明\n");
  } finally {
    await srv.close();
  }
});

test("ctx topic <id>: 读卡与消息原样打印, --before / --limit 翻页, 有省略时提示续读", async () => {
  const { srv, go } = await setup(({ path }) => (path === `${CTX}/topics/4513` ? { text: "## 议题 #4513 [进行中] 登录页白屏\n#4520 小明: 白屏了", headers: { "X-Ctx-Cursor": "4520" } } : undefined));
  try {
    const r = await go(["topic", "4513", "--before", "4600", "--limit", "10"]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout, "## 议题 #4513 [进行中] 登录页白屏\n#4520 小明: 白屏了\n");
    assert.match(r.stderr, /hxaioa ctx topic 4513 --before 4520/);
    assert.deepEqual(last(srv, `${CTX}/topics/4513`).query, { before: "4600", limit: "10", max_chars: "0", format: "text" });
  } finally {
    await srv.close();
  }
});

test("ctx topic 改卡: --set-now / --set-story - / --set-goal 一次 PATCH; --link 追加并按链接认 kind", async () => {
  const cur = topic(4513, "登录页白屏", "open", 0, 1, [{ kind: "issue", url: ISSUE }]);
  const { srv, go } = await setup(({ method, path, body }) => {
    if (path !== `${CTX}/topics/4513`) return undefined;
    if (method === "GET") return { json: { topic: cur, messages: [] } };
    return { json: { topic: cur, edits: Object.keys(body).map((field, i) => ({ ...EDIT, id: i + 1, field })) } };
  });
  try {
    const r = await go(["topic", "4513", "--set-now", "原因: SW 缓存", "--set-story", "-", "--set-goal", "修好白屏"], {}, "先查网络, 再查 SW\n");
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout, "已更新议题 #4513: 现在, 来龙去脉, 目标\n");
    assert.deepEqual(last(srv, `${CTX}/topics/4513`).body, { now: "原因: SW 缓存", story: "先查网络, 再查 SW\n", goal: "修好白屏" });

    const l = await go(["topic", "4513", "--link", PR]);
    assert.equal(l.code, 0, l.stderr);
    const patch = srv.reqs.filter((q) => q.method === "PATCH").at(-1);
    assert.deepEqual(patch.body, { links: [{ kind: "issue", url: ISSUE }, { kind: "pr", url: PR }] });
    const again = await go(["topic", "4513", "--link", "https://example.com/doc"]);
    assert.equal(again.code, 0, again.stderr);
    assert.deepEqual(srv.reqs.filter((q) => q.method === "PATCH").at(-1).body.links.at(-1), { kind: "url", url: "https://example.com/doc" });
    assert.equal((await go(["topic", "4513", "--link", "不是链接"])).code, 1);
  } finally {
    await srv.close();
  }
});

test("ctx topic --close 送结论; --edits 列记录; --revert POST 到那一项", async () => {
  const { srv, go } = await setup(({ method, path }) => {
    if (path === `${CTX}/topics/4513/close`) return { json: { topic: {}, edits: [], conclusion: 4700 } };
    if (path === `${CTX}/topics/4513/edits` && method === "GET") return { json: { edits: [EDIT, { ...EDIT, id: 8, before: EDIT.after, after: "定位中", reverted: 7 }] } };
    if (path === `${CTX}/topics/4513/edits/7/revert`) return { json: { topic: {}, edits: [{ ...EDIT, id: 8 }] } };
  });
  try {
    const c = await go(["topic", "4513", "--close", "改了 SW 缓存策略, 已发版"]);
    assert.equal(c.code, 0, c.stderr);
    assert.equal(c.stdout, "已结议题 #4513, 结论卡 #4700\n");
    assert.deepEqual(last(srv, `${CTX}/topics/4513/close`).body, { conclusion: "改了 SW 缓存策略, 已发版" });

    const e = await go(["topic", "4513", "--edits"]);
    assert.equal(e.code, 0, e.stderr);
    const rows = e.stdout.trim().split("\n");
    assert.equal(rows.length, 2);
    assert.match(rows[0], /^#7 .* Codex 现在: 定位中 -> 原因: SW 缓存了旧 index\.html$/);
    assert.match(rows[1], /^#8 .* \(回退 #7\)$/);

    const v = await go(["topic", "4513", "--revert", "7"]);
    assert.equal(v.code, 0, v.stderr);
    assert.equal(v.stdout, "已更新议题 #4513: 现在\n");
    assert.equal(last(srv, `${CTX}/topics/4513/edits/7/revert`).method, "POST");
  } finally {
    await srv.close();
  }
});

test("ctx send --topic 带上议题; --exec 里同群触发的议题 (AIOA_CTX_TOPIC) 默认带, 别的群不带", async () => {
  const { srv, go } = await setup(({ path }) => (path === `${CTX}/send` ? { json: { seq: 4521, ts: 1 } } : undefined));
  const sent = () => srv.reqs.filter((r) => r.path === `${CTX}/send`).at(-1).body;
  try {
    const t = await go(["send", "g1", "原因已定位", "--topic", "4513"]);
    assert.equal(t.code, 0, t.stderr);
    assert.equal(t.stdout, "已发送 #4521 到议题 #4513\n");
    assert.equal(sent().topic, 4513);
    const env = { AIOA_CTX_SEQ: "4520", AIOA_CTX_ROOM: "g1", AIOA_CTX_TOPIC: "4513" };
    assert.equal((await go(["send", "g1", "好"], env)).code, 0);
    assert.equal(sent().topic, 4513);
    assert.equal((await go(["send", "g2", "好"], env)).code, 0);
    assert.equal(sent().topic, undefined);
  } finally {
    await srv.close();
  }
});

test("ctx listen --exec: 触发包首行 cursor=N topic=ID 给出 AIOA_CTX_TOPIC, 原样交给命令; 群流触发为空", async () => {
  const inTopic = "cursor=4520 topic=4513\nrepo=https://github.com/HengXin666/HX-AIOA\n## 议题 #4513 [进行中] 登录页白屏\n目标: g\n## 触发\n#4520 恒心: @Codex 看下\n## 议题前文\n#4519 小明: 白屏了";
  let body = inTopic;
  const { srv, go } = await setup(({ path }) => (path === `${CTX}/listen` ? { text: body, headers: { "X-Ctx-Cursor": "4520", "X-Ctx-Room": "g1" } } : undefined));
  const cmd = `node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>process.stdout.write(process.env.AIOA_CTX_TOPIC+'|'+process.env.AIOA_CTX_ROOM+'|'+s))"`;
  try {
    const r = await go(["listen", "--poll", "--wait", "1", "--exec", cmd]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout, `4513|g1|${inTopic}\n`);
    body = "cursor=4530 gap\n## 触发\n#4530 恒心: @Codex 群里的";
    const g = await go(["listen", "--poll", "--wait", "1", "--exec", cmd]);
    assert.equal(g.code, 0, g.stderr);
    assert.match(g.stdout, /^\|g1\|/);
  } finally {
    await srv.close();
  }
});

test("ctx listen --json --exec: 议题 id 取触发包的 topic.id", async () => {
  const pk = { trigger: { seq: 4520, ts: 1, room: "g1", from: "u:1", name: "恒心", kind: "text", text: "@Codex" }, chain: [], context: [], cursor: 4520, topic: topic(4513, "登录页白屏", "open", 0, 3) };
  const { srv, go } = await setup(({ path }) => (path === `${CTX}/listen` ? { json: pk } : undefined));
  try {
    const r = await go(["listen", "--poll", "--json", "--exec", `node -e "process.stdout.write(process.env.AIOA_CTX_TOPIC)"`]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout, "4513");
  } finally {
    await srv.close();
  }
});

test("ctx topic create: 标题多词拼接, 请求体照 TopicCreate, --goal - 读 stdin, --link 认 kind, --seqs 解析去重", async () => {
  const made = { ...topic(4700, "bgm 接入 新方案", "open", 0, 3), collected: [4601, 4602, 4605] };
  const { srv, go } = await setup(({ method, path }) => (method === "POST" && path === `${CTX}/topics` ? { json: { topic: made } } : undefined));
  try {
    const r = await go(["topic", "create", "g1", "bgm", "接入", "新方案", "--goal", "-", "--link", ISSUE, "--seqs", "4601,#4602 4605,4601"], {}, "接上 bgm.tv 收藏\n");
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout, "已开议题 #4700「bgm 接入 新方案」(群 g1, 收进 3 条)\n");
    assert.deepEqual(last(srv, `${CTX}/topics`).body, { room: "g1", title: "bgm 接入 新方案", goal: "接上 bgm.tv 收藏\n", links: [{ kind: "issue", url: ISSUE }], seqs: [4601, 4602, 4605] });
    await go(["topic", "create", "g1", "回归", "--goal", "过一遍", "--link", PR, "--anchor", "4590"]);
    assert.deepEqual(last(srv, `${CTX}/topics`).body, { room: "g1", title: "回归", goal: "过一遍", links: [{ kind: "pr", url: PR }], anchor: 4590 });
    await go(["topic", "create", "g1", "随便", "--link", "https://example.com/a", "--quote", "#4599"]);
    assert.deepEqual(last(srv, `${CTX}/topics`).body, { room: "g1", title: "随便", links: [{ kind: "url", url: "https://example.com/a" }], quote: 4599 });
  } finally {
    await srv.close();
  }
});

test("ctx topic create: --json 原样打印 {topic}; 没收消息写 收进 0 条", async () => {
  const made = topic(4701, "早报", "open", 0, 0);
  const { srv, go } = await setup(({ method, path }) => (method === "POST" && path === `${CTX}/topics` ? { json: { topic: made } } : undefined));
  try {
    const j = await go(["topic", "create", "g1", "早报", "--json"]);
    assert.equal(j.code, 0, j.stderr);
    assert.deepEqual(JSON.parse(j.stdout), { topic: made });
    const r = await go(["topic", "create", "g1", "早报"]);
    assert.equal(r.stdout, "已开议题 #4701「早报」(群 g1, 收进 0 条)\n");
  } finally {
    await srv.close();
  }
});

test("ctx topic create: 缺群 / 缺标题 / seq 不是正整数本地拦, 不发请求; 服务端 403 原样透传且退出非 0", async () => {
  const { srv, go } = await setup(({ method, path }) => (method === "POST" && path === `${CTX}/topics` ? { status: 403, json: { error: "只读令牌不能开议题" } } : undefined));
  try {
    const none = await go(["topic", "create"]);
    assert.notEqual(none.code, 0);
    assert.match(none.stderr, /缺少群/);
    const noTitle = await go(["topic", "create", "g1"]);
    assert.notEqual(noTitle.code, 0);
    assert.match(noTitle.stderr, /缺少标题/);
    for (const bad of [["--anchor", "0"], ["--quote", "x"], ["--seqs", "1,-2"], ["--seqs", ","]]) {
      const b = await go(["topic", "create", "g1", "t", ...bad]);
      assert.notEqual(b.code, 0, bad.join(" "));
      assert.match(b.stderr, /seq/);
    }
    assert.equal(srv.reqs.filter((r) => r.path === `${CTX}/topics`).length, 0);
    const d = await go(["topic", "create", "g1", "t"]);
    assert.notEqual(d.code, 0);
    assert.match(d.stderr, /只读令牌不能开议题/);
    assert.doesNotMatch(d.stdout, /已开议题/);
  } finally {
    await srv.close();
  }
});

test("ctx topic 分类 (#2075): create --tag 进请求体并打在回执里; --set-tag 改, --set-tag - 去掉 (tag: null), 改卡记录写 分类", async () => {
  const made = { ...topic(4702, "议题内 @ 误报", "open", 0, 0), tag: "修复" };
  const cur = topic(4702, "议题内 @ 误报", "open", 0, 0);
  const { srv, go } = await setup(({ method, path, body }) => {
    if (method === "POST" && path === `${CTX}/topics`) return { json: { topic: made } };
    if (method === "PATCH" && path === `${CTX}/topics/4702`) return { json: { topic: cur, edits: [{ ...EDIT, field: "tag", before: null, after: body.tag }] } };
    return undefined;
  });
  try {
    const r = await go(["topic", "create", "g1", "议题内", "@", "误报", "--tag", "修复"]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout, "已开议题 #4702 [修复]「议题内 @ 误报」(群 g1, 收进 0 条)\n");
    assert.deepEqual(last(srv, `${CTX}/topics`).body, { room: "g1", title: "议题内 @ 误报", tag: "修复" });
    const s = await go(["topic", "4702", "--set-tag", "调研"]);
    assert.equal(s.code, 0, s.stderr);
    assert.equal(s.stdout, "已更新议题 #4702: 分类\n");
    assert.deepEqual(last(srv, `${CTX}/topics/4702`).body, { tag: "调研" });
    await go(["topic", "4702", "--set-tag", "-"]);
    assert.deepEqual(last(srv, `${CTX}/topics/4702`).body, { tag: null });
  } finally {
    await srv.close();
  }
});
