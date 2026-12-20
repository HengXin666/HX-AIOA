import assert from "node:assert/strict";
import { test } from "node:test";
import { hxoaPick, hxoaProfiles, hxoaRank, hxoaRemoteKey, hxoaWsKey, parseHxoaOrder, parseHxoaRemotes, type WsCandidate } from "@hx-aioa/protocol";

// #749: 不同机器上的同一工作区按 git 远端认, 全局机器顺序选机
const KEY = "github.com/hengxin666/hx-aioa";

test("远端地址的几种写法归成同一个键, 认不出的为 null", () => {
  for (const u of ["git@github.com:HengXin666/HX-AIOA.git", "https://github.com/HengXin666/HX-AIOA", "https://token@github.com/HengXin666/HX-AIOA.git/", "ssh://git@github.com:22/HengXin666/HX-AIOA.git"]) assert.equal(hxoaRemoteKey(u), KEY, u);
  for (const u of ["", "/home/x/repo", "github.com"]) assert.equal(hxoaRemoteKey(u), null, u);
});

test("remotes 容错: 字符串列表, {name,url} 列表, 对象都认; 取 origin, 没有远端用 local 键", () => {
  assert.deepEqual(parseHxoaRemotes(undefined), []);
  assert.deepEqual(parseHxoaRemotes(["https://github.com/a/b"]), [{ name: "origin", url: "https://github.com/a/b" }]);
  assert.deepEqual(parseHxoaRemotes({ up: "https://github.com/x/y", origin: { url: "git@github.com:a/b.git" } }).map((r) => r.name), ["up", "origin"]);
  const remotes = parseHxoaRemotes([{ name: "up", url: "https://github.com/x/y" }, { name: "origin", url: "git@github.com:A/B.git" }, { bad: 1 }]);
  assert.equal(remotes.length, 2);
  assert.equal(hxoaWsKey("c1", { id: "w1", remotes }), "github.com/a/b");
  assert.equal(hxoaWsKey("c1", { id: "w1" }), "local:c1/w1");
});

const cand = (conn: string, online: boolean): WsCandidate => ({ conn, host: conn, ws: "w", name: "HX-AIOA", path: "/x", online });

test("选机: 都在线取顺序靠前的, 优先的离线回落下一台, 都离线给最靠前的", () => {
  const rank = hxoaRank(["vps", "local"], ["local", "vps", "pi"]);
  assert.deepEqual(rank, ["vps", "local", "pi"], "设过的在前, 没设的按添加先后");
  assert.deepEqual(hxoaRank([], ["local", "vps"]), ["local", "vps"], "没设过按添加先后");
  assert.deepEqual(hxoaRank(["gone", "vps"], ["local", "vps"]), ["vps", "local"], "删掉的接入不算");
  assert.equal(hxoaPick([cand("local", true), cand("vps", true)], ["local", "vps"])?.pick.conn, "local");
  assert.equal(hxoaPick([cand("local", false), cand("vps", true)], ["local", "vps"])?.pick.conn, "vps");
  const off = hxoaPick([cand("vps", false), cand("local", false)], ["local", "vps"]);
  assert.equal(off?.pick.conn, "local");
  assert.equal(off?.pick.online, false);
  assert.deepEqual(off?.candidates.map((c) => c.conn), ["local", "vps"]);
  assert.equal(hxoaPick([], ["local"]), null);
});

test("HXOA_PROFILE: 有远端用仓库名, 否则用工作区名, 重名加序号", () => {
  assert.deepEqual(hxoaProfiles([{ key: KEY, name: "主仓" }, { key: "local:c/w", name: "HX Home" }, { key: "gitlab.com/x/hx-aioa", name: "x" }]), ["hx-aioa", "hx-home", "hx-aioa-2"]);
});

test("机器顺序请求体", () => {
  assert.deepEqual(parseHxoaOrder({ conns: ["a1", "b2", "a1"] }), { conns: ["a1", "b2"] });
  assert.equal(typeof parseHxoaOrder({ conns: ["../x"] }), "string");
  assert.equal(typeof parseHxoaOrder([]), "string");
});

test("scp 写法不带用户名也认; 远端地址去掉 userinfo 与查询串, 不把凭据带出去", () => {
  assert.equal(hxoaRemoteKey("github.com:HengXin666/HX-AIOA.git"), KEY);
  for (const u of ["C:\\repo\\x", "c:/repo/x"]) assert.equal(hxoaRemoteKey(u), null, u);
  assert.deepEqual(parseHxoaRemotes(["https://x:ghp_xxx@github.com/a/b.git?t=1"]), [{ name: "origin", url: "https://github.com/a/b.git" }]);
  assert.deepEqual(parseHxoaRemotes({ origin: "ssh://git:pw@host.example:22/a/b" }), [{ name: "origin", url: "ssh://host.example:22/a/b" }]);
  assert.deepEqual(parseHxoaRemotes(["git@github.com:a/b.git"]), [{ name: "origin", url: "git@github.com:a/b.git" }], "scp 写法的用户名不是凭据, 原样留");
});

test("同一台机器上两个同远端的工作区: 选绑定的那个", () => {
  const a = { ...cand("vps", true), ws: "w1" };
  const b = { ...cand("vps", true), ws: "w2" };
  assert.equal(hxoaPick([a, b], ["vps"], (c) => c.ws === "w2")?.pick.ws, "w2");
  assert.deepEqual(hxoaPick([a, b], ["vps"], (c) => c.ws === "w2")?.candidates.map((c) => c.ws), ["w2", "w1"]);
});
