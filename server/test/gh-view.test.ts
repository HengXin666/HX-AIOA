import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import type { PluginView, ViewNode } from "@hx-aioa/protocol";
import { GhHub } from "../src/gh/hub";
import { ghNet } from "../src/gh/net";
import { GH_CALL, actGh, renderGh } from "../src/gh/view";
import { ghPlugin } from "../src/gh/plugin";
import { memSql } from "./sql";
import { expectView } from "./expect-view";

// #1237 (H9 第一块): GitHub 授权界面由服务端出, 挂 plugin.detail; 两端不再手写。样例 JSON 给 Web ?pvmock&gh 与安卓 PluginViewGhTest 截图
const OWNER = "u-owner";
const FX_URL = new URL("../../protocol/fixtures/plugin-view/gh-auth.json", import.meta.url);
const NOW = Date.UTC(2026, 11, 24, 8, 0);
const DAY = 86_400_000;
const REPOS = [
  { full_name: "HengXin666/HX-AIOA", private: false, pushed_at: new Date(NOW - DAY).toISOString() },
  { full_name: "HengXin666/hxoa", private: false, pushed_at: new Date(NOW - 3 * DAY).toISOString() },
  { full_name: "HengXin666/aioa-private-plugins", private: true, pushed_at: new Date(NOW - 40 * DAY).toISOString() },
];

function setup(device = true) {
  const env = { TOKEN_SECRET: "s", ...(device ? { GH_CLIENT_ID: "id", GH_CLIENT_SECRET: "sec" } : {}) } as never;
  const hub = new GhHub(env, memSql(), OWNER);
  const synced: string[] = [];
  const core = {
    users: { ownerId: () => OWNER },
    sockets: { clients: () => [] },
    plugins: { list: () => [{ id: "hengxin666.todo", keyId: "k1" }] },
    chats: { chats: () => [{ channel: "1105", title: "待办", agents: [{ keyId: "k1", name: "待办助手" }, { keyId: "k2", name: "周报整理" }] }] },
    l2a: { grants: (_u: string, p: string) => p === "hengxin666.todo", publish: (_u: string, ev: string, d: { plugin: string }) => synced.push(`${ev}:${d.plugin}`) },
  };
  const ctx = { core: () => core } as never;
  let polls = 0;
  ghNet.use(async (input) => {
    const url = String(input);
    if (url.endsWith("/user")) return Response.json({ login: "HengXin666" });
    if (url.includes("/user/repos")) return Response.json(REPOS);
    if (url.endsWith("/login/device/code")) return Response.json({ device_code: "dc", user_code: "ABCD-1234", verification_uri: "https://github.com/login/device", expires_in: 900, interval: 5 });
    if (url.endsWith("/login/oauth/access_token")) return Response.json(++polls < 2 ? { error: "authorization_pending" } : { access_token: "gho_x" });
    return new Response("{}", { status: 404 });
  });
  return { hub, ctx, synced };
}

const walk = (ns: readonly ViewNode[]): ViewNode[] => ns.flatMap((n) => [n, ...(n.t === "section" ? walk(n.nodes) : [])]);
const titles = (v: PluginView) => walk(v.nodes).flatMap((n) => (n.t === "section" && n.title ? [n.title] : []));
const calls = (v: PluginView) => walk(v.nodes).flatMap((n) => (n.t === "actions" || n.t === "form" ? (n.t === "actions" ? n.items : n.actions).map((a) => a.call) : []));

test("清单: 一个界面挂 plugin.detail, 代码登记了同名 view", () => {
  const m = JSON.parse(readFileSync(new URL("../../plugins/hengxin666.gh/plugin.json", import.meta.url), "utf8"));
  assert.deepEqual(m.contributes.mounts.map((x: { slot: string; view: string }) => [x.slot, x.view]), [["plugin.detail", "hengxin666.gh.auth"]]);
  assert.deepEqual(Object.keys(ghPlugin.views ?? {}), ["hengxin666.gh.auth"]);
});

test("没授权: 设备码与粘贴令牌两段; 服务端没配设备码时不给获取按钮; 数据变了重取, 不定时拉", async () => {
  const { hub, ctx } = setup();
  const v = await renderGh(hub, OWNER, ctx);
  expectView(v, { slot: "plugin.detail" });
  assert.deepEqual(titles(v), ["设备码授权", "粘贴令牌"]);
  assert.deepEqual(v.refresh, { data: true });
  assert.deepEqual(calls(v), [GH_CALL.device, GH_CALL.token]);
  const off = setup(false);
  assert.deepEqual(calls(await renderGh(off.hub, OWNER, off.ctx)), [GH_CALL.token]);
});

