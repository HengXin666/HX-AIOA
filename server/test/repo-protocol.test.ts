import assert from "node:assert/strict";
import { test } from "node:test";
import { AOP_POINTS, chatRepo, githubRepoUrl, mappingRepo, parseRepoRef, repoLabel, repoSourceLine, sameRepo, type Mapping } from "@hx-aioa/protocol";

// #845: 群的生效仓库 = 群资料 repo > 映射的 hxoa 工作区的 GitHub 远端
const map = (binds: Mapping["binds"]): Mapping => ({ id: "map_1", scope: { kind: "project", id: "j:a" }, binds, conn: binds[0]!.conn, ws: binds[0]!.ws, owner: "u", created: 1 });

test("远端归一: https / ssh / scp / 逻辑键都成 https://github.com/o/n, 保留大小写; 非 GitHub 与坏地址为 null", () => {
  const want = "https://github.com/HengXin666/HX-AIOA";
  for (const raw of ["git@github.com:HengXin666/HX-AIOA.git", "https://github.com/HengXin666/HX-AIOA", "https://github.com/HengXin666/HX-AIOA.git/", "ssh://git@github.com:22/HengXin666/HX-AIOA.git", "github.com/HengXin666/HX-AIOA", "https://www.github.com/HengXin666/HX-AIOA?tab=x"]) assert.equal(githubRepoUrl(raw), want, raw);
  for (const raw of ["", "git@gitlab.com:a/b.git", "https://github.com/onlyowner", "https://github.com/a/b/c", "C:\\repo", "https://evil.com/github.com/a/b", "github.com/../x"]) assert.equal(githubRepoUrl(raw), null, raw);
});

test("映射 → 仓库: 第一个有 GitHub 远端的绑定, 原始地址优先, 老绑定用逻辑键; 来源带工作区名与层", () => {
  const hit = { mapping: map([{ conn: "c", ws: "w0", name: "notes", key: "local:c/w0" }, { conn: "c", ws: "w1", name: "HX-AIOA", key: "github.com/hengxin666/hx-aioa", remote: "git@github.com:HengXin666/HX-AIOA.git" }]), level: "domain" as const };
  assert.deepEqual(mappingRepo(hit), { url: "https://github.com/HengXin666/HX-AIOA", from: "hxoa", ws: "HX-AIOA", level: "domain" });
  const old = { mapping: map([{ conn: "c", ws: "w1", key: "github.com/hengxin666/hx-aioa" }]), level: "project" as const };
  assert.deepEqual(mappingRepo(old), { url: "https://github.com/hengxin666/hx-aioa", from: "hxoa", ws: "w1", level: "project" });
  assert.equal(mappingRepo({ mapping: map([{ conn: "c", ws: "w0", key: "gitlab.com/a/b" }]), level: "room" }), null);
  assert.equal(mappingRepo(null), null);
});

test("生效值: 本群填的优先, 没填用继承的; 来源一句与短名两端同", () => {
  const inherit = { url: "https://github.com/a/b", from: "hxoa" as const, ws: "b", level: "project" as const };
  assert.deepEqual(chatRepo({ repo: "https://github.com/x/y", repoInherit: inherit }), { url: "https://github.com/x/y", from: "group" });
  assert.deepEqual(chatRepo({ repoInherit: inherit }), inherit);
  assert.equal(chatRepo({}), null);
  assert.equal(chatRepo(null), null);
  assert.equal(repoSourceLine(inherit), "来自 hxoa 工作区 b (项目)");
  assert.equal(repoSourceLine({ url: "u", from: "group" }), "本群设置");
  assert.equal(repoLabel("https://github.com/a/b"), "a/b");
  assert.equal(repoLabel("https://gitea.me/a/b/"), "gitea.me/a/b");
  assert.deepEqual(parseRepoRef(JSON.parse(JSON.stringify(inherit))), inherit);
  assert.equal(parseRepoRef({ url: "u", from: "x" }), null);
  assert.equal(sameRepo(inherit, { ...inherit }), true);
  assert.equal(sameRepo(inherit, null), false);
  assert.equal(sameRepo(undefined, null), true);
});

test("切点登记: repo.inherit 在 AOP_POINTS, 服务端运行", () => {
  assert.equal(AOP_POINTS["repo.inherit"].run, "server");
  assert.deepEqual(Object.keys(AOP_POINTS["repo.inherit"].output), ["repo"]);
});