test("设备码: 拿码后显示授权码与链接; 我已授权按一次查一次, 没点完给提示, 点完换成已授权并推 pdata_sync", async () => {
  const { hub, ctx, synced } = setup();
  const got = await actGh(hub, OWNER, GH_CALL.device, {}, ctx);
  expectView(got!.view!, { slot: "plugin.detail" });
  const poll = walk(got!.view!.nodes).flatMap((n) => (n.t === "actions" ? n.items : [])).find((a) => a.call === GH_CALL.poll)!;
  assert.match(JSON.stringify(got!.view), /ABCD-1234/);
  const pending = await actGh(hub, OWNER, GH_CALL.poll, poll.args!, ctx);
  assert.match(pending!.toast!, /还没点 Authorize/);
  assert.equal(synced.length, 0);
  const done = await actGh(hub, OWNER, GH_CALL.poll, poll.args!, ctx);
  assert.equal(done!.toast, "已授权 HengXin666");
  assert.equal(hub.of(OWNER).auth()?.kind, "oauth");
  assert.deepEqual(synced, ["core.pdata.changed:hengxin666.gh"]);
});

test("粘贴令牌 → 已授权: 账号, 仓库范围, 仓库开关, 云 Agent, 危险操作; 规则与开关走原来的存储并推 pdata_sync", async () => {
  const { hub, ctx, synced } = setup();
  await assert.rejects(actGh(hub, OWNER, GH_CALL.token, { token: "short" }, ctx), /令牌太短/);
  const r = await actGh(hub, OWNER, GH_CALL.token, { token: "github_pat_0123456789abcdef" }, ctx);
  assert.equal(r!.toast, "已授权 HengXin666");
  const v = r!.view!;
  expectView(v, { slot: "plugin.detail" });
  assert.deepEqual(titles(v), ["GitHub 账号", "仓库范围", "仓库 · 放行 0 / 3", "能用它的云 Agent", "危险操作"]);

  await actGh(hub, OWNER, GH_CALL.rules, { pushedDays: "90", public: true, private: false }, ctx);
  assert.deepEqual(hub.of(OWNER).store.rules(), { pushedDays: 90, public: true });
  await actGh(hub, OWNER, GH_CALL.repo, { repo: "HengXin666/aioa-private-plugins", on: true }, ctx);
  await actGh(hub, OWNER, GH_CALL.repo, { repo: "HengXin666/hxoa", on: false }, ctx);
  assert.deepEqual(hub.of(OWNER).store.rules(), { pushedDays: 90, public: true, repos: ["HengXin666/aioa-private-plugins"], deny: ["HengXin666/hxoa"] });
  await actGh(hub, OWNER, GH_CALL.agent, { keyId: "k2", on: false }, ctx);
  assert.deepEqual(hub.of(OWNER).store.grants(), { k2: false });
  assert.equal(synced.length, 5, "令牌, 规则, 两个仓库, Agent 各推一次");

  hub.of(OWNER).store.log({ ts: NOW - 3_600_000, by: "待办助手", op: "评论", repo: "HengXin666/HX-AIOA", issue: 925, ok: true });
  hub.of(OWNER).store.log({ ts: NOW - 7_200_000, by: "待办助手", op: "开 issue", repo: "HengXin666/hxoa", ok: false, note: "403" });
  const after = await renderGh(hub, OWNER, ctx);
  expectView(after, { slot: "plugin.detail" });
  assert.deepEqual(titles(after), ["GitHub 账号", "仓库范围", "仓库 · 放行 2 / 3", "能用它的云 Agent", "最近操作", "危险操作"]);
  const fx = { _: "#1237 GitHub 授权界面样例 (server/test/gh-view.test.ts 出的真界面, GH_FX=1 重新生成); Web ?pvmock&gh 与安卓 PluginViewGhTest 截图用", authed: after, none: await renderGh(setup().hub, OWNER, ctx), device: (await actGh(setup().hub, OWNER, GH_CALL.device, {}, ctx))!.view };
  if (process.env.GH_FX) writeFileSync(FX_URL, `${JSON.stringify(fx, null, 1)}\n`);

  await actGh(hub, OWNER, GH_CALL.revoke, {}, ctx);
  assert.equal(hub.of(OWNER).auth(), undefined);
  assert.deepEqual(titles(await renderGh(hub, OWNER, ctx)), ["设备码授权", "粘贴令牌"]);
  await assert.rejects(actGh(hub, OWNER, "nope", {}, ctx), /没有动作/);
});

test("仓库列表取不到: 提示条加重试, 不整页报错", async () => {
  const { hub, ctx } = setup();
  await actGh(hub, OWNER, GH_CALL.token, { token: "github_pat_0123456789abcdef" }, ctx);
  ghNet.use(async () => new Response(JSON.stringify({ message: "Bad credentials" }), { status: 500 }));
  const v = await renderGh(hub, OWNER, ctx, true);
  expectView(v, { slot: "plugin.detail" });
  assert.ok(walk(v.nodes).some((n) => n.t === "banner" && n.tone === "danger" && n.action?.call === GH_CALL.fresh));
});

test("样例文件与当前界面形状一致 (两端截图用的是真界面)", () => {
  const fx = JSON.parse(readFileSync(FX_URL, "utf8")) as Record<string, PluginView>;
  for (const k of ["authed", "none", "device"]) expectView(fx[k]!, { slot: "plugin.detail" });
});
